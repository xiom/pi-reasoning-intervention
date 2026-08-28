import { describe, expect, test } from "bun:test";
import {
	DEFAULT_CONFIG,
	analyzeReasoning,
	inspectAssistantMessage,
	mergeConfig,
	modelEnabled,
	normalizeConfig,
	segmentUnits,
	selectProfile,
} from "../extensions/reasoning-intervention/core.ts";
import { loopText, loopUnits, testConfig as config, uniquePrefix as prefix } from "./fixtures.ts";

describe("portable semantic gate", () => {
	test("detects low-novelty action reproposal without a model allowlist", () => {
		const hit = analyzeReasoning(loopText, config, -1, "any-provider/any-model");
		expect(hit?.primary).toBe("ACTION_REPROPOSED_NOT_EXECUTED");
		expect(hit?.modifiers).toContain("EVIDENCE_STARVED_DELIBERATION");
		expect(hit?.intervention.trim().startsWith("I am revisiting the same reasoning without progress.")).toBe(true);
		expect(modelEnabled("any-provider/any-model", DEFAULT_CONFIG)).toBe(true);
	});

	test("a tool observation beyond the tail frontier closes the gate", () => {
		const hit = analyzeReasoning(loopText, config);
		expect(hit).not.toBeNull();
		expect(analyzeReasoning(loopText, config, hit!.metrics.tailStartCharacter)).toBeNull();
	});

	test("analysis units are bounded while absolute token positions are retained", () => {
		const long = [...prefix(80), ...loopUnits].join(" ");
		const bounded = mergeConfig({ ...config, analysis: { checkEveryChars: 100, maxCharacters: 160000, maxUnits: 32 } });
		const hit = analyzeReasoning(long, bounded);
		expect(hit?.metrics.unitsSeen).toBeGreaterThan(32);
		expect(hit?.metrics.unitsAnalyzed).toBe(32);
		expect(hit?.metrics.windowStartToken).toBeGreaterThan(0);
		expect(segmentUnits(long, 20, 32)).toHaveLength(32);
	});

	test("input scanning is bounded for very long traces", () => {
		const longPrefix = "discarded unique material ".repeat(10000);
		const bounded = mergeConfig({
			...config,
			analysis: { checkEveryChars: 100, maxCharacters: 10000, maxUnits: 64 },
			gate: {
				...config.gate,
				minUnits: 6,
				tailUnits: 2,
				recurrenceSimilarity: 0,
				tailNoveltyMax: 1,
				noveltyDropMin: -1,
				reusedStateShareMin: 0,
				minDeliberationUnits: 0,
				minInformationUnits: 0,
			},
		});
		const hit = analyzeReasoning(longPrefix + loopText, bounded);
		expect(hit?.metrics.windowStartCharacter).toBeGreaterThan(0);
		expect(hit?.metrics.totalTokens).toBeLessThan(3000);
	});

	test("Unicode words participate in fixed lexical units", () => {
		const units = segmentUnits("分析 検証 証拠 再考 ".repeat(20), 8);
		expect(units.length).toBeGreaterThan(1);
		expect(units[0].tokens).toContain("分析");
	});
});

describe("configuration", () => {
	test("profiles match provider-qualified or bare model IDs", () => {
		const profiled = mergeConfig({ profiles: [{ name: "compact", match: ["model-small*"], gate: { minUnits: 9 } }] });
		expect(selectProfile("provider/model-small-v2", profiled)).toEqual(expect.objectContaining({ name: "compact" }));
		expect(selectProfile("provider/other", profiled).name).toBe("default");
	});

	test("invalid numeric configuration is safe and produces warnings", () => {
		const result = normalizeConfig({ analysis: { maxUnits: -10 }, gate: { recurrenceSimilarity: 8 } });
		expect(result.config.analysis.maxUnits).toBe(16);
		expect(result.config.gate.recurrenceSimilarity).toBe(1);
		expect(result.warnings.length).toBeGreaterThanOrEqual(2);
	});
});

describe("provider-shape compatibility", () => {
	test("reads normalized and alternate reasoning blocks without treating them as answers", () => {
		const inspected = inspectAssistantMessage({
			role: "assistant",
			content: [
				{ type: "thinking", thinking: "first" },
				{ type: "reasoning", text: "second" },
				{ reasoning_content: "third" },
				{ type: "text", text: "answer" },
			]
		});
		expect(inspected.thinking).toBe("first\nsecond\nthird");
		expect(inspected.answer).toBe("answer");
		expect(inspected.thinkingFormats).toEqual(["block.thinking", "reasoning.text", "block.reasoning_content"]);
	});

	test("ordinary text alone is never interpreted as hidden reasoning", () => {
		const inspected = inspectAssistantMessage({ role: "assistant", content: [{ type: "text", text: loopText }] });
		expect(inspected.thinking).toBe("");
		expect(inspected.answer).toBe(loopText);
	});
});
