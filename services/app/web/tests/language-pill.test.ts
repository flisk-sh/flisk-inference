import { describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileStore } from "../src/file-store";
import { createPortal } from "../src/portal";

const BASE = "https://inference.flisk.si";
const html = readFileSync(join(import.meta.dir, "..", "public", "index.html"), "utf-8");
const portalSource = readFileSync(join(import.meta.dir, "..", "src", "portal.ts"), "utf-8");

const portal = createPortal({
	publicUrl: BASE, upstreamUrl: "http://upstream.test", store: fileStore(mkdtempSync(join(tmpdir(), "inference-langpill-"))), indexHtml: () => html,
});
const get = (path: string, headers: Record<string, string> = {}) =>
	portal.fetch(new Request(BASE + path, { headers: { accept: "text/html", ...headers } }));

/** The LANGS table the header builds its pill from, read from the page itself. */
function pageLangs(): Array<{ code: string; name: string; short: string; path: string; hreflang: string; lang: string }> {
	const start = html.indexOf("const LANGS=") + "const LANGS=".length;
	const end = html.indexOf("];", start) + 1;
	return new Function(`return ${html.slice(start, end)}`)();
}

describe("language pill in the header", () => {
	it("lists exactly the languages this site serves, English first and the default", () => {
		const langs = pageLangs();
		expect(langs.map((l) => l.code)).toEqual(["en", "zh-Hans"]);
		expect(langs.map((l) => l.name)).toEqual(["English", "中文 (简体)"]);
		expect(langs.map((l) => l.short)).toEqual(["EN", "中文"]);
	});

	it("points each language at the page the portal really serves for it", async () => {
		for (const l of pageLangs()) {
			const res = await get(l.path);
			expect(res.status, l.path).toBe(200);
			expect(res.headers.get("content-language") ?? "en", l.path).toBe(l.code === "en" ? "en" : "zh-Hans");
		}
		expect(pageLangs().map((l) => l.path)).toEqual(["/", "/zh/"]);
	});

	it("is built into the landing header and the console sidebar, and the old switcher is gone", () => {
		expect(html.split("langPick()").length - 1).toBe(2);
		expect(html).not.toContain("langLink");
		expect(html).not.toContain("切换到中文");
		expect(html).not.toContain("Switch to English");
	});

	it("is a real details/summary with the Language label, marks the current row, and closes on Escape and outside clicks", () => {
		expect(html).toContain('h("details",{class:"lang-pick"}');
		expect(html).toContain('h("summary",{"aria-label":"Language"}');
		expect(html).toContain('"aria-current":l.code===cur?"true":null');
		expect(html).toContain('e.key!=="Escape"');
		expect(html).toContain("if(!d.contains(e.target))d.open=false");
		expect(html).toContain("hreflang:l.hreflang,lang:l.lang");
	});

	it("does not choose the language by browser language or a cookie", async () => {
		expect(html).not.toMatch(/navigator\.language/);
		expect(html).not.toMatch(/document\.cookie/);
		expect(portalSource.toLowerCase()).not.toContain("accept-language");
		const res = await get("/", { "accept-language": "zh-CN,zh;q=0.9", cookie: "lang=zh-Hans" });
		expect(res.status).toBe(200);
		expect(res.headers.get("location")).toBeNull();
		expect(await res.text()).toContain('<html lang="en">');
	});
});
