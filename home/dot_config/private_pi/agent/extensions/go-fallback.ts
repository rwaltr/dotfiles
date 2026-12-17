/**
 * Subscription first, a cheaper look-alike when the subscription runs out.
 *
 * Registers `rwaltrpi/<id>` for models a subscription already pays for (OpenCode
 * Go directly, Claude Code through the in-cluster agentgateway). A request goes to
 * the subscription; a retried failure goes to the OpenRouter twin.
 *
 * Also registers `rwaltrpi/auto`, which picks a tier on every user turn:
 *
 *   quick  deepseek-v4.1-flash (Go)  -> haiku (sub) -> OpenRouter twin
 *   work   deepseek-v4.1-flash (Go)  -> sonnet (sub) -> OpenRouter twin
 *   deep   claude-sonnet-5-5 (sub)   -> deepseek-v4.1-flash @high (Go, then OpenRouter)
 *   max    claude-opus-5-5 (sub)     -> sonnet (sub) -> deepseek-v4.1-flash @xhigh
 *
 * A context of 200k tokens or more moves Claude subscription links ahead of Go and OpenRouter.
 *
 * Tier choice is hybrid: free heuristics decide the obvious prompts, the
 * clef-flash classifier decides the rest, the thinking level is the fallback
 * (and `xhigh`/`max` force `max`, `off`/`minimal` cap at `quick`). Three failures
 * in a row from one tool raise a turn to `deep`. Tool follow-ups never switch model, so
 * the prompt cache holds; the tier only changes at a user turn.
 *
 * Pi does not retry quota errors (GoUsageLimitError etc.), so a spent
 * subscription used to end the turn. Now the provider is parked until its
 * reported reset (persisted in $XDG_STATE_HOME/pi/parked.json, shared by every
 * pi process and subagent) and `agent_before_settle` drops the failed reply and
 * continues; the router then skips the parked provider.
 *
 * Requires OPENCODE_API_KEY, AGENTGATEWAY_API_KEY and OPENROUTER_API_KEY.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { ExtensionAPI, ModelRoute, ModelRouteRequest } from "@earendil-works/pi-coding-agent";
import type { Message, Model } from "@earendil-works/pi-ai";

const FALLBACK = "openrouter";

/** Routed id -> the subscription provider that serves it, and its OpenRouter stand-in. */
export const MODELS: Record<string, { provider: string; fallback: string }> = {
	// OpenCode Go.
	"deepseek-v4.1-flash": { provider: "opencode-go", fallback: "deepseek/deepseek-v4.1-flash" },
	"deepseek-v4-pro": { provider: "opencode-go", fallback: "deepseek/deepseek-v4-pro" },
	"kimi-k3": { provider: "opencode-go", fallback: "moonshotai/kimi-k3" },
	// Claude Code, through agentgateway's cliproxyapi aliases. A spent subscription drops to
	// DeepSeek, never to OpenRouter's Claude.
	"claude-sonnet-5-5": { provider: "agentgateway", fallback: "deepseek/deepseek-v4.1-flash" },
	"claude-opus-5-5": { provider: "agentgateway", fallback: "deepseek/deepseek-v4.1-flash" },
	"claude-haiku-5-5": { provider: "agentgateway", fallback: "deepseek/deepseek-v4.1-flash" },
};

/* ------------------------------------------------------------------ tiers */

export type Tier = "quick" | "work" | "deep" | "max";
type Level = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
interface Link {
	provider: string;
	id: string;
	/** Thinking level for this link; a cheaper stand-in thinks harder. */
	level?: Level;
}

/** Every link reads images, so there is no separate vision tier. */
export const CHAINS: Record<Tier, Link[]> = {
	quick: [
		{ provider: "opencode-go", id: "deepseek-v4.1-flash" },
		{ provider: "agentgateway", id: "claude-haiku-5-5" },
		{ provider: FALLBACK, id: "deepseek/deepseek-v4.1-flash" },
	],
	work: [
		{ provider: "opencode-go", id: "deepseek-v4.1-flash" },
		{ provider: "agentgateway", id: "claude-sonnet-5-5" },
		{ provider: FALLBACK, id: "deepseek/deepseek-v4.1-flash" },
	],
	deep: [
		{ provider: "agentgateway", id: "claude-sonnet-5-5" },
		{ provider: "opencode-go", id: "deepseek-v4.1-flash", level: "high" },
		{ provider: FALLBACK, id: "deepseek/deepseek-v4.1-flash", level: "high" },
	],
	max: [
		{ provider: "agentgateway", id: "claude-opus-5-5" },
		{ provider: "agentgateway", id: "claude-sonnet-5-5" },
		{ provider: "opencode-go", id: "deepseek-v4.1-flash", level: "xhigh" },
		{ provider: FALLBACK, id: "deepseek/deepseek-v4.1-flash", level: "xhigh" },
	],
};

/**
 * At or above this many context tokens, Claude subscription links go ahead of Go and OpenRouter.
 * Compaction starts near 300k, so a session lands back under this line after it runs.
 * shortcut: one fixed line, tune it from the dashboard if Claude quota drains too fast.
 */
const BIG_CONTEXT_TOKENS = 200_000;
const SUBSCRIPTION_PROVIDER = "agentgateway";

/** Context size of a request: the last billed prompt, else a rough 4 chars per token. */
export function contextTokens(messages: readonly Message[]): number {
	const lastAssistant = messages.findLast((m) => m.role === "assistant" && (m as { usage?: unknown }).usage);
	const usage = (lastAssistant as { usage?: { input?: number; cacheRead?: number; cacheWrite?: number } } | undefined)?.usage;
	if (usage) return (usage.input ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
	return Math.ceil(JSON.stringify(messages).length / 4);
}

/** The chain for a tier. A big context moves the subscription links ahead of the metered ones. */
export function chainFor(tier: Tier, tokens: number): Link[] {
	const chain = CHAINS[tier];
	if (tokens < BIG_CONTEXT_TOKENS) return chain;
	return [...chain.filter((l) => l.provider === SUBSCRIPTION_PROVIDER), ...chain.filter((l) => l.provider !== SUBSCRIPTION_PROVIDER)];
}

export const LADDER: Tier[] = ["quick", "work", "deep", "max"];
const rank = (tier: Tier) => LADDER.indexOf(tier);
const higher = (a: Tier, b: Tier) => (rank(a) >= rank(b) ? a : b);

const CLASSIFIER = { provider: FALLBACK, id: "cloudflare/clef-flash" };
/** Default park when the error carries no reset time; one cheap probe per window. */
const PARK_MS = 30 * 60_000;
/** Longest park for a 5-hour or unlabeled limit. A spent window is probed again each hour. */
const PARK_MAX_MS = 60 * 60_000;
/** Weekly and monthly limits report a real reset; honor it, up to this. Probing hourly would only fail. */
const PARK_LONG_MAX_MS = 32 * 24 * 60 * 60_000;
const LONG_WINDOW = /\((?:weekly|monthly)\b/i;
/** A provider that refuses or times out connecting is skipped briefly, not for the whole turn. */
const OUTAGE_MS = 60_000;
const OUTAGE_ERROR = /ECONNREFUSED|ECONNRESET|connection refused|UND_ERR_CONNECT_TIMEOUT|Connect Timeout/i;

/* ---------------------------------------------------------------- parking */

/**
 * Subscription/account quotas. Pi treats these as non-retryable, so the router
 * never sees a retry for them. Pi's own list (`pi-ai/dist/utils/retry.js`) plus
 * OpenRouter credit exhaustion.
 */
const QUOTA_ERROR =
	/GoUsageLimitError|FreeUsageLimitError|usage limit reached|available balance|insufficient_quota|out of budget|quota exceeded|insufficient.?credits|more credits|credit balance|billing|["']?code["']?\s*:\s*"?1308/i;

const parkFile = () => join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "pi", "parked.json");

/** Reads the park file and drops expired entries, so a stale park never lingers. */
function loadParked(now = Date.now()): Record<string, number> {
	try {
		const all: Record<string, number> = JSON.parse(readFileSync(parkFile(), "utf8"));
		return Object.fromEntries(Object.entries(all).filter(([, until]) => until > now));
	} catch {
		return {};
	}
}

export const isParked = (provider: string, now = Date.now()) => (loadParked(now)[provider] ?? 0) > now;

/** Parks a provider; returns true when it was not parked before. */
export function park(provider: string, until: number, now = Date.now()): boolean {
	const parked = loadParked(now);
	const fresh = (parked[provider] ?? 0) <= now;
	parked[provider] = Math.max(parked[provider] ?? 0, until);
	const file = parkFile();
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(`${file}.tmp`, JSON.stringify(parked));
	renameSync(`${file}.tmp`, file);
	return fresh;
}

/** "resets in 1h 14m" -> epoch ms (plus a minute of slack); otherwise the default park. */
export function parkUntil(errorMessage: string, now = Date.now()): number {
	const m = /resets? in\s*(?:(\d+)\s*d)?\s*(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?/i.exec(errorMessage);
	const ms = m ? ((+(m[1] ?? 0) * 24 + +(m[2] ?? 0)) * 60 + +(m[3] ?? 0)) * 60_000 : 0;
	const cap = LONG_WINDOW.test(errorMessage) ? PARK_LONG_MAX_MS : PARK_MAX_MS;
	return now + Math.min(ms > 0 ? ms + 60_000 : PARK_MS, cap);
}

/** Park providers whose quota or outage error is in the tail of the transcript; returns the newly parked ones. */
export function parkFromTranscript(messages: readonly Message[], now = Date.now()): string[] {
	const hit: string[] = [];
	for (const message of messages.slice(-6)) {
		if (message.role !== "assistant") continue;
		if (message.stopReason !== "error" || !message.errorMessage) continue;
		const quota = QUOTA_ERROR.test(message.errorMessage);
		if (!quota && !OUTAGE_ERROR.test(message.errorMessage)) continue;
		const provider = (message as { provider?: string }).provider;
		const until = quota ? parkUntil(message.errorMessage, now) : now + OUTAGE_MS;
		if (provider && park(provider, until, now)) hit.push(provider);
	}
	return hit;
}

/* --------------------------------------------------------------- messages */

export function lastUserText(messages: readonly Message[]): string {
	const content = messages.filter((message) => message.role === "user").at(-1)?.content ?? "";
	if (typeof content === "string") return content;
	return content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
}

/**
 * Errors that are a normal step of work, not a sign of trouble. A check that finds nothing exits 1,
 * a probe for a missing path fails, an edit that misses its text is retried with the right text,
 * and a malformed call is rewritten. Measured on 2,511 turns: counting these tripped the old
 * rule on 12.9% of turns, and 86% of those turns ended with a successful tool result anyway.
 */
const ROUTINE_ERROR =
	/^\s*\(no output\)\s*Command exited with code 1\b|ENOENT|Could not find (edits\[|the exact text)|Validation failed for tool|Command aborted|Command timed out|unexpected EOF|Tool \S+ not found/i;

const toolResultText = (message: Message): string => {
	const content = (message as { content?: unknown }).content;
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.flatMap((b: { type?: string; text?: string }) => (b.type === "text" && b.text ? [b.text] : [])).join("\n");
};

/** This many failures in a row from one tool mean the turn is stuck in a loop. */
const STUCK_RUN = 3;

/**
 * True when the current turn has STUCK_RUN failures in a row from the same tool.
 * A success, a routine error, or a different tool ends the run. A new user message
 * starts a new turn. Measured: this fires on 0.7% of turns, against 12.9% for
 * "two errors anywhere in the turn", which mostly measured how long the turn was.
 */
export function stuckInLoop(messages: readonly Message[]): boolean {
	const lastUser = messages.findLastIndex((message) => message.role === "user");
	let run = 0;
	let tool: string | undefined;
	for (const message of messages.slice(lastUser + 1)) {
		if (message.role !== "toolResult") continue;
		const { toolName, isError } = message as { toolName?: string; isError?: boolean };
		const real = isError === true && !ROUTINE_ERROR.test(toolResultText(message));
		if (!real) {
			run = 0;
			tool = undefined;
			continue;
		}
		run = toolName === tool ? run + 1 : 1;
		tool = toolName;
		if (run >= STUCK_RUN) return true;
	}
	return false;
}

/* ------------------------------------------------------------- deciding */

export interface TierHint {
	kind: "plan" | "implement" | "debug" | "review" | "question";
	/** 0 trivial .. 3 architectural */
	hard: number;
}

export type DecidedBy = "heuristic" | "follow-up" | "classifier" | "level" | "sticky";

/** Words that mean the turn needs judgment, not lookup. */
const DEEP_WORDS =
	/\b(plan|design|architect\w*|(?<!\b(?:the|a|for|at|its|their|my|your)\s)review|audit|spec|refactor\w*|migrat\w*|investigat\w*|root.?cause|troubleshoot\w*|debug\w*|compare|evaluate|research)\b/i;
/** Design questions in plain words; measured on prompts the classifier sent to `deep`. */
const DEEP_PHRASES = /\b(what it would take|would fit|how to set up|use cases?|options|trade-?offs?|pivot)\b/i;
/** Short mechanical commands: reliable model, no deep reasoning. `deep` carried these over by follow-up. */
const MECHANICAL = /^(merge|push|commit|continue|allowed|approve\w*)\b/i;
const MECHANICAL_CHARS = 60;
const LOOKUP = /^(what|whats|what's|where|which|who|when|how|hmm|nvm|reply|list|show|is|are|does|do|can|check)\b/i;
/** At or below this, a prompt with an earlier tier is a follow-up ("yes", "do it"). */
const FOLLOW_UP_CHARS = 25;

/** Free, instant tier for the obvious prompts; undefined hands the prompt to the classifier. */
export function heuristicTier(text: string, prevTier?: Tier): { tier: Tier; by: DecidedBy } | undefined {
	const t = text.trim();
	if (t.length <= MECHANICAL_CHARS && MECHANICAL.test(t)) return { tier: "work", by: "heuristic" };
	// A follow-up inherits the earlier tier, but never above `work`; a short reply is not deep work.
	if (t.length <= FOLLOW_UP_CHARS && prevTier) return { tier: rank(prevTier) > rank("work") ? "work" : prevTier, by: "follow-up" };
	if (t.length >= 30 && (DEEP_WORDS.test(t) || DEEP_PHRASES.test(t))) return { tier: "deep", by: "heuristic" };
	if (t.length < 120 && LOOKUP.test(t) && !/https?:\/\//.test(t)) return { tier: "quick", by: "heuristic" };
	return undefined;
}

/** Maps the classifier's judgment onto the whole ladder. */
export function hintTier(hint: TierHint): Tier {
	switch (hint.kind) {
		case "plan":
		case "review":
			return hint.hard >= 2.6 ? "max" : hint.hard >= 1.6 ? "deep" : "work";
		case "debug":
		case "implement":
			return hint.hard >= 2.6 ? "max" : hint.hard >= 1.6 ? "deep" : hint.hard >= 1.2 ? "work" : "quick";
		default:
			return hint.hard >= 2.4 ? "deep" : hint.hard >= 1.2 ? "work" : "quick";
	}
}

/** The tier a thinking level means when nothing else decided. */
export function tierForLevel(level: string): Tier {
	switch (level) {
		case "off":
		case "minimal":
		case "low":
			return "quick";
		case "high":
			return "deep";
		case "xhigh":
		case "max":
			return "max";
		default:
			return "work";
	}
}

export interface ComposeInput {
	reason: "user" | "continuation" | "retry" | "direct";
	level: string;
	prevTier?: Tier;
	/** Result of heuristicTier, for user turns. */
	heuristic?: { tier: Tier; by: DecidedBy };
	/** Classifier answer; absent when skipped, failed, or unparsable. */
	hint?: TierHint;
	/** The turn is stuck in a loop, see stuckInLoop. */
	stuck: boolean;
}

/** Pure tier decision. Only a user turn re-decides; everything else keeps the tier. */
export function composeTier(input: ComposeInput): { tier: Tier; by: DecidedBy } {
	if (input.reason === "direct") return { tier: "quick", by: "level" };

	let decided: { tier: Tier; by: DecidedBy };
	if (input.reason !== "user") decided = { tier: input.prevTier ?? tierForLevel(input.level), by: "sticky" };
	else if (input.heuristic) decided = input.heuristic;
	else if (input.hint) decided = { tier: hintTier(input.hint), by: "classifier" };
	else decided = { tier: tierForLevel(input.level), by: "level" };

	// An explicit extreme level is the user speaking; it beats the guess.
	if (input.level === "xhigh" || input.level === "max") decided = { ...decided, tier: "max" };
	if (input.level === "off" || input.level === "minimal") decided = { ...decided, tier: "quick" };

	if (input.stuck) decided = { ...decided, tier: higher(decided.tier, "deep") };
	return decided;
}

/* ------------------------------------------------------------------ route */

function find(ctx: { modelRegistry: { find(p: string, id: string): Model | undefined } }, provider: string, id: string): Model {
	const model = ctx.modelRegistry.find(provider, id);
	if (!model) throw new Error(`Model ${provider}/${id} is not in the catalog`);
	return model;
}

async function classify(text: string, ctx: any, signal?: AbortSignal): Promise<TierHint | undefined> {
	const model = ctx.modelRegistry.findOfType("classifier", CLASSIFIER.provider, CLASSIFIER.id);
	if (!model) return undefined;
	try {
		const result = await ctx.modelRegistry.classify(
			model,
			{
				state: { prompt: text.slice(0, 8_000) },
				questions: {
					kind: {
						type: "choice",
						instructions: "What kind of work does the prompt ask for?",
						criteria: {
							plan: "Design, plan, or decide an approach",
							implement: "Write or change code, config, or files",
							debug: "Diagnose why something fails",
							review: "Judge existing work or a proposal",
							question: "Explain, look up, or answer a question",
						},
					},
					hard: {
						type: "score",
						instructions: "How demanding is the software engineering work requested?",
						criteria: ["trivial", "routine", "substantial", "architectural"],
					},
				},
			},
			{ signal },
		);
		if (result.stopReason !== "stop") return undefined;
		const kind = result.answers.kind;
		const hard = result.answers.hard;
		if (kind?.type !== "choice" || hard?.type !== "score") return undefined;
		return { kind: kind.choice as TierHint["kind"], hard: hard.score };
	} catch {
		// Fail open: a classifier outage must not fail the request.
		return undefined;
	}
}

interface AutoState {
	tier?: Tier;
	/** How the tier was decided, for reading sessions back. */
	by?: DecidedBy;
	hint?: TierHint;
	/** `provider/id` values already dispatched in the current failure episode. */
	tried?: string[];
}

const identity = (provider: string, id: string) => `${provider}/${id}`;

/**
 * Footer label for the routing decision: the tier, why it was picked, and the model that answered.
 * Kept to one short line so it fits the status bar.
 */
export function routingLabel(input: {
	tier: Tier;
	by: DecidedBy;
	stuck?: boolean;
	answered: string;
	fallback?: boolean;
}): string {
	const why = input.stuck ? "stuck" : input.by;
	const arrow = input.fallback ? "↷" : "→";
	return `auto ${input.tier}·${why} ${arrow} ${input.answered}`;
}

/** Show the decision in the footer. Silent in print and JSON modes, where there is no status bar. */
export function showRoute(ctx: { hasUI?: boolean; ui?: { setStatus(key: string, text: string | undefined): void } }, text: string | undefined): void {
	if (!ctx.hasUI) return;
	try {
		ctx.ui?.setStatus("auto", text);
	} catch {
		// A status write must never fail a request.
	}
}

/** Registers `rwaltrpi/auto`, one virtual model per subscription id, and the quota resume. */
export default function (pi: ExtensionAPI) {
	pi.registerVirtualModel<AutoState>({
		provider: "rwaltrpi",
		id: "auto",
		name: "Auto",
		thinkingLevels: ["off", "minimal", "low", "medium", "high", "xhigh", "max"],
		contextWindow: 1_000_000,
		maxTokens: 128_000,
		async route(request: ModelRouteRequest<AutoState>, ctx): Promise<ModelRoute<AutoState>> {
			const state = request.state ?? {};
			const user = request.reason === "user";
			// A new turn is a new failure episode, and may reveal a quota failure from the last one.
			if (user) parkFromTranscript(request.messages);
			if (request.failed) parkFromTranscript([request.failed.message]);
			const tried = user ? [] : (state.tried ?? []);
			const failedId = request.failed ? identity(request.failed.model.provider, request.failed.model.id) : undefined;
			const attempted = failedId && !tried.includes(failedId) ? [...tried, failedId] : tried;

			const text = user ? lastUserText(request.messages) : "";
			const heuristic = user ? heuristicTier(text, state.tier) : undefined;
			const hint = user && !heuristic && !isParked(FALLBACK) ? await classify(text, ctx, request.signal) : undefined;
			const { tier, by } = composeTier({
				reason: request.reason,
				level: request.thinkingLevel,
				prevTier: state.tier,
				heuristic,
				hint,
				stuck: stuckInLoop(request.messages),
			});

			const next = (triedNext: string[]): AutoState => {
				const candidate: AutoState = { tier, by: user ? by : (state.by ?? by), hint: user ? hint : state.hint, tried: triedNext };
				// Same object when nothing changed, so Pi stores no extra entries.
				const same = (a: AutoState) => JSON.stringify([a.tier, a.by, a.hint, a.tried ?? []]);
				return same(candidate) === same(state) ? state : candidate;
			};

			const chain = chainFor(tier, contextTokens(request.messages));
			const stuck = stuckInLoop(request.messages);
			const previous = request.previous?.model;
			// Tool follow-ups keep the model that answered the turn, so the prompt cache holds.
			if (
				!user &&
				request.reason !== "retry" &&
				previous &&
				!isParked(previous.provider) &&
				chain.some((c) => c.provider === previous.provider && c.id === previous.id)
			) {
				showRoute(ctx, routingLabel({ tier, by, stuck, answered: `${previous.provider}/${previous.id}` }));
				return { model: previous, thinkingLevel: request.previous?.thinkingLevel ?? request.thinkingLevel, state: next([]) };
			}

			for (const link of chain) {
				if (attempted.includes(identity(link.provider, link.id)) || isParked(link.provider)) continue;
				showRoute(ctx, routingLabel({ tier, by, stuck, answered: identity(link.provider, link.id), fallback: link.provider === FALLBACK }));
				return {
					model: find(ctx, link.provider, link.id),
					thinkingLevel: link.level ?? request.thinkingLevel,
					state: next(attempted),
				};
			}

			// Everything parked or tried: the last link (pay-as-you-go) is the best bet.
			const last = chain.at(-1)!;
			showRoute(ctx, routingLabel({ tier, by, stuck, answered: identity(last.provider, last.id), fallback: true }));
			return { model: find(ctx, last.provider, last.id), thinkingLevel: last.level ?? request.thinkingLevel, state: next(attempted) };
		},
	});

	for (const [id, target] of Object.entries(MODELS)) {
		pi.registerVirtualModel({
			provider: "rwaltrpi",
			id,
			name: id,
			thinkingLevels: ["off", "minimal", "low", "medium", "high", "xhigh", "max"],
			route(request: ModelRouteRequest, ctx) {
				if (request.reason === "user") parkFromTranscript(request.messages);
				if (request.failed) parkFromTranscript([request.failed.message]);
				// Tool follow-ups keep the model that already answered this turn.
				const keep = request.reason !== "user" && request.reason !== "direct" && !request.failed && request.previous;
				if (keep && (keep.model.provider === target.provider || keep.model.provider === FALLBACK) && !isParked(keep.model.provider)) {
					return { model: keep.model, thinkingLevel: keep.thinkingLevel ?? request.thinkingLevel };
				}
				const pick = request.failed || isParked(target.provider) ? { provider: FALLBACK, id: target.fallback } : { provider: target.provider, id };
				if (pick.provider === FALLBACK) showRoute(ctx, `${id} ↷ ${pick.id}`);
				return { model: find(ctx, pick.provider, pick.id), thinkingLevel: request.thinkingLevel };
			},
		});
	}

	// The footer line describes the auto selection, so drop it when another model is chosen.
	pi.on("model_select", (event, ctx) => {
		if (event.model.provider !== "rwaltrpi" || event.model.id !== "auto") showRoute(ctx, undefined);
	});

	// A quota error ends the run because Pi will not retry it. Park the provider,
	// drop the failed reply from context, and continue; route() skips the parked provider.
	let resumes = 0;
	pi.on("agent_settled", () => {
		resumes = 0;
	});
	pi.on("agent_before_settle", (event, ctx) => {
		if (event.outcome !== "error" || ctx.model?.provider !== "rwaltrpi" || resumes >= 3) return;
		const failed = event.context.contextEntries
			.slice(-3)
			.findLast((entry) => entry.messages.some((m) => m.role === "assistant" && (m as Message).stopReason === "error"));
		if (!failed) return;
		const hit = parkFromTranscript(failed.messages as Message[]);
		if (!hit.length) return;
		resumes++;
		if (ctx.hasUI) ctx.ui.notify(`${hit.join(", ")} quota spent; parked until reset, continuing on the fallback`, "warning");
		return {
			entries: [...event.entries, { type: "context_edit", targetId: failed.sourceEntry.id, replacement: null }],
			continue: true,
		};
	});
}
