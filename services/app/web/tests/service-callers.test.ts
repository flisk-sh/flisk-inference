// Flisk Platform lists, makes and revokes a person's keys with a signed call (flisk-sh/connectors ADR 0132), and does nothing else here.
import { describe, expect, it, spyOn } from "bun:test";
import { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { d1Store, type D1 } from "../src/d1-store";
import { personRoutes } from "../src/person";
import { createPortal } from "../src/portal";
import { actionOf, servicePerson } from "../src/service-callers";
import { signServiceJwt } from "../src/service-jwt.js";

const ORIGIN = "https://inference.flisk.si";
const KID = "202612251200";
const b64u = (b: ArrayBuffer) => Buffer.from(b).toString("base64url");
const pair = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair;
const PRIVATE = b64u(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
const PUBLIC = b64u(await crypto.subtle.exportKey("raw", pair.publicKey));
const MIGRATIONS = join(import.meta.dir, "..", "migrations");

function site({ allowedLogins = [] as string[], keys = { [`FS1_PUB_PLATFORM_${KID}`]: PUBLIC } as Record<string, string> } = {}) {
  const sql = new Database(":memory:");
  for (const f of readdirSync(MIGRATIONS).sort()) sql.exec(readFileSync(join(MIGRATIONS, f), "utf-8"));
  const stmt = (q: string, v: unknown[] = []): ReturnType<D1["prepare"]> => ({
    bind: (...args: unknown[]) => stmt(q, args),
    first: async <T>() => (sql.query(q).get(...(v as never[])) as T | null) ?? null,
    run: async () => { sql.query(q).run(...(v as never[])); return {}; },
    all: async <T>() => ({ results: sql.query(q).all(...(v as never[])) as T[] }),
  });
  const DB: D1 = { prepare: (q) => stmt(q), batch: async (list) => { for (const s of list) await s.run(); } };
  const env = { DB, PUBLIC_URL: ORIGIN, ...keys };
  const portal = createPortal({ publicUrl: ORIGIN, indexHtml: () => "", store: d1Store(DB, () => "s".repeat(40)), allowedLogins, service: (req) => servicePerson(req, env), serviceModel: "chat", allowedModels: ["chat", "large"], personLimit: { perDay: 2, ours: [], refuse: true }, ownProviders: { publicModel: "chat", preludes: {} },
    upstream: async () => Response.json({ choices: [{ message: { content: "Kites fly [1]." } }], usage: { prompt_tokens: 5, completion_tokens: 3 } }) });
  const sign = (action: string, over: object = {}) => signServiceJwt({ iss: "platform", kid: KID, aud: ORIGIN, login: "octo", githubId: 7, action, why: "person", ...over }, PRIVATE, Date.now() / 1000);
  const send = async (method: string, path: string, token: string, body?: object, headers = {}) => {
    const spies = (["log", "warn"] as const).map((l) => spyOn(console, l).mockImplementation(() => {}));
    try {
      const res = await portal.fetch(new Request(ORIGIN + path, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...headers }, body: body && JSON.stringify(body) }));
      return { status: res.status, body: (await res.json()) as any, said: spies.flatMap((s) => s.mock.calls.flat()).join("\n") };
    } finally { spies.forEach((s) => s.mockRestore()); }
  };
  const go = async (action: string, method: string, path: string, body?: object, over?: object) => send(method, path, await sign(action, over), body);
  return { sql, env, sign, send, go };
}
const people = (sql: Database) => (sql.query("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;

describe("Flisk Platform calls inference for a person", () => {
  it("makes a key, shows it once, lists it without the key, and revokes it", async () => {
    const { go } = site();
    const made = await go("key_create", "POST", "/api/keys", { name: "bakery" });
    expect(made.status).toBe(201);
    expect(made.body.key).toStartWith("fi-");
    expect(made.said).not.toContain(made.body.key);
    const list = await go("key_list", "GET", "/api/keys");
    expect(list.body).toEqual([{ id: made.body.id, name: "bakery", prefix: "fi-" + made.body.key.slice(3, 5), last4: made.body.key.slice(-4), created: expect.any(String), lastUsed: null }]);
    expect(JSON.stringify(list.body)).not.toContain(made.body.key);
    expect((await go("usage_read", "GET", "/api/usage")).body.keys).toHaveLength(1);
    expect((await go("key_revoke", "DELETE", `/api/keys/${made.body.id}`)).status).toBe(200);
    expect((await go("key_list", "GET", "/api/keys")).body).toEqual([]);
  });

  it("keeps nothing about a person who only looked", async () => {
    const { go, sql } = site();
    expect((await go("key_list", "GET", "/api/keys")).body).toEqual([]);
    expect((await go("usage_read", "GET", "/api/usage")).body.totals.requests).toBe(0);
    expect(people(sql)).toBe(0);
    await go("key_create", "POST", "/api/keys", {});
    expect(people(sql)).toBe(1);
  });

  it("goes by the GitHub number, so another person with any name cannot see or end a key", async () => {
    const { go } = site();
    const { id } = (await go("key_create", "POST", "/api/keys", {})).body;
    expect((await go("key_list", "GET", "/api/keys", undefined, { githubId: 8 })).body).toEqual([]);
    expect((await go("key_revoke", "DELETE", `/api/keys/${id}`, undefined, { githubId: 8 })).status).toBe(404);
    expect((await go("key_list", "GET", "/api/keys", undefined, { githubId: undefined })).status).toBe(401);
  });

  it("opens one action with one token, once, and no other route", async () => {
    const { go, send, sign } = site();
    expect((await go("key_list", "POST", "/api/keys", {})).status).toBe(401);
    const token = await sign("key_create");
    expect((await send("POST", "/api/keys", token, {})).status).toBe(201);
    expect((await send("POST", "/api/keys", token, {})).status).toBe(401);
    for (const [method, path] of [["GET", "/api/provider"], ["PUT", "/api/provider"], ["DELETE", "/api/provider"], ["GET", "/api/me"]]) {
      expect(actionOf(method, path)).toBeNull();
      expect((await go("key_list", method, path)).status).toBe(401);
    }
    expect((await go("key_create", "POST", "/api/keys", {}, { why: "approved" })).status).toBe(401);
  });

  it("is refused without a public key, from a browser, and for a login that is not on the list", async () => {
    const none = site({ keys: {} });
    expect((await none.go("key_list", "GET", "/api/keys")).status).toBe(401);
    const { send, sign } = site();
    expect((await send("GET", "/api/keys", await sign("key_list"), undefined, { origin: "https://platform.flisk.si" })).status).toBe(401);
    const closed = site({ allowedLogins: ["ana"] });
    expect((await closed.go("key_create", "POST", "/api/keys", {})).status).toBe(403);
    expect(people(closed.sql)).toBe(0);
  });

  it("lets connectors make and revoke a key for an app the person signed in, and nothing else (ADR 0156)", async () => {
    const { go } = site({ keys: { [`FS1_PUB_CONNECTORS_${KID}`]: PUBLIC } });
    const as = { iss: "connectors" };
    const made = await go("key_create", "POST", "/api/keys", { name: "app" }, as);
    expect(made.status).toBe(201);
    expect((await go("key_list", "GET", "/api/keys", undefined, as)).status).toBe(401);
    expect((await go("usage_read", "GET", "/api/usage", undefined, as)).status).toBe(401);
    expect((await go("key_revoke", "DELETE", `/api/keys/${made.body.id}`, undefined, { ...as, githubId: 8, why: "cleanup" })).status).toBe(404);
    expect((await go("key_revoke", "DELETE", `/api/keys/${made.body.id}`, undefined, { ...as, why: "cleanup" })).status).toBe(200);
  });

  it("answers for Search on the person's own free requests, and gives it nothing else (ADR 0172)", async () => {
    const { go, sql } = site({ keys: { [`FS1_PUB_SEARCH_${KID}`]: PUBLIC } });
    const ask = (over = {}, body: object = {}) => go("answer", "POST", "/v1/chat/completions", { model: "chat", messages: [{ role: "user", content: "kites?" }], ...body }, { iss: "search", ...over });
    // A saved provider costs the person money, so it is not used: this one could not even be opened.
    sql.run("INSERT INTO provider_keys (user_id, provider, model, sealed, last4, updated) VALUES ('7', 'openai', 'm', 'x', '1234', '')");
    const got = await ask();
    expect([got.status, got.body.choices[0].message.content]).toEqual([200, "Kites fly [1]."]);
    expect((await ask({}, { model: "large" })).status).toBe(400);
    expect((await ask()).status).toBe(200);
    const over = await ask();
    expect([over.status, over.body.error.code]).toEqual([429, "person_limit_reached"]);
    expect(over.body.error.message).not.toContain("your own AI account");
    expect((await ask({ githubId: 8 })).status).toBe(200);
    // The use of all people together is in one row, so nothing here names a person but the count that they can download and delete.
    expect(sql.query("SELECT key_id, requests FROM key_days").all()).toEqual([{ key_id: "service-search", requests: 3 }]);
    expect(sql.query("SELECT user_id, requests FROM person_days ORDER BY user_id").all()).toEqual([{ user_id: "7", requests: 2 }, { user_id: "8", requests: 1 }]);
    expect(people(sql)).toBe(0);
    for (const [action, method, path] of [["key_list", "GET", "/api/keys"], ["key_create", "POST", "/api/keys"], ["usage_read", "GET", "/api/usage"], ["answer", "POST", "/v1/messages"]])
      expect((await go(action, method, path, method === "POST" ? {} : undefined, { iss: "search" })).status).toBe(401);
    expect((await ask({ iss: "platform" })).status).toBe(401);
    expect((await ask({ githubId: undefined })).status).toBe(401);
  });

  it("lets flisk-sh/secrets test the platform's key", async () => {
    const { env, sign } = site();
    const check = async (token: string) => (await personRoutes(new Request(`${ORIGIN}/fs1/check`, { headers: { authorization: `Bearer ${token}` } }), env))?.status;
    expect(await check(await sign("check", { why: "cleanup" }))).toBe(204);
    expect(await check(await sign("key_list"))).toBe(401);
  });
});

describe("Flisk Code in the browser calls inference for a person (flisk-sh/code ADR-189)", () => {
  const code = () => site({ keys: { [`FS1_PUB_CODE_${KID}`]: PUBLIC } });

  it("makes a key and revokes it, and does nothing else", async () => {
    const { go } = code();
    const made = await go("key_create", "POST", "/api/keys", { name: "Flisk Code" }, { iss: "code" });
    expect(made.status).toBe(201);
    expect((await go("key_list", "GET", "/api/keys", undefined, { iss: "code" })).status).toBe(401);
    expect((await go("usage_read", "GET", "/api/usage", undefined, { iss: "code" })).status).toBe(401);
    expect((await go("key_revoke", "DELETE", `/api/keys/${made.body.id}`, undefined, { iss: "code", why: "cleanup" })).status).toBe(200);
  });
});
