import { mergeConfig } from "../extensions/reasoning-intervention/core.ts";

export const testConfig = mergeConfig({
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
	analysis: { checkEveryChars: 100, maxCharacters: 160000, maxUnits: 64 }
});

export const exactUnit = (words: string[]): string => {
	const out = [...words];
	while (out.length < testConfig.gate.unitTokens) out.push(words[out.length % words.length]);
	return out.slice(0, testConfig.gate.unitTokens).join(" ");
};

export const uniquePrefix = (count = 8): string[] => Array.from({ length: count }, (_, i) =>
	exactUnit(Array.from({ length: testConfig.gate.unitTokens }, (_x, j) => `unique_${i}_${j}`))
);

const actionA = exactUnit(["actually", "let", "me", "test", "the", "pending", "check", "because", "evidence", "is", "still", "unknown"]);
const actionB = exactUnit(["maybe", "i", "should", "inspect", "the", "same", "source", "because", "information", "remains", "unclear"]);

export const loopUnits = Array.from({ length: 10 }, (_, i) => i % 2 ? actionB : actionA);
export const loopText = [...uniquePrefix(), ...loopUnits].join(" ");
