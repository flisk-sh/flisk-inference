// The old addresses go on working after the move to one address for one kind of page (flisk-sh/.github docs/adr/0019).
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileStore } from "../src/file-store";
import { createPortal } from "../src/portal";

const BASE = "https://portal.test";
const portal = createPortal({
  publicUrl: BASE, upstreamUrl: "http://upstream.test", store: fileStore(mkdtempSync(join(tmpdir(), "portal-old-"))),
  login: { publicKey: "x" }, indexHtml: () => '<div id="root"></div>',
});
const get = (path: string) => portal.fetch(new Request(BASE + path));

test("/auth/github still starts the sign-in and /auth/logout still signs out", async () => {
  for (const path of ["/auth/start", "/auth/github"]) expect((await get(path)).headers.get("location")).toStartWith("https://login.flisk.si/start");
  for (const path of ["/auth/signout", "/auth/logout"]) expect((await get(path)).headers.get("set-cookie")).toContain("Max-Age=0");
});

test("each console page has its own path (.github ADR-0024)", async () => {
  for (const path of ["/overview", "/use-cases", "/keys", "/model", "/usage", "/integrations", "/docs", "/zh/keys"]) {
    const res = await get(path);
    expect(res.status, path).toBe(200);
    expect(await res.text(), path).toContain('<div id="root">');
  }
});

test("the old ?section= addresses lead to the path, with the rest of the query", async () => {
  const to = async (path: string) => new URL((await get(path)).headers.get("location")!).href.replace(/^https?:\/\/[^/]+/, "");
  expect(await to("/?section=keys")).toBe("/keys");
  expect(await to("/?section=usage&utm_source=bar")).toBe("/usage?utm_source=bar");
  expect(await to("/zh/?section=usecases")).toBe("/zh/use-cases");
  expect(await to("/?section=nothing")).toBe("/overview");
});
