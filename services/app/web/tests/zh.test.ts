import { describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileStore } from "../src/file-store";
import { createPortal } from "../src/portal";
import { homeData } from "./fixtures/home-data";
import { HOME_HTML, HOME_WORDS } from "../src/home-zh";
import { ZH_HEAD } from "../src/zh";

const BASE = "https://inference.flisk.si";
const html = readFileSync(join(import.meta.dir, "..", "public", "index.html"), "utf-8");
const home = readFileSync(join(import.meta.dir, "..", "public", "home.html"), "utf-8");
const get = (path: string, method = "GET") => createPortal({
	publicUrl: BASE, upstreamUrl: "http://upstream.test", store: fileStore(mkdtempSync(join(tmpdir(), "inference-zh-"))), indexHtml: () => html, homeHtml: () => home,
}).fetch(new Request(BASE + path, { method, headers: { accept: "text/html" } }));

describe("Chinese page at /zh/", () => {
	it("serves the Chinese page with the right language, canonical and headings", async () => {
		const res = await get("/zh/");
		expect(res.status).toBe(200);
		expect(res.headers.get("content-language")).toBe("zh-Hans");
		const body = await res.text();
		expect(body).toContain('<html lang="zh-Hans">');
		expect(body).toContain('<link rel="canonical" href="https://inference.flisk.si/zh/">');
		expect(body).toContain('<meta property="og:url" content="https://inference.flisk.si/zh/">');
		expect(body).toContain('<h1>一个密钥，<span class="px">所有模型</span></h1>');
		expect(body.match(/<h1[\s>]/g)?.length).toBe(1);
		expect(body).not.toContain("<title>Flisk Inference: a free AI model API");
	});

	it("keeps English as the default at / and links both languages with hreflang", async () => {
		const body = await (await get("/")).text();
		expect(body).toContain('<html lang="en">');
		expect(body).toContain('<link rel="canonical" href="https://inference.flisk.si/">');
		expect(body).toContain('<h1>One key for <span class="px">every model</span> you use</h1>');
		expect(body).not.toContain("<h1>一个密钥");
		expect(body).not.toContain("window.ZH");
		for (const [lang, href] of [["en", "/"], ["zh", "/zh/"], ["x-default", "/"]])
			expect(body).toContain(`<link rel="alternate" hreflang="${lang}" href="${BASE}${href}">`);
	});

	it("serves the Chinese page with the same hreflang set, so the pair points at each other", async () => {
		const body = await (await get("/zh/")).text();
		expect(body).toContain(`<link rel="alternate" hreflang="en" href="${BASE}/">`);
		expect(body).toContain(`<link rel="alternate" hreflang="zh" href="${BASE}/zh/">`);
	});

	it("sends /zh to /zh/ and answers HEAD", async () => {
		const res = await get("/zh?x=1");
		expect(res.status).toBe(301);
		expect(res.headers.get("location")).toBe(BASE + "/zh/?x=1");
		expect((await get("/zh/", "HEAD")).status).toBe(200);
	});

	it("lists both languages in the sitemap", async () => {
		const xml = await (await get("/sitemap.xml")).text();
		expect(xml).toContain(`<loc>${BASE}/</loc>`);
		expect(xml).toContain(`<loc>${BASE}/zh/</loc>`);
		expect(xml).toContain(`hreflang="zh" href="${BASE}/zh/"`);
	});

	it("every head and fallback replacement still matches the English page", () => {
		for (const page of [html, home]) for (const [en] of ZH_HEAD) expect(page.includes(en.replaceAll("{BASE}", BASE)), en).toBe(true);
	});

	it("serves the console, not the home page, when a section is asked for", async () => {
		for (const path of ["/?section=keys", "/zh/?section=keys"]) {
			const body = await (await get(path)).text();
			expect(body).toContain('<div id="root">');
			expect(body).not.toContain("/home/home.js");
		}
	});

	it("every piece of the home page's Chinese text still matches the English page", () => {
		for (const [en, zh] of HOME_HTML) {
			expect(home.includes(en), en).toBe(true);
			expect(zh).not.toBe(en);
		}
	});

	it("leaves no English sentence in the body of the Chinese home page", async () => {
		const body = await (await get("/zh/")).text();
		const text = body.slice(body.indexOf("<main")).replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, "\n");
		const left = text.split("\n").map((t) => t.trim()).filter((t) => /[a-z]{3}/i.test(t) && !/[一-鿿]/.test(t));
		expect(left).toEqual(["inference.flisk.si", "OpenAI", "Claude", "OpenRouter", "OpenCode Zen", "Bedrock"]);
	});

	it("every word home.js draws has a Chinese entry, and every entry is used", () => {
		const code = ["data.js", "home.js"].map((f) => readFileSync(join(import.meta.dir, "..", "public", "home", f), "utf-8")).join("\n");
		expect(Object.keys(HOME_WORDS).filter((w) => !code.includes(`'${w}'`) && !/^\d|^free|^chat$/i.test(w))).toEqual([]);
		for (const { name, does, models } of homeData.KINDS) for (const w of [name, does, ...models.map((m: string[]) => m[2]).filter(Boolean)]) expect(HOME_WORDS[w], w).toBeTruthy();
		for (const j of homeData.JOBS) for (const w of [j.name, j.note]) expect(HOME_WORDS[w], w).toBeTruthy();
		for (const a of homeData.APPS) expect(HOME_WORDS[a[3]], a[3]).toBeTruthy();
		for (const [name, , who] of homeData.FREE_DAY) expect(HOME_WORDS[who], name).toBeTruthy();
	});

	it("every key in the translation table is a string that exists in the page", () => {
		const start = html.indexOf("const ZH_T={") + "const ZH_T=".length;
		const end = html.indexOf("\n};\nconst T=", start) + 2;
		const table = new Function(`return ${html.slice(start, end)}`)() as Record<string, string>;
		const keys = Object.keys(table);
		expect(keys.length).toBeGreaterThan(100);
		const source = html.slice(end);
		const missing = keys.filter((k) => !source.includes(JSON.stringify(k).slice(1, -1)));
		expect(missing).toEqual([]);
		expect(keys.filter((k) => !/[一-鿿]/.test(table[k]!))).toEqual([]);
	});
});
