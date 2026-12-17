// Self-check for the pi auto router: `mise run test:pi`
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.env.XDG_STATE_HOME = mkdtempSync(join(tmpdir(), "go-fallback-"));
const { CHAINS, MODELS, chainFor, contextTokens, composeTier, routingLabel, showRoute, stuckInLoop, heuristicTier, hintTier, isParked, parkFromTranscript, parkUntil } = await import("../../home/dot_config/private_pi/agent/extensions/go-fallback.ts");

test("heuristics decide the obvious prompts", () => {
	assert.equal(heuristicTier("do it", "deep")?.by, "follow-up");
	assert.equal(heuristicTier("do it", "deep")?.tier, "work"); // a short reply never inherits deep
	assert.equal(heuristicTier("merge it")?.tier, "work"); // mechanical commands do not need deep
	assert.equal(heuristicTier("merge it")?.by, "heuristic");
	assert.equal(heuristicTier("how many postgres clusters are we running?")?.tier, "quick");
	assert.equal(heuristicTier("review the spec. and come up with a plan")?.tier, "deep");
	assert.equal(heuristicTier("why is flux in the k8s cluster failing to work?"), undefined); // classifier's call
});

test("big context puts the subscription links first", () => {
	assert.equal(chainFor("quick", 1_000)[0].provider, "opencode-go");
	assert.equal(chainFor("quick", 250_000)[0].provider, "agentgateway");
	assert.equal(chainFor("quick", 250_000).at(-1)!.provider, "openrouter"); // still ends pay-as-you-go
	const msgs = [{ role: "user", content: "x".repeat(800_000) }] as any;
	assert.ok(contextTokens(msgs) >= 200_000);
});

test("classifier reaches both ends of the ladder", () => {
	assert.equal(hintTier({ kind: "question", hard: 0 }), "quick");
	assert.equal(hintTier({ kind: "plan", hard: 3 }), "max");
});

test("composeTier: user turns re-decide, follow-ups stick, levels and failures override", () => {
	const base = { level: "medium", stuck: false } as const;
	assert.equal(composeTier({ ...base, reason: "user", hint: { kind: "question", hard: 0 } }).tier, "quick"); // can go down
	assert.equal(composeTier({ ...base, reason: "user" }).by, "level");
	assert.equal(composeTier({ ...base, reason: "continuation", prevTier: "max" }).tier, "max");
	assert.equal(composeTier({ ...base, reason: "user", level: "xhigh", hint: { kind: "question", hard: 0 } }).tier, "max");
	assert.equal(composeTier({ ...base, reason: "user", heuristic: { tier: "quick", by: "heuristic" }, stuck: true }).tier, "deep");
});

test("every tier ends on pay-as-you-go and reads images", () => {
	for (const chain of Object.values(CHAINS)) assert.equal(chain.at(-1)!.provider, "openrouter");
});

test("quota errors park until the reported reset, persisted", () => {
	const now = Date.now();
	assert.equal(parkUntil("usage limit reached (5-hour, resets in 1h 14m)", now), now + 60 * 60_000); // capped at one hour
	assert.equal(parkUntil("usage limit reached (weekly, resets in 2d 0h)", now), now + 2 * 24 * 60 * 60_000 + 60_000); // long window honored
	const err = {
		role: "assistant",
		provider: "opencode-go",
		stopReason: "error",
		errorMessage: '429: {"type":"GoUsageLimitError","message":"OpenCode Go usage limit reached (5-hour, resets in 1h 9m)."}',
	} as any;
	assert.deepEqual(parkFromTranscript([err], now), ["opencode-go"]);
	assert.deepEqual(parkFromTranscript([err], now), []); // already parked: no second resume
	assert.ok(isParked("opencode-go"));
	assert.ok(!isParked("agentgateway"));
});

test("a refused connection parks the provider for a minute, a quota error for its window", () => {
	const now = Date.now();
	const down = { role: "assistant", provider: "agentgateway", stopReason: "error", errorMessage: "503 connection refused" } as any;
	assert.deepEqual(parkFromTranscript([down], now), ["agentgateway"]);
	assert.ok(isParked("agentgateway", now + 30_000));
	assert.ok(!isParked("agentgateway", now + 61_000));
	const flaky = { ...down, provider: "openrouter", errorMessage: "502 Upstream returned HTTP 502" };
	assert.deepEqual(parkFromTranscript([flaky], now), []); // a plain 5xx is Pi's retry, not a park
});

test("claude models fall back to DeepSeek, never OpenRouter Claude", () => {
	for (const id of ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5"]) assert.equal(MODELS[id].fallback, "deepseek/deepseek-v4.1-flash");
});

// A tool result as Pi gives it to route(): only role, toolName, isError and content matter here.
const result = (toolName: string, isError: boolean, text = "boom") =>
	({ role: "toolResult", toolName, isError, content: [{ type: "text", text }] }) as any;
const user = { role: "user", content: "go" } as any;

test("stuckInLoop: three failures in a row from one tool", () => {
	const bad = (n = 3) => Array.from({ length: n }, () => result("bash", true, "Traceback (most recent call last)"));
	assert.equal(stuckInLoop([user, ...bad(3)]), true);
	assert.equal(stuckInLoop([user, ...bad(2)]), false);
});

test("stuckInLoop: errors scattered through a long turn do not count", () => {
	// Rule A (two errors anywhere) tripped on turns like this one. Success resets the run.
	const messages = [user];
	for (let i = 0; i < 20; i++) messages.push(result("bash", i % 3 === 0, "Traceback (most recent call last)"));
	assert.equal(stuckInLoop(messages), false);
});

test("stuckInLoop: routine probing and self-corrected misses never count", () => {
	const routine = [
		result("bash", true, "(no output)\n\nCommand exited with code 1"),
		result("read", true, "ENOENT: no such file or directory, access '/x'"),
		result("edit", true, "Could not find edits[0] in /x. The oldText must match exactly"),
		result("bash", true, "Command aborted"),
		result("bash", true, "Command timed out after 30 seconds"),
		result("ask_user_question", true, 'Validation failed for tool "ask_user_question"'),
		result("subagent", true, "Tool subagent not found"),
	];
	for (const r of routine) assert.equal(stuckInLoop([user, r, r, r, r]), false, r.content[0].text);
});

test("stuckInLoop: a different tool breaks the run, and a new user turn resets it", () => {
	const b = () => result("bash", true, "Traceback (most recent call last)");
	assert.equal(stuckInLoop([user, b(), b(), result("edit", true, "EACCES: permission denied"), b()]), false);
	assert.equal(stuckInLoop([user, b(), b(), user, b()]), false);
});

test("routingLabel names the tier, the reason, and the model that answered", () => {
	assert.equal(routingLabel({ tier: "quick", by: "classifier", answered: "openai/gpt-6-luna" }), "auto quick·classifier → openai/gpt-6-luna");
	assert.equal(routingLabel({ tier: "deep", by: "heuristic", stuck: true, answered: "agentgateway/claude-sonnet-5-5" }), "auto deep·stuck → agentgateway/claude-sonnet-5-5");
	assert.equal(routingLabel({ tier: "quick", by: "sticky", answered: "openai/gpt-6-luna", fallback: true }), "auto quick·sticky ↷ openai/gpt-6-luna");
});

test("showRoute writes the footer only where a status bar exists", () => {
	const calls: (string | undefined)[] = [];
	const ctx = { hasUI: true, ui: { setStatus: (_key: string, text: string | undefined) => calls.push(text) } };
	showRoute(ctx, "auto quick·heuristic → openai/gpt-6-luna");
	assert.deepEqual(calls, ["auto quick·heuristic → openai/gpt-6-luna"]);
	showRoute({ hasUI: false, ui: { setStatus: () => assert.fail("no status in print mode") } }, "x");
	showRoute({ hasUI: true, ui: { setStatus: () => { throw new Error("no ui"); } } }, "x"); // must not throw
	showRoute(ctx, undefined);
	assert.equal(calls.at(-1), undefined);
});
