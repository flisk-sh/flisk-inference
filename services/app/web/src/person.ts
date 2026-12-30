// How inference answers account.flisk.si when a person downloads or deletes their data (connectors ADR 0136 and 0145). The rules
// of the two calls are in person-data.js, which is shared. This file says what inference keeps, and in which order it goes.
// A person is users.id, which is GitHub's number. The database is shared with host, voto and fleet: only inference's own tables
// are read or written here.
import type { D1 } from "./d1-store";
import { personData } from "./person-data.js";
import { CALLERS, firstUse } from "./service-callers";
import * as jwt from "./service-jwt.js";

const HOUR = 3600;
const BACKUP_DAYS = 30;
const DRAW_DAYS = 7; // image_draws are pruned after this (images.ts)

interface Person { login: string; githubId: number }
type Row = Record<string, unknown>;

const all = async (db: D1, sql: string, id: string) => (await db.prepare(sql).bind(id).all<Row>()).results;
const KEYS_OF = "SELECT id FROM keys WHERE user_id = ?";

async function read(db: D1, { githubId }: Person) {
  const id = String(githubId);
  const [users, keys, days, fallback, vision, speech, free, provider, accounts] = await Promise.all([
    all(db, "SELECT login, name, avatar, created FROM users WHERE id = ?", id),
    all(db, "SELECT name, created, last_used, requests, input, output, revoked FROM keys WHERE user_id = ? ORDER BY created", id),
    all(db, "SELECT k.name AS key_name, d.day, d.requests, d.input, d.output FROM key_days d JOIN keys k ON k.id = d.key_id WHERE k.user_id = ? ORDER BY d.day", id),
    all(db, "SELECT k.name AS key_name, d.day, d.requests FROM fallback_days d JOIN keys k ON k.id = d.key_id WHERE k.user_id = ? ORDER BY d.day", id),
    all(db, "SELECT k.name AS key_name, d.day, d.requests FROM vision_days d JOIN keys k ON k.id = d.key_id WHERE k.user_id = ? ORDER BY d.day", id),
    all(db, "SELECT day, requests FROM stt_days WHERE user_id = ? ORDER BY day", id),
    all(db, "SELECT day, requests FROM person_days WHERE user_id = ? ORDER BY day", id),
    all(db, "SELECT provider, model, updated FROM provider_keys WHERE user_id = ?", id),
    all(db, "SELECT provider, updated FROM ai_accounts WHERE user_id = ? AND waiting = 0 ORDER BY provider", id),
  ]);
  if (!users.length && !keys.length && !provider.length && !free.length && !accounts.length) return {};
  return {
    account: users[0] ?? null,
    flisk_keys: keys.map((k) => ({ ...k, revoked: k.revoked === 1 })),
    calls_by_day: days,
    fallback_model_calls_by_day: fallback,
    picture_reading_calls_by_day: vision,
    speech_calls_by_day: speech,
    free_chat_requests_by_day: free,
    own_ai_provider: provider[0] ?? null,
    ai_accounts: accounts,
    not_in_this_file: ["Your Flisk keys, and the logins and keys of your own AI accounts.", "Picture counts, which hold a GitHub name and a number for 7 days."],
  };
}

// The one row from before the tables (migrations/0002) still holds a copy of users and keys. Nothing reads it.
async function forgetOldCopy(db: D1, id: string) {
  const row = await db.prepare("SELECT v FROM kv WHERE k = 'db'").bind().first<{ v: string }>();
  if (!row) return;
  const old = JSON.parse(row.v) as { users?: Record<string, unknown>; keys?: Array<{ userId?: string }> };
  const had = !!old.users?.[id] || !!old.keys?.some((k) => k.userId === id);
  if (!had) return;
  if (old.users) delete old.users[id];
  if (old.keys) old.keys = old.keys.filter((k) => k.userId !== id);
  await db.prepare("UPDATE kv SET v = ? WHERE k = 'db'").bind(JSON.stringify(old)).run();
}

async function remove(db: D1, { githubId }: Person, now: number) {
  const id = String(githubId);
  const known = await db.prepare("SELECT 1 AS some FROM users WHERE id = ?").bind(id).first();
  // Search asked for an answer for them (service-callers.ts), and they never signed in here.
  const onlyCounted = !known && await db.prepare("SELECT 1 AS some FROM person_days WHERE user_id = ?").bind(id).first();
  await forgetOldCopy(db, id);
  // One batch is one transaction: the keys stop working and the sealed AI key is gone, or nothing is.
  await db.batch([
    ...["key_days", "fallback_days", "vision_days"].map((t) => db.prepare(`DELETE FROM ${t} WHERE key_id IN (${KEYS_OF})`).bind(id)),
    db.prepare("DELETE FROM keys WHERE user_id = ?").bind(id),
    db.prepare("DELETE FROM provider_keys WHERE user_id = ?").bind(id),
    db.prepare("DELETE FROM ai_accounts WHERE user_id = ?").bind(id),
    db.prepare("DELETE FROM stt_days WHERE user_id = ?").bind(id),
    db.prepare("DELETE FROM person_days WHERE user_id = ?").bind(id),
    db.prepare("DELETE FROM users WHERE id = ?").bind(id),
  ]);
  const day = (days: number) => new Date((now + days * 24 * HOUR) * 1000).toISOString().slice(0, 10);
  const backups = { what: "Copies in our provider's backups", why: "They cannot be deleted one by one. They expire by themselves.", until: day(BACKUP_DAYS) };
  return {
    status: "completed" as const,
    stays: known ? [
      { what: "The logins and keys of your own AI accounts, if you connected any", why: "Inference deleted its copy. Only you can end the login or key itself, at the provider.", until: null },
      { what: "Counts of pictures made under your GitHub name", why: "They hold a name and a number, and end by themselves.", until: day(DRAW_DAYS) },
      backups,
    ] : onlyCounted ? [backups] : [],
  };
}

const recent = async (db: D1, now: number) => (await db.prepare("SELECT COUNT(*) AS n FROM inference_once WHERE state LIKE 'person:%' AND expires > ?").bind(now).first<{ n: number }>())?.n ?? 0;
async function countDelete(db: D1, { githubId }: Person, now: number) {
  await db.prepare("INSERT INTO inference_once (state, expires) VALUES (?, ?) ON CONFLICT(state) DO UPDATE SET expires = excluded.expires").bind(`person:${githubId}`, now + HOUR).run();
  return recent(db, now);
}

// GET /fs1/check, where flisk-sh/secrets tests a new key before the caller gets it: account, and the callers of the console API.
async function checkKey(req: Request, env: object, origin: string, now: number) {
  const callers = jwt.callersWithKeys(Object.fromEntries(["account", ...Object.keys(CALLERS)].map((name) => [name, { actions: ["check"], why: ["cleanup"] }])), env);
  try {
    await jwt.verifyServiceJwt(jwt.serviceJwtOf(req) as string, { callers, aud: origin, action: "check", now });
    return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
  } catch (err) {
    if (!(err instanceof jwt.ServiceJwtError)) throw err;
    return Response.json({ error: "unauthorized" }, { status: 401, headers: { "cache-control": "no-store" } });
  }
}

/** The answer to /person-data and /fs1/check, or null for every other path. */
export async function personRoutes(req: Request, env: { DB: D1; PUBLIC_URL: string }, now = Date.now()): Promise<Response | null> {
  const { pathname } = new URL(req.url);
  const seconds = Math.floor(now / 1000);
  if (req.method === "GET" && pathname === "/fs1/check") return checkKey(req, env, env.PUBLIC_URL, seconds);
  if (pathname !== "/person-data") return null;
  const db = env.DB;
  return personData(req, {
    jwt, env, service: "inference", origin: env.PUBLIC_URL, now,
    read: (person: Person) => read(db, person),
    remove: (person: Person) => remove(db, person, seconds),
    firstUse: (used: { jti: string; exp: number }) => firstUse(db, used, seconds),
    countDelete: (person: Person) => countDelete(db, person, seconds),
    recent: () => recent(db, seconds),
  });
}
