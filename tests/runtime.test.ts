import { describe, expect, test } from "bun:test";
import * as path from "node:path";
import { DEFAULT_CONFIG, forcedMessage, mergeConfig } from "../extensions/reasoning-intervention/core.ts";
import {
	registerReasoningIntervention,
	resolveAgentDir,
	resolveConfigPath,
	resolveReasoningControlUrl,
} from "../extensions/reasoning-intervention/index.ts";
import { loopText } from "./fixtures.ts";

function harness() {
	const handlers = new Map<string, Function[]>();
	const sent: Array<{ text: string; options: unknown }> = [];
	const customMessages: Array<{ message: any; options: any }> = [];
	const entries: Array<{ type: string; data: any }> = [];
	const commands = new Map<string, any>();
	const notices: string[] = [];
	const controlRequests: Array<{ url: string; init: RequestInit; body: any }> = [];
	let controlReply = { status: 200, body: { success: true } };
	const fetchControl = async (url: string | URL | Request, init: RequestInit = {}) => {
		controlRequests.push({
			url: String(url),
			init,
			body: typeof init.body === "string" ? JSON.parse(init.body) : null,
		});
		return new Response(JSON.stringify(controlReply.body), {
			status: controlReply.status,
			headers: { "content-type": "application/json" },
		});
	};
	const pi: any = {
		on(name: string, fn: Function) { handlers.set(name, [...(handlers.get(name) ?? []), fn]); },
		registerCommand(name: string, value: any) { commands.set(name, value); },
		appendEntry(type: string, data: any) { entries.push({ type, data }); },
		sendMessage(message: any, options: any) { customMessages.push({ message, options }); },
		sendUserMessage(text: string, options: unknown) { sent.push({ text, options }); },
	};
	const ctx: any = {
		cwd: "/private/workspace/that-must-not-be-recorded",
		model: {
			id: "provider/model-variant",
			provider: "llamaswap",
			api: "openai-completions",
			baseUrl: "http://local-router:9292/v1",
		},
		aborts: 0,
		abort() { this.aborts++; },
		ui: { notify(message: string) { notices.push(message); } },
	};
	const emit = async (name: string, event: any, context = ctx) => {
		let result: unknown;
		for (const fn of handlers.get(name) ?? []) result = (await fn(event, context)) ?? result;
		return result;
	};
	return {
		pi,
		ctx,
		emit,
		sent,
		customMessages,
		entries,
		commands,
		notices,
		controlRequests,
		fetchControl,
		setControlReply(value: typeof controlReply) { controlReply = value; },
	};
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
	message: {
		role: "assistant",
		api: "openai-completions",
		responseId: "chatcmpl-live-1",
		content: [{ type: "thinking", thinking: loopText, thinkingSignature: "reasoning_content" }],
	},
	assistantMessageEvent: { type: "thinking_delta" },
};

async function armRequest(h: ReturnType<typeof harness>, responseId = "chatcmpl-live-1") {
	const payload = {
		model: h.ctx.model.id,
		messages: [{ role: "user", content: "test" }],
		stream: true,
	};
	const armed = await h.emit("before_provider_request", { payload });
	await h.emit("before_provider_headers", { headers: { Authorization: "Bearer local-test" } });
	return {
		payload: armed ?? payload,
		event: {
			...thinkingEvent,
			message: { ...thinkingEvent.message, responseId },
		},
	};
}

describe("runtime boundary", () => {
	test("ends reasoning inside the live llama.cpp request and preserves continuation", async () => {
		const h = harness();
		registerReasoningIntervention(h.pi, injectConfig, { fetch: h.fetchControl as typeof fetch });
		await h.emit("agent_start", {});
		const armed = await armRequest(h);
		expect(armed.payload.reasoning_control).toBe(true);
		expect(armed.payload.reasoning_budget_tokens).toBe(8192);
		expect(armed.payload.reasoning_budget_message).toBe(forcedMessage(DEFAULT_CONFIG.genericVariants[0]));
		await h.emit("message_update", armed.event);
		expect(h.ctx.aborts).toBe(0);
		expect(h.sent).toHaveLength(0);
		expect(h.customMessages).toHaveLength(0);
		expect(h.controlRequests).toHaveLength(1);
		expect(h.controlRequests[0].url).toBe(
			"http://local-router:9292/upstream/provider%2Fmodel-variant/v1/chat/completions/control",
		);
		expect(h.controlRequests[0].body).toEqual({
			id: "chatcmpl-live-1",
			action: "reasoning_end",
			model: "provider/model-variant",
		});
		expect((h.controlRequests[0].init.headers as Record<string, string>).authorization).toBe("Bearer local-test");
		expect(await h.emit("message_end", armed.event)).toBeUndefined();
		const serialized = JSON.stringify(h.entries);
		expect(serialized).not.toContain(loopText);
		expect(serialized).not.toContain(h.ctx.cwd);
		expect(h.entries[0].data.disposition).toBe("injected");
	});

	test("tool and answer boundaries suppress injection", async () => {
		const tool = harness();
		registerReasoningIntervention(tool.pi, injectConfig, { fetch: tool.fetchControl as typeof fetch });
		await tool.emit("agent_start", {});
		const toolRequest = await armRequest(tool);
		await tool.emit("tool_execution_start", {});
		await tool.emit("message_update", toolRequest.event);
		expect(tool.sent).toHaveLength(0);
		expect(tool.controlRequests).toHaveLength(0);
		expect(tool.entries[0].data.disposition).toBe("suppressed-boundary");

		const answer = harness();
		registerReasoningIntervention(answer.pi, injectConfig, { fetch: answer.fetchControl as typeof fetch });
		await answer.emit("agent_start", {});
		const answerRequest = await armRequest(answer);
		await answer.emit("message_update", { ...answerRequest.event, assistantMessageEvent: { type: "text_start" } });
		expect(answer.sent).toHaveLength(0);
		expect(answer.controlRequests).toHaveLength(0);
	});

	test("an unsupported provider route fails closed without aborting", async () => {
		const h = harness();
		registerReasoningIntervention(h.pi, injectConfig, { fetch: h.fetchControl as typeof fetch });
		const unsupported = { ...h.ctx, model: { ...h.ctx.model, provider: "other-openai" } };
		await h.emit("agent_start", {}, unsupported);
		const unchanged = await h.emit("before_provider_request", { payload: { model: h.ctx.model.id, stream: true } }, unsupported);
		expect(unchanged).toBeUndefined();
		await h.emit("message_update", thinkingEvent, unsupported);
		expect(h.sent).toHaveLength(0);
		expect(h.ctx.aborts).toBe(0);
		expect(h.controlRequests).toHaveLength(0);
		expect(h.entries[0].data.disposition).toBe("suppressed-capability");
	});

	test("each provider request rearms detection without a per-user-message limit", async () => {
		const h = harness();
		// The early-stop backoff has its own test; this one is about rearming.
		const unlimited = mergeConfig({
			...injectConfig,
			intervention: { ...injectConfig.intervention, suppressAfterEarlyStops: 0 },
		});
		registerReasoningIntervention(h.pi, unlimited, { fetch: h.fetchControl as typeof fetch });
		await h.emit("agent_start", {});
		for (let i = 0; i < 4; i++) {
			const request = await armRequest(h, `chatcmpl-live-${i}`);
			await h.emit("message_update", request.event);
			expect(await h.emit("message_end", request.event)).toBeUndefined();
		}
		expect(h.ctx.aborts).toBe(0);
		expect(h.controlRequests).toHaveLength(4);
		expect(h.sent).toHaveLength(0);
		expect(h.entries.map((entry) => entry.data.disposition).filter((value) => value === "injected")).toEqual([
			"injected",
			"injected",
			"injected",
			"injected",
		]);
	});

	test("signed reasoning APIs fail closed instead of losing the synthetic thought", async () => {
		const h = harness();
		registerReasoningIntervention(h.pi, injectConfig, { fetch: h.fetchControl as typeof fetch });
		const signedContext = { ...h.ctx, model: { ...h.ctx.model, api: "openai-responses" } };
		const signedEvent = {
			...thinkingEvent,
			message: {
				...thinkingEvent.message,
				api: "openai-responses",
				content: [{ type: "thinking", thinking: loopText, thinkingSignature: '{"type":"reasoning"}' }],
			},
		};
		await h.emit("agent_start", {}, signedContext);
		await h.emit("before_provider_request", { payload: { model: h.ctx.model.id, stream: true } }, signedContext);
		await h.emit("message_update", signedEvent, signedContext);
		expect(h.ctx.aborts).toBe(0);
		expect(h.entries[0].data.disposition).toBe("suppressed-capability");
		expect(await h.emit("message_end", signedEvent, signedContext)).toBeUndefined();
	});

	test("a rejected control call never aborts or starts a replacement completion", async () => {
		const h = harness();
		h.setControlReply({ status: 200, body: { success: false, message: "no active completion for this id" } });
		registerReasoningIntervention(h.pi, injectConfig, { fetch: h.fetchControl as typeof fetch });
		await h.emit("agent_start", {});
		const request = await armRequest(h);
		await h.emit("message_update", request.event);
		expect(h.ctx.aborts).toBe(0);
		expect(h.sent).toHaveLength(0);
		expect(h.customMessages).toHaveLength(0);
		expect(h.entries[0].data.disposition).toBe("control-rejected");
	});

	test("each request arms a different phrasing and the control call carries the classified one", async () => {
		const h = harness();
		const classified = mergeConfig({ ...injectConfig, arm: "classified-template" });
		registerReasoningIntervention(h.pi, classified, { fetch: h.fetchControl as typeof fetch });
		await h.emit("session_start", {});
		const armedMessages: string[] = [];
		for (let i = 0; i < 3; i++) {
			const request = await armRequest(h, `chatcmpl-live-${i}`);
			armedMessages.push(request.payload.reasoning_budget_message);
			await h.emit("message_update", request.event);
			await h.emit("message_end", request.event);
		}
		// Rotation walks the pool rather than repeating one sentence.
		expect(new Set(armedMessages).size).toBe(3);
		for (const [index, message] of armedMessages.entries()) {
			expect(message).toBe(forcedMessage(DEFAULT_CONFIG.genericVariants[index]));
		}
		// The class is only known mid-stream, so it travels on the control call.
		expect(h.controlRequests[0].body.message).toBe(
			forcedMessage(DEFAULT_CONFIG.templates.ACTION_REPROPOSED_NOT_EXECUTED),
		);
	});

	test("a server that rejects the control message field still gets the intervention", async () => {
		const h = harness();
		const classified = mergeConfig({ ...injectConfig, arm: "classified-template" });
		let firstCall = true;
		const pickyFetch = async (url: string | URL | Request, init: RequestInit = {}) => {
			const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
			h.controlRequests.push({ url: String(url), init, body });
			if (firstCall && body?.message) {
				firstCall = false;
				return new Response(JSON.stringify({ error: "unexpected field" }), { status: 400 });
			}
			return new Response(JSON.stringify({ success: true }), { status: 200 });
		};
		registerReasoningIntervention(h.pi, classified, { fetch: pickyFetch as typeof fetch });
		await h.emit("session_start", {});
		const request = await armRequest(h);
		await h.emit("message_update", request.event);
		expect(h.controlRequests).toHaveLength(2);
		expect(h.controlRequests[0].body.message).toBeDefined();
		expect(h.controlRequests[1].body.message).toBeUndefined();
		expect(h.entries[0].data.disposition).toBe("injected");
	});

	test("repeated empty turns after an injection suppress further injection", async () => {
		const h = harness();
		const backoff = mergeConfig({
			...injectConfig,
			intervention: { ...injectConfig.intervention, suppressAfterEarlyStops: 2 },
		});
		registerReasoningIntervention(h.pi, backoff, { fetch: h.fetchControl as typeof fetch });
		await h.emit("session_start", {});
		for (let i = 0; i < 4; i++) {
			const request = await armRequest(h, `chatcmpl-live-${i}`);
			await h.emit("message_update", request.event);
			await h.emit("message_end", request.event);
		}
		// Two injections produced empty, tool-less turns; the rest back off.
		expect(h.controlRequests).toHaveLength(2);
		const dispositions = h.entries.map((entry) => entry.data.disposition);
		expect(dispositions.filter((value) => value === "post-injection-early-stop")).toHaveLength(2);
		expect(dispositions.filter((value) => value === "suppressed-early-stop")).toHaveLength(2);
		const earlyStop = h.entries.find((entry) => entry.data.disposition === "post-injection-early-stop")!;
		expect(earlyStop.data.answerCharacters).toBe(0);
		expect(JSON.stringify(h.entries)).not.toContain(loopText);
	});

	test("a healthy turn after an injection clears the early-stop streak", async () => {
		const h = harness();
		const backoff = mergeConfig({
			...injectConfig,
			intervention: { ...injectConfig.intervention, suppressAfterEarlyStops: 2 },
		});
		registerReasoningIntervention(h.pi, backoff, { fetch: h.fetchControl as typeof fetch });
		await h.emit("session_start", {});
		for (let i = 0; i < 4; i++) {
			const request = await armRequest(h, `chatcmpl-live-${i}`);
			await h.emit("message_update", request.event);
			// Every turn ends in a real tool call, so none is an early stop.
			await h.emit("message_end", {
				...request.event,
				message: {
					...request.event.message,
					content: [...request.event.message.content, { type: "tool_use", id: "call-1" }],
				},
			});
		}
		expect(h.controlRequests).toHaveLength(4);
		expect(h.entries.map((entry) => entry.data.disposition)).not.toContain("suppressed-early-stop");
	});

	test("diagnose reports observed compatibility without exposing content", async () => {
		const h = harness();
		registerReasoningIntervention(h.pi, injectConfig, { fetch: h.fetchControl as typeof fetch });
		await h.emit("agent_start", {});
		await armRequest(h);
		await h.emit("message_update", { message: { role: "assistant", content: [{ type: "thinking", thinking: "brief thought" }] }, assistantMessageEvent: { type: "thinking_delta" } });
		await h.commands.get("reasoning-intervention").handler("diagnose", h.ctx);
		const report = h.notices.at(-1)!;
		expect(report).toContain("thinking formats: block.thinking");
		expect(report).toContain("intervention behavior: live reasoning_end (same provider request and KV cache)");
		expect(report).toContain("llama.cpp control route: available");
		expect(report).toContain("current request armed: yes");
		expect(report).toContain("disk telemetry: disabled");
		expect(report).not.toContain("brief thought");
		expect(report).not.toContain(h.ctx.cwd);
	});
});

describe("portable paths", () => {
	test("respects the Pi agent directory and explicit config override", () => {
		expect(resolveAgentDir({ PI_CODING_AGENT_DIR: "/portable/agent" }, "/unused")).toBe("/portable/agent");
		expect(resolveConfigPath({ PI_CODING_AGENT_DIR: "/portable/agent" }, "/unused")).toBe(path.join("/portable/agent", "reasoning-intervention", "config.json"));
		expect(resolveConfigPath({ PI_REASONING_INTERVENTION_CONFIG: "/explicit/config.json" }, "/unused")).toBe("/explicit/config.json");
	});

	test("builds direct and llama-swap control routes only for supported providers", () => {
		expect(resolveReasoningControlUrl({
			id: "qwen/local",
			provider: "llamaswap",
			api: "openai-completions",
			baseUrl: "http://router:9292/v1",
		})).toBe("http://router:9292/upstream/qwen%2Flocal/v1/chat/completions/control");
		expect(resolveReasoningControlUrl({
			id: "local",
			provider: "llama.cpp",
			api: "openai-completions",
			baseUrl: "http://server:8080/v1",
		})).toBe("http://server:8080/v1/chat/completions/control");
		expect(resolveReasoningControlUrl({
			id: "remote",
			provider: "openai",
			api: "openai-completions",
			baseUrl: "https://api.example/v1",
		})).toBeNull();
	});
});
