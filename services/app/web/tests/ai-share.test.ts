// The one ceiling over every Workers AI call of this service (src/ai-share.ts), on the real migration.
import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { expect, test } from "bun:test";
import { aboutNeurons, sharedAi } from "../src/ai-share";
import type { D1 } from "../src/d1-store";
import { modelFailure } from "../src/workers-ai";

const MODEL = "@cf/mistralai/mistral-small-3.1-24b-instruct";
const RATE: [number, number] = [0.031876, 0.050488];
const input = { messages: [{ role: "user", content: "a".repeat(3000) }], max_tokens: 1000 };
const about = aboutNeurons(MODEL, input, RATE);

function setup(run: () => Promise<unknown>, budget: number, now: () => number = () => Date.parse("2026-12-25T10:00:00Z")) {
  const sql = new Database(":memory:");
  sql.run(readFileSync(new URL("../migrations/0011_ai_share.sql", import.meta.url), "utf8"));
  const db = { prepare: (q: string) => ({ bind: (...v: never[]) => ({ first: async () => sql.query(q).get(...v) ?? null, run: async () => sql.query(q).run(...v) }) }) } as unknown as D1;
  const spent = (day = "2026-12-25") => (sql.query("SELECT neurons FROM ai_share WHERE day = ?").get(day) as { neurons: number } | null)?.neurons ?? 0;
  return { ai: sharedAi({ run }, db, budget, () => RATE, now), spent };
}

test("stops at the budget with an error the routes read as 'used up', and starts again the next day", async () => {
  let calls = 0;
  let at = Date.parse("2026-12-25T10:00:00Z");
  const { ai, spent } = setup(async () => { calls++; return { response: "hi" }; }, about * 1.5, () => at);
  await ai.run(MODEL, input);
  await ai.run(MODEL, input);
  const refused = await ai.run(MODEL, input).catch((e) => e);
  expect(calls).toBe(2);
  expect(spent()).toBeCloseTo(about * 2);
  expect(modelFailure(refused).status).toBe(429);
  at = Date.parse("2026-12-26T00:00:01Z");
  await ai.run(MODEL, input);
  expect(calls).toBe(3);
});

test("calls at the same time cannot all take the last part", async () => {
  const { ai } = setup(async () => ({ response: "hi" }), about * 0.5);
  const done = await Promise.allSettled([1, 2, 3].map(() => ai.run(MODEL, input)));
  expect(done.filter((d) => d.status === "fulfilled").length).toBe(1);
});

test("counts the tokens an answer used, and nothing for a call that failed", async () => {
  const used = setup(async () => ({ response: "hi", usage: { prompt_tokens: 1000, completion_tokens: 100 } }), 1000);
  await used.ai.run(MODEL, input);
  expect(used.spent()).toBeCloseTo(36.9248);
  const failed = setup(async () => { throw new Error("down"); }, 1000);
  await expect(failed.ai.run(MODEL, input)).rejects.toThrow("down");
  expect(failed.spent()).toBeCloseTo(0);
});

test("a stream is passed on unchanged and counted by its last line, or by the guess", async () => {
  const text = 'data: {"response":"Hi"}\n\ndata: {"response":"","usage":{"prompt_tokens":1000,"completion_tokens":100}}\n\ndata: [DONE]\n\n';
  const s = setup(async () => new Response(text).body, 1000);
  expect(await new Response((await s.ai.run(MODEL, input)) as ReadableStream).text()).toBe(text);
  expect(s.spent()).toBeCloseTo(36.9248);
  const silent = setup(async () => new Response("data: [DONE]\n\n").body, 1000);
  await new Response((await silent.ai.run(MODEL, input)) as ReadableStream).text();
  expect(silent.spent()).toBeCloseTo(about);
});

test("sound is counted by its length, a picture by its steps", async () => {
  const { ai, spent } = setup(async () => ({ text: "hi", transcription_info: { duration: 60 } }), 1000);
  await ai.run("@cf/openai/whisper-large-v3-turbo", { audio: "A".repeat(400_000) });
  expect(spent()).toBeCloseTo(46.63);
  expect(aboutNeurons("@cf/black-forest-labs/flux-1-schnell", { prompt: "a house", steps: 4 }, RATE)).toBeCloseTo(57.6);
});

test("a counter that is down does not stop the service", async () => {
  const db = { prepare: () => { throw new Error("no such table"); } } as unknown as D1;
  expect(await sharedAi({ run: async () => "ok" }, db, 1000, () => RATE).run(MODEL, input)).toBe("ok");
});
