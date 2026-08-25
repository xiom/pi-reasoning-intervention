import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

const root = path.resolve(import.meta.dir, "..");
const published = ["package.json", "config.example.json", "README.md", "LICENSE", "extensions/reasoning-intervention/core.ts", "extensions/reasoning-intervention/index.ts"];

describe("published-package privacy", () => {
	test("contains no absolute user-home paths or configured private terms", () => {
		const text = published.map((file) => fs.readFileSync(path.join(root, file), "utf8")).join("\n").toLowerCase();
		expect(text).not.toMatch(/\/home\/[a-z0-9._-]+\//i);
		expect(text).not.toMatch(/[a-z]:\\users\\[a-z0-9._-]+\\/i);
		expect(text).not.toMatch(/\/users\/[a-z0-9._-]+\//i);
		const configuredTerms = (process.env.PRIVATE_TERMS ?? "").split(",").map((term) => term.trim().toLowerCase()).filter(Boolean);
		for (const value of configuredTerms) expect(text).not.toContain(value);
	});

	test("package manifest publishes only intended resources", () => {
		const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
		expect(manifest.pi.extensions).toEqual(["./extensions/reasoning-intervention/index.ts"]);
		expect(manifest.files).not.toContain("tests");
	});
});
