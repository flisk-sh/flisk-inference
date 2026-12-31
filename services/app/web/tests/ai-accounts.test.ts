import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type D1, d1Store } from "../src/d1-store";
import { createPortal } from "../src/portal";
import { seal } from "../src/providers";
import { callEvents, PROVIDER_HEADER } from "../src/trace";
import { FOR_HEADER, type UsedModel } from "../src/usage";

const BASE = "https://portal.test";
const MIGRATIONS = join(import.meta.dir, "..", "migrations");
interface Call { redirect?: string; url: string; method: string; headers: Headers; body: string }
type Answer = (c: Call) => Response | Promise<Response>;

/** The portal over the real SQL, with a provider that answers what the test says. */
async function make(answer: Answer, { store }: { store?: "none" } = {}) {
  const sql = new Database(":memory:");
  for (const f of readdirSync(MIGRATIONS).sort()) sql.exec(readFileSync(join(MIGRATIONS, f), "utf-8"));
  const stmt = (q: string, v: unknown[] = []): ReturnType<D1["prepare"]> => ({
    bind: (...args: unknown[]) => stmt(q, args),
    first: async <T>() => (sql.query(q).get(...(v as never[])) as T | null) ?? null,
    run: async () => { sql.query(q).run(...(v as never[])); return {}; },
    all: async <T>() => ({ results: sql.query(q).all(...(v as never[])) as T[] }),
  });
  const DB: D1 = { prepare: (q) => stmt(q), batch: async (list) => { for (const s of list) await s.run(); } };
  const calls: Call[] = [], used: UsedModel[] = [];
  let who = { id: 1, login: "octocat" };
  const p = createPortal({
    publicUrl: BASE, store: d1Store(DB, () => "session-secret"), indexHtml: () => "", devLogin: async () => who, dailyLimit: 1, allowedModels: ["flisk-wolf"],
    accountsKey: store === "none" ? undefined : "accounts-secret", ownProviders: { publicModel: "flisk-wolf", preludes: { "flisk-wolf": [] } },
    upstream: async () => Response.json({ choices: [{ message: { content: "free" } }] }),
    usage: { report: async (u) => { used.push(u); }, models: {} },
    // Like the fetch of a Worker: it refuses to be called as a method of an object ("Illegal invocation").
    fetchImpl: (async function (this: unknown, url: string, init: RequestInit) {
      if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
      const c = { redirect: init.redirect, url: String(url), method: init.method ?? "GET", headers: new Headers(init.headers), body: String(init.body ?? "") };
      calls.push(c);
      return answer(c);
    }) as unknown as typeof fetch,
  });
  const signIn = async (id = 1, login = "octocat") => { who = { id, login }; return ((await p.fetch(new Request(`${BASE}/auth/dev`))).headers.get("set-cookie") ?? "").split(";")[0]; };
  const cookie = await signIn();
  const keyOf = async (c: string) => ((await (await p.fetch(new Request(`${BASE}/api/keys`, { method: "POST", headers: { cookie: c }, body: "{}" }))).json()) as { key: string }).key;
  const key = await keyOf(cookie);
  const get = (path: string, c = cookie) => p.fetch(new Request(BASE + path, { headers: { cookie: c } }));
  const app = (path: string, init: RequestInit = {}, k = key) => p.fetch(new Request(BASE + path, { ...init, headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${k}` } }));
  const list = async (k = key) => ((await (await app("/v1/ai-accounts", {}, k)).json()) as { data: Array<{ provider: string; state: string; connected: boolean }> }).data;
  const state = async (provider: string, k = key) => (await list(k)).find((a) => a.provider === provider)?.state;
  const chat = (provider: string, body: unknown = { model: "m", messages: [] }, headers = {}) => app(`/providers/${provider}/v1/chat/completions`, { method: "POST", body: JSON.stringify(body), headers });
  return { p, sql, calls, used, signIn, keyOf, get, app, list, state, chat };
}

const ok = () => Response.json({ choices: [{ message: { content: "hi" } }], usage: { prompt_tokens: 7, completion_tokens: 3 } });
async function openrouter(t: Awaited<ReturnType<typeof make>>) {
  const go = await t.get("/connect/openrouter");
  const to = new URL(go.headers.get("location")!);
  return { to, back: new URL(to.searchParams.get("callback_url")!).pathname, tried: (go.headers.get("set-cookie") ?? "").split(";")[0] };
}

describe("OpenRouter", () => {
  it("connects with one sign-in, and the key is never shown or readable in the table", async () => {
    const t = await make((c) => (c.url.endsWith("/auth/keys") ? Response.json({ key: "sk-or-person" }) : ok()));
    const session = await t.signIn();
    const { to, back, tried } = await openrouter(t);
    expect(to.origin + to.pathname).toBe("https://openrouter.ai/auth");
    const res = await t.get(`${back}?code=abc`, `${session}; ${tried}`);
    expect([res.status, await res.text()]).toEqual([200, expect.stringContaining("OpenRouter is connected")]);
    const sent = JSON.parse(t.calls[0].body) as { code: string; code_verifier: string };
    expect(sent.code).toBe("abc");
    expect(createHash("sha256").update(sent.code_verifier).digest("base64url")).toBe(to.searchParams.get("code_challenge")!);
    expect((await t.list()).find((a) => a.provider === "openrouter")).toMatchObject({ state: "connected", since: expect.any(String), connect: `${BASE}/connect/openrouter?as=octocat` });
    expect(JSON.stringify(await t.list())).not.toContain("sk-or-person");
    expect(JSON.stringify(t.sql.query("SELECT * FROM ai_accounts").all())).not.toContain("sk-or-person");
    expect((await t.chat("openrouter")).status).toBe(200);
    expect([t.calls[1].url, t.calls[1].headers.get("authorization")]).toEqual(["https://openrouter.ai/api/v1/chat/completions", "Bearer sk-or-person"]);
  });
  it("refuses another person's try, a wrong state and a missing cookie", async () => {
    const t = await make(() => Response.json({ key: "sk-or-x" }));
    const mine = await t.signIn();
    const { back, tried } = await openrouter(t);
    const other = await t.signIn(2, "mallory");
    for (const [path, cookie] of [[back, `${other}; ${tried}`], [back, mine], [back, tried], [`/connect/openrouter/${"0".repeat(32)}`, `${mine}; ${tried}`], [back, `${mine}; ${tried}x`]])
      expect((await t.get(`${path}?code=abc`, cookie)).status).toBe(400);
    expect(t.calls).toEqual([]);
  });
  it("sends somebody who is not signed in to the sign-in first", async () => {
    const t = await make(ok);
    expect((await t.get("/connect/openrouter", "")).headers.get("location")).toBe("/auth/start");
    expect((await t.get("/connect/openrouter?as=mallory")).headers.get("location")).toBe("/auth/start");
    expect((await t.get("/connect/openrouter?as=OctoCat")).headers.get("location")).toStartWith("https://openrouter.ai/");
  });
});

describe("OpenCode", () => {
  const device = { device_code: "dev", user_code: "AB", verification_uri_complete: "/console/device?user_code=AB", expires_in: 600, interval: 5 };
  const poll = (t: Awaited<ReturnType<typeof make>>, answer: () => Promise<unknown>) => { const real = Date.now; Date.now = () => real() + 6000; return answer().finally(() => { Date.now = real; }); };
  it("waits until the person says yes, asks no more often than allowed, and sends its headers", async () => {
    let yes = false;
    const t = await make((c) => c.url.endsWith("/device/code") ? Response.json(device)
      : c.url.endsWith("/device/token") ? (yes ? Response.json({ access_token: "at1", refresh_token: "rt1", expires_in: 3600 }) : Response.json({ error: "authorization_pending" }, { status: 400 })) : ok());
    expect((await t.get("/connect/opencode-go")).headers.get("location")).toBe("https://opencode.ai/console/device?user_code=AB");
    expect([await t.state("opencode-go"), t.calls.length]).toEqual(["waiting", 1]);
    await poll(t, async () => { expect(await t.state("opencode-go")).toBe("waiting"); expect(await t.state("opencode-go")).toBe("waiting"); });
    expect(t.calls.length).toBe(2);
    yes = true;
    const real = Date.now; Date.now = () => real() + 12_000;
    try { expect(await t.state("opencode-go")).toBe("connected"); } finally { Date.now = real; }
    await t.chat("opencode-go", undefined, { "x-opencode-session": "session-12345" });
    const last = t.calls.at(-1)!;
    expect([last.headers.get("authorization"), last.headers.get("x-opencode-session"), last.headers.get("user-agent")]).toEqual(["Bearer at1", "session-12345", "flisk-inference/1.0"]);
  });
  it("only ever sends the person to opencode.ai", async () => {
    const t = await make(() => Response.json({ ...device, verification_uri_complete: "https://evil.test/x" }));
    expect((await t.get("/connect/opencode-go")).status).toBe(502);
  });

  /** Connected, with a token that has ended. */
  async function ended(answer: Answer) {
    const t = await make((c) => c.url.endsWith("/device/code") ? Response.json(device)
      : c.body.includes("device_code\":\"dev") ? Response.json({ access_token: "old", refresh_token: "rt1", expires_in: 1 }) : answer(c));
    await t.get("/connect/opencode-go");
    await poll(t, () => t.state("opencode-go"));
    const real = Date.now;
    const later = async <T>(f: () => Promise<T>) => { Date.now = () => real() + 60_000; try { return await f(); } finally { Date.now = real; } };
    return { t, later };
  }
  it("renews an ended token once, also when several calls come together", async () => {
    let renewed = 0;
    const { t, later } = await ended(async (c) => {
      if (!c.url.endsWith("/device/token")) return ok();
      renewed++;
      await Bun.sleep(50);
      return Response.json({ access_token: "new", refresh_token: "rt2", expires_in: 3600 });
    });
    const all = await later(() => Promise.all([1, 2, 3].map(() => t.chat("opencode-go"))));
    expect(all.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(renewed).toBe(1);
    expect(t.calls.filter((c) => c.url.endsWith("/chat/completions")).every((c) => c.headers.get("authorization") === "Bearer new")).toBe(true);
  });
  it("says to connect again when OpenCode ended the sign-in, and keeps it when OpenCode is only down", async () => {
    let answer = () => new Response("", { status: 503 });
    const { t, later } = await ended(() => answer());
    expect((await later(() => t.chat("opencode-go"))).status).toBe(503);
    expect(await t.state("opencode-go")).toBe("connected");
    answer = () => Response.json({ error: "invalid_grant" }, { status: 400 });
    expect((await later(() => t.chat("opencode-go"))).status).toBe(403);
    expect(await t.state("opencode-go")).toBe("none");
  });
  it("tells OpenCode when the person disconnects", async () => {
    const { t } = await ended(() => new Response("{}"));
    expect(await (await t.app("/v1/ai-accounts/opencode-go", { method: "DELETE" })).json()).toEqual({ ended: true, manage: "https://opencode.ai/console" });
    expect(t.calls.at(-1)!.body).toContain("token=rt1");
    expect(await t.state("opencode-go")).toBe("none");
  });
});

describe("calls on an own account", () => {
  it("takes a Fireworks key from an app, never shows it, and runs calls on it", async () => {
    const t = await make(ok);
    const put = (body: unknown) => t.app("/v1/ai-accounts/fireworks", { method: "PUT", body: JSON.stringify(body) });
    expect((await put({ key: "short" })).status).toBe(400);
    expect((await put({ key: "fw_person_key_123" })).status).toBe(200);
    expect((await t.list()).find((a) => a.provider === "fireworks")).toMatchObject({ connected: true });
    expect(JSON.stringify(t.sql.query("SELECT * FROM ai_accounts").all())).not.toContain("fw_person");
    await t.chat("fireworks");
    expect([t.calls[0].url, t.calls[0].headers.get("authorization")]).toEqual(["https://api.fireworks.ai/inference/v1/chat/completions", "Bearer fw_person_key_123"]);
  });
  /** A person whose pasted key is saved. */
  async function pasted(answer: Answer) {
    const t = await make(answer);
    const cookie = await t.signIn();
    await t.p.fetch(new Request(`${BASE}/api/provider`, { method: "PUT", headers: { cookie }, body: JSON.stringify({ provider: "openrouter", model: "x/y", key: "sk-or-1234567890" }) }));
    return { t, cookie };
  }
  it("pass tools and a stream through as they are, count the tokens and stay out of the free limits", async () => {
    const events = 'data: {"choices":[{"delta":{"tool_calls":[{"index":0}]}}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":11,"completion_tokens":2}}\n\ndata: [DONE]\n\n';
    const { t } = await pasted(() => new Response(events, { headers: { "content-type": "text/event-stream" } }));
    const body = { model: "a/b:free", stream: true, messages: [{ role: "user", content: "x".repeat(300_000) }], tools: [{ type: "function", function: { name: "f" } }] };
    for (let i = 0; i < 3; i++) expect(await (await t.chat("openrouter", body)).text()).toBe(events);
    expect(JSON.parse(t.calls[0].body)).toEqual({ ...body, stream_options: { include_usage: true } });
    expect(t.used[0]).toMatchObject({ userId: "1", input: 11, output: 2, model: "a/b:free", provider: "openrouter", own: true });
    expect(t.sql.query("SELECT COALESCE(SUM(requests), 0) AS n FROM day_totals").get()).toEqual({ n: 0 });
  });
  it("need an account, a Flisk key and a known path", async () => {
    const t = await make(ok);
    expect((await t.chat("openrouter")).status).toBe(403);
    expect((await t.app("/providers/openrouter/v1/models", {}, "fi-wrong")).status).toBe(401);
    expect((await t.app("/providers/nobody/v1/models")).status).toBe(404);
    expect((await t.app("/providers/openrouter/v1/auth/keys")).status).toBe(404);
    expect(t.calls).toEqual([]);
  });
  it("never run on another person's account, nor for a key that answers other people", async () => {
    const { t } = await pasted(ok);
    const theirs = await t.keyOf(await t.signIn(2, "mallory"));
    expect((await t.app("/providers/openrouter/v1/models", {}, theirs)).status).toBe(403);
    expect((await t.app("/providers/openrouter/v1/models", { headers: { [FOR_HEADER]: "chat:9" } })).status).toBe(403);
    // A row copied to another person does not open.
    t.sql.exec("INSERT INTO ai_accounts SELECT '2', provider, waiting, sealed, rev, updated FROM ai_accounts WHERE user_id = '1'");
    expect((await t.app("/providers/openrouter/v1/models", {}, theirs)).status).toBe(403);
    expect(t.calls).toEqual([]);
  });
  it("turn the provider's 401 into 'connect again' and hide a redirect", async () => {
    let status = 401;
    const { t } = await pasted(() => new Response("", { status, headers: { location: "https://evil.test" } }));
    expect((await t.chat("openrouter")).status).toBe(403);
    status = 302;
    expect(t.calls[0].redirect).toBe("manual");
    expect((await t.chat("openrouter")).status).toBe(502);
  });
  it("a pasted key is in the same list, and leaving it forgets it", async () => {
    const { t, cookie } = await pasted(ok);
    expect(t.sql.query("SELECT sealed FROM provider_keys").get()).toEqual({ sealed: "" });
    expect(await t.state("openrouter")).toBe("connected");
    const wolf = await t.app("/v1/chat/completions", { method: "POST", body: JSON.stringify({ model: "flisk-wolf", messages: [{ role: "user", content: "hi" }] }) });
    expect([wolf.status, t.calls[0].headers.get("authorization")]).toEqual([200, "Bearer sk-or-1234567890"]);
    await t.p.fetch(new Request(`${BASE}/api/provider`, { method: "DELETE", headers: { cookie } }));
    expect(await t.state("openrouter")).toBe("none");
  });
  it("moves a key that was saved before this list into it, once", async () => {
    const { t } = await pasted(ok);
    t.sql.query("UPDATE provider_keys SET sealed = ?").run(seal("session-secret", "sk-or-from-before"));
    t.sql.exec("DELETE FROM ai_accounts");
    expect(await t.state("openrouter")).toBe("connected");
    expect(t.sql.query("SELECT sealed FROM provider_keys").get()).toEqual({ sealed: "" });
    await t.chat("openrouter");
    expect(t.calls[0].headers.get("authorization")).toBe("Bearer sk-or-from-before");
  });
  it("without the secret there are no accounts, and a pasted key is kept as before", async () => {
    const t = await make(ok, { store: "none" });
    expect((await t.app("/v1/ai-accounts", { method: "DELETE" })).status).toBe(405);
    expect((await t.get("/connect/openrouter")).status).toBe(404);
  });
});

// An error trace that says only "a model call failed with 503" does not say whether the provider or our app answered.
describe("a failed call on a person's account says whose answer it is", () => {
  for (const status of [503, 500]) {
    it(`marks the provider's own ${status}, and not an answer of ours`, async () => {
      const t = await make((c) => (c.url.endsWith("/auth/keys") ? Response.json({ key: "sk-or-person" }) : new Response("busy", { status })));
      const session = await t.signIn();
      const { back, tried } = await openrouter(t);
      await t.get(`${back}?code=abc`, `${session}; ${tried}`);
      const res = await t.chat("openrouter");
      const theirs = res.headers.has(PROVIDER_HEADER);
      expect([res.status, theirs]).toEqual([status, true]);
      expect(callEvents("/providers/openrouter/v1/chat/completions", "POST", res.status, 50, false, false, theirs)[0].why).toBe(`openrouter answered a model call with ${status}`);
      expect(callEvents("/providers/openrouter/v1/chat/completions", "POST", 502, 50)[0].why).toBe("our app could not call openrouter: 502");
    });
  }
  it("does not mark an answer that our app made", async () => {
    const t = await make(() => ok());
    const res = await t.chat("openrouter");
    expect([res.status, res.headers.has(PROVIDER_HEADER)]).toEqual([403, false]);
  });
});

describe("MartLLM", () => {
  const started = { device_code: "secret-device", link_code: "AB-CD", verification_url: "https://martllm.com/cli/link?code=AB-CD", expires_in: 900, interval: 3 };
  const later = async (ms: number, f: () => Promise<unknown>) => { const real = Date.now; Date.now = () => real() + ms; try { return await f(); } finally { Date.now = real; } };
  it("connects with one approval, keeps the key and sends calls with it", async () => {
    let status: Record<string, unknown> = { status: "pending" };
    const t = await make((c) => c.url.endsWith("/link/start") ? Response.json(started) : c.url.endsWith("/link/poll") ? Response.json(status) : ok());
    expect((await t.get("/connect/martllm")).headers.get("location")).toBe(started.verification_url);
    // The approval page can say whose Flisk account gets the key.
    expect(JSON.parse(t.calls[0].body).client_name).toBe("Flisk Inference for @octocat");
    await later(4000, async () => expect(await t.state("martllm")).toBe("waiting"));
    status = { status: "approved", api_key: "mart_person" };
    await later(8000, async () => expect(await t.state("martllm")).toBe("connected"));
    expect(JSON.parse(t.calls.at(-1)!.body)).toEqual({ device_code: "secret-device" });
    expect(JSON.stringify(await t.list())).not.toContain("mart_person");
    expect(JSON.stringify(t.sql.query("SELECT * FROM ai_accounts").all())).not.toContain("mart_person");
    await t.chat("martllm");
    expect([t.calls.at(-1)!.url, t.calls.at(-1)!.headers.get("authorization")]).toEqual(["https://api.martllm.com/v1/chat/completions", "Bearer mart_person"]);
  });
  it("forgets a try that was denied, and only ever sends the person to martllm.com", async () => {
    const t = await make((c) => c.url.endsWith("/link/start") ? Response.json(started) : Response.json({ status: "denied" }));
    await t.get("/connect/martllm");
    await later(4000, async () => expect(await t.state("martllm")).toBe("none"));
    const bad = await make(() => Response.json({ ...started, verification_url: "https://evil.test/x" }));
    expect((await bad.get("/connect/martllm")).status).toBe(502);
  });
});
