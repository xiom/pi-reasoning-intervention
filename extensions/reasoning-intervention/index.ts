/**
 * A local, provider-neutral Pi extension for bounded reasoning interventions.
 *
 * The extension has no network access and stores no reasoning or workspace text.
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
	sendUserMessage(content: string, options?: { deliverAs?: "steer" | "followUp" }): void;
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
	abortAvailable: boolean;
	lastModelId: string;
	lastDisposition: string;
	lastClass: string;
	lastProfile: string;
	lastError: string;
	logLimitReached: boolean;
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

export function registerReasoningIntervention(pi: PiExtensionApi, initialConfig?: InterventionConfig): void {
	let loaded = initialConfig
		? { config: normalizeConfig(initialConfig).config, warnings: [] as string[], path: "in-memory", loaded: true }
		: loadConfig();
	let config = loaded.config;
	let modeOverride: ExtensionMode | null = null;
	let interventionsSinceUserPrompt = 0;
	let completedThinking: string[] = [];
	let currentThinking = "";
	let checkedAtChars = 0;
	let lastObservationCharacter = -1;
	let handledThisRun = false;
	let toolCallStarted = false;
	let answerStarted = false;
	const diagnostics: RuntimeDiagnostics = {
		assistantUpdates: 0,
		updatesWithThinking: 0,
		thinkingCharacters: 0,
		updatesWithAnswer: 0,
		toolResults: 0,
		thinkingFormats: new Set(),
		abortAvailable: false,
		lastModelId: "unknown",
		lastDisposition: "none",
		lastClass: "none",
		lastProfile: "default",
		lastError: "none",
		logLimitReached: false,
	};

	const effectiveConfig = (): InterventionConfig => modeOverride ? { ...config, mode: modeOverride } : config;
	const resetRun = () => {
		completedThinking = [];
		currentThinking = "";
		checkedAtChars = 0;
		lastObservationCharacter = -1;
		handledThisRun = false;
		toolCallStarted = false;
		answerStarted = false;
	};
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

	const consider = (ctx: any, atBoundary = false) => {
		const active = effectiveConfig();
		diagnostics.lastModelId = modelId(ctx?.model);
		diagnostics.lastProfile = selectProfile(ctx?.model, active).name;
		diagnostics.abortAvailable ||= typeof ctx?.abort === "function";
		if (handledThisRun || !modelEnabled(ctx?.model, active)) return;
		const text = allThinking();
		if (!atBoundary && text.length - checkedAtChars < active.analysis.checkEveryChars) return;
		checkedAtChars = text.length;
		const detection = analyzeReasoning(text, active, lastObservationCharacter, ctx?.model);
		if (!detection) return;

		const runtimeCensored = detection.primary === "RUNTIME_CENSORED" || detection.modifiers.includes("RUNTIME_CENSORED");
		const exhausted = interventionsSinceUserPrompt >= active.intervention.maxPerUserPrompt;
		const unsafeBoundary = toolCallStarted || answerStarted;
		const cannotInterrupt = !atBoundary && typeof ctx?.abort !== "function";
		if (active.mode === "observe") {
			handledThisRun = true;
			record(ctx, detection, "observed");
			if (active.intervention.notify) ctx?.ui?.notify?.(`Reasoning stall: ${detection.primary}`, "warning");
			return;
		}
		if (active.mode !== "inject" || exhausted || unsafeBoundary || cannotInterrupt || (runtimeCensored && !active.intervention.injectRuntimeCensored)) {
			handledThisRun = true;
			const disposition = exhausted ? "suppressed-limit"
				: unsafeBoundary ? "suppressed-boundary"
					: cannotInterrupt ? "suppressed-capability" : "suppressed-policy";
			record(ctx, detection, disposition);
			return;
		}

		handledThisRun = true;
		interventionsSinceUserPrompt++;
		record(ctx, detection, "injected");
		if (active.intervention.notify) ctx?.ui?.notify?.(`Injecting ${detection.primary}`, "warning");
		if (!atBoundary) ctx.abort();
		pi.sendUserMessage(detection.intervention, { deliverAs: "followUp" });
	};

	pi.on("session_start", () => {
		if (!initialConfig) {
			loaded = loadConfig();
			config = loaded.config;
		}
		modeOverride = null;
		interventionsSinceUserPrompt = 0;
		resetRun();
	});

	pi.on("input", (event: any) => {
		if (event?.source !== "extension") interventionsSinceUserPrompt = 0;
	});
	pi.on("agent_start", () => resetRun());
	pi.on("tool_execution_start", () => { toolCallStarted = true; });
	pi.on("tool_call", () => { toolCallStarted = true; });

	pi.on("message_update", (event: any, ctx: any) => {
		try {
			if (event?.message?.role !== "assistant") return;
			diagnostics.assistantUpdates++;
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
			consider(ctx, false);
		} catch (error) {
			diagnostics.lastError = `message update: ${errorMessage(error)}`;
		}
	});

	pi.on("message_end", (event: any, ctx: any) => {
		try {
			if (event?.message?.role !== "assistant") return;
			const inspected = inspectAssistantMessage(event.message);
			currentThinking = inspected.thinking;
			if (inspected.answer.trim()) answerStarted = true;
			if (inspected.hasToolCall) toolCallStarted = true;
			consider(ctx, true);
			if (currentThinking) completedThinking.push(currentThinking);
			currentThinking = "";
		} catch (error) {
			diagnostics.lastError = `message end: ${errorMessage(error)}`;
		}
	});

	pi.on("tool_result", () => {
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
		`enabled for model: ${modelEnabled(state.lastModelId, config) ? "yes" : "no"}`,
		`profile: ${state.lastProfile}`,
		`thinking updates: ${state.updatesWithThinking}/${state.assistantUpdates}`,
		`thinking formats: ${formats}`,
		`thinking characters observed: ${state.thinkingCharacters}`,
		`answer updates: ${state.updatesWithAnswer}`,
		`tool results: ${state.toolResults}`,
		`stream abort available: ${state.abortAvailable ? "yes" : "not observed"}`,
		`follow-up delivery available: yes`,
		`configuration: ${loaded.loaded ? "file" : "built-in defaults"}`,
		`configuration warnings: ${loaded.warnings.length ? loaded.warnings.join(" | ") : "none"}`,
		`disk telemetry: ${config.telemetry.jsonl ? (state.logLimitReached ? "limit reached" : "enabled") : "disabled"}`,
		`last disposition: ${state.lastDisposition}`,
		`last class: ${state.lastClass}`,
		`last error: ${state.lastError}`,
	].join("\n");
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
