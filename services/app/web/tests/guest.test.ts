// The guest AI (src/guest.ts): no key, its own limits, nothing shared with the keyed API. No test calls a real model.
import { describe, expect, it } from "bun:test";
import { agentUpstream } from "../src/anthropic";
import { createGuest, d1GuestCounter, guestAddress, type GuestOptions } from "../src/guest";
import { llmsTxt } from "../src/llms";
import { d1 } from "./fixtures/guest-db";

const hi = { messages: [{ role: "user", content: "hi" }] };
const ask = (body: unknown = hi, headers: Record<string, string> = {}) =>
  new Request("https://i.test/v1/guest/messages", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "1.2.3.4", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

function setup(over: Partial<GuestOptions> = {}) {
  const db = d1();
  const seen: { primary: Array<Record<string, unknown>>; backup: number } = { primary: [], backup: 0 };
  const answer = { choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 100, completion_tokens: 10 } };
  const run = agentUpstream({ ai: { run: async (_m: string, i: Record<string, unknown>) => { seen.primary.push(i); return answer; } } as never, model: "m", publicModel: "flisk-wolf-agent",
    fallback: { key: "SECRET", model: "free", fetchImpl: (async () => { seen.backup++; return Response.json(answer); }) as unknown as typeof fetch } });
  return { db, seen, guest: createGuest({ run, counter: d1GuestCounter(db), secret: () => "s", dailyLimit: 3, totalLimit: 5, dailyNeurons: 1000, perInputToken: 1, perOutputToken: 1, ...over }) };
}
const why = async (r: Response) => ((await r.json()) as { error: { message: string } }).error.message;

describe("guest AI", () => {
  it("answers with no key, caps the answer and stores no address", async () => {
    const { guest, seen, db } = setup();
    const r = await guest.handle(ask({ ...hi, max_tokens: 99999 }));
    expect(r.status).toBe(200);
    expect(((await r.json()) as { content: Array<{ text: string }> }).content[0]?.text).toBe("ok");
    expect(seen.primary[0]?.max_tokens).toBe(700);
    const rows = db.sql.query("SELECT * FROM guest_days").all();
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).not.toContain("1.2.3.4");
  });
  it("answers under its public name, not the model asked for, also from a backup, and llms.txt says so (#235)", async () => {
    const { guest } = setup();
    const r = await guest.handle(ask({ ...hi, model: "flisk-wolf-chat" }));
    expect(((await r.json()) as { model: string }).model).toBe("flisk-wolf-agent");
    const spent = setup({ dailyNeurons: 0 }); // only a backup may answer
    expect(((await (await spent.guest.handle(ask())).json()) as { model: string }).model).toBe("flisk-wolf-agent");
    expect(spent.seen.backup).toBe(1);
    expect(llmsTxt("https://i.test")).toContain("`model` is ignored: every answer comes from flisk-wolf-agent");
  });
  it("stops a visitor at their share, and they do not use up the others' requests", async () => {
    const { guest, seen } = setup();
    for (let i = 0; i < 3; i++) expect((await guest.handle(ask())).status).toBe(200);
    for (let i = 0; i < 4; i++) { const r = await guest.handle(ask()); expect(r.status).toBe(429); expect(await why(r)).toContain("your daily limit of 3"); }
    for (let i = 0; i < 2; i++) expect((await guest.handle(ask(hi, { "cf-connecting-ip": "5.6.7.8" }))).status).toBe(200);
    expect(seen.primary).toHaveLength(5);
  });
  it("stops everybody at the ceiling", async () => {
    const { guest, seen } = setup({ totalLimit: 2 });
    for (const ip of ["a", "b"]) expect((await guest.handle(ask(hi, { "cf-connecting-ip": ip }))).status).toBe(200);
    const r = await guest.handle(ask(hi, { "cf-connecting-ip": "c" }));
    expect(r.status).toBe(429);
    expect(Number(r.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await why(r)).toContain("everybody");
    expect(seen.primary).toHaveLength(2);
  });
  it("uses only the free backup once its part of the allowance is spent", async () => {
    const { guest, seen } = setup({ dailyNeurons: 110 }); // one answer costs 110
    await guest.handle(ask()); await guest.handle(ask());
    expect(seen.primary).toHaveLength(1);
    expect(seen.backup).toBe(1);
  });
  it("starts again the next day", async () => {
    let t = Date.parse("2026-12-17T23:59:00Z");
    const { guest } = setup({ dailyLimit: 1, now: () => t });
    expect((await guest.handle(ask())).status).toBe(200);
    expect((await guest.handle(ask())).status).toBe(429);
    t = Date.parse("2026-12-18T00:01:00Z");
    expect((await guest.handle(ask())).status).toBe(200);
  });
  it("refuses web pages, pictures, big, empty and broken requests before any model or counter", async () => {
    const { guest, seen, db } = setup();
    const image = { messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: "AA" } }] }] };
    expect((await guest.handle(ask(hi, { origin: "https://evil.test" }))).status).toBe(403);
    expect((await guest.handle(ask(image))).status).toBe(400);
    expect((await guest.handle(ask({ messages: [{ role: "user", content: "x".repeat(40_000) }] }))).status).toBe(413);
    for (const b of ["{", "null", { messages: [] }, { messages: "hi" }]) expect((await guest.handle(ask(b))).status).toBe(400);
    expect((await guest.handle(new Request("https://i.test/v1/guest/messages"))).status).toBe(405);
    expect(seen.primary).toHaveLength(0);
    expect(db.sql.query("SELECT * FROM guest_days").all()).toHaveLength(0);
  });
  it("never says why a provider failed", async () => {
    const run = agentUpstream({ ai: { run: async () => { throw new Error("account 123 key SECRET"); } } as never, model: "m", publicModel: "p" });
    const r = await setup({ run }).guest.handle(ask());
    expect(r.status).toBe(503);
    expect(await why(r)).toBe("the free AI is busy; try again in a minute");
  });
  it("counts one IPv6 network as one visitor", () => {
    expect(guestAddress("2001:0db8:1:2:aaaa::1")).toBe("2001:db8:1:2");
    expect(guestAddress("2001:db8:1:2:bbbb:cccc:dddd:eeee")).toBe("2001:db8:1:2");
    expect(guestAddress("2001:db8::1")).toBe("2001:db8:0:0");
    expect(guestAddress("1.2.3.4")).toBe("1.2.3.4");
  });
});
