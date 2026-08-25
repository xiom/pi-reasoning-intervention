import { describe, expect, test } from "bun:test";
import { DEFAULT_CONFIG, mergeConfig } from "../extensions/reasoning-intervention/core.ts";
import { registerReasoningIntervention, resolveAgentDir, resolveConfigPath } from "../extensions/reasoning-intervention/index.ts";
import { loopText } from "./fixtures.ts";

function harness() {
	const handlers = new Map<string, Function[]>();
	const sent: Array<{ text: string; options: unknown }> = [];
	const entries: Array<{ type: string; data: any }> = [];
	const commands = new Map<string, any>();
	const notices: string[] = [];
	const pi: any = {
		on(name: string, fn: Function) { handlers.set(name, [...(handlers.get(name) ?? []), fn]); },
		registerCommand(name: string, value: any) { commands.set(name, value); },
		appendEntry(type: string, data: any) { entries.push({ type, data }); },
		sendUserMessage(text: string, options: unknown) { sent.push({ text, options }); },
	};
	const ctx: any = {
		cwd: "/private/workspace/that-must-not-be-recorded",
		model: { id: "provider/model-variant" },
		aborts: 0,
		abort() { this.aborts++; },
		ui: { notify(message: string) { notices.push(message); } },
	};
	const emit = async (name: string, event: any, context = ctx) => {
		for (const fn of handlers.get(name) ?? []) await fn(event, context);
	};
	return { pi, ctx, emit, sent, entries, commands, notices };
}

const injectConfig = mergeConfig({
	mode: "inject",
	analysis: { checkEveryChars: 100, maxCharacters: 160000, maxUnits: 64 },
	gate: {
		unitTokens: 20,
		minUnits: 14,
		tailUnits: 10,
		theiler: 1,
		recurrenceSimilarity: 0.45,
		tailNoveltyMax: 0.55,
		noveltyDropMin: 0.10,
		reusedStateShareMin: 0.70,
		minDeliberationUnits: 2,
		minInformationUnits: 1,
		minActionUnits: 2,
		minCompletionUnits: 2,
		minPerspectiveUnits: 2
	},
	telemetry: { sessionEntries: true, jsonl: false }
});

const thinkingEvent = {
	message: { role: "assistant", content: [{ type: "thinking", thinking: loopText }] },
	assistantMessageEvent: { type: "thinking_delta" },
};

describe("runtime boundary", () => {
	test("injects only one final template and never records private content", async () => {
		const h = harness();
		registerReasoningIntervention(h.pi, injectConfig);
		await h.emit("agent_start", {});
		await h.emit("message_update", thinkingEvent);
		await h.emit("message_update", thinkingEvent);
		expect(h.ctx.aborts).toBe(1);
		expect(h.sent).toEqual([{ text: DEFAULT_CONFIG.templates.ACTION_REPROPOSED_NOT_EXECUTED, options: { deliverAs: "followUp" } }]);
		const serialized = JSON.stringify(h.entries);
		expect(serialized).not.toContain(loopText);
		expect(serialized).not.toContain(h.ctx.cwd);
		expect(h.entries[0].data.disposition).toBe("injected");
	});

	test("tool and answer boundaries suppress injection", async () => {
		const tool = harness();
		registerReasoningIntervention(tool.pi, injectConfig);
		await tool.emit("agent_start", {});
		await tool.emit("tool_execution_start", {});
		await tool.emit("message_update", thinkingEvent);
		expect(tool.sent).toHaveLength(0);
		expect(tool.entries[0].data.disposition).toBe("suppressed-boundary");

		const answer = harness();
		registerReasoningIntervention(answer.pi, injectConfig);
		await answer.emit("agent_start", {});
		await answer.emit("message_update", { ...thinkingEvent, assistantMessageEvent: { type: "text_start" } });
		expect(answer.sent).toHaveLength(0);
	});

	test("missing abort support suppresses a mid-stream intervention", async () => {
		const h = harness();
		registerReasoningIntervention(h.pi, injectConfig);
		const noAbort = { ...h.ctx, abort: undefined };
		await h.emit("agent_start", {}, noAbort);
		await h.emit("message_update", thinkingEvent, noAbort);
		expect(h.sent).toHaveLength(0);
		expect(h.entries[0].data.disposition).toBe("suppressed-capability");
	});

	test("diagnose reports observed compatibility without exposing content", async () => {
		const h = harness();
		registerReasoningIntervention(h.pi, injectConfig);
		await h.emit("agent_start", {});
		await h.emit("message_update", { message: { role: "assistant", content: [{ type: "thinking", thinking: "brief thought" }] }, assistantMessageEvent: { type: "thinking_delta" } });
		await h.commands.get("reasoning-intervention").handler("diagnose", h.ctx);
		const report = h.notices.at(-1)!;
		expect(report).toContain("thinking formats: block.thinking");
		expect(report).toContain("disk telemetry: disabled");
		expect(report).not.toContain("brief thought");
		expect(report).not.toContain(h.ctx.cwd);
	});
});

describe("portable paths", () => {
	test("respects the Pi agent directory and explicit config override", () => {
		expect(resolveAgentDir({ PI_CODING_AGENT_DIR: "/portable/agent" }, "/unused")).toBe("/portable/agent");
		expect(resolveConfigPath({ PI_CODING_AGENT_DIR: "/portable/agent" }, "/unused")).toBe("/portable/agent/reasoning-intervention/config.json");
		expect(resolveConfigPath({ PI_REASONING_INTERVENTION_CONFIG: "/explicit/config.json" }, "/unused")).toBe("/explicit/config.json");
	});
});
