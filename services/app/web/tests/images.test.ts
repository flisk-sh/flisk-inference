// POST /v1/images/generate with a MOCKED model. These tests prove the plumbing only (validation, caps, timeouts, the
// JPEG check, the D1 counter SQL); they say nothing about what FLUX draws.
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { D1, D1Statement } from "../src/d1-store";
import { fileStore } from "../src/file-store";
import { d1DrawCounter, IMAGE_MODEL } from "../src/images";
import { createPortal, type GithubUser } from "../src/portal";

const BASE = "http://portal.test";
const ME: GithubUser = { id: 4242, login: "octocat", name: "Octo Cat" };
const JPEG = `/9j/${"QUJD".repeat(300)}`;          // base64 of FF D8 FF ..., 1,204 characters
const PNG = `iVBORw0KGgo${"QUJD".repeat(300)}`;     // a PNG, not a JPEG
const migration = (n: string) => readFileSync(join(import.meta.dir, "..", "migrations", n), "utf-8");

// D1's shape over bun:sqlite (as in store-race.test.ts), enough for the image counter's statements.
function sqliteD1(sql: Database): D1 {
  const stmt = (q: string, v: unknown[] = []): D1Statement => ({
    bind: (...args: unknown[]) => stmt(q, args),
    first: async <T>() => (sql.query(q).get(...(v as never[])) as T | null) ?? null,
    run: async () => { sql.query(q).run(...(v as never[])); return {}; },
    all: async <T>() => ({ results: sql.query(q).all(...(v as never[])) as T[] }),
  });
  return { prepare: (q) => stmt(q), batch: async () => { throw new Error("not used"); } };
}

let dir: string;
let modelCalls: Array<{ model: string; input: Record<string, unknown> }>;
let upstreamCalls: number;
let clock: number;

type Run = (model: string, input: Record<string, unknown>) => Promise<unknown>;
function make(opts: { run?: Run; perLoginDaily?: number; dailyLimit?: number; chatDailyLimit?: number; timeoutMs?: number; images?: boolean } = {}) {
  dir = mkdtempSync(join(tmpdir(), "images-"));
  const db = new Database(":memory:");
  db.run(migration("0007_image_draws.sql"));
  modelCalls = [];
  upstreamCalls = 0;
  const run: Run = async (model, input) => { modelCalls.push({ model, input }); return opts.run ? opts.run(model, input) : { image: JPEG }; };
  return createPortal({
    publicUrl: BASE,
    upstreamUrl: "http://upstream.test",
    store: fileStore(dir),
    indexHtml: () => "<html></html>",
    devLogin: async () => ME,
    dailyLimit: opts.chatDailyLimit,
    fetchImpl: (async () => {
      upstreamCalls++;
      return new Response(JSON.stringify({ ok: true, usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch,
    images: opts.images === false ? undefined : {
      run,
      model: IMAGE_MODEL,
      counter: d1DrawCounter(sqliteD1(db)),
      perLoginDaily: opts.perLoginDaily ?? 6,
      dailyLimit: opts.dailyLimit ?? 40,
      timeoutMs: opts.timeoutMs ?? 20,
      now: () => clock,
    },
  });
}

const req = (path: string, init: RequestInit & { cookie?: string } = {}) =>
  new Request(BASE + path, { ...init, headers: { ...(init.cookie ? { cookie: init.cookie } : {}), ...(init.headers as Record<string, string> | undefined) } });

async function login(portal: ReturnType<typeof make>) {
  const res = await portal.fetch(req("/auth/dev"));
  return (res.headers.get("set-cookie") ?? "").split(";")[0];
}
async function newKey(portal: ReturnType<typeof make>, cookie: string) {
  const res = await portal.fetch(req("/api/keys", { method: "POST", cookie, headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "test" }) }));
  return ((await res.json()) as { key: string }).key;
}
const draw = (portal: ReturnType<typeof make>, key: string, body: unknown, headers: Record<string, string> = {}) =>
  portal.fetch(req("/v1/images/generate", { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }));
const chat = (portal: ReturnType<typeof make>, key: string) =>
  portal.fetch(req("/v1/chat/completions", { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify({ model: "flisk-wolf", messages: [] }) }));

beforeEach(() => { clock = Date.parse("2026-12-05T12:00:00Z"); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe("POST /v1/images/generate", () => {
  it("returns a JPEG of a usable size and calls the model once with the prompt and steps", async () => {
    const portal = make();
    const key = await newKey(portal, await login(portal));
    const res = await draw(portal, key, { prompt: "a red bicycle", login: "alice" });
    expect(res.status).toBe(200);
    const { image } = (await res.json()) as { image: string };
    expect(image.length).toBeGreaterThanOrEqual(1000);
    expect(Buffer.from(image, "base64").subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    expect(modelCalls).toEqual([{ model: IMAGE_MODEL, input: { prompt: "a red bicycle", steps: 4 } }]);
  });

  it("clamps steps to 1..8 and defaults them to 4", async () => {
    const portal = make();
    const key = await newKey(portal, await login(portal));
    await draw(portal, key, { prompt: "p", login: "a", steps: 99 });
    await draw(portal, key, { prompt: "p", login: "a", steps: 0 });
    await draw(portal, key, { prompt: "p", login: "a", steps: "x" });
    expect(modelCalls.map((c) => c.input.steps)).toEqual([8, 1, 4]);
  });

  it("400 for an empty prompt, without calling the model or taking a slot", async () => {
    const portal = make({ perLoginDaily: 1 });
    const key = await newKey(portal, await login(portal));
    const res = await draw(portal, key, { prompt: "   ", login: "alice" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("invalid_prompt");
    expect(modelCalls).toHaveLength(0);
    expect((await draw(portal, key, { prompt: "ok", login: "alice" })).status).toBe(200); // the refused call used no slot
  });

  it("400 for a 2001-character prompt, and the model is not called", async () => {
    const portal = make();
    const key = await newKey(portal, await login(portal));
    const res = await draw(portal, key, { prompt: "x".repeat(2001), login: "alice" });
    expect(res.status).toBe(400);
    expect(modelCalls).toHaveLength(0);
    expect((await draw(portal, key, { prompt: "x".repeat(2000), login: "alice" })).status).toBe(200);
  });

  it("400 for a missing login, and accepts the login in the x-flisk-login header", async () => {
    const portal = make();
    const key = await newKey(portal, await login(portal));
    const missing = await draw(portal, key, { prompt: "p" });
    expect(missing.status).toBe(400);
    expect(((await missing.json()) as { error: { code: string } }).error.code).toBe("invalid_login");
    expect((await draw(portal, key, { prompt: "p" }, { "x-flisk-login": "bob" })).status).toBe(200);
    expect(modelCalls).toHaveLength(1);
  });

  it("400 for a login that is too long or has characters outside [A-Za-z0-9_.-]", async () => {
    const portal = make();
    const key = await newKey(portal, await login(portal));
    expect((await draw(portal, key, { prompt: "p", login: "a".repeat(65) })).status).toBe(400);
    expect((await draw(portal, key, { prompt: "p", login: "a b" })).status).toBe(400);
    expect((await draw(portal, key, { prompt: "p", login: 7 })).status).toBe(400);
    expect((await draw(portal, key, { prompt: "p", login: "a".repeat(64) })).status).toBe(200);
    expect(modelCalls).toHaveLength(1);
  });

  it("the 7th draw for one login is 429 and the model is not called again", async () => {
    const portal = make();
    const key = await newKey(portal, await login(portal));
    for (let i = 0; i < 6; i++) expect((await draw(portal, key, { prompt: "p", login: "alice" })).status).toBe(200);
    const res = await draw(portal, key, { prompt: "p", login: "alice" });
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("login_limit_reached");
    expect(modelCalls).toHaveLength(6);
    // Another login is not affected by alice's cap.
    expect((await draw(portal, key, { prompt: "p", login: "bob" })).status).toBe(200);
  });

  it("logins are compared without case: Alice and alice share one cap", async () => {
    const portal = make({ perLoginDaily: 2 });
    const key = await newKey(portal, await login(portal));
    expect((await draw(portal, key, { prompt: "p", login: "Alice" })).status).toBe(200);
    expect((await draw(portal, key, { prompt: "p", login: "alice" })).status).toBe(200);
    expect((await draw(portal, key, { prompt: "p", login: "ALICE" })).status).toBe(429);
  });

  it("the 41st draw for everybody today is 429 and the model is not called", async () => {
    const portal = make({ perLoginDaily: 6, dailyLimit: 40 });
    const key = await newKey(portal, await login(portal));
    for (let i = 0; i < 40; i++) expect((await draw(portal, key, { prompt: "p", login: `user${i}` })).status).toBe(200);
    const res = await draw(portal, key, { prompt: "p", login: "newcomer" });
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("daily_limit_reached");
    expect(modelCalls).toHaveLength(40);
  });

  it("a failed draw (the model throws) still uses its slot", async () => {
    const portal = make({ perLoginDaily: 6, run: async () => { throw new Error("model is down"); } });
    const key = await newKey(portal, await login(portal));
    for (let i = 0; i < 6; i++) {
      const res = await draw(portal, key, { prompt: "p", login: "alice" });
      expect(res.status).toBe(503);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("model_failed");
    }
    expect((await draw(portal, key, { prompt: "p", login: "alice" })).status).toBe(429);
    expect(modelCalls).toHaveLength(6);
  });

  it("a model call past 25 seconds is 504 and still uses its slot (timeout injected, not waited for)", async () => {
    const portal = make({ perLoginDaily: 2, timeoutMs: 20, run: () => new Promise(() => {}) });
    const key = await newKey(portal, await login(portal));
    const started = Date.now();
    expect((await draw(portal, key, { prompt: "p", login: "alice" })).status).toBe(504);
    expect((await draw(portal, key, { prompt: "p", login: "alice" })).status).toBe(504);
    expect((await draw(portal, key, { prompt: "p", login: "alice" })).status).toBe(429);
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it("a model answer that is not a JPEG of usable size is 503 and uses its slot", async () => {
    const answers: unknown[] = [{ image: PNG }, { image: "/9j/" }, {}, null, { image: 12 }];
    const portal = make({ perLoginDaily: 99, run: async () => answers.shift() });
    const key = await newKey(portal, await login(portal));
    for (let i = 0; i < 5; i++) {
      const res = await draw(portal, key, { prompt: "p", login: "alice" });
      expect(res.status).toBe(503);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("bad_model_result");
    }
    expect(modelCalls).toHaveLength(5);
  });

  it("counts reset at UTC midnight", async () => {
    clock = Date.parse("2026-12-05T23:59:58Z");
    const portal = make({ perLoginDaily: 2, dailyLimit: 3 });
    const key = await newKey(portal, await login(portal));
    expect((await draw(portal, key, { prompt: "p", login: "a" })).status).toBe(200);
    expect((await draw(portal, key, { prompt: "p", login: "a" })).status).toBe(200);
    expect((await draw(portal, key, { prompt: "p", login: "a" })).status).toBe(429);
    expect((await draw(portal, key, { prompt: "p", login: "b" })).status).toBe(200);
    expect((await draw(portal, key, { prompt: "p", login: "c" })).status).toBe(429); // the day's 3 are used up
    clock = Date.parse("2026-12-06T00:00:01Z");
    expect((await draw(portal, key, { prompt: "p", login: "a" })).status).toBe(200);
    expect((await draw(portal, key, { prompt: "p", login: "c" })).status).toBe(200);
  });

  it("the cleanup keeps 7 days before the given day, whatever the real date is", async () => {
    for (const [today, kept, gone] of [["2020-01-10", "2020-01-03", "2020-01-02"], ["2090-01-10", "2090-01-03", "2090-01-02"]]) {
      const db = new Database(":memory:");
      db.run(migration("0007_image_draws.sql"));
      for (const day of [kept, gone]) db.query("INSERT INTO image_draws (day, scope, n) VALUES (?, 'all', 1)").run(day);
      const counter = d1DrawCounter(sqliteD1(db));
      expect(await counter.claim(today, "a", 1, 5)).toBe("ok");
      expect(await counter.claim(today, "a", 1, 5)).toBe("login");
      expect(db.query("SELECT DISTINCT day FROM image_draws ORDER BY day").all()).toEqual([{ day: kept }, { day: today }]);
    }
  });

  it("a model result that is not JPEG is never returned as 200", async () => {
    const portal = make({ run: async () => ({ image: PNG }) });
    const key = await newKey(portal, await login(portal));
    expect((await draw(portal, key, { prompt: "p", login: "alice" })).status).toBe(503);
  });

  it("no key is 401 in the image error shape", async () => {
    const portal = make();
    const res = await portal.fetch(req("/v1/images/generate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: "p", login: "alice" }) }));
    expect(res.status).toBe(401);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("invalid_api_key");
    expect(modelCalls).toHaveLength(0);
  });

  it("GET is 405, bad JSON is 400, and without images configured the route is 404 and never reaches chat", async () => {
    const portal = make();
    const key = await newKey(portal, await login(portal));
    expect((await portal.fetch(req("/v1/images/generate", { headers: { authorization: `Bearer ${key}` } }))).status).toBe(405);
    expect((await draw(portal, key, "{not json")).status).toBe(400);
    const off = make({ images: false });
    const key2 = await newKey(off, await login(off));
    expect((await draw(off, key2, { prompt: "p", login: "alice" })).status).toBe(404);
    expect(upstreamCalls).toBe(0);
  });

  it("is separate from the chat budget in both directions", async () => {
    const portal = make({ chatDailyLimit: 1, dailyLimit: 1, perLoginDaily: 6 });
    const cookie = await login(portal);
    const key = await newKey(portal, cookie);
    // Chat uses up its one call for today...
    expect((await chat(portal, key)).status).toBe(200);
    expect((await chat(portal, key)).status).toBe(429);
    // ...and an image draw still works, and does not touch the chat counters.
    expect((await draw(portal, key, { prompt: "p", login: "alice" })).status).toBe(200);
    expect(upstreamCalls).toBe(1);
    const usage = (await (await portal.fetch(req("/api/usage", { cookie }))).json()) as { today: { used: number } };
    expect(usage.today.used).toBe(1);
    // The image cap is used up now: a refused image draw does not change chat, and chat (at its own cap) does not change images.
    expect((await draw(portal, key, { prompt: "p", login: "alice" })).status).toBe(429);
    expect((await chat(portal, key)).status).toBe(429);
  });

  it("chat does not use image slots", async () => {
    const portal = make({ chatDailyLimit: 100, dailyLimit: 1, perLoginDaily: 1 });
    const key = await newKey(portal, await login(portal));
    for (let i = 0; i < 5; i++) expect((await chat(portal, key)).status).toBe(200);
    expect((await draw(portal, key, { prompt: "p", login: "alice" })).status).toBe(200);
    expect((await draw(portal, key, { prompt: "p", login: "alice" })).status).toBe(429);
  });
});
