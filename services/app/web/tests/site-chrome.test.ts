// The shared Flisk header (flisk-sh/gel ADR 0030): on the pages a person opens, not on the ones other sites put in a frame.
import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loginRunnerHtml } from "../src/ai-login-runner";
import { runnerHtml } from "../src/browser-runner";
import { pickerHtml } from "../src/picker";
import { fileStore } from "../src/file-store";
import { createPortal } from "../src/portal";

const count = (text: string, part: string) => text.split(part).length - 1;

test("the framed pages load neither the bar nor the footer", () => {
  for (const html of [loginRunnerHtml(), runnerHtml(), pickerHtml()]) {
    expect(html).not.toContain("flisk.si/assets/bar.js");
    expect(html).not.toContain("flisk.si/assets/footer.js");
  }
});

test("the home page loads the bar and the shared footer once each, and has no footer of its own", () => {
  const html = readFileSync(join(import.meta.dir, "..", "public", "home.html"), "utf-8");
  expect(count(html, "https://flisk.si/assets/bar.js")).toBe(1);
  expect(count(html, "https://flisk.si/assets/footer.js")).toBe(1);
  expect(html).not.toContain("<footer");
});

test("a page a person sees loads the bar and the footer once each", async () => {
  const dir = mkdtempSync(join(tmpdir(), "chrome-"));
  const portal = createPortal({ publicUrl: "http://portal.test", upstreamUrl: "http://upstream.test", store: fileStore(dir), indexHtml: () => "" });
  const res = await portal.fetch(new Request("http://portal.test/nothing-here", { headers: { accept: "text/html" } }));
  const html = await res.text();
  rmSync(dir, { recursive: true, force: true });
  expect(res.status).toBe(404);
  expect(count(html, "https://flisk.si/assets/bar.js")).toBe(1);
  expect(count(html, "https://flisk.si/assets/footer.js")).toBe(1);
});
