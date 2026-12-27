// The home page (docs/adr/0009): its numbers and names come from the settings, and every file it asks for is there.
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homeData } from "./fixtures/home-data";

const pub = join(import.meta.dir, "..", "public");
const read = (path: string) => readFileSync(join(pub, path), "utf-8");
const toml = readFileSync(join(import.meta.dir, "..", "wrangler.toml"), "utf-8");
const setting = (name: string) => new RegExp(`^${name} = "([^"]*)"`, "m").exec(toml)?.[1] ?? "";
const kind = (id: string) => homeData.KINDS.find((k: { id: string }) => k.id === id).models as string[][];

describe("home page facts", () => {
  test("the free limits are the ones in wrangler.toml", () => {
    const limits = Object.fromEntries(homeData.FREE_DAY.map(([name, n]: [string, number]) => [name, String(n)]));
    expect(limits).toEqual({
      "Coding agent": setting("AGENT_DAILY_LIMIT"), "Wolf Lite": setting("FALLBACK_DAILY_LIMIT"), Decide: setting("CHOICES_DAILY_LIMIT"), "Flisk Wolf": setting("PERSON_DAILY_LIMIT"),
      Listen: setting("STT_PER_LOGIN_DAILY_LIMIT"), See: setting("VISION_DAILY_LIMIT"), Draw: setting("IMAGE_PER_LOGIN_DAILY_LIMIT"),
    });
    expect(kind("chat")[0]![2]).toBe(`${setting("PERSON_DAILY_LIMIT")} free a day`);
    expect(kind("chat")[1]![2]).toBe(`${setting("FALLBACK_DAILY_LIMIT")} free a day`);
    expect(kind("code")[0]![2]).toBe(`${Number(setting("AGENT_DAILY_LIMIT")).toLocaleString("en")} free a day`);
    expect(kind("decide")[0]![2]).toBe(`${setting("CHOICES_DAILY_LIMIT")} free a day`);
    expect(kind("see")[0]![2]).toBe(`${setting("VISION_DAILY_LIMIT")} free a day`);
    expect(kind("draw")[0]![2]).toBe(`${setting("IMAGE_PER_LOGIN_DAILY_LIMIT")} free a day`);
    expect(kind("listen")[0]![2]).toBe(`${setting("STT_PER_LOGIN_DAILY_LIMIT")} free a day`);
  });

  test("the spare models are as many as AGENT_FALLBACK_MODEL names, in its order", () => {
    const spares = setting("AGENT_FALLBACK_MODEL").split(",");
    expect(homeData.FIVE.length).toBe(spares.length);
    homeData.FIVE.forEach(([name]: string[], i: number) => expect(spares[i]!.toLowerCase().replace(/[^a-z0-9]/g, "")).toContain(name!.toLowerCase().split(" ")[0]!));
    expect(read("home.html")).toContain(`<b>${spares.length} spare</b>`);
  });

  test("the Draw call names a login, which POST /v1/images/generate requires", () => expect(homeData.CALLS.Draw).toContain('"login": '));

  test("ten apps are listed, as the heading says", () => expect(homeData.APPS.length).toBe(10));
});

describe("home page files", () => {
  test("every local file the page, its styles and its scripts name exists", () => {
    const named = [read("home.html"), read("home/home.css"), read("home/home.js")].join("\n").match(/\/(?:home|vendor)\/[\w./-]+\.\w+/g) ?? [];
    expect(named.length).toBeGreaterThan(4);
    for (const [, own] of read("home/home.js").matchAll(/(?:from |import\()'\.\/([\w.-]+)'/g)) expect(existsSync(join(pub, "home", own!)), own).toBe(true);
    for (const path of named) expect(existsSync(join(pub, path)), path).toBe(true);
    for (const [, icon] of homeData.APPS) expect(existsSync(join(pub, "home/apps", `${icon}.svg`)), icon).toBe(true);
    const logos = new Set(Object.values(homeData.LOGO).filter(Boolean) as string[]);
    for (const logo of logos) expect(existsSync(join(pub, "vendor/maker-logos", `${logo}.svg`)), logo).toBe(true);
    expect(readdirSync(join(pub, "vendor/maker-logos")).filter((f) => f.endsWith(".svg")).length).toBe(logos.size);
  });

  test("scripts come from this site or a Flisk one, and none blocks the first paint", () => {
    for (const tag of read("home.html").match(/<script\b[^>]*\bsrc=[^>]*>/g) ?? []) {
      expect(tag).toMatch(/\sdefer(\s|>)|type="module"/);
      expect(tag).toMatch(/src="(\/home\/|https:\/\/flisk\.(si|sh)\/)/);
    }
  });

  test("all motion stops for people who ask for less", () => {
    expect(read("home/home.css")).toMatch(/@media\(prefers-reduced-motion:reduce\)\{\*,\*::before,\*::after\{animation:none!important;transition:none!important\}/);
  });
});
