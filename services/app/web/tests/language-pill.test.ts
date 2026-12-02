import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Window } from "happy-dom";
import { fileStore } from "../src/file-store";
import { createPortal } from "../src/portal";

const BASE = "https://inference.flisk.si";
const html = readFileSync(join(import.meta.dir, "..", "public", "index.html"), "utf-8");

const portal = createPortal({
	publicUrl: BASE,
	upstreamUrl: "http://upstream.test",
	store: fileStore(mkdtempSync(join(tmpdir(), "inference-langpill-"))),
	indexHtml: () => html,
});

const get = (path: string, headers: Record<string, string> = {}) =>
	portal.fetch(new Request(BASE + path, { headers: { accept: "text/html", ...headers } }));

/** The happy-dom window, typed for what these tests touch. */
type Dom = {
	document: Document;
	MouseEvent: new (type: string, init?: MouseEventInit) => Event;
	KeyboardEvent: new (type: string, init?: KeyboardEventInit) => Event;
	happyDOM: { abort(): void };
};

const windows: Dom[] = [];
afterEach(() => {
	for (const w of windows.splice(0)) w.happyDOM.abort();
});

/**
 * Serves `path` from the real portal, then runs the page's own inline scripts in a DOM
 * (happy-dom). The API calls the script makes are answered by the portal too, so the
 * header is built the way a browser builds it.
 */
async function openPage(path: string): Promise<Dom> {
	const served = await (await get(path)).text();
	const scripts = [...served.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "");
	const markup = served.replace(/<script[\s\S]*?<\/script>/g, "");
	const win = new Window({
		url: BASE + path,
		settings: { disableJavaScriptFileLoading: true, disableCSSFileLoading: true },
	}) as unknown as Dom & { fetch: unknown; eval: (code: string) => unknown };
	windows.push(win);
	win.fetch = async (input: string | URL | Request, init?: RequestInit) =>
		portal.fetch(new Request(new URL(input instanceof Request ? input.url : String(input), BASE), init));
	win.document.open();
	win.document.write(markup);
	win.document.close();
	for (const code of scripts) win.eval(code);
	for (let i = 0; i < 200 && !win.document.querySelector(".lang-pick"); i++) await new Promise((r) => setTimeout(r, 5));
	return win;
}

const pick = (win: Dom) => win.document.querySelector<HTMLDetailsElement>("details.lang-pick")!;
const summary = (win: Dom) => pick(win).querySelector<HTMLElement>("summary")!;
const rows = (win: Dom) => [...pick(win).querySelectorAll<HTMLAnchorElement>(".lang-menu a")];
const press = (win: Dom, key: string) => win.document.dispatchEvent(new win.KeyboardEvent("keydown", { key, bubbles: true }));
const click = (win: Dom, el: Element) => el.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));

describe("language pill in the header", () => {
	it("is one real details/summary, labelled Language, showing the current short label", async () => {
		const en = await openPage("/");
		expect(pick(en).tagName).toBe("DETAILS");
		expect(summary(en).getAttribute("aria-label")).toBe("Language");
		expect(summary(en).textContent?.trim()).toBe("EN");
		expect(en.document.querySelectorAll(".lang-pick").length).toBe(1);
		expect(summary(en).querySelector("svg")).not.toBeNull();
		expect(pick(en).open).toBe(false);

		const zh = await openPage("/zh/");
		expect(summary(zh).textContent?.trim()).toBe("中文");
	});

	it("lists exactly the languages the site serves, English first, each in its own name", async () => {
		const list = rows(await openPage("/"));
		expect(list.map((a) => a.textContent?.trim())).toEqual(["English", "中文 (简体)"]);
		expect(list.map((a) => a.getAttribute("hreflang"))).toEqual(["en", "zh"]);
		expect(list.map((a) => a.getAttribute("lang"))).toEqual(["en", "zh-Hans"]);
	});

	it("links each row to the same page in that language, keeping the query and hash", async () => {
		const en = await openPage("/?section=keys#jobs");
		expect(rows(en).map((a) => a.getAttribute("href"))).toEqual(["/?section=keys#jobs", "/zh/?section=keys#jobs"]);
		const zh = await openPage("/zh/");
		expect(rows(zh).map((a) => a.getAttribute("href"))).toEqual(["/", "/zh/"]);
	});

	it("each row opens a page the portal really serves, in that row's language", async () => {
		for (const a of rows(await openPage("/"))) {
			const target = new URL(a.getAttribute("href") ?? "", BASE);
			const res = await get(target.pathname + target.search + target.hash);
			expect(res.status, target.pathname).toBe(200);
			expect(await res.text(), target.pathname).toContain(`<html lang="${a.getAttribute("lang")}"`);
		}
	});

	it("marks only the current language with aria-current", async () => {
		expect(rows(await openPage("/")).map((a) => a.getAttribute("aria-current"))).toEqual(["true", null]);
		expect(rows(await openPage("/zh/")).map((a) => a.getAttribute("aria-current"))).toEqual([null, "true"]);
	});

	it("opens on a click and closes on a click outside it", async () => {
		const en = await openPage("/");
		click(en, summary(en));
		expect(pick(en).open).toBe(true);
		click(en, en.document.body);
		expect(pick(en).open).toBe(false);
	});

	it("closes on Escape and gives focus back to the summary", async () => {
		const en = await openPage("/");
		click(en, summary(en));
		expect(pick(en).open).toBe(true);
		press(en, "Escape");
		expect(pick(en).open).toBe(false);
		expect(en.document.activeElement).toBe(summary(en));
	});

	it("stays open on other keys", async () => {
		const en = await openPage("/");
		click(en, summary(en));
		press(en, "Enter");
		press(en, "a");
		expect(pick(en).open).toBe(true);
	});

	it("is in the landing header and the console sidebar, and the old switcher is gone", async () => {
		const landing = await openPage("/");
		expect(landing.document.querySelector(".site-nav .nav-r .lang-pick")).not.toBeNull();
		const console = await openPage("/?section=keys");
		expect(console.document.querySelector("aside .lang-pick")).not.toBeNull();
		for (const win of [landing, console]) {
			expect(win.document.body.textContent).not.toContain("切换到中文");
			expect(win.document.body.textContent).not.toContain("Switch to English");
		}
	});

	it("never chooses the language from the browser: a Chinese Accept-Language still gets the English page", async () => {
		const res = await get("/", { "accept-language": "zh-CN,zh;q=0.9" });
		expect(res.status).toBe(200);
		expect(res.headers.get("location")).toBeNull();
		expect(await res.text()).toContain('<html lang="en">');
		expect(html).not.toMatch(/navigator\.language/);
		expect(html).not.toMatch(/document\.cookie/);
	});
});
