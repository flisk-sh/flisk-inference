import { describe, expect, it } from "bun:test";
import { BUSY_HEADER, freeBackup, modelList, withBackup } from "../src/backup";
import { workersAiProbe } from "../src/workers-ai";

const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });
const hi = post({ model: "chat", messages: [{ role: "user", content: "hi" }] });
const answer = (content: string, finish = "stop") => Response.json({ choices: [{ message: { content }, finish_reason: finish }], usage: { prompt_tokens: 5, completion_tokens: 2 } });
function make(replies: Record<string, () => Response>, now?: () => number, models = ["a", "b", "c", "d"]) {
  const asked: string[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const model = url.endsWith("/key") ? "key" : (JSON.parse(String(init.body)) as { models: string[] }).models.join();
    asked.push(model);
    return replies[model]();
  }) as unknown as typeof fetch;
  return { asked, ...freeBackup({ key: "sk-or-test", models, publicModel: "flisk-wolf", preludes: { "flisk-wolf": [], chat: [] }, maxTokens: 2048, fetchImpl, now }) };
}

describe("freeBackup", () => {
  it("names three free models in one request, and the rest in a second when none of them answers", async () => {
    for (const first of [() => new Response("sk-or-test", { status: 429 }), () => answer("")]) {
      const b = make({ "a,b,c": first, d: () => answer("hello", "length") });
      const j = (await (await b.upstream("/v1/chat/completions", hi)).json()) as { model: string; choices: Array<{ message: { content: string }; finish_reason: string }> };
      expect(b.asked).toEqual(["a,b,c", "d"]);
      expect(j.model).toBe("chat");
      expect(j.choices[0]).toMatchObject({ message: { content: "hello" }, finish_reason: "length" });
    }
  });
  it("answers 503 without the provider's text when every model fails, and is unhealthy for five minutes", async () => {
    let clock = 0;
    const bad = () => new Response("sk-or-test", { status: 429 });
    const b = make({ "a,b,c": bad, d: bad, key: () => Response.json({}) }, () => clock);
    expect(await b.healthy(AbortSignal.timeout(1000))).toBe(true);
    const res = await b.upstream("/v1/chat/completions", hi);
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("sk-or-test");
    expect(await b.healthy(AbortSignal.timeout(1000))).toBe(false);
    clock = 5 * 60_000 + 1;
    expect(await b.healthy(AbortSignal.timeout(1000))).toBe(true);
  });
  it("asks nothing for a minute after all were busy", async () => {
    let clock = 0;
    const bad = () => new Response("", { status: 429 });
    const b = make({ "a,b,c": bad, d: bad }, () => clock);
    for (let i = 0; i < 3; i++) expect((await b.upstream("/v1/chat/completions", hi)).status).toBe(503);
    expect(b.asked).toHaveLength(2);
    clock = 60_001;
    await b.upstream("/v1/chat/completions", hi);
    expect(b.asked).toHaveLength(4);
  });
  it("does not repeat a call the caller got wrong", async () => {
    const b = make({});
    expect((await b.upstream("/v1/chat/completions", post({ messages: [] }))).status).toBe(400);
    expect(b.asked).toEqual([]);
  });
  it("is unhealthy when the key is refused", async () => {
    expect(await make({ key: () => new Response("", { status: 401 }) }).healthy(AbortSignal.timeout(1000))).toBe(false);
  });
  // 2026-12-27: the first bytes came, the rest did not, and the time limit ended the reading. That error was caught by nobody: a 500 "server error".
  it("asks the next list when an answer starts and breaks off", async () => {
    const half = () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(" ")); c.error(new DOMException("The operation was aborted due to timeout", "TimeoutError")); } }));
    const b = make({ "a,b,c": half, d: () => answer("hello") });
    expect((await b.upstream("/v1/chat/completions", hi)).status).toBe(200);
    expect(b.asked).toEqual(["a,b,c", "d"]);
    expect((await make({ "a,b,c": half, d: half }).upstream("/v1/chat/completions", hi)).status).toBe(503);
  });
  it("asks free models not to think, and to think little when they refuse that", async () => {
    const sent: Array<{ reasoning: unknown; max_tokens: number }> = [];
    const fetchImpl = (async (_: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      sent.push({ reasoning: body.reasoning, max_tokens: body.max_tokens });
      return body.reasoning.effort === "none" ? new Response("reasoning is mandatory", { status: 400 }) : answer("hello");
    }) as unknown as typeof fetch;
    const b = freeBackup({ key: "k", models: ["a"], publicModel: "flisk-wolf", preludes: { "flisk-wolf": [], chat: [] }, maxTokens: 2048, fetchImpl });
    expect((await b.upstream("/v1/chat/completions", hi)).status).toBe(200);
    expect(sent).toEqual([{ reasoning: { effort: "none" }, max_tokens: 2048 }, { reasoning: { effort: "low" }, max_tokens: 3048 }]);
  });
  it("gives up all lists together after one limit, and says that it was busy", async () => {
    let asked = 0;
    const silent = ((_: string, init: RequestInit) => { asked++; return new Promise((_ok, no) => init.signal?.addEventListener("abort", () => no(init.signal?.reason))); }) as unknown as typeof fetch;
    const b = freeBackup({ key: "k", models: ["a", "b", "c", "d", "e", "f", "g", "h", "i"], publicModel: "flisk-wolf", preludes: { "flisk-wolf": [], chat: [] }, maxTokens: 2048, fetchImpl: silent, listMs: 40, totalMs: 60 });
    const res = await b.upstream("/v1/chat/completions", hi);
    expect(res.status).toBe(503);
    expect(res.headers.get(BUSY_HEADER)).toBe("1");
    expect(asked).toBe(2);
  });
  it("does not call a refused key busy", async () => {
    const no = () => new Response("", { status: 401 });
    const b = make({ "a,b,c": no, d: no });
    for (let i = 0; i < 2; i++) expect((await b.upstream("/v1/chat/completions", hi)).headers.has(BUSY_HEADER)).toBe(false);
  });
  it("reads the model list", () => { expect(modelList(" a, b,")).toEqual(["a", "b"]); expect(modelList("")).toHaveLength(1); });
});

describe("withBackup", () => {
  it("uses the backup only when the allowance is used up", async () => {
    const backup = async () => new Response("backup");
    const from = (status: number) => async () => new Response("primary", { status });
    expect(await (await withBackup(from(429), backup)("/", {})).text()).toBe("backup");
    expect(await (await withBackup(from(502), backup)("/", {})).text()).toBe("primary");
    expect((await withBackup(from(429), undefined)("/", {})).status).toBe(429);
  });
});

describe("the status probe with a backup", () => {
  const probe = (error: string, ok: boolean) => workersAiProbe({ run: async () => { throw new Error(error); } }, "m", { backup: async () => ok })(AbortSignal.timeout(1000));
  it("is up past the allowance only when the backup is", async () => {
    expect(await probe("4006: daily free allocation", true)).toBe(true);
    expect(await probe("4006: daily free allocation", false)).toBe(false);
    expect(await probe("binding unavailable", true)).toBe(false);
  });
});
