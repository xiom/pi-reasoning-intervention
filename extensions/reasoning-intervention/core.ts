export type MetaClass =
	| "EVIDENCE_STARVED_DELIBERATION"
	| "ACTION_REPROPOSED_NOT_EXECUTED"
	| "PERSPECTIVE_LOCK"
	| "DECISION_OSCILLATION"
	| "COMPLETION_THRASHING"
	| "RUNTIME_CENSORED";

export type ExtensionMode = "off" | "observe" | "inject";
export type BenchmarkArm = "generic-template" | "classified-template";

export interface GateConfig {
	unitTokens: number;
	minUnits: number;
	tailUnits: number;
	theiler: number;
	recurrenceSimilarity: number;
	tailNoveltyMax: number;
	noveltyDropMin: number;
	reusedStateShareMin: number;
	minDeliberationUnits: number;
	minInformationUnits: number;
	minActionUnits: number;
	minCompletionUnits: number;
	minPerspectiveUnits: number;
}

export interface CueLexicon {
	deliberation: string[];
	information: string[];
	action: string[];
	completion: string[];
	perspective: string[];
}

export interface ModelProfile {
	name: string;
	match: string[];
	exclude: string[];
	gate: Partial<GateConfig>;
}

export interface InterventionConfig {
	schemaVersion: 1;
	mode: ExtensionMode;
	arm: BenchmarkArm;
	modelPolicy: {
		include: string[];
		exclude: string[];
	};
	profiles: ModelProfile[];
	analysis: {
		checkEveryChars: number;
		maxCharacters: number;
		maxUnits: number;
	};
	intervention: {
		injectRuntimeCensored: boolean;
		notify: boolean;
		earlyStopAnswerChars: number;
		suppressAfterEarlyStops: number;
	};
	telemetry: {
		sessionEntries: boolean;
		jsonl: boolean;
		logPath: string;
		maxBytes: number;
		includeModelId: boolean;
	};
	gate: GateConfig;
	cues: CueLexicon;
	runtimeControlMarkers: string[];
	classPriority: MetaClass[];
	templates: Record<MetaClass | "GENERIC", string>;
	/**
	 * Interchangeable phrasings of the generic intervention. One is armed per
	 * provider request, so a run that stalls repeatedly does not receive the
	 * identical sentence every time.
	 */
	genericVariants: string[];
}

export interface Unit {
	index: number;
	tokenStart: number;
	characterStart: number;
	text: string;
	tokens: string[];
}

export interface DetectionMetrics {
	totalTokens: number;
	unitsSeen: number;
	unitsAnalyzed: number;
	tailUnits: number;
	windowStartCharacter: number;
	windowStartToken: number;
	prefixNovelty: number;
	tailNovelty: number;
	noveltyDrop: number;
	reusedStateShare: number;
	deliberationUnits: number;
	informationUnits: number;
	actionUnits: number;
	completionUnits: number;
	perspectiveUnits: number;
	lastObservationCharacter: number;
	tailStartCharacter: number;
	tailStartToken: number;
	runtimeMarkers: number;
}

export interface MetaDetection {
	primary: MetaClass;
	modifiers: MetaClass[];
	intervention: string;
	metrics: DetectionMetrics;
	statePath: number[];
	profile: string;
}

export interface ConfigResult {
	config: InterventionConfig;
	warnings: string[];
}

const META_CLASSES: MetaClass[] = [
	"EVIDENCE_STARVED_DELIBERATION",
	"ACTION_REPROPOSED_NOT_EXECUTED",
	"PERSPECTIVE_LOCK",
	"DECISION_OSCILLATION",
	"COMPLETION_THRASHING",
	"RUNTIME_CENSORED",
];

export const DEFAULT_CONFIG: InterventionConfig = {
	schemaVersion: 1,
	mode: "observe",
	arm: "generic-template",
	modelPolicy: {
		include: ["*"],
		exclude: [],
	},
	profiles: [],
	analysis: {
		checkEveryChars: 1600,
		maxCharacters: 160_000,
		maxUnits: 192,
	},
	intervention: {
		injectRuntimeCensored: false,
		notify: false,
		earlyStopAnswerChars: 240,
		suppressAfterEarlyStops: 3,
	},
	telemetry: {
		sessionEntries: true,
		jsonl: false,
		logPath: "reasoning-intervention/events.jsonl",
		maxBytes: 5_000_000,
		includeModelId: true,
	},
	gate: {
		unitTokens: 40,
		minUnits: 14,
		tailUnits: 10,
		theiler: 2,
		recurrenceSimilarity: 0.48,
		tailNoveltyMax: 0.55,
		noveltyDropMin: 0.10,
		reusedStateShareMin: 0.70,
		minDeliberationUnits: 2,
		minInformationUnits: 1,
		minActionUnits: 2,
		minCompletionUnits: 2,
		minPerspectiveUnits: 2,
	},
	cues: {
		deliberation: ["actually", "maybe", "perhaps", "reconsider", "not sure", "let me", "i think", "could", "should", "need to", "alternative"],
		information: ["inspect", "check", "read", "test", "run", "verify", "observe", "find out", "unknown", "unclear", "evidence", "information", "perspective", "approach"],
		action: ["let me inspect", "let me check", "let me read", "let me test", "let me run", "let me verify", "let me look", "let me try", "let me search", "let me measure", "need to inspect", "need to check", "need to read", "need to test", "need to run", "should inspect", "should check", "should test", "should run"],
		completion: ["finalize", "finish", "answer now", "wrap up", "conclude", "done", "stop here", "one more time"],
		perspective: ["another perspective", "different perspective", "alternative approach", "fresh approach", "reframe", "assumption", "step back"],
	},
	runtimeControlMarkers: [
		"Wait, I'm overthinking this. Let's answer now.",
		"Wait, I am overthinking this. Let me answer now.",
		"I am revisiting the same reasoning without progress. I will now take the next concrete action or give the best supported answer.",
	],
	classPriority: [
		"COMPLETION_THRASHING",
		"ACTION_REPROPOSED_NOT_EXECUTED",
		"DECISION_OSCILLATION",
		"PERSPECTIVE_LOCK",
		"EVIDENCE_STARVED_DELIBERATION",
	],
	// Every template ends the deliberation only. Each one names the work that
	// continues, so the forced thought reads as a transition into the next step
	// rather than as permission to finish the turn.
	templates: {
		GENERIC: "I am repeating the same reasoning. I will continue the task now with the next concrete step.",
		EVIDENCE_STARVED_DELIBERATION:
			"I am weighing the same alternatives without a new observation. I will get one concrete observation now and continue from what it shows.",
		ACTION_REPROPOSED_NOT_EXECUTED:
			"I keep proposing an information-gaining action without carrying it out. I will perform that action now.",
		PERSPECTIVE_LOCK:
			"I am refining the same frame. I will change one framing assumption and continue the task from there.",
		DECISION_OSCILLATION:
			"I am alternating between the same alternatives. I will take the one observation that distinguishes them and continue from its result.",
		COMPLETION_THRASHING:
			"I am reopening settled points. I will finish the remaining work and state the conclusion together with the uncertainty that is left.",
		RUNTIME_CENSORED:
			"My reasoning budget is ending. I will continue the task using the best support I already have.",
	},
	genericVariants: [
		"I am repeating the same reasoning. I will continue the task now with the next concrete step.",
		"I have circled this point long enough. I will act on what I already know and carry the task forward.",
		"Further deliberation is not adding information. I will take the next concrete step of the task now.",
		"I am going back over settled ground. I will proceed with the work that remains.",
		"I have enough to move forward. I will do the next step of the task now.",
	],
};

const GATE_RANGES: Record<keyof GateConfig, [number, number]> = {
	unitTokens: [8, 400],
	minUnits: [4, 1000],
	tailUnits: [2, 500],
	theiler: [0, 100],
	recurrenceSimilarity: [0, 1],
	tailNoveltyMax: [0, 1],
	noveltyDropMin: [-1, 1],
	reusedStateShareMin: [0, 1],
	minDeliberationUnits: [0, 500],
	minInformationUnits: [0, 500],
	minActionUnits: [0, 500],
	minCompletionUnits: [0, 500],
	minPerspectiveUnits: [0, 500],
};

export function normalizeConfig(raw: unknown): ConfigResult {
	const warnings: string[] = [];
	const value = objectValue(raw);
	if (value.schemaVersion !== undefined && value.schemaVersion !== 1) {
		warnings.push(`Unsupported schemaVersion ${String(value.schemaVersion)}; using schema version 1 defaults where necessary.`);
	}
	const modelPolicy = objectValue(value.modelPolicy);
	const analysis = objectValue(value.analysis);
	const intervention = objectValue(value.intervention);
	const telemetry = objectValue(value.telemetry);
	const cues = objectValue(value.cues);
	const templates = objectValue(value.templates);
	const gate = normalizeGate(objectValue(value.gate), DEFAULT_CONFIG.gate, warnings, "gate");

	const profiles: ModelProfile[] = [];
	if (value.profiles !== undefined && !Array.isArray(value.profiles)) warnings.push("profiles must be an array; ignoring it.");
	for (const [index, item] of (Array.isArray(value.profiles) ? value.profiles : []).entries()) {
		const profile = objectValue(item);
		const name = typeof profile.name === "string" && profile.name.trim() ? profile.name.trim() : `profile-${index + 1}`;
		const match = stringArray(profile.match, []);
		if (match.length === 0) {
			warnings.push(`profiles[${index}] has no match patterns; ignoring it.`);
			continue;
		}
		profiles.push({
			name,
			match,
			exclude: stringArray(profile.exclude, []),
			gate: normalizeGatePartial(objectValue(profile.gate), warnings, `profiles[${index}].gate`),
		});
	}

	const config: InterventionConfig = {
		schemaVersion: 1,
		mode: isMode(value.mode) ? value.mode : DEFAULT_CONFIG.mode,
		arm: value.arm === "generic-template" || value.arm === "classified-template" ? value.arm : DEFAULT_CONFIG.arm,
		modelPolicy: {
			include: stringArray(modelPolicy.include, DEFAULT_CONFIG.modelPolicy.include),
			exclude: stringArray(modelPolicy.exclude, DEFAULT_CONFIG.modelPolicy.exclude),
		},
		profiles,
		analysis: {
			checkEveryChars: boundedNumber(analysis.checkEveryChars, DEFAULT_CONFIG.analysis.checkEveryChars, 100, 1_000_000, warnings, "analysis.checkEveryChars"),
			maxCharacters: Math.floor(boundedNumber(analysis.maxCharacters, DEFAULT_CONFIG.analysis.maxCharacters, 10_000, 5_000_000, warnings, "analysis.maxCharacters")),
			maxUnits: Math.floor(boundedNumber(analysis.maxUnits, DEFAULT_CONFIG.analysis.maxUnits, 16, 2000, warnings, "analysis.maxUnits")),
		},
		intervention: {
			injectRuntimeCensored: booleanValue(intervention.injectRuntimeCensored, DEFAULT_CONFIG.intervention.injectRuntimeCensored),
			notify: booleanValue(intervention.notify, DEFAULT_CONFIG.intervention.notify),
			earlyStopAnswerChars: Math.floor(boundedNumber(intervention.earlyStopAnswerChars, DEFAULT_CONFIG.intervention.earlyStopAnswerChars, 0, 100_000, warnings, "intervention.earlyStopAnswerChars")),
			suppressAfterEarlyStops: Math.floor(boundedNumber(intervention.suppressAfterEarlyStops, DEFAULT_CONFIG.intervention.suppressAfterEarlyStops, 0, 1000, warnings, "intervention.suppressAfterEarlyStops")),
		},
		telemetry: {
			sessionEntries: booleanValue(telemetry.sessionEntries, DEFAULT_CONFIG.telemetry.sessionEntries),
			jsonl: booleanValue(telemetry.jsonl, DEFAULT_CONFIG.telemetry.jsonl),
			logPath: stringValue(telemetry.logPath, DEFAULT_CONFIG.telemetry.logPath),
			maxBytes: Math.floor(boundedNumber(telemetry.maxBytes, DEFAULT_CONFIG.telemetry.maxBytes, 10_000, 1_000_000_000, warnings, "telemetry.maxBytes")),
			includeModelId: booleanValue(telemetry.includeModelId, DEFAULT_CONFIG.telemetry.includeModelId),
		},
		gate,
		cues: {
			deliberation: stringArray(cues.deliberation, DEFAULT_CONFIG.cues.deliberation),
			information: stringArray(cues.information, DEFAULT_CONFIG.cues.information),
			action: stringArray(cues.action, DEFAULT_CONFIG.cues.action),
			completion: stringArray(cues.completion, DEFAULT_CONFIG.cues.completion),
			perspective: stringArray(cues.perspective, DEFAULT_CONFIG.cues.perspective),
		},
		runtimeControlMarkers: stringArray(value.runtimeControlMarkers, DEFAULT_CONFIG.runtimeControlMarkers),
		classPriority: classArray(value.classPriority, DEFAULT_CONFIG.classPriority),
		templates: {
			GENERIC: stringValue(templates.GENERIC, DEFAULT_CONFIG.templates.GENERIC),
			EVIDENCE_STARVED_DELIBERATION: stringValue(templates.EVIDENCE_STARVED_DELIBERATION, DEFAULT_CONFIG.templates.EVIDENCE_STARVED_DELIBERATION),
			ACTION_REPROPOSED_NOT_EXECUTED: stringValue(templates.ACTION_REPROPOSED_NOT_EXECUTED, DEFAULT_CONFIG.templates.ACTION_REPROPOSED_NOT_EXECUTED),
			PERSPECTIVE_LOCK: stringValue(templates.PERSPECTIVE_LOCK, DEFAULT_CONFIG.templates.PERSPECTIVE_LOCK),
			DECISION_OSCILLATION: stringValue(templates.DECISION_OSCILLATION, DEFAULT_CONFIG.templates.DECISION_OSCILLATION),
			COMPLETION_THRASHING: stringValue(templates.COMPLETION_THRASHING, DEFAULT_CONFIG.templates.COMPLETION_THRASHING),
			RUNTIME_CENSORED: stringValue(templates.RUNTIME_CENSORED, DEFAULT_CONFIG.templates.RUNTIME_CENSORED),
		},
		genericVariants: nonEmptyStringArray(value.genericVariants, DEFAULT_CONFIG.genericVariants),
	};

	if (config.gate.tailUnits >= config.analysis.maxUnits) {
		config.gate.tailUnits = Math.max(2, Math.floor(config.analysis.maxUnits / 2));
		warnings.push("gate.tailUnits must be smaller than analysis.maxUnits; it was reduced.");
	}
	if (config.gate.minUnits > config.analysis.maxUnits) {
		config.gate.minUnits = config.analysis.maxUnits;
		warnings.push("gate.minUnits exceeded analysis.maxUnits; it was reduced.");
	}

	return { config, warnings };
}

export function mergeConfig(raw: unknown): InterventionConfig {
	return normalizeConfig(raw).config;
}

/**
 * llama.cpp forces `message + end tag` into the live sampler, so the text is
 * concatenated directly onto the reasoning already generated. A single leading
 * space keeps it a separate word without introducing a stray blank line.
 */
export function forcedMessage(text: string): string {
	return ` ${text.trim()}`;
}

/**
 * Picks the generic phrasing armed for one provider request. Rotation is by
 * request counter rather than random so a session spreads evenly across the
 * pool and replays stay reproducible.
 */
export function selectGenericVariant(config: InterventionConfig, requestIndex: number): string {
	const pool = config.genericVariants.length ? config.genericVariants : [config.templates.GENERIC];
	const index = ((Math.floor(requestIndex) % pool.length) + pool.length) % pool.length;
	return pool[index];
}

/**
 * Every phrasing this extension can force, plus any externally configured
 * runtime markers. These are stripped before recurrence analysis so an
 * intervention already present in the trace is not measured as fresh
 * deliberation, and so a second stall is judged on the model's own text.
 */
export function interventionMarkers(config: InterventionConfig): string[] {
	const seen = new Set<string>();
	for (const value of [...config.runtimeControlMarkers, ...Object.values(config.templates), ...config.genericVariants]) {
		const trimmed = value.trim();
		if (trimmed) seen.add(trimmed);
	}
	return [...seen];
}

export function modelEnabled(model: unknown, config: InterventionConfig): boolean {
	const id = modelId(model);
	if (config.mode === "off") return false;
	if (config.modelPolicy.exclude.some((pattern) => globMatches(pattern, id))) return false;
	return config.modelPolicy.include.length === 0 || config.modelPolicy.include.some((pattern) => globMatches(pattern, id));
}

export function modelId(model: unknown): string {
	if (typeof model === "string") return model;
	if (model && typeof model === "object") {
		const value = model as Record<string, unknown>;
		const id = value.id ?? value.model ?? value.name;
		if (typeof id === "string") return id;
	}
	return "unknown";
}

export function selectProfile(model: unknown, config: InterventionConfig): { name: string; gate: GateConfig } {
	const id = modelId(model);
	for (const profile of config.profiles) {
		if (profile.exclude.some((pattern) => globMatches(pattern, id))) continue;
		if (profile.match.some((pattern) => globMatches(pattern, id))) {
			return { name: profile.name, gate: fitGateToWindow({ ...config.gate, ...profile.gate }, config.analysis.maxUnits) };
		}
	}
	return { name: "default", gate: fitGateToWindow(config.gate, config.analysis.maxUnits) };
}

export function inspectAssistantMessage(message: any): {
	thinking: string;
	answer: string;
	thinkingFormats: string[];
	hasToolCall: boolean;
} {
	const thinking: string[] = [];
	const answer: string[] = [];
	const formats = new Set<string>();
	let hasToolCall = false;
	if (typeof message?.reasoning_content === "string") {
		thinking.push(message.reasoning_content);
		formats.add("message.reasoning_content");
	}
	if (typeof message?.thinking === "string") {
		thinking.push(message.thinking);
		formats.add("message.thinking");
	}
	if (typeof message?.content === "string") answer.push(message.content);
	for (const block of Array.isArray(message?.content) ? message.content : []) {
		const type = String(block?.type ?? "").toLowerCase();
		if (type.includes("toolcall") || type.includes("tool_call") || type === "tool_use") hasToolCall = true;
		if (typeof block?.thinking === "string") {
			thinking.push(block.thinking);
			formats.add("block.thinking");
			continue;
		}
		if (typeof block?.reasoning === "string") {
			thinking.push(block.reasoning);
			formats.add("block.reasoning");
			continue;
		}
		if (typeof block?.reasoning_content === "string") {
			thinking.push(block.reasoning_content);
			formats.add("block.reasoning_content");
			continue;
		}
		if ((type === "thinking" || type === "reasoning") && typeof block?.text === "string") {
			thinking.push(block.text);
			formats.add(`${type}.text`);
			continue;
		}
		if ((type === "thinking" || type === "reasoning") && typeof block?.content === "string") {
			thinking.push(block.content);
			formats.add(`${type}.content`);
			continue;
		}
		if ((type === "text" || !type) && typeof block?.text === "string") answer.push(block.text);
	}
	return { thinking: thinking.filter(Boolean).join("\n"), answer: answer.filter(Boolean).join("\n"), thinkingFormats: [...formats], hasToolCall };
}

export function extractThinking(message: any): string {
	return inspectAssistantMessage(message).thinking;
}

export function extractAnswer(message: any): string {
	return inspectAssistantMessage(message).answer;
}

export function countTokens(text: string): number {
	return tokenize(text).length;
}

export function segmentUnits(text: string, unitTokens: number, maxUnits = Number.POSITIVE_INFINITY): Unit[] {
	return segmentDocument(text, unitTokens, maxUnits).units;
}

function segmentDocument(
	text: string,
	unitTokens: number,
	maxUnits = Number.POSITIVE_INFINITY,
): { units: Unit[]; unitsSeen: number; totalTokens: number } {
	const tokens = lexicalTokens(text);
	const size = Math.max(8, Math.floor(unitTokens));
	const minFinal = Math.max(8, Math.floor(size / 3));
	const starts: number[] = [];
	for (let start = 0; start < tokens.length; start += size) {
		if (tokens.length - start < minFinal) break;
		starts.push(start);
	}
	const boundedStarts = Number.isFinite(maxUnits) ? starts.slice(-Math.max(1, Math.floor(maxUnits))) : starts;
	const units = boundedStarts.map((start) => {
		const chunk = tokens.slice(start, start + size);
		const values = chunk.map((token) => token.value);
		return {
			index: Math.floor(start / size),
			tokenStart: start,
			characterStart: chunk[0]?.index ?? text.length,
			text: values.join(" "),
			tokens: values,
		};
	});
	return { units, unitsSeen: starts.length, totalTokens: tokens.length };
}

export function analyzeReasoning(
	text: string,
	config: InterventionConfig = DEFAULT_CONFIG,
	lastObservationCharacter = -1,
	model: unknown = "unknown",
): MetaDetection | null {
	const windowStartCharacter = Math.max(0, text.length - config.analysis.maxCharacters);
	const windowText = text.slice(windowStartCharacter);
	const markerResult = stripRuntimeMarkers(windowText, interventionMarkers(config));
	const profile = selectProfile(model, config);
	const g = profile.gate;
	const segmented = segmentDocument(markerResult.text, g.unitTokens, config.analysis.maxUnits);
	const { totalTokens, unitsSeen, units } = segmented;
	if (units.length < g.minUnits) return null;

	const vectors = tfidfVectors(units);
	const similarities = similarityMatrix(vectors);
	const novelty: number[] = [];
	const bestPrevious: number[] = [];
	for (let i = 0; i < units.length; i++) {
		let best = 0;
		let bestIndex = -1;
		for (let j = 0; j <= i - g.theiler - 1; j++) {
			if (similarities[i][j] > best) {
				best = similarities[i][j];
				bestIndex = j;
			}
		}
		novelty.push(bestIndex < 0 ? 1 : 1 - best);
		bestPrevious.push(bestIndex);
	}

	const tailCount = Math.min(g.tailUnits, Math.floor(units.length / 2));
	const tailStart = units.length - tailCount;
	const eligiblePrefix = novelty.slice(Math.min(g.theiler + 1, tailStart), tailStart);
	if (eligiblePrefix.length === 0) return null;
	const tailNoveltyValues = novelty.slice(tailStart);
	const prefixNovelty = mean(eligiblePrefix);
	const tailNovelty = mean(tailNoveltyValues);
	const noveltyDrop = prefixNovelty - tailNovelty;
	const reusedStateShare = bestPrevious.slice(tailStart)
		.filter((j, offset) => j >= 0 && 1 - novelty[tailStart + offset] >= g.recurrenceSimilarity).length / tailCount;

	const tail = units.slice(tailStart);
	const deliberationUnits = countMatching(tail, config.cues.deliberation);
	const informationUnits = countMatching(tail, config.cues.information);
	const actionUnits = countMatching(tail, config.cues.action);
	const completionUnits = countMatching(tail, config.cues.completion);
	const perspectiveUnits = countMatching(tail, config.cues.perspective);
	const tailStartToken = tail[0]?.tokenStart ?? totalTokens;
	const tailStartCharacter = windowStartCharacter + (tail[0]?.characterStart ?? markerResult.text.length);
	const noObservationAfterFrontier = lastObservationCharacter < tailStartCharacter;

	const gateOpen =
		tailNovelty <= g.tailNoveltyMax
		&& noveltyDrop >= g.noveltyDropMin
		&& reusedStateShare >= g.reusedStateShareMin
		&& deliberationUnits >= g.minDeliberationUnits
		&& (informationUnits >= g.minInformationUnits || perspectiveUnits >= g.minPerspectiveUnits)
		&& noObservationAfterFrontier;
	if (!gateOpen) return null;

	const statePath = inferStates(similarities, g.recurrenceSimilarity);
	const oscillating = isOscillating(statePath.slice(tailStart));
	const candidates = new Set<MetaClass>(["EVIDENCE_STARVED_DELIBERATION"]);
	if (actionUnits >= g.minActionUnits) candidates.add("ACTION_REPROPOSED_NOT_EXECUTED");
	if (completionUnits >= g.minCompletionUnits) candidates.add("COMPLETION_THRASHING");
	if (perspectiveUnits >= g.minPerspectiveUnits) candidates.add("PERSPECTIVE_LOCK");
	if (oscillating) candidates.add("DECISION_OSCILLATION");
	if (markerResult.count > 0) candidates.add("RUNTIME_CENSORED");

	const primary = config.classPriority.find((name) => candidates.has(name)) ?? "EVIDENCE_STARVED_DELIBERATION";
	const modifiers = [...candidates].filter((name) => name !== primary);
	const intervention = config.arm === "generic-template" ? config.templates.GENERIC : config.templates[primary];
	return {
		primary,
		modifiers,
		intervention,
		profile: profile.name,
		metrics: {
			totalTokens,
			unitsSeen,
			unitsAnalyzed: units.length,
			tailUnits: tailCount,
			windowStartCharacter,
			windowStartToken: units[0]?.tokenStart ?? 0,
			prefixNovelty,
			tailNovelty,
			noveltyDrop,
			reusedStateShare,
			deliberationUnits,
			informationUnits,
			actionUnits,
			completionUnits,
			perspectiveUnits,
			lastObservationCharacter,
			tailStartCharacter,
			tailStartToken,
			runtimeMarkers: markerResult.count,
		},
		statePath,
	};
}

function stripRuntimeMarkers(text: string, markers: string[]): { text: string; count: number } {
	let count = 0;
	let clean = text;
	for (const marker of markers.filter(Boolean)) {
		const pattern = new RegExp(escapeRegExp(marker), "gi");
		clean = clean.replace(pattern, () => { count++; return " "; });
	}
	return { text: clean, count };
}

function lexicalTokens(text: string): Array<{ value: string; index: number }> {
	const tokens: Array<{ value: string; index: number }> = [];
	for (const match of text.matchAll(/[\p{L}\p{N}_./:@#+-]+/gu)) {
		const leading = match[0].match(/^[./:@#+-]+/)?.[0].length ?? 0;
		const value = match[0].toLowerCase().replace(/^[./:@#+-]+|[./:@#+-]+$/g, "");
		if (value) tokens.push({ value, index: (match.index ?? 0) + leading });
	}
	return tokens;
}

function tokenize(text: string): string[] {
	return lexicalTokens(text).map((token) => token.value);
}

function features(unit: Unit): Map<string, number> {
	const out = new Map<string, number>();
	for (let i = 0; i < unit.tokens.length; i++) {
		increment(out, unit.tokens[i]);
		if (i > 0) increment(out, `${unit.tokens[i - 1]} ${unit.tokens[i]}`);
	}
	return out;
}

function tfidfVectors(units: Unit[]): Map<string, number>[] {
	const counts = units.map(features);
	const df = new Map<string, number>();
	for (const vector of counts) for (const key of vector.keys()) increment(df, key);
	return counts.map((vector) => {
		const weighted = new Map<string, number>();
		for (const [key, tf] of vector) {
			const idf = Math.log((units.length + 1) / ((df.get(key) ?? 0) + 1)) + 1;
			weighted.set(key, (1 + Math.log(tf)) * idf);
		}
		return weighted;
	});
}

function similarityMatrix(vectors: Map<string, number>[]): number[][] {
	const norms = vectors.map((v) => Math.sqrt([...v.values()].reduce((sum, x) => sum + x * x, 0)));
	const matrix = Array.from({ length: vectors.length }, () => Array<number>(vectors.length).fill(0));
	for (let i = 0; i < vectors.length; i++) {
		matrix[i][i] = 1;
		for (let j = 0; j < i; j++) {
			if (!norms[i] || !norms[j]) continue;
			const left = vectors[i];
			const right = vectors[j];
			const [small, large] = left.size <= right.size ? [left, right] : [right, left];
			let dot = 0;
			for (const [key, value] of small) dot += value * (large.get(key) ?? 0);
			matrix[i][j] = matrix[j][i] = dot / (norms[i] * norms[j]);
		}
	}
	return matrix;
}

function inferStates(similarities: number[][], threshold: number): number[] {
	const states: number[] = [];
	let nextState = 0;
	for (let i = 0; i < similarities.length; i++) {
		let best = -1;
		let bestSimilarity = threshold;
		for (let j = 0; j < i; j++) {
			if (similarities[i][j] >= bestSimilarity) {
				best = j;
				bestSimilarity = similarities[i][j];
			}
		}
		states.push(best >= 0 ? states[best] : nextState++);
	}
	return states;
}

function isOscillating(states: number[]): boolean {
	const compact = states.filter((state, index) => index === 0 || state !== states[index - 1]);
	if (compact.length < 5 || new Set(compact).size !== 2) return false;
	let alternating = 0;
	for (let i = 2; i < compact.length; i++) if (compact[i] === compact[i - 2]) alternating++;
	return alternating / (compact.length - 2) >= 0.75;
}

function countMatching(units: Unit[], cues: string[]): number {
	const normalizedCues = cues.map(normalizePhrase).filter(Boolean);
	return units.filter((unit) => {
		const padded = ` ${normalizePhrase(unit.text)} `;
		return normalizedCues.some((cue) => padded.includes(` ${cue} `));
	}).length;
}

function normalizePhrase(value: string): string {
	return tokenize(value).join(" ");
}

function increment(map: Map<string, number>, key: string): void {
	map.set(key, (map.get(key) ?? 0) + 1);
}

function mean(values: number[]): number {
	return values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
}

function objectValue(value: unknown): Record<string, any> {
	return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, any> : {};
}

function normalizeGate(value: Record<string, any>, fallback: GateConfig, warnings: string[], prefix: string): GateConfig {
	const out = { ...fallback };
	for (const key of Object.keys(GATE_RANGES) as Array<keyof GateConfig>) {
		const [min, max] = GATE_RANGES[key];
		const result = boundedNumber(value[key], fallback[key], min, max, warnings, `${prefix}.${key}`);
		(out[key] as number) = Number.isInteger(fallback[key]) ? Math.floor(result) : result;
	}
	return out;
}

function normalizeGatePartial(value: Record<string, any>, warnings: string[], prefix: string): Partial<GateConfig> {
	const out: Partial<GateConfig> = {};
	for (const key of Object.keys(GATE_RANGES) as Array<keyof GateConfig>) {
		if (value[key] === undefined) continue;
		const [min, max] = GATE_RANGES[key];
		const result = boundedNumber(value[key], DEFAULT_CONFIG.gate[key], min, max, warnings, `${prefix}.${key}`);
		(out[key] as number) = Number.isInteger(DEFAULT_CONFIG.gate[key]) ? Math.floor(result) : result;
	}
	return out;
}

function fitGateToWindow(gate: GateConfig, maxUnits: number): GateConfig {
	const fitted = { ...gate };
	fitted.minUnits = Math.min(fitted.minUnits, maxUnits);
	fitted.tailUnits = Math.min(fitted.tailUnits, Math.max(2, Math.floor(maxUnits / 2)));
	return fitted;
}

function boundedNumber(value: unknown, fallback: number, min: number, max: number, warnings: string[], path: string): number {
	if (value === undefined) return fallback;
	if (typeof value !== "number" || !Number.isFinite(value)) {
		warnings.push(`${path} must be a finite number; using ${fallback}.`);
		return fallback;
	}
	if (value < min || value > max) warnings.push(`${path} was clamped to the supported range ${min}..${max}.`);
	return Math.min(max, Math.max(min, value));
}

function isMode(value: unknown): value is ExtensionMode {
	return value === "off" || value === "observe" || value === "inject";
}

function stringArray(value: unknown, fallback: string[]): string[] {
	return Array.isArray(value) && value.every((item) => typeof item === "string") ? [...value] : [...fallback];
}

function nonEmptyStringArray(value: unknown, fallback: string[]): string[] {
	const selected = stringArray(value, fallback).filter((item) => item.trim());
	return selected.length ? selected : [...fallback];
}

function classArray(value: unknown, fallback: MetaClass[]): MetaClass[] {
	const valid = new Set(META_CLASSES);
	return Array.isArray(value) && value.every((item) => valid.has(item as MetaClass)) ? value as MetaClass[] : [...fallback];
}

function stringValue(value: unknown, fallback: string): string {
	return typeof value === "string" && value.trim() ? value : fallback;
}

function booleanValue(value: unknown, fallback: boolean): boolean {
	return typeof value === "boolean" ? value : fallback;
}

function globMatches(pattern: string, id: string): boolean {
	const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
	const re = new RegExp(`^${escaped}$`, "i");
	const bare = id.includes("/") ? id.slice(id.lastIndexOf("/") + 1) : id;
	return re.test(id) || re.test(bare);
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
