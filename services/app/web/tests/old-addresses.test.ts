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
  login: { publicKey: "x" }, indexHtml: () => "",
});
const get = (path: string) => portal.fetch(new Request(BASE + path));

test("/auth/github still starts the sign-in and /auth/logout still signs out", async () => {
  for (const path of ["/auth/start", "/auth/github"]) expect((await get(path)).headers.get("location")).toStartWith("https://login.flisk.si/start");
  for (const path of ["/auth/signout", "/auth/logout"]) expect((await get(path)).headers.get("set-cookie")).toContain("Max-Age=0");
});

test("/keys opens the keys", async () => {
  expect((await get("/keys")).headers.get("location")).toBe("/?section=keys");
});

test("/usage opens the usage", async () => {
  expect((await get("/usage")).headers.get("location")).toBe("/?section=usage");
});
