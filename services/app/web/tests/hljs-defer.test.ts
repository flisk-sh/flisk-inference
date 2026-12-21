import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const html = readFileSync(join(import.meta.dir, "..", "public", "index.html"), "utf-8");
const head = html.slice(0, html.indexOf("</head>"));

describe("home page scripts", () => {
	it("loads no external script in the head without defer or async", () => {
		const tags = head.match(/<script\b[^>]*\bsrc=[^>]*>/g) ?? [];
		expect(tags.length).toBeGreaterThan(0);
		for (const t of tags) expect(/\s(defer|async)(\s|>|=)/.test(t)).toBe(true);
	});

	it("draws the page again when highlight.js arrives after a code block was plain text", () => {
		expect(html).toContain("hlMissed=true");
		expect(html).toMatch(/addEventListener\("load",\(\)=>\{if\(hlMissed&&window\.hljs\)/);
	});

	it("keeps code readable when highlight.js never loads", () => {
		expect(html).toContain("code.textContent=text");
	});
});
