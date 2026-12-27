import { Database } from "bun:sqlite";
import { describe, expect, it, spyOn } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type D1, d1Store } from "../src/d1-store";
import { fileStore } from "../src/file-store";
import { createPortal, type PortalOptions, type Store } from "../src/portal";
import { callEvents, PERSON_LIMIT_HEADER } from "../src/trace";

// The limit for one person (docs/adr/0006): over all their keys, never for Flisk's own apps, and never a reason to stop when the count is down.
const MIGRATIONS = join(import.meta.dir, "..", "migrations");
const TODAY = () => new Date().toISOString().slice(0, 10);
function d1() {
  const sql = new Database(":memory:");
  for (const f of readdirSync(MIGRATIONS).sort()) sql.exec(readFileSync(join(MIGRATIONS, f), "utf-8"));
  const stmt = (q: string, v: unknown[] = []): ReturnType<D1["prepare"]> => ({
    bind: (...args) => stmt(q, args),
    first: async <T>() => (sql.query(q).get(...(v as never[])) as T | null) ?? null,
    run: async () => { sql.query(q).run(...(v as never[])); return {}; },
    all: async <T>() => ({ results: sql.query(q).all(...(v as never[])) as T[] }),
  });
  return { sql, store: d1Store({ prepare: (q) => stmt(q), batch: async (list) => { for (const s of list) await s.run(); } }, () => "s") };
}
const STORES: [string, () => Store][] = [["D1", () => d1().store], ["file", () => fileStore(mkdtempSync(join(tmpdir(), "person-")))]];

async function make(store: Store, over: Partial<PortalOptions> = {}, limit: Partial<NonNullable<PortalOptions["personLimit"]>> = {}) {
  const { createHash } = await import("node:crypto");
  for (const [id, user] of [["a1", "7"], ["a2", "7"], ["b1", "8"], ["app", "99"]])
    await store.addKey({ id, userId: user, name: id, hash: createHash("sha256").update(id).digest("hex"), prefix: "p", last4: "4444", created: "", lastUsed: null, requests: 0, input: 0, output: 0, revoked: false });
  const portal = createPortal({
    publicUrl: "http://portal.test", store, allowedModels: ["flisk-wolf"], indexHtml: () => "", ratePerMinute: 1000,
    personLimit: { perDay: 2, ours: ["99"], refuse: true, ...limit },
    upstream: async () => Response.json({ choices: [{ message: { content: "free" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }),
    ...over,
  });
  const chat = (key: string) => portal.fetch(new Request("http://portal.test/v1/chat/completions", { method: "POST", headers: { authorization: `Bearer ${key}` }, body: JSON.stringify({ model: "flisk-wolf", messages: [{ role: "user", content: "hi" }] }) }));
  const statuses = async (...keys: string[]) => { const out: number[] = []; for (const k of keys) out.push((await chat(k)).status); return out; };
  return { portal, chat, statuses };
}

for (const [name, open] of STORES) {
  describe(`the limit for one person, ${name}`, () => {
    it("counts all keys of an account together, and nobody else's", async () => {
      const { statuses, chat } = await make(open());
      expect(await statuses("a1", "a2", "a1", "a2", "b1")).toEqual([200, 200, 429, 429, 200]);
      const { error } = (await (await chat("a1")).json()) as { error: { code: string; message: string } };
      expect(error.code).toBe("person_limit_reached");
      expect(error.message).toContain("?section=model");
    });
    it("lets no more through when requests come at once", async () => {
      const { chat } = await make(open());
      const got = await Promise.all(Array.from({ length: 6 }, () => chat("a1")));
      expect(got.filter((r) => r.status === 200)).toHaveLength(2);
    });
    it("never refuses the account of Flisk's own apps", async () => {
      const { statuses } = await make(open());
      expect(await statuses("app", "app", "app", "app")).toEqual([200, 200, 200, 200]);
    });
    it("gives a request back when no answer came", async () => {
      const store = open();
      const { statuses } = await make(store, { upstream: async () => new Response("{}", { status: 503 }) });
      expect(await statuses("a1", "a1", "a1")).toEqual([503, 503, 503]);
      expect((await store.personDay(TODAY()))["7"]).toBe(0);
    });
    it("does not count a request that the shared limit refused", async () => {
      const store = open();
      const { statuses } = await make(store, { dailyLimit: 1 });
      expect(await statuses("b1", "a1")).toEqual([200, 429]);
      expect(await store.personDay(TODAY())).toEqual({ "8": 1 });
    });
    it("only counts while refusing is off, and shows both sides in numbers", async () => {
        const store = open();
        await store.takePerson("99", new Date(Date.now() - 86_400_000).toISOString().slice(0, 10), 2);
        const { portal, statuses } = await make(store, {}, { refuse: false });
        expect(await statuses("a1", "a2", "a1", "a1", "app")).toEqual([200, 200, 200, 200, 200]);
        expect(await (await portal.fetch(new Request("http://portal.test/api/person-limit"))).json()).toEqual({ perDay: 2, refuse: false, people: { requests: 4, atLimit: 1 }, ours: { requests: 1 },
          yesterday: { people: { requests: 0, atLimit: 0 }, ours: { requests: 1 } } });
        const cfg = (await (await portal.fetch(new Request("http://portal.test/api/config"))).json()) as { limits: object };
        expect(cfg.limits).not.toHaveProperty("perPerson"); // the console must not promise a limit that is not on
    });
  });
}

const words = (...parts: (string | Error)[]) => new ReadableStream<Uint8Array>({
  pull(c) {
    const p = parts.shift();
    if (p === undefined) c.close();
    else if (p instanceof Error) c.error(p);
    else c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: p } }] })}\n\n`));
  },
});
const EMPTY = { choices: [{ message: { content: "" } }] };
for (const [what, answer, count] of [
  ["a stream with words", () => new Response(words("", "hi"), { headers: { "content-type": "text/event-stream" } }), 1],
  ["a stream that breaks after its first word", () => new Response(words("hi", new Error("gone")), { headers: { "content-type": "text/event-stream" } }), 1],
  ["a stream that breaks before its first word", () => new Response(words("", new Error("gone")), { headers: { "content-type": "text/event-stream" } }), 0],
  ["a stream with no words", () => new Response(words(""), { headers: { "content-type": "text/event-stream" } }), 0],
  ["an empty answer", () => Response.json(EMPTY), 0],
  ["a tool call", () => Response.json({ choices: [{ message: { content: null, tool_calls: [{}] } }] }), 1],
] as const) {
  it(`counts ${count} for ${what}`, async () => {
    const { store } = d1();
    const { chat } = await make(store, { upstream: async () => answer() });
    await (await chat("a1")).text().catch(() => {});
    expect(await store.personDay(TODAY())).toEqual({ "7": count });
  });
}

it("does not trace a person at their own limit as a problem", async () => {
  const { chat } = await make(d1().store, {}, { perDay: 1 });
  await chat("a1");
  const res = await chat("a1");
  expect(callEvents("/v1/chat/completions", "POST", res.status, 5, res.headers.has(PERSON_LIMIT_HEADER))).toEqual([]);
  expect(callEvents("/v1/chat/completions", "POST", 429, 5)).toHaveLength(1);
});

it("answers when the count is down", async () => {
  const { sql, store } = d1();
  sql.exec("DROP TABLE person_days");
  const error = spyOn(console, "error").mockImplementation(() => {});
  try {
    const { statuses } = await make(store);
    expect(await statuses("a1", "a1", "a1")).toEqual([200, 200, 200]);
    expect(error).toHaveBeenCalled();
  } finally { error.mockRestore(); }
});

it("keeps a week of days", async () => {
  const { sql, store } = d1();
  sql.exec("INSERT INTO person_days VALUES ('2026-01-01', '7', 5)");
  await store.takePerson("7", TODAY(), 20);
  expect(sql.query("SELECT day FROM person_days").all()).toEqual([{ day: TODAY() }]);
});
