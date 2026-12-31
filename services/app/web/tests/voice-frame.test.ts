// The voice frame (src/voice-frame.ts): what it may load, who may put it in, and the backup on /v1/guest/transcribe.
// Hearing itself is tried in a real browser with a recorded voice: scripts/voice-check.mjs.
import { describe, expect, it, mock } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { d1GuestCounter } from "../src/guest";
import { createGuestSpeech } from "../src/guest-speech";
import { VOICE_FRAME_CSP, voiceFrameHtml, voiceTryHtml } from "../src/voice-frame";
import files from "../src/voice-files.json";
import { d1 } from "./fixtures/guest-db";
import { wav } from "./guest-speech.test";

mock.module("../../../../deploy/Modelfile", () => ({ default: "FROM test" }));
const { default: worker } = await import("../src/worker");
const pub = join(import.meta.dir, "../public");
const js = (name: string) => readFileSync(join(pub, "voice/static", name), "utf8");

describe("voice frame", () => {
  it("is served with a microphone, to Flisk's pages only, and loads nothing from others", async () => {
    const res = await worker.fetch(new Request("https://inference.flisk.si/voice/frame"), {} as never);
    expect(res.status).toBe(200);
    expect(res.headers.get("permissions-policy")).toContain("microphone=(self)");
    expect(res.headers.get("content-security-policy")).toBe(VOICE_FRAME_CSP);
    expect(/frame-ancestors ([^;]*)/.exec(VOICE_FRAME_CSP)![1].split(" ")).toEqual(["https://*.flisk.si", "http://localhost:*", "http://127.0.0.1:*"]);
    expect(VOICE_FRAME_CSP.replace(/frame-ancestors.*/, "")).not.toContain("http");
    expect(voiceFrameHtml()).not.toMatch(/https?:/);
  });
  it("answers only the page around it, and only a Flisk page", () => {
    const re = new RegExp(/const OK = \/(.*)\/;/.exec(js("frame.js"))![1].replace(/\\\//g, "/"));
    for (const ok of ["https://search.flisk.si", "https://flisk.si", "http://localhost:3000", "http://127.0.0.1:8787"]) expect(re.test(ok)).toBe(true);
    for (const bad of ["https://evil.com", "https://flisk.si.evil.com", "https://evilflisk.si", "http://search.flisk.si", "null"]) expect(re.test(bad)).toBe(false);
    expect(js("frame.js")).toContain("e.source !== parent || !OK.test(e.origin)");
  });
  it("has every script that the pages name", () => {
    for (const src of [voiceFrameHtml(), voiceTryHtml(), js("frame.js")].join("\n").match(/\/voice\/static\/[a-z]+\.js/g)!) expect(existsSync(join(pub, src))).toBe(true);
  });
  // The scripts are classic ones, so a reader and SonarCloud take a name from whichever file has it: a call of a plain function then
  // looks like a promise that nobody waits for.
  it("gives no plain function the name of an async one in another script", () => {
    const made = readdirSync(join(pub, "voice/static"))
      .filter((f) => f.endsWith(".js"))
      .flatMap((file) => [...js(file).matchAll(/^(async )?function (\w+)/gm)].map((m) => ({ file, waits: !!m[1], name: m[2] })));
    const both = made.filter((a) => a.waits && made.some((b) => !b.waits && b.file !== a.file && b.name === a.name));
    expect(both.map((a) => a.name)).toEqual([]);
  });
  it("knows a pinned file for every language", () => {
    expect(files.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(files.path).toBe(`${files.commit}-${files.partBytes / 1024 / 1024}m`); // browsers keep the files for a year
    expect(files.partBytes).toBeLessThan(25 * 1024 * 1024); // the most Cloudflare takes for one static file
    for (const f of Object.values(files.files)) expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
    for (const pack of Object.values(files.languages)) expect(Object.keys(files.files)).toContain(pack);
    for (const l of ["en", "uk", "sl"]) expect(Object.keys(files.languages)).toContain(l);
  });
});

describe("the backup for the voice frame", () => {
  const ours = "https://i.test";
  function setup(totalSeconds = 6) {
    const db = d1(), seen: Array<Record<string, unknown>> = [];
    const ai = { run: async (_m: string, i: unknown) => { seen.push(i as never); return { text: "hello" }; } } as never;
    const speech = createGuestSpeech({ ai, model: "w", counter: d1GuestCounter(db), secret: () => "s", dailySeconds: 100, totalSeconds: 100, page: { origin: ours, totalSeconds } });
    const ask = (origin: string | null, seconds = 2) => speech.handle(new Request("https://i.test/v1/guest/transcribe", { method: "POST", headers: origin ? { origin } : {}, body: wav(seconds) as BodyInit }));
    return { ask, seen, db };
  }
  it("answers our own page and no other", async () => {
    const { ask, seen } = setup();
    expect((await ask(ours)).status).toBe(200);
    for (const other of ["https://search.flisk.si", "https://evil.test", "null"]) expect((await ask(other)).status).toBe(403);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.vad_filter).toBe(true);
    expect(seen[0]?.initial_prompt).toBeUndefined(); // that hint is for browser commands
  });
  it("has a ceiling of its own, so web visitors leave Control its seconds", async () => {
    const { ask } = setup();
    for (const status of [200, 200, 200, 429]) expect((await ask(ours)).status).toBe(status);
    expect((await ask(null)).status).toBe(200);
  });
  it("is off when its ceiling is 0", async () => expect((await setup(0).ask(ours)).status).toBe(403));
});
