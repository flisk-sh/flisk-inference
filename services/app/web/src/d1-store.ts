// The portal's storage on Cloudflare D1 (migrations/0002_tables.sql). Every write is one statement (or one batch) that
// changes one row or adds to a counter, so overlapping requests cannot undo each other.
import type { AccountRow } from "./ai-accounts";
import type { Db, Key, ProviderRow, Store, User } from "./portal";
import type { VisionCounter } from "./vision";

export interface D1Statement { bind(...v: unknown[]): D1Statement; first<T>(): Promise<T | null>; run(): Promise<unknown>; all<T>(): Promise<{ results: T[] }> }
export interface D1 { prepare(sql: string): D1Statement; batch(statements: D1Statement[]): Promise<unknown> }

interface KeyRow { id: string; user_id: string; name: string; hash: string; prefix: string; last4: string; created: string; last_used: string | null; requests: number; input: number; output: number; revoked: number }

export function d1Store(db: D1, secret: () => string): Store {
  const run = (sql: string, ...v: unknown[]) => db.prepare(sql).bind(...v).run();
  return {
    async load(keyHash?: string): Promise<Db> {
      const day = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
      // Every /v1 call asks for one key. Reading whole tables for it grows with the number of people and keys.
      const one = keyHash !== undefined;
      const keyColumns = "SELECT id, user_id, name, hash, prefix, last4, created, last_used, requests, input, output, revoked FROM keys";
      const dayColumns = "SELECT key_id, day, requests, input, output FROM key_days";
      const [users, keys, days, totals] = await Promise.all([
        one ? { results: [] as User[] } : db.prepare("SELECT id, login, name, avatar, created FROM users").bind().all<User>(),
        (one ? db.prepare(`${keyColumns} WHERE hash = ?`).bind(keyHash) : db.prepare(keyColumns).bind()).all<KeyRow>(),
        (one ? db.prepare(`${dayColumns} WHERE key_id = (SELECT id FROM keys WHERE hash = ?) AND day >= ?`).bind(keyHash, day(30)) : db.prepare(`${dayColumns} WHERE day >= ?`).bind(day(30))).all<{ key_id: string; day: string; requests: number; input: number; output: number }>(),
        db.prepare("SELECT day, requests, neurons FROM day_totals WHERE day >= ?").bind(day(7)).all<{ day: string; requests: number; neurons: number }>(),
      ]);
      const byKey = new Map<string, Key["daily"]>();
      for (const d of days.results) {
        const m = byKey.get(d.key_id) ?? {};
        m[d.day] = { requests: d.requests, input: d.input, output: d.output };
        byKey.set(d.key_id, m);
      }
      return {
        users: Object.fromEntries(users.results.map((u) => [u.id, u])),
        keys: keys.results.map((k) => ({ id: k.id, userId: k.user_id, name: k.name, hash: k.hash, prefix: k.prefix, last4: k.last4, created: k.created, lastUsed: k.last_used, requests: k.requests, input: k.input, output: k.output, revoked: k.revoked === 1, daily: byKey.get(k.id) ?? {} })),
        total: Object.fromEntries(totals.results.map((t) => [t.day, t.requests])),
        neurons: Object.fromEntries(totals.results.map((t) => [t.day, Math.round(t.neurons)])),
      };
    },
    async secret() { return secret(); },
    async putUser(u: User) {
      await run("INSERT INTO users (id, login, name, avatar, created) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET login = excluded.login, name = excluded.name, avatar = excluded.avatar", u.id, u.login, u.name, u.avatar, u.created);
    },
    async addKey(k: Key) {
      await run("INSERT OR IGNORE INTO keys (id, user_id, name, hash, prefix, last4, created, last_used, requests, input, output, revoked) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0, 0, 0, 0)", k.id, k.userId, k.name, k.hash, k.prefix, k.last4, k.created);
    },
    async revokeKey(id: string) {
      await run("UPDATE keys SET revoked = 1 WHERE id = ?", id);
    },
    async getProvider(userId: string) {
      const r = await db.prepare("SELECT user_id, provider, model, sealed, last4, updated FROM provider_keys WHERE user_id = ?").bind(userId).first<{ user_id: string; provider: string; model: string; sealed: string; last4: string; updated: string }>();
      return r ? ({ userId: r.user_id, provider: r.provider, model: r.model, sealed: r.sealed, last4: r.last4, updated: r.updated } as ProviderRow) : null;
    },
    async putProvider(r: ProviderRow) {
      await run("INSERT INTO provider_keys (user_id, provider, model, sealed, last4, updated) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET provider = excluded.provider, model = excluded.model, sealed = excluded.sealed, last4 = excluded.last4, updated = excluded.updated", r.userId, r.provider, r.model, r.sealed, r.last4, r.updated);
    },
    async deleteProvider(userId: string) { await run("DELETE FROM provider_keys WHERE user_id = ?", userId); },
    async loginOf(userId) { return (await db.prepare("SELECT login FROM users WHERE id = ?").bind(userId).first<{ login: string }>())?.login ?? null; },
    async accounts(userId) {
      const { results } = await db.prepare("SELECT provider, waiting, sealed, rev, updated FROM ai_accounts WHERE user_id = ?").bind(userId).all<Omit<AccountRow, "userId" | "waiting"> & { waiting: number }>();
      return results.map((r) => ({ ...r, userId, waiting: r.waiting === 1 }));
    },
    async putAccount(r, was) {
      // RETURNING says whether the row was written: with `was`, only over the version that the caller saw.
      const q = was === undefined
        ? db.prepare("INSERT INTO ai_accounts (user_id, provider, waiting, sealed, rev, updated) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, provider, waiting) DO UPDATE SET sealed = excluded.sealed, rev = excluded.rev, updated = excluded.updated RETURNING rev").bind(r.userId, r.provider, r.waiting ? 1 : 0, r.sealed, r.rev, r.updated)
        : db.prepare("UPDATE ai_accounts SET sealed = ?, rev = ?, updated = ? WHERE user_id = ? AND provider = ? AND waiting = ? AND rev = ? RETURNING rev").bind(r.sealed, r.rev, r.updated, r.userId, r.provider, r.waiting ? 1 : 0, was);
      return (await q.first()) !== null;
    },
    async deleteAccount(userId, provider, waiting, rev) {
      const where = "DELETE FROM ai_accounts WHERE user_id = ? AND provider = ? AND waiting = ?";
      if (rev === undefined) await run(where, userId, provider, waiting ? 1 : 0);
      else await run(`${where} AND rev = ?`, userId, provider, waiting ? 1 : 0, rev);
    },
    async sttUsage(day, userId) {
      const r = await db.prepare("SELECT COALESCE(SUM(requests), 0) AS total, COALESCE(SUM(CASE WHEN user_id = ? THEN requests ELSE 0 END), 0) AS mine FROM stt_days WHERE day = ?").bind(userId, day).first<{ total: number; mine: number }>();
      return { total: Number(r?.total ?? 0), mine: Number(r?.mine ?? 0) };
    },
    async recordStt(userId, day) {
      const prune = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
      await db.batch([
        db.prepare("INSERT INTO stt_days (day, user_id, requests) VALUES (?, ?, 1) ON CONFLICT(day, user_id) DO UPDATE SET requests = requests + 1").bind(day, userId),
        db.prepare("DELETE FROM stt_days WHERE day < ?").bind(prune),
      ]);
    },
    async takePerson(userId, day, most) {
      // One statement checks and adds, so two requests at once cannot both take the last one. A refused request writes nothing.
      const row = await db.prepare("INSERT INTO person_days (day, user_id, requests) VALUES (?1, ?2, 1) ON CONFLICT(day, user_id) DO UPDATE SET requests = requests + 1 WHERE requests < ?3 RETURNING requests").bind(day, userId, most).first<{ requests: number }>();
      // A person's first request of a day clears old rows. A failure here must not undo the count.
      if (row?.requests === 1) await run("DELETE FROM person_days WHERE day < ?", new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10)).catch(() => {});
      return row?.requests ?? null;
    },
    async givePerson(userId, day) { await run("UPDATE person_days SET requests = MAX(0, requests - 1) WHERE day = ? AND user_id = ?", day, userId); },
    async personDay(day) {
      const { results } = await db.prepare("SELECT user_id, requests FROM person_days WHERE day = ?").bind(day).all<{ user_id: string; requests: number }>();
      return Object.fromEntries(results.map((r) => [r.user_id, r.requests]));
    },
    async fallbackToday(keyId, day) {
      const [mine, all] = await Promise.all([
        db.prepare("SELECT requests FROM fallback_days WHERE key_id = ? AND day = ?").bind(keyId, day).first<{ requests: number }>(),
        db.prepare("SELECT COALESCE(SUM(neurons), 0) AS neurons FROM fallback_days WHERE day = ?").bind(day).first<{ neurons: number }>(),
      ]);
      return { requests: mine?.requests ?? 0, neurons: Number(all?.neurons ?? 0) };
    },
    async fallbackUse(keyId, day, neurons) {
      const prune = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
      await db.batch([
        db.prepare("INSERT INTO fallback_days (key_id, day, requests, neurons) VALUES (?, ?, 1, ?) ON CONFLICT(key_id, day) DO UPDATE SET requests = requests + 1, neurons = neurons + excluded.neurons").bind(keyId, day, neurons),
        db.prepare("DELETE FROM fallback_days WHERE day < ?").bind(prune),
      ]);
    },
    async recordUse(keyId, day, use) {
      const prune = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
      await db.batch([
        db.prepare("UPDATE keys SET requests = requests + 1, input = input + ?, output = output + ?, last_used = ? WHERE id = ?").bind(use.input, use.output, new Date().toISOString(), keyId),
        db.prepare("INSERT INTO key_days (key_id, day, requests, input, output) VALUES (?, ?, 1, ?, ?) ON CONFLICT(key_id, day) DO UPDATE SET requests = requests + 1, input = input + excluded.input, output = output + excluded.output").bind(keyId, day, use.input, use.output),
        // /v1/choices: its own table, so the chat totals and neurons do not move.
        ...(use.choice ? [
          db.prepare("INSERT INTO choice_days (day, requests) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET requests = requests + 1").bind(day),
          db.prepare("DELETE FROM choice_days WHERE day < ?").bind(prune),
        ] : use.own ? [] : [
          db.prepare("INSERT INTO day_totals (day, requests, neurons) VALUES (?, 1, ?) ON CONFLICT(day) DO UPDATE SET requests = requests + 1, neurons = neurons + excluded.neurons").bind(day, use.neurons),
          db.prepare("DELETE FROM day_totals WHERE day < ?").bind(prune),
        ]),
      ]);
    },
    async choicesToday(day) {
      const r = await db.prepare("SELECT requests FROM choice_days WHERE day = ?").bind(day).first<{ requests: number }>();
      return r?.requests ?? 0;
    },
  };
}

/** The vision counters (migrations/0008_vision.sql), read and added to by one statement each. See VisionCounter in src/vision.ts. */
export function d1VisionCounter(db: D1): VisionCounter {
  return {
    async count(keyId, day) {
      const [k, t] = await Promise.all([
        db.prepare("SELECT requests FROM vision_days WHERE key_id = ? AND day = ?").bind(keyId, day).first<{ requests: number }>(),
        db.prepare("SELECT requests FROM vision_totals WHERE day = ?").bind(day).first<{ requests: number }>(),
      ]);
      return { key: k?.requests ?? 0, total: t?.requests ?? 0 };
    },
    async record(keyId, day) {
      const prune = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
      await db.batch([
        db.prepare("INSERT INTO vision_days (key_id, day, requests) VALUES (?, ?, 1) ON CONFLICT(key_id, day) DO UPDATE SET requests = requests + 1").bind(keyId, day),
        db.prepare("INSERT INTO vision_totals (day, requests) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET requests = requests + 1").bind(day),
        db.prepare("DELETE FROM vision_days WHERE day < ?").bind(prune),
        db.prepare("DELETE FROM vision_totals WHERE day < ?").bind(prune),
      ]);
    },
  };
}
