// The home page and the privacy page ask no outside host for fonts or code, and the files they need are in public/ (docs: PRIVACY.md).
import { describe, expect, it } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const pub = join(import.meta.dir, "..", "public");
const root = join(import.meta.dir, "..", "..", "..", "..");
const html = readFileSync(join(pub, "index.html"), "utf-8");
const privacy = readFileSync(join(pub, "privacy.html"), "utf-8");
const wrangler = readFileSync(join(import.meta.dir, "..", "wrangler.toml"), "utf-8");
const md = readFileSync(join(root, "PRIVACY.md"), "utf-8");
const src = readdirSync(join(import.meta.dir, "..", "src")).filter((f) => /\.(ts|js)$/.test(f)).map((f) => readFileSync(join(import.meta.dir, "..", "src", f), "utf-8")).join("\n");

describe("no Google Fonts and no cdnjs", () => {
	it("the pages name neither host", () => {
		for (const page of [html, privacy]) expect(page).not.toMatch(/fonts\.googleapis\.com|fonts\.gstatic\.com|cdnjs\.cloudflare\.com/);
	});
	it("every stylesheet and script of the home page that starts with / exists in public/", () => {
		const own = [...html.matchAll(/<(?:link rel="stylesheet" href|script src)="(\/[^"]+)"/g)].map((m) => m[1]);
		expect(own.length).toBeGreaterThanOrEqual(3);
		for (const p of own) expect(existsSync(join(pub, p)), p).toBe(true);
	});
	it("every font file named by the font stylesheets exists, and each family has its licence", () => {
		const sheets = [...html.matchAll(/href="(\/fonts\/[^"]+\.css)"/g)].map((m) => m[1]);
		expect(sheets.length).toBe(2);
		const families = new Set<string>();
		for (const s of sheets) {
			const css = readFileSync(join(pub, s), "utf-8");
			for (const m of css.matchAll(/url\(([^)]+\.woff2)\)/g)) expect(existsSync(join(pub, "fonts", m[1])), m[1]).toBe(true);
			for (const m of css.matchAll(/font-family:\s*'([^']+)'/g)) families.add(m[1].toLowerCase().replace(/\s/g, ""));
			expect(css).toContain("font-display: swap");
		}
		expect([...families].sort()).toEqual(["inter", "jetbrainsmono", "spacegrotesk"]);
		for (const f of families) expect(existsSync(join(pub, "fonts", "licenses", `${f}-OFL.txt`)), f).toBe(true);
	});
	it("the Flisk bar's own font link is already there, so the bar adds no Google Fonts link", () => {
		expect(html).toMatch(/<link rel="stylesheet" href="\/fonts\/[^"]+" data-flisk-bar-font>/);
	});
	it("highlight.js keeps its integrity hash and has its licence", () => {
		expect(html).toContain('src="/vendor/highlight.js-11.9.0/highlight.min.js" integrity="sha384-F/bZzf7p3Joyp5psL90p/p89AZJsndkSoGwRpXcZhleCWhd8SnRuoYo4d0yirjJp"');
		expect(existsSync(join(pub, "vendor", "highlight.js-11.9.0", "LICENSE.txt"))).toBe(true);
	});
});

const FLISK_SANS = "https://flisk.si/assets/fonts/flisk-sans.css?v=1";
describe("Flisk Sans", () => {
	it("every page kind links the stylesheet from flisk.si and no font file is copied here", async () => {
		const { loginRunnerHtml } = await import("../src/ai-login-runner");
		const { pickerHtml } = await import("../src/picker");
		for (const [name, page] of Object.entries({ home: html, privacy, picker: pickerHtml(), loginRunner: loginRunnerHtml() })) expect(page, name).toContain(`<link rel="stylesheet" href="${FLISK_SANS}">`);
		expect(src).toContain(`<link rel="stylesheet" href="${FLISK_SANS}">`); // the info page (not found, sign-in failed)
		expect(readdirSync(join(pub, "fonts")).filter((f) => /flisk-?sans|fraunces/i.test(f))).toEqual([]);
	});
	it("headings and text use Flisk Sans first, headlines at weight 450", () => {
		expect(html).toContain('--font:"Flisk Sans",');
		expect(html).toContain('--display:"Flisk Sans",');
		expect(html).toMatch(/h1,h2\{font-family:var\(--display\);font-weight:450;letter-spacing:-\.016em\}/);
		expect(html).not.toMatch(/Fraunces|Satoshi|Georgia/);
		expect(privacy).toContain('font:16px/1.6 "Flisk Sans",');
	});
	it("CSP of every page with its own policy allows flisk.si styles and raw.githubusercontent.com fonts", async () => {
		const { LOGIN_RUNNER_CSP } = await import("../src/ai-login-runner");
		const headers = readFileSync(join(pub, "_headers"), "utf-8");
		const privacyCsp = /\/privacy\n(?:  .+\n)*  (Content-Security-Policy: .+)/.exec(headers)![1];
		for (const csp of [privacyCsp, LOGIN_RUNNER_CSP]) {
			expect(csp).toMatch(/style-src [^;]*https:\/\/flisk\.si/);
			expect(csp).toMatch(/font-src [^;]*https:\/\/raw\.githubusercontent\.com/);
		}
		expect(src).toMatch(/style-src 'unsafe-inline' https:\/\/flisk\.si; font-src https:\/\/raw\.githubusercontent\.com; img-src data:/); // the picker
		expect(src).toMatch(/style-src 'self' 'unsafe-inline' https:\/\/flisk\.si https:;/);
		expect(src).toMatch(/font-src 'self' data: https:\/\/raw\.githubusercontent\.com https:;/);
	});
	it("PRIVACY.md and the privacy page say the typeface loads from GitHub, which receives the IP address", () => {
		for (const text of [md, privacy]) expect(text).toMatch(/Flisk Sans, loads from GitHub \(raw\.githubusercontent\.com, with its stylesheet from flisk\.si\), so GitHub receives your IP address/);
	});
});

describe("static files are served without the Worker", () => {
	it("run_worker_first skips /fonts, /vendor and /privacy", () => {
		const line = /run_worker_first\s*=\s*(\[[^\]]*\])/.exec(wrangler)?.[1];
		expect(line).toBeTruthy();
		const list = JSON.parse(line!) as string[];
		for (const p of ["!/fonts/*", "!/vendor/*", "!/privacy"]) expect(list).toContain(p);
	});
	it("_headers gives each skipped path a header block", () => {
		const headers = readFileSync(join(pub, "_headers"), "utf-8");
		for (const p of ["/privacy", "/fonts/*", "/vendor/*"]) expect(headers).toMatch(new RegExp(`^${p.replaceAll("*", "\\*")}\\n`, "m"));
		expect(headers).toMatch(/\/privacy\n(?:  .+\n)*  Content-Security-Policy: default-src 'none'/);
	});
});

describe("privacy page", () => {
	it("is made from PRIVACY.md (the title and every table row key are on it)", () => {
		expect(privacy).toContain("<h1>Privacy</h1>");
		for (const t of md.matchAll(/^\| `([^`]+)`/gm)) expect(privacy, t[1]).toContain(`<code>${t[1].replace(/&/g, "&amp;")}</code>`);
	});
	it("is linked from the footer with the shared terms, in English and (through the same footer) Chinese", () => {
		expect(html).toContain('h("a",{href:"https://flisk.si/privacy/"},"Privacy")');
		expect(html).toContain('h("a",{href:"https://flisk.si/terms/"},"Terms")');
		expect(html).toContain('"Privacy":"隐私"');
	});
	it("names no company and no person, and claims no legal compliance", () => {
		expect(md).not.toMatch(/GDPR|CCPA|compliant|compliance|Inc\.|Ltd|LLC/i);
	});
});

describe("PRIVACY.md names every cookie and browser storage key the code uses", () => {
	it("cookies", () => {
		const cookies = new Set(["__Host-flisk_inference", "__Host-flisk_inference_state", ...(src.match(/\bfi_oauth\b/g) ? ["fi_oauth"] : [])]);
		expect(src).toContain('slug: "inference"');
		for (const c of cookies) expect(md).toContain(`\`${c}\``);
	});
	it("storage keys", () => {
		const keys = new Set([...html.matchAll(/store\.(?:get|set)\("([a-z-]+)"/g)].map((m) => m[1]));
		for (const m of src.matchAll(/KEY = "([a-z_]+)"/g)) keys.add(m[1]);
		expect(keys.size).toBeGreaterThanOrEqual(2);
		for (const k of keys) expect(md, k).toContain(`\`${k}\``);
	});
	it("every D1 table the migrations create is named", () => {
		const sql = readdirSync(join(import.meta.dir, "..", "migrations")).map((f) => readFileSync(join(import.meta.dir, "..", "migrations", f), "utf-8")).join("\n");
		for (const m of sql.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)) expect(md, m[1]).toContain(`\`${m[1]}\``);
	});
});
