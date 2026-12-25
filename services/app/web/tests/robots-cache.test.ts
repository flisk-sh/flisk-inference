import { describe, expect, it } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileStore } from "../src/file-store";
import { createPortal } from "../src/portal";

const BASE = "https://inference.flisk.si";
const make = () => createPortal({ publicUrl: BASE, store: fileStore(mkdtempSync(join(tmpdir(), "inference-robots-"))), indexHtml: () => "<div id=\"root\"></div>" });
const get = (path: string) => make().fetch(new Request(BASE + path));

describe("crawler files", () => {
	it("caches robots.txt for a day without changing the body or content type", async () => {
		const res = await get("/robots.txt");
		expect(res.status).toBe(200);
		expect(res.headers.get("cache-control")).toBe("public, max-age=86400");
		expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
		const body = await res.text();
		expect(body).toContain("User-agent: *");
		expect(body).toContain(`Sitemap: ${BASE}/sitemap.xml`);
	});

	it("gives sitemap.xml the same cache rule", async () => {
		const res = await get("/sitemap.xml");
		expect(res.status).toBe(200);
		expect(res.headers.get("cache-control")).toBe("public, max-age=86400");
		expect(res.headers.get("content-type")).toBe("application/xml; charset=utf-8");
	});

	it("also sends the cache rule on HEAD", async () => {
		const res = await make().fetch(new Request(BASE + "/robots.txt", { method: "HEAD" }));
		expect(res.status).toBe(200);
		expect(res.headers.get("cache-control")).toBe("public, max-age=86400");
		expect(await res.text()).toBe("");
	});
});

describe("llms.txt", () => {
	it("is served as plain text with links to the site", async () => {
		const res = await get("/llms.txt");
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
		expect(res.headers.get("cache-control")).toBe("public, max-age=86400");
		const body = await res.text();
		expect(body).toStartWith("# Flisk Inference");
		expect(body).toContain(`[Home](${BASE}/)`);
		expect(body).toContain("One model answers every call, whatever model the request names.");
	});
});

describe("zh landing cache", () => {
	it("sends cache-control and etag on /zh/ and answers If-None-Match with 304 (#173)", async () => {
		const res = await get("/zh/");
		expect(res.status).toBe(200);
		expect(res.headers.get("cache-control")).toBe("public, max-age=300");
		expect(res.headers.get("content-language")).toBe("zh-Hans");
		const etag = res.headers.get("etag");
		expect(etag).toBeTruthy();

		const notModified = await make().fetch(
			new Request(BASE + "/zh/", { headers: { "if-none-match": etag as string } }),
		);
		expect(notModified.status).toBe(304);
		expect(await notModified.text()).toBe("");

		const wildcard = await make().fetch(
			new Request(BASE + "/zh/", { headers: { "if-none-match": "*" } }),
		);
		expect(wildcard.status).toBe(304);

		const head = await make().fetch(new Request(BASE + "/zh/", { method: "HEAD" }));
		expect(head.status).toBe(200);
		expect(head.headers.get("etag")).toBe(etag);
		expect(head.headers.get("cache-control")).toBe("public, max-age=300");
		expect(await head.text()).toBe("");
	});
});
