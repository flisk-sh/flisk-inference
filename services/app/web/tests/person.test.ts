import { describe, expect, it, spyOn } from "bun:test";
import { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { D1 } from "../src/d1-store";
import { personRoutes } from "../src/person";
import { signServiceJwt } from "../src/service-jwt.js";

const ORIGIN = "https://inference.flisk.si";
const KID = "202612231200";
const b64u = (b: ArrayBuffer) => Buffer.from(b).toString("base64url");
const pair = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair;
const PRIVATE = b64u(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
const PUBLIC = b64u(await crypto.subtle.exportKey("raw", pair.publicKey));
const MIGRATIONS = join(import.meta.dir, "..", "migrations");

// What host, voto and fleet keep in the same database.
const NEIGHBOURS = ["host_keys", "account", "fleet_keys"];
function newEnv() {
  const sql = new Database(":memory:");
  for (const f of readdirSync(MIGRATIONS).sort()) sql.exec(readFileSync(join(MIGRATIONS, f), "utf-8"));
  for (const t of NEIGHBOURS) sql.exec(`CREATE TABLE ${t} (user_id TEXT); INSERT INTO ${t} VALUES ('7')`);
  const stmt = (q: string, v: unknown[] = []): ReturnType<D1["prepare"]> => ({
    bind: (...args: unknown[]) => stmt(q, args),
    first: async <T>() => (sql.query(q).get(...(v as never[])) as T | null) ?? null,
    run: async () => { sql.query(q).run(...(v as never[])); return {}; },
    all: async <T>() => ({ results: sql.query(q).all(...(v as never[])) as T[] }),
  });
  const DB: D1 = { prepare: (q) => stmt(q), batch: async (list) => { for (const s of list) await s.run(); } };
  return { sql, env: { DB, PUBLIC_URL: ORIGIN, [`FS1_PUB_ACCOUNT_${KID}`]: PUBLIC } };
}
const TABLES: [string, string][] = [["users", "id"], ["keys", "user_id"], ["provider_keys", "user_id"], ["ai_accounts", "user_id"], ["stt_days", "user_id"], ["person_days", "user_id"], ["key_days", "key_id"], ["fallback_days", "key_id"], ["vision_days", "key_id"]];
function seed(sql: Database, id: string, login: string) {
  const run = (q: string, ...v: string[]) => sql.query(q).run(...v);
  run("INSERT INTO users (id, login, name, created) VALUES (?, ?, 'N', '2026-01-01')", id, login);
  run("INSERT INTO keys (id, user_id, name, hash, prefix, last4, created) VALUES (?, ?, 'laptop', ?, 'flk_a', 'wxyz', '2026-01-01')", `k${id}`, id, `hash-of-${login}`);
  run("INSERT INTO provider_keys VALUES (?, 'openai', 'm', ?, 'last', '2026-01-01')", id, `sealed-of-${login}`);
  run("INSERT INTO ai_accounts VALUES (?, 'openrouter', 0, ?, 'r', '2026-01-01')", id, `sealed-of-${login}`);
  run("INSERT INTO stt_days VALUES ('2026-12-23', ?, 1)", id);
  run("INSERT INTO person_days VALUES ('2026-12-23', ?, 1)", id);
  run("INSERT INTO key_days (key_id, day) VALUES (?, '2026-12-23')", `k${id}`);
  run("INSERT INTO fallback_days (key_id, day) VALUES (?, '2026-12-23')", `k${id}`);
  run("INSERT INTO vision_days (key_id, day) VALUES (?, '2026-12-23')", `k${id}`);
}
const count = (sql: Database, table: string, column: string, id: string) =>
  (sql.query(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`).get(column === "key_id" ? `k${id}` : id) as { n: number }).n;
const kept = (sql: Database, id: string) => TABLES.map(([t, c]) => count(sql, t, c, id));

async function ask(env: ReturnType<typeof newEnv>["env"], method: string, { githubId = 7, action = method === "GET" ? "person_read" : "person_delete", path = "/person-data", why = "person" } = {}) {
  const token = await signServiceJwt({ iss: "account", kid: KID, aud: ORIGIN, login: "octo", githubId, action, why }, PRIVATE, Date.now() / 1000);
  return (await personRoutes(new Request(`${ORIGIN}${path}`, { method, headers: { authorization: `Bearer ${token}` } }), env))!;
}
async function quiet<T>(run: () => Promise<T>): Promise<T> {
  const spies = (["log", "warn", "error"] as const).map((l) => spyOn(console, l).mockImplementation(() => {}));
  try { return await run(); } finally { spies.forEach((s) => s.mockRestore()); }
}

describe("GET /person-data", () => {
  it("gives what inference keeps about this GitHub id, and no secret", async () => {
    const { sql, env } = newEnv();
    seed(sql, "7", "octo");
    seed(sql, "8", "other");
    const res = await ask(env, "GET");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { service: string; data: { account: { login: string }; flisk_keys: unknown[] } };
    expect(body.service).toBe("inference");
    expect(body.data.account.login).toBe("octo");
    expect(body.data.flisk_keys).toHaveLength(1);
    for (const secret of ["hash-of", "sealed-of", "wxyz", "flk_a", "other"]) expect(JSON.stringify(body)).not.toContain(secret);
  });

  it("goes by the number, never the name", async () => {
    const { sql, env } = newEnv();
    seed(sql, "7", "octo");
    expect(((await (await ask(env, "GET", { githubId: 9 })).json()) as { data: object }).data).toEqual({});
  });

  it("is refused without a token, and tells a stranger only whether many were deleted", async () => {
    const { env } = newEnv();
    expect((await quiet(async () => (await personRoutes(new Request(`${ORIGIN}/person-data`), env))!)).status).toBe(401);
    const open = (await personRoutes(new Request(`${ORIGIN}/person-data?check=limit`), env))!;
    expect(await open.json()).toEqual({ service: "inference", many: false });
    expect(await personRoutes(new Request(`${ORIGIN}/v1/models`), env)).toBeNull();
  });
});

describe("DELETE /person-data", () => {
  it("is refused for a practice session, which has no person", async () => {
    const { sql, env } = newEnv();
    seed(sql, "7", "octo");
    const token = await signServiceJwt({ iss: "account", kid: KID, aud: ORIGIN, login: "practice-0123456789ab", githubId: undefined, action: "person_delete", why: "person", mode: "practice" }, PRIVATE, Date.now() / 1000);
    const res = await quiet(async () => (await personRoutes(new Request(`${ORIGIN}/person-data`, { method: "DELETE", headers: { authorization: `Bearer ${token}` } }), env))!);
    expect(res.status).toBe(401);
    expect(kept(sql, "7")).toEqual(TABLES.map(() => 1));
  });

  it("somebody whose answers were only asked for by Search reads and deletes that count too", async () => {
    const { sql, env } = newEnv();
    sql.run("INSERT INTO person_days (day, user_id, requests) VALUES ('2026-12-27', '7', 2)");
    const { data } = (await (await quiet(() => ask(env, "GET"))).json()) as { data: { free_chat_requests_by_day: unknown[] } };
    expect(data.free_chat_requests_by_day).toEqual([{ day: "2026-12-27", requests: 2 }]);
    const { stays } = (await (await quiet(() => ask(env, "DELETE"))).json()) as { stays: { what: string }[] };
    expect(stays.map((s) => s.what)).toEqual(["Copies in our provider's backups"]);
    expect(count(sql, "person_days", "user_id", "7")).toBe(0);
  });

  it("ends the person's keys, drops their AI key, and touches only inference's rows of theirs", async () => {
    const { sql, env } = newEnv();
    seed(sql, "7", "octo");
    seed(sql, "8", "other");
    sql.query("INSERT INTO kv (k, v) VALUES ('db', ?)").run(JSON.stringify({ users: { 7: { login: "octo" }, 8: { login: "other" } }, keys: [{ userId: "7" }, { userId: "8" }] }));
    const res = await quiet(() => ask(env, "DELETE"));
    expect(((await res.json()) as { status: string }).status).toBe("completed");
    expect(kept(sql, "7")).toEqual(TABLES.map(() => 0));
    expect(kept(sql, "8")).toEqual(TABLES.map(() => 1));
    expect(JSON.parse((sql.query("SELECT v FROM kv").get() as { v: string }).v)).toEqual({ users: { 8: { login: "other" } }, keys: [{ userId: "8" }] });
    // inference shares its database with host, voto and fleet.
    for (const t of NEIGHBOURS) expect(count(sql, t, "user_id", "7")).toBe(1);
    // Asked again, it has nothing left to do.
    expect(((await (await quiet(() => ask(env, "DELETE"))).json()) as { status: string }).status).toBe("completed");
  });
});

describe("GET /fs1/check", () => {
  it("accepts a key of account and nothing else", async () => {
    const { env } = newEnv();
    expect((await ask(env, "GET", { path: "/fs1/check", action: "check", why: "cleanup" })).status).toBe(204);
    expect((await ask(env, "GET", { path: "/fs1/check" })).status).toBe(401);
  });
});
