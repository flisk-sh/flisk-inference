import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKUP_HEADER, withBackup } from "../src/backup";
import { fileStore } from "../src/file-store";
import { createPortal, type PortalOptions } from "../src/portal";
import { type UsageReport, usageReporter } from "../src/usage";

const MODELS = { "flisk-wolf": "@cf/base/wolf", "flisk-lite": "@cf/base/lite", "flisk-agent": "@cf/base/agent" };
const answer = (extra: object = {}) => Response.json({ choices: [{ message: { content: "free" } }], usage: { prompt_tokens: 12, completion_tokens: 5 }, ...extra });
let warn: ReturnType<typeof spyOn>;
beforeEach(() => { warn = spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => { warn.mockRestore(); });

async function make(over: Partial<PortalOptions> = {}, report?: (r: UsageReport[]) => Promise<{ ok: boolean }>) {
  const store = fileStore(mkdtempSync(join(tmpdir(), "usage-")));
  for (const [id, userId] of [["mine", "7"], ["app", "99"], ["preview", "bootstrap"]])
    await store.addKey({ id, userId, name: id, hash: createHash("sha256").update(id).digest("hex"), prefix: "p", last4: "4444", created: "", lastUsed: null, requests: 0, input: 0, output: 0, revoked: false });
  const told: UsageReport[] = [];
  const asChat: UsageReport[] = [];
  const binding = { report: report ?? (async (r: UsageReport[]) => { told.push(...r); return { ok: true }; }) };
  const later: Promise<unknown>[] = [];
  const portal = createPortal({ publicUrl: "http://portal.test", store, allowedModels: ["flisk-wolf", "flisk-lite"], indexHtml: () => "", upstream: async () => answer(), usage: { report: usageReporter(binding, ["99"], 50, { report: async (r) => { asChat.push(...r); return { ok: true }; } }), models: MODELS }, ...over });
  const post = (key: string, path: string, body: object, headers: Record<string, string> = {}) => portal.fetch(new Request(`http://portal.test${path}`, { method: "POST", headers: { authorization: `Bearer ${key}`, ...headers }, body: JSON.stringify(body) }), (work) => { later.push(work); });
  const chat = (key = "mine", body: object = {}) => post(key, "/v1/chat/completions", { model: "flisk-wolf", messages: [{ role: "user", content: "my secret words" }], ...body });
  const short = () => told.map((r) => [r.person, r.meter, r.amount, r.model, r.provider, r.pays]);
  return { store, later, told, asChat, short, chat, post };
}

describe("what Flisk Usage is told", () => {
  it("the tokens of an answer, with the model that ran, and no words", async () => {
    const w = await make();
    expect((await w.chat()).status).toBe(200);
    expect(w.short()).toEqual([[7, "tokens_in", 12, "@cf/base/wolf", "workers-ai", "flisk"], [7, "tokens_out", 5, "@cf/base/wolf", "workers-ai", "flisk"]]);
    expect(w.told[0].id).toBe(w.told[1].id);
    expect(JSON.stringify(w.told)).not.toContain("secret");
  });
  it("a streamed answer once, when it ends", async () => {
    const w = await make({ upstream: async () => new Response('data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: {"usage":{"prompt_tokens":3,"completion_tokens":4}}\n\ndata: [DONE]\n\n', { headers: { "content-type": "text/event-stream" } }) });
    await (await w.chat("mine", { stream: true })).text();
    expect(w.told.map((r) => r.amount)).toEqual([3, 4]);
  });
  it("nobody for the key of one of Flisk's own apps, or of a preview", async () => {
    const w = await make();
    await w.chat("app"); await w.chat("preview");
    expect(w.told.map((r) => r.person)).toEqual([undefined, undefined, undefined, undefined]);
  });
  it("an answer of Flisk Chat for the person it names, once and as Chat's", async () => {
    const w = await make();
    const ask = (key: string, forWhom: string) => w.post(key, "/v1/chat/completions", { model: "flisk-wolf", messages: [{ role: "user", content: "hi" }] }, { "x-flisk-usage-for": forWhom });
    await ask("app", "chat:42"); await ask("app", "chat:");
    expect(w.asChat.map((r) => [r.person, r.meter, r.amount, r.model])).toEqual([[42, "tokens_in", 12, "@cf/base/wolf"], [42, "tokens_out", 5, "@cf/base/wolf"], [undefined, "tokens_in", 12, "@cf/base/wolf"], [undefined, "tokens_out", 5, "@cf/base/wolf"]]);
    expect(w.told).toEqual([]);
    // Another person's key cannot write into somebody's numbers, and a name that is no number is nobody.
    await ask("mine", "chat:42"); await ask("app", "chat:4x");
    expect(w.asChat).toHaveLength(4);
    expect(w.told.map((r) => r.person)).toEqual([7, 7, undefined, undefined]);
  });
  it("a person in Chat never pays for the provider that our account saved", async () => {
    const got: UsageReport[] = [];
    const chat = { report: async (r: UsageReport[]) => { got.push(...r); return { ok: true }; } };
    const report = usageReporter(chat, ["99"], 50, chat);
    await report({ userId: "99", for: "chat:42", input: 1, provider: "openai", own: true });
    await report({ userId: "7", for: "chat:42", input: 1, provider: "openai", own: true });
    expect(got.map((r) => [r.person, r.pays])).toEqual([[42, "flisk"], [7, "own_account"]]);
  });
  it("no model when the backup answered, so it gets no wrong price", async () => {
    const over = await make({ upstream: async () => new Response("{}", { status: 429 }), dailyLimit: 5, overflow: { dailyLimit: 5, upstream: async () => answer() } });
    await over.chat();
    expect(over.short()[0]).toEqual([7, "tokens_in", 12, undefined, "backup", "flisk"]);
    const lite = await make({ fallback: { publicModel: "flisk-lite", upstream: withBackup(async () => new Response("", { status: 429 }), async () => answer()), dailyLimit: 9, dailyNeurons: 999, perInputToken: 0, perOutputToken: 0, maxOutputTokens: 9 } });
    const res = await lite.chat("mine", { model: "flisk-lite" });
    expect(res.headers.has(BACKUP_HEADER)).toBe(false);
    expect(lite.short()[0]).toEqual([7, "tokens_in", 12, undefined, "backup", "flisk"]);
  });
  it("the small chat model and the agent under their own models", async () => {
    const run = async () => ({ ok: true as const, backup: false, message: { model: "flisk-agent" }, usage: { prompt_tokens: 1, completion_tokens: 2 } });
    const w = await make({ agent: { run, dailyLimit: 9, maxBody: 9999 }, fallback: { publicModel: "flisk-lite", upstream: async () => answer(), dailyLimit: 9, dailyNeurons: 999, perInputToken: 0, perOutputToken: 0, maxOutputTokens: 9 } });
    await w.chat("mine", { model: "flisk-lite" });
    await w.post("mine", "/v1/messages", { messages: [{ role: "user", content: "hi" }] });
    expect(w.told.map((r) => [r.model, r.amount])).toEqual([["@cf/base/lite", 12], ["@cf/base/lite", 5], ["@cf/base/agent", 1], ["@cf/base/agent", 2]]);
  });
  it("one call when the model did not say how many tokens", async () => {
    const w = await make({ upstream: async () => answer({ usage: undefined }) });
    await w.chat();
    expect(w.short()).toEqual([[7, "calls", 1, "@cf/base/wolf", "workers-ai", "flisk"]]);
  });
  it("nothing for a call that failed", async () => {
    const w = await make({ upstream: async () => new Response("{}", { status: 503 }) });
    expect((await w.chat()).status).toBe(503);
    expect(w.told).toEqual([]);
  });
});

describe("an answer does not depend on Flisk Usage", () => {
  const broken: [string, (r: UsageReport[]) => Promise<{ ok: boolean }>][] = [["is down", async () => { throw new Error("down"); }], ["hangs", () => new Promise(() => {})], ["refuses", async () => ({ ok: false })]];
  for (const [how, report] of broken) it(`when it ${how}`, async () => {
    const w = await make({}, report);
    expect((await w.chat()).status).toBe(200);
    expect(w.later).toHaveLength(1);
    await Promise.all(w.later);
    expect(warn).toHaveBeenCalledTimes(1);
    expect((await w.store.load()).keys.find((k) => k.id === "mine")?.input).toBe(12);
  });
  it("and does not wait for it", async () => {
    let done = false;
    const w = await make({ usage: { models: MODELS, report: () => new Promise((r) => setTimeout(() => { done = true; r(); }, 100)) } });
    expect((await w.chat()).status).toBe(200);
    expect(done).toBe(false);
  });
  it("when there is no binding", async () => {
    const w = await make({ usage: undefined });
    expect((await w.chat()).status).toBe(200);
  });
});
