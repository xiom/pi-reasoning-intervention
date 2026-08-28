/**
 * A local Pi extension for provider-neutral stall detection and bounded,
 * in-stream reasoning interventions through llama.cpp's live control API.
 *
 * The extension stores no reasoning or workspace text. In inject mode it sends
 * only the active completion ID, model ID, and a reasoning_end action back to
 * the already-selected local llama.cpp server.
 * It intentionally has no runtime import from a particular Pi package namespace.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
	DEFAULT_CONFIG,
	analyzeReasoning,
	inspectAssistantMessage,
	modelEnabled,
	modelId,
	normalizeConfig,
	selectProfile,
	type ExtensionMode,
	type InterventionConfig,
	type MetaDetection,
} from "./core.ts";

export interface PiExtensionApi {
	on(name: string, handler: (event: any, ctx: any) => unknown): void;
	registerCommand(name: string, command: { description?: string; handler: (args: string, ctx: any) => Promise<void> | void }): void;
	appendEntry?(customType: string, data?: unknown): void;
}

export interface ConfigLoadResult {
	config: InterventionConfig;
	warnings: string[];
	path: string;
	loaded: boolean;
}

interface RuntimeDiagnostics {
	assistantUpdates: number;
	updatesWithThinking: number;
	thinkingCharacters: number;
	updatesWithAnswer: number;
	toolResults: number;
	thinkingFormats: Set<string>;
	controlArmed: boolean;
	controlAvailable: boolean;
	lastControlStatus: string;
	lastModelId: string;
	lastApi: string;
	lastDisposition: string;
	lastClass: string;
	lastProfile: string;
	lastError: string;
	logLimitReached: boolean;
}

export interface RuntimeDependencies {
	fetch?: typeof globalThis.fetch;
}

export function resolveAgentDir(env: Record<string, string | undefined> = process.env, home = os.homedir()): string {
	return env.PI_CODING_AGENT_DIR || path.join(home, ".pi", "agent");
}

export function resolveConfigPath(env: Record<string, string | undefined> = process.env, home = os.homedir()): string {
	return env.PI_REASONING_INTERVENTION_CONFIG
		|| path.join(resolveAgentDir(env, home), "reasoning-intervention", "config.json");
}

export function loadConfig(
	env: Record<string, string | undefined> = process.env,
	home = os.homedir(),
): ConfigLoadResult {
	const file = resolveConfigPath(env, home);
	if (!fs.existsSync(file)) return { config: DEFAULT_CONFIG, warnings: [], path: file, loaded: false };
	try {
		const result = normalizeConfig(JSON.parse(fs.readFileSync(file, "utf8")));
		return { ...result, path: file, loaded: true };
	} catch (error) {
		return {
			config: DEFAULT_CONFIG,
			warnings: [`Could not read configuration; using built-in defaults (${errorMessage(error)}).`],
			path: file,
			loaded: false,
		};
	}
}

export function registerReasoningIntervention(
	pi: PiExtensionApi,
	initialConfig?: InterventionConfig,
	dependencies: RuntimeDependencies = {},
): void {
	const fetchImpl = dependencies.fetch ?? globalThis.fetch;
	let loaded = initialConfig
		? { config: normalizeConfig(initialConfig).config, warnings: [] as string[], path: "in-memory", loaded: true }
		: loadConfig();
	let config = loaded.config;
	let modeOverride: ExtensionMode | null = null;
	let completedThinking: string[] = [];
	let currentThinking = "";
	let checkedAtChars = 0;
	let lastObservationCharacter = -1;
	let handledThisRun = false;
	let toolCallStarted = false;
	let answerStarted = false;
	let controlArmed = false;
	let controlUrl: string | null = null;
	let controlModelId = "";
	let completionId = "";
	let controlHeaders: Record<string, string> = {};
	const diagnostics: RuntimeDiagnostics = {
		assistantUpdates: 0,
		updatesWithThinking: 0,
		thinkingCharacters: 0,
		updatesWithAnswer: 0,
		toolResults: 0,
		thinkingFormats: new Set(),
		controlArmed: false,
		controlAvailable: false,
		lastControlStatus: "not armed",
		lastModelId: "unknown",
		lastApi: "unknown",
		lastDisposition: "none",
		lastClass: "none",
		lastProfile: "default",
		lastError: "none",
		logLimitReached: false,
	};

	const effectiveConfig = (): InterventionConfig => modeOverride ? { ...config, mode: modeOverride } : config;
	const resetRequest = () => {
		completedThinking = [];
		currentThinking = "";
		checkedAtChars = 0;
		lastObservationCharacter = -1;
		handledThisRun = false;
		toolCallStarted = false;
		answerStarted = false;
		controlArmed = false;
		controlUrl = null;
		controlModelId = "";
		completionId = "";
		controlHeaders = {};
	};
	const resetRun = resetRequest;
	const allThinking = () => [...completedThinking, currentThinking].filter(Boolean).join("\n");

	const record = (ctx: any, detection: MetaDetection, disposition: string) => {
		const active = effectiveConfig();
		const entry: Record<string, unknown> = {
			schemaVersion: 1,
			ts: new Date().toISOString(),
			mode: active.mode,
			arm: active.arm,
			disposition,
			profile: detection.profile,
			primary: detection.primary,
			modifiers: detection.modifiers,
			metrics: detection.metrics,
		};
		if (active.telemetry.includeModelId) entry.model = modelId(ctx?.model);
		if (active.telemetry.sessionEntries) {
			try { pi.appendEntry?.("reasoning-intervention", entry); }
			catch (error) { diagnostics.lastError = `session telemetry: ${errorMessage(error)}`; }
		}
		if (active.telemetry.jsonl) {
			try {
				const file = resolveDataPath(active.telemetry.logPath);
				fs.mkdirSync(path.dirname(file), { recursive: true });
				const currentBytes = fs.existsSync(file) ? fs.statSync(file).size : 0;
				if (currentBytes < active.telemetry.maxBytes) fs.appendFileSync(file, JSON.stringify(entry) + "\n");
				else diagnostics.logLimitReached = true;
			} catch (error) {
				diagnostics.lastError = `file telemetry: ${errorMessage(error)}`;
			}
		}
		diagnostics.lastDisposition = disposition;
		diagnostics.lastClass = detection.primary;
		diagnostics.lastProfile = detection.profile;
	};

	const consider = async (ctx: any, atBoundary = false) => {
		const active = effectiveConfig();
		diagnostics.lastModelId = modelId(ctx?.model);
		diagnostics.lastApi = String(ctx?.model?.api ?? diagnostics.lastApi);
		diagnostics.lastProfile = selectProfile(ctx?.model, active).name;
		diagnostics.controlArmed = controlArmed;
		diagnostics.controlAvailable = controlUrl !== null;
		if (handledThisRun || !modelEnabled(ctx?.model, active)) return;
		const text = allThinking();
		if (!atBoundary && text.length - checkedAtChars < active.analysis.checkEveryChars) return;
		checkedAtChars = text.length;
		const detection = analyzeReasoning(text, active, lastObservationCharacter, ctx?.model);
		if (!detection) return;

		const runtimeCensored = detection.primary === "RUNTIME_CENSORED" || detection.modifiers.includes("RUNTIME_CENSORED");
		const unsafeBoundary = atBoundary || toolCallStarted || answerStarted;
		if (active.mode === "observe") {
			handledThisRun = true;
			record(ctx, detection, "observed");
			if (active.intervention.notify) ctx?.ui?.notify?.(`Reasoning stall: ${detection.primary}`, "warning");
			return;
		}
		const cannotControl = !controlArmed || !controlUrl || typeof fetchImpl !== "function";
		if (active.mode !== "inject" || unsafeBoundary || cannotControl || (runtimeCensored && !active.intervention.injectRuntimeCensored)) {
			handledThisRun = true;
			const disposition = unsafeBoundary ? "suppressed-boundary"
				: cannotControl ? "suppressed-capability" : "suppressed-policy";
			record(ctx, detection, disposition);
			return;
		}
		if (!completionId) {
			// Pi normally exposes the OpenAI completion ID on the first stream
			// chunk. If a provider delays it, keep the gate eligible for the next
			// update instead of aborting or fabricating a replacement message.
			checkedAtChars = Math.max(0, text.length - active.analysis.checkEveryChars);
			diagnostics.lastControlStatus = "waiting for completion id";
			if (atBoundary) {
				handledThisRun = true;
				record(ctx, detection, "suppressed-capability");
			}
			return;
		}

		handledThisRun = true;
		try {
			const response = await postReasoningEnd(
				fetchImpl,
				controlUrl,
				completionId,
				controlModelId,
				controlHeaders,
			);
			if (!response.success) {
				diagnostics.lastControlStatus = response.message || `rejected (HTTP ${response.status})`;
				diagnostics.lastError = `reasoning control: ${diagnostics.lastControlStatus}`;
				record(ctx, detection, "control-rejected");
				return;
			}
			diagnostics.lastControlStatus = "reasoning_end accepted";
			diagnostics.lastError = "none";
			record(ctx, detection, "injected");
			if (active.intervention.notify) ctx?.ui?.notify?.(`Ending stalled reasoning: ${detection.primary}`, "warning");
		} catch (error) {
			diagnostics.lastControlStatus = "request failed";
			diagnostics.lastError = `reasoning control: ${errorMessage(error)}`;
			record(ctx, detection, "control-failed");
		}
	};

	pi.on("session_start", () => {
		if (!initialConfig) {
			loaded = loadConfig();
			config = loaded.config;
		}
		modeOverride = null;
		resetRun();
	});
	pi.on("agent_start", () => resetRun());
	pi.on("tool_execution_start", () => { toolCallStarted = true; });
	pi.on("tool_call", () => { toolCallStarted = true; });

	pi.on("before_provider_request", (event: any, ctx: any) => {
		resetRequest();
		const active = effectiveConfig();
		const payload = objectRecord(event?.payload);
		diagnostics.lastModelId = modelId(ctx?.model);
		diagnostics.lastApi = String(ctx?.model?.api ?? "unknown");
		diagnostics.lastProfile = selectProfile(ctx?.model, active).name;
		controlUrl = resolveReasoningControlUrl(ctx?.model);
		diagnostics.controlAvailable = controlUrl !== null;
		if (
			active.mode !== "inject"
			|| !modelEnabled(ctx?.model, active)
			|| !controlUrl
			|| !payload
		) {
			diagnostics.controlArmed = false;
			diagnostics.lastControlStatus = controlUrl ? "not armed in current mode" : "unsupported provider route";
			return;
		}

		controlArmed = true;
		controlModelId = typeof payload.model === "string" ? payload.model : modelId(ctx?.model);
		diagnostics.controlArmed = true;
		diagnostics.lastControlStatus = "armed";
		return {
			...payload,
			reasoning_control: true,
			// The server-wide budget has its own fallback message. Keep that
			// automatic trigger out of reach so this request can only be ended by
			// the live control action and its request-scoped message below.
			reasoning_budget_tokens: 2_147_483_647,
			reasoning_budget_message: active.templates.GENERIC,
		};
	});

	pi.on("before_provider_headers", (event: any) => {
		if (!controlArmed) return;
		controlHeaders = selectControlHeaders(event?.headers);
	});

	pi.on("message_update", async (event: any, ctx: any) => {
		try {
			if (event?.message?.role !== "assistant") return;
			diagnostics.assistantUpdates++;
			diagnostics.lastApi = String(event.message.api ?? ctx?.model?.api ?? diagnostics.lastApi);
			const kind = String(event?.assistantMessageEvent?.type ?? "").toLowerCase();
			if (kind.startsWith("toolcall_") || kind.startsWith("tool_call")) toolCallStarted = true;
			if (kind.startsWith("text_")) answerStarted = true;
			const inspected = inspectAssistantMessage(event.message);
			if (inspected.hasToolCall) toolCallStarted = true;
			if (inspected.thinking) {
				diagnostics.updatesWithThinking++;
				diagnostics.thinkingCharacters = Math.max(diagnostics.thinkingCharacters, inspected.thinking.length);
				for (const format of inspected.thinkingFormats) diagnostics.thinkingFormats.add(format);
			}
			if (inspected.answer.trim()) diagnostics.updatesWithAnswer++;
			currentThinking = inspected.thinking;
			if (typeof event.message.responseId === "string") completionId = event.message.responseId;
			await consider(ctx, false);
		} catch (error) {
			diagnostics.lastError = `message update: ${errorMessage(error)}`;
		}
	});

	pi.on("message_end", async (event: any, ctx: any) => {
		try {
			if (event?.message?.role !== "assistant") return;
			diagnostics.lastApi = String(event.message.api ?? ctx?.model?.api ?? diagnostics.lastApi);
			const inspected = inspectAssistantMessage(event.message);
			currentThinking = inspected.thinking;
			if (typeof event.message.responseId === "string") completionId = event.message.responseId;
			if (inspected.answer.trim()) answerStarted = true;
			if (inspected.hasToolCall) toolCallStarted = true;
			await consider(ctx, true);
			if (currentThinking) completedThinking.push(currentThinking);
			currentThinking = "";
		} catch (error) {
			diagnostics.lastError = `message end: ${errorMessage(error)}`;
		}
	});

	pi.on("tool_result", (event: any) => {
		diagnostics.toolResults++;
		lastObservationCharacter = allThinking().length;
		toolCallStarted = false;
		answerStarted = false;
	});

	pi.registerCommand("reasoning-intervention", {
		description: "Configure or diagnose bounded reasoning interventions",
		handler: async (args: string, ctx: any) => {
			const requested = args.trim().toLowerCase();
			if (requested === "reload") {
				loaded = initialConfig ? loaded : loadConfig();
				config = loaded.config;
				modeOverride = null;
				notify(ctx, `Reasoning intervention reloaded: mode=${config.mode}${loaded.warnings.length ? `, warnings=${loaded.warnings.length}` : ""}`);
				return;
			}
			if (requested === "init") {
				if (loaded.path === "in-memory") {
					notify(ctx, "An in-memory test configuration is active; no file was written.", "warning");
					return;
				}
				if (fs.existsSync(loaded.path)) {
					notify(ctx, `Configuration already exists: ${loaded.path}`, "warning");
					return;
				}
				fs.mkdirSync(path.dirname(loaded.path), { recursive: true });
				fs.writeFileSync(loaded.path, JSON.stringify(DEFAULT_CONFIG, null, 2) + "\n");
				notify(ctx, `Created observe-only configuration: ${loaded.path}`);
				return;
			}
			if (requested === "off" || requested === "observe" || requested === "inject") {
				modeOverride = requested;
				notify(ctx, `Reasoning intervention mode: ${requested} (session override)`);
				return;
			}
			if (requested === "diagnose") {
				notify(ctx, diagnosticText(effectiveConfig(), loaded, diagnostics), diagnostics.lastError === "none" ? "info" : "warning");
				return;
			}
			const active = effectiveConfig();
			notify(ctx, `Reasoning intervention: mode=${active.mode}, model=${diagnostics.lastModelId}, profile=${diagnostics.lastProfile}, last=${diagnostics.lastDisposition}`);
		},
	});
}

export default function reasoningIntervention(pi: PiExtensionApi): void {
	registerReasoningIntervention(pi);
}

function diagnosticText(config: InterventionConfig, loaded: ConfigLoadResult, state: RuntimeDiagnostics): string {
	const formats = [...state.thinkingFormats].join(", ") || "none observed";
	return [
		"Reasoning intervention diagnostics",
		`mode: ${config.mode}`,
		`model: ${state.lastModelId}`,
		`api: ${state.lastApi}`,
		`enabled for model: ${modelEnabled(state.lastModelId, config) ? "yes" : "no"}`,
		`profile: ${state.lastProfile}`,
		`thinking updates: ${state.updatesWithThinking}/${state.assistantUpdates}`,
		`thinking formats: ${formats}`,
		`thinking characters observed: ${state.thinkingCharacters}`,
		`answer updates: ${state.updatesWithAnswer}`,
		`tool results: ${state.toolResults}`,
		"intervention behavior: live reasoning_end (same provider request and KV cache)",
		`llama.cpp control route: ${state.controlAvailable ? "available" : "not observed or unsupported"}`,
		`current request armed: ${state.controlArmed ? "yes" : "no"}`,
		`last control status: ${state.lastControlStatus}`,
		`configuration: ${loaded.loaded ? "file" : "built-in defaults"}`,
		`configuration warnings: ${loaded.warnings.length ? loaded.warnings.join(" | ") : "none"}`,
		`disk telemetry: ${config.telemetry.jsonl ? (state.logLimitReached ? "limit reached" : "enabled") : "disabled"}`,
		`last disposition: ${state.lastDisposition}`,
		`last class: ${state.lastClass}`,
		`last error: ${state.lastError}`,
	].join("\n");
}

export function resolveReasoningControlUrl(model: any): string | null {
	if (model?.api !== "openai-completions" || typeof model?.baseUrl !== "string") return null;
	const provider = String(model?.provider ?? "").toLowerCase();
	const llamaSwap = /llama[-_. ]?swap/.test(provider);
	const directLlama = /llama[-_. ]?(cpp|c\+\+)/.test(provider) || provider === "llamacpp";
	if (!llamaSwap && !directLlama) return null;
	try {
		const url = new URL(model.baseUrl);
		if (url.protocol !== "http:" && url.protocol !== "https:") return null;
		let root = url.pathname.replace(/\/+$/, "");
		if (root.endsWith("/v1")) root = root.slice(0, -3);
		const endpoint = "/v1/chat/completions/control";
		url.pathname = llamaSwap
			? `${root}/upstream/${encodeURIComponent(modelId(model))}${endpoint}`
			: `${root}${endpoint}`;
		url.search = "";
		url.hash = "";
		return url.toString();
	} catch {
		return null;
	}
}

async function postReasoningEnd(
	fetchImpl: typeof globalThis.fetch,
	url: string,
	id: string,
	model: string,
	authHeaders: Record<string, string>,
): Promise<{ success: boolean; message: string; status: number }> {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), 3000);
	timeout.unref?.();
	try {
		const response = await fetchImpl(url, {
			method: "POST",
			headers: { ...authHeaders, "content-type": "application/json" },
			body: JSON.stringify({ id, action: "reasoning_end", model }),
			signal: controller.signal,
		});
		let body: any = null;
		try { body = await response.json(); }
		catch { /* A non-JSON rejection is still reported by HTTP status. */ }
		return {
			success: response.ok && body?.success === true,
			message: typeof body?.message === "string" ? body.message : "",
			status: response.status,
		};
	} finally {
		clearTimeout(timeout);
	}
}

function selectControlHeaders(headers: unknown): Record<string, string> {
	const selected: Record<string, string> = {};
	if (!headers || typeof headers !== "object") return selected;
	for (const [name, value] of Object.entries(headers)) {
		const lower = name.toLowerCase();
		if ((lower === "authorization" || lower === "x-api-key") && typeof value === "string") {
			selected[lower] = value;
		}
	}
	return selected;
}

function objectRecord(value: unknown): Record<string, any> | null {
	return value !== null && typeof value === "object" && !Array.isArray(value)
		? value as Record<string, any>
		: null;
}

function resolveDataPath(file: string): string {
	if (file === "~") return os.homedir();
	if (file.startsWith(`~${path.sep}`) || file.startsWith("~/")) return path.join(os.homedir(), file.slice(2));
	return path.isAbsolute(file) ? file : path.join(resolveAgentDir(), file);
}

function notify(ctx: any, message: string, level: "info" | "warning" = "info"): void {
	ctx?.ui?.notify?.(message, level);
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
