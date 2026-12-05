import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fallbackConfig } from "../src/fallback";
import { fileStore } from "../src/file-store";
import { createPortal, type GithubUser } from "../src/portal";
import { workersAiUpstream } from "../src/workers-ai";

// The fallback chat model (src/fallback.ts) next to Wolf: its own limits, counted apart in both directions.
const BASE = "http://portal.test";
const LITE = "flisk-wolf-chat-lite";
const MINI = "@cf/mistralai/mistral-small-3.1-24b-instruct";
const ME: GithubUser = { id: 4242, login: "octocat", name: "Octo Cat", avatar_url: "https://example.com/a.png" };
const LITE_CFG = { publicModel: LITE, dailyLimit: 300, dailyNeurons: 2000, perInputToken: 0.06, perOutputToken: 0.0909, maxOutputTokens: 1024 };
let dir: string;

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "fallback-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

// Wolf answers from a fetch stub, as in portal.test.ts. The fallback runs through the real Workers AI upstream on a fake binding.
const wolfFetch = (async (_input: RequestInfo | URL) => new Response(JSON.stringify({ ok: true, usage: { prompt_tokens: 10, completion_tokens: 5 } }), { headers: { "content-type": "application/json" } })) as typeof fetch;
const sseOf = (events: object[]) => new ReadableStream<Uint8Array>({
  start(c) {
    const e = new TextEncoder();
    for (const ev of events) c.enqueue(e.encode(`data: ${JSON.stringify(ev)}\n\n`));
    c.enqueue(e.encode("data: [DONE]\n\n"));
    c.close();
  },
});
type Ran = { model: string; input: Record<string, unknown> };
function liteUp(seen: Ran[] = [], usage = { prompt_tokens: 10, completion_tokens: 5 }) {
  return workersAiUpstream({
    ai: { run: async (model, input) => { seen.push({ model, input }); return input.stream ? sseOf([{ response: "Hel" }, { response: "lo", usage }]) : { response: "hi", usage }; } },
    model: MINI, publicModel: LITE, prelude: [], maxTokens: 1024,
  });
}
function make(extra: Partial<Parameters<typeof createPortal>[0]> = {}) {
  return createPortal({
    publicUrl: BASE, upstreamUrl: "http://upstream.test", store: fileStore(dir), indexHtml: () => "<h1>Inference</h1>",
    devLogin: async () => ME, fetchImpl: wolfFetch, ratePerMinute: 10_000, allowedModels: ["flisk-wolf", LITE], ...extra,
  });
}
async function keyFor(p: ReturnType<typeof make>, name = "test"): Promise<string> {
  const login = await p.fetch(new Request(BASE + "/auth/dev"));
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
  const res = await p.fetch(new Request(BASE + "/api/keys", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ name }) }));
  return ((await res.json()) as { key: string }).key;
}
const ask = (p: ReturnType<typeof make>, key: string, model: string, extra: object = {}) =>
  p.fetch(new Request(BASE + "/v1/chat/completions", { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify({ model, messages: [{ role: "user", content: "hi" }], ...extra }) }));
const errorOf = async (res: Response) => ((await res.json()) as { error: { message: string } }).error.message;

describe("config: offered only when both vars are set", () => {
  it("is not offered without FALLBACK_MODEL or FALLBACK_BASE_MODEL", () => {
    expect(fallbackConfig({})).toBeUndefined();
    expect(fallbackConfig({ FALLBACK_MODEL: LITE })).toBeUndefined();
    expect(fallbackConfig({ FALLBACK_BASE_MODEL: MINI })).toBeUndefined();
    expect(fallbackConfig({ FALLBACK_MODEL: " ", FALLBACK_BASE_MODEL: MINI })).toBeUndefined();
  });
  it("defaults to 300 requests a key a day and 2000 neurons a day, and reads overrides", () => {
    expect(fallbackConfig({ FALLBACK_MODEL: LITE, FALLBACK_BASE_MODEL: MINI })).toEqual({ publicModel: LITE, baseModel: MINI, dailyLimit: 300, dailyNeurons: 2000 });
    expect(fallbackConfig({ FALLBACK_MODEL: LITE, FALLBACK_BASE_MODEL: MINI, FALLBACK_DAILY_LIMIT: "50", FALLBACK_DAILY_NEURONS: "900" })).toMatchObject({ dailyLimit: 50, dailyNeurons: 900 });
  });
  it("is absent from /v1/models and refused as a model when the portal is not given one", async () => {
    const p = make({ allowedModels: ["flisk-wolf"] });
    const key = await keyFor(p);
    const list = (await (await p.fetch(new Request(BASE + "/v1/models", { headers: { authorization: `Bearer ${key}` } }))).json()) as { data: Array<{ id: string }> };
    expect(list.data.map((m) => m.id)).toEqual(["flisk-wolf"]);
    expect((await ask(p, key, LITE)).status).toBe(400);
  });
  it("is listed in /v1/models when offered", async () => {
    const p = make({ fallback: { ...LITE_CFG, upstream: liteUp() } });
    const key = await keyFor(p);
    const list = (await (await p.fetch(new Request(BASE + "/v1/models", { headers: { authorization: `Bearer ${key}` } }))).json()) as { data: Array<{ id: string }> };
    expect(list.data.map((m) => m.id)).toEqual(["flisk-wolf", LITE]);
  });
});

describe("the fallback model on POST /v1/chat/completions", () => {
  it("answers in the OpenAI shape and counts the call only in its own counters", async () => {
    const p = make({ fallback: { ...LITE_CFG, upstream: liteUp() } });
    const key = await keyFor(p);
    const res = await ask(p, key, LITE, { max_tokens: 99999, temperature: 0, reasoning_effort: "low" });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { model: string; choices: Array<{ message: { content: string } } > }).model).toBe(LITE);
    const db = await fileStore(dir).load();
    expect(db.total).toBeUndefined();
    expect(db.neurons).toBeUndefined();
    const days = Object.values(db.fallback ?? {});
    expect(days).toHaveLength(1);
    expect(Object.values(days[0].requests)).toEqual([1]);
    expect(days[0].neurons).toBeCloseTo(10 * 0.06 + 5 * 0.0909);
    expect(db.keys[0].daily ?? {}).toEqual({});
  });
  it("streams its answer, ends with [DONE], and counts the call once the stream ends", async () => {
    const p = make({ fallback: { ...LITE_CFG, upstream: liteUp() } });
    const key = await keyFor(p);
    const res = await ask(p, key, LITE, { stream: true });
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const text = await res.text();
    expect(text).toContain('"content":"Hel"');
    expect(text.trim().endsWith("data: [DONE]")).toBe(true);
    const days = Object.values((await fileStore(dir).load()).fallback ?? {});
    expect(Object.values(days[0].requests)).toEqual([1]);
  });
  it("has its own daily limit per key, 300 by default: the 301st call is a 429 that says so, and another key is not affected", async () => {
    expect(fallbackConfig({ FALLBACK_MODEL: LITE, FALLBACK_BASE_MODEL: MINI })?.dailyLimit).toBe(300);
    const p = make({ fallback: { ...LITE_CFG, dailyLimit: 300, upstream: liteUp() } });
    const key = await keyFor(p);
    for (let i = 0; i < 300; i++) expect((await ask(p, key, LITE)).status).toBe(200);
    const over = await ask(p, key, LITE);
    expect(over.status).toBe(429);
    expect(over.headers.get("content-type")).toContain("application/json");
    expect(await errorOf(over)).toContain("daily limit of 300");
    expect(await errorOf(await ask(p, key, LITE))).toContain("resets at 00:00 UTC");
    expect((await ask(p, await keyFor(p, "second"), LITE)).status).toBe(200);
  });
  it("has its own neuron budget: a call that could cross it is refused before it runs, and Wolf still answers", async () => {
    const seen: Ran[] = [];
    // Each call here spends about 105 neurons and is checked against about 95 more (its output cap at the dearest rate).
    const p = make({ fallback: { ...LITE_CFG, dailyNeurons: 120, upstream: liteUp(seen, { prompt_tokens: 1000, completion_tokens: 500 }) } });
    const key = await keyFor(p);
    expect((await ask(p, key, LITE)).status).toBe(200);
    const second = await ask(p, key, LITE);
    expect(second.status).toBe(429);
    expect(await errorOf(second)).toContain("daily budget is used up");
    expect(seen).toHaveLength(1);
    expect((await ask(p, key, "flisk-wolf")).status).toBe(200);
  });
  it("has its own per-minute limit, apart from Wolf's", async () => {
    const p = make({ ratePerMinute: 2, fallback: { ...LITE_CFG, upstream: liteUp() } });
    const key = await keyFor(p);
    expect((await ask(p, key, "flisk-wolf")).status).toBe(200);
    expect((await ask(p, key, "flisk-wolf")).status).toBe(200);
    expect((await ask(p, key, "flisk-wolf")).status).toBe(429);
    expect((await ask(p, key, LITE)).status).toBe(200);
    expect((await ask(p, key, LITE)).status).toBe(200);
    expect((await ask(p, key, LITE)).status).toBe(429);
  });
});

describe("independence from Wolf, in both directions", () => {
  it("Wolf's neuron budget being used up does not block the fallback", async () => {
    const p = make({ dailyNeurons: { budget: 1, perInputToken: 1, perOutputToken: 1 }, fallback: { ...LITE_CFG, upstream: liteUp() } });
    const key = await keyFor(p);
    expect((await ask(p, key, "flisk-wolf")).status).toBe(429); // Wolf's budget refuses at once
    expect((await ask(p, key, LITE)).status).toBe(200);
  });
  it("the fallback's own limits do not block Wolf, and the fallback's calls do not count toward Wolf's shared total", async () => {
    const p = make({ dailyLimit: 2, fallback: { ...LITE_CFG, dailyLimit: 1, upstream: liteUp() } });
    const key = await keyFor(p);
    expect((await ask(p, key, LITE)).status).toBe(200);
    const fallbackOver = await ask(p, key, LITE);
    expect(fallbackOver.status).toBe(429);
    expect(await errorOf(fallbackOver)).toContain("flisk-wolf-chat-lite");
    expect((await ask(p, key, "flisk-wolf")).status).toBe(200); // Wolf's total is 1 of 2: the fallback's call is not in it
    expect((await ask(p, key, "flisk-wolf")).status).toBe(200);
    const wolfOver = await ask(p, key, "flisk-wolf");
    expect(wolfOver.status).toBe(429);
    expect(await errorOf(wolfOver)).toContain("shared daily limit of 2");
  });
  it("Wolf's calls do not use up the fallback's daily count", async () => {
    const p = make({ fallback: { ...LITE_CFG, dailyLimit: 1, upstream: liteUp() } });
    const key = await keyFor(p);
    for (let i = 0; i < 3; i++) expect((await ask(p, key, "flisk-wolf")).status).toBe(200);
    expect((await ask(p, key, LITE)).status).toBe(200);
  });
  it("Wolf's per-minute limit does not block the fallback", async () => {
    const p = make({ ratePerMinute: 1, fallback: { ...LITE_CFG, upstream: liteUp() } });
    const key = await keyFor(p);
    expect((await ask(p, key, "flisk-wolf")).status).toBe(200);
    expect((await ask(p, key, "flisk-wolf")).status).toBe(429);
    expect((await ask(p, key, LITE)).status).toBe(200);
  });
});
