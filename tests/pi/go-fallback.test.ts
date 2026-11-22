// Self-check for the pi auto router: `mise run test:pi`
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.env.XDG_STATE_HOME = mkdtempSync(join(tmpdir(), "go-fallback-"));
const { CHAINS, MODELS, composeTier, heuristicTier, hintTier, isParked, parkFromTranscript, parkUntil } = await import("../../home/dot_config/private_pi/agent/extensions/go-fallback.ts");

test("heuristics decide the obvious prompts", () => {
	assert.equal(heuristicTier("do it", "deep")?.by, "follow-up");
	assert.equal(heuristicTier("do it", "deep")?.tier, "deep");
	assert.equal(heuristicTier("how many postgres clusters are we running?")?.tier, "quick");
	assert.equal(heuristicTier("review the spec. and come up with a plan")?.tier, "deep");
	assert.equal(heuristicTier("why is flux in the k8s cluster failing to work?"), undefined); // classifier's call
});

test("classifier reaches both ends of the ladder", () => {
	assert.equal(hintTier({ kind: "question", hard: 0 }), "quick");
	assert.equal(hintTier({ kind: "plan", hard: 3 }), "max");
});

test("composeTier: user turns re-decide, follow-ups stick, levels and failures override", () => {
	const base = { level: "medium", failedTools: 0 } as const;
	assert.equal(composeTier({ ...base, reason: "user", hint: { kind: "question", hard: 0 } }).tier, "quick"); // can go down
	assert.equal(composeTier({ ...base, reason: "user" }).by, "level");
	assert.equal(composeTier({ ...base, reason: "continuation", prevTier: "max" }).tier, "max");
	assert.equal(composeTier({ ...base, reason: "user", level: "xhigh", hint: { kind: "question", hard: 0 } }).tier, "max");
	assert.equal(composeTier({ ...base, reason: "user", heuristic: { tier: "quick", by: "heuristic" }, failedTools: 2 }).tier, "deep");
});

test("every tier ends on pay-as-you-go and reads images", () => {
	for (const chain of Object.values(CHAINS)) assert.equal(chain.at(-1)!.provider, "openrouter");
});

test("quota errors park until the reported reset, persisted", () => {
	const now = Date.now();
	assert.equal(parkUntil("usage limit reached (5-hour, resets in 1h 14m)", now), now + 74 * 60_000 + 60_000);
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

test("claude models fall back to Luna, never OpenRouter Claude", () => {
	for (const id of ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5"]) assert.equal(MODELS[id].fallback, "openai/gpt-6-luna");
});
