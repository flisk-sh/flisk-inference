import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (name: string) => readFileSync(join(import.meta.dir, "..", "public", name), "utf-8");
const html = read("home.html"), css = read("home/home.css");

describe("next-cta (predicted next action on the home page)", () => {
  it("marks exactly one element with data-next-cta, and it carries class next-cta", () => {
    expect(html.match(/data-next-cta/g)?.length).toBe(1);
    expect(html).toContain('<a class="btn next-cta" data-next-cta href="?section=keys">');
  });

  it("is the first link or button after the h1", () => {
    const firstControl = html.slice(html.indexOf("</h1>")).match(/<(a|button)\b[^>]*>/);
    expect(firstControl![0]).toContain("data-next-cta");
  });

  it("styles it with a spinning conic-gradient border and a reduced-motion fallback", () => {
    expect(css).toContain("@property --next-cta-angle");
    expect(css).toMatch(/\.next-cta[^{]*\{[^}]*conic-gradient/);
    expect(css).toMatch(/@keyframes\s+next-cta-spin/);
    expect(css).toMatch(/animation:[^;}]*next-cta-spin/);
    expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[^@]*\.next-cta[^{]*\{[^}]*animation:\s*none/);
  });
});
