// Storage in a folder: db.json (users, hashed keys, usage) and secret (the cookie signing key). Used by the Bun server.
// One process owns the folder, so every change runs one after another (`tx`): each reads the file, changes one thing and
// writes it, with no other change in between.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AccountRow } from "./ai-accounts";
import type { Db, ProviderRow, Store } from "./portal";

export function fileStore(dataDir: string): Store {
  mkdirSync(dataDir, { recursive: true });
  const dbFile = join(dataDir, "db.json");
  const secretFile = join(dataDir, "secret");
  const read = (): Db => (existsSync(dbFile) ? JSON.parse(readFileSync(dbFile, "utf-8")) : { users: {}, keys: [] });
  const write = (db: Db) => { writeFileSync(`${dbFile}.tmp`, JSON.stringify(db, null, 2)); renameSync(`${dbFile}.tmp`, dbFile); };
  let chain: Promise<unknown> = Promise.resolve();
  const tx = <T>(f: (db: Db) => T): Promise<T> => {
    const run = chain.then(() => { const db = read(); const out = f(db); write(db); return out; });
    chain = run.catch(() => undefined);
    return run;
  };
  const isRow = (userId: string, provider: string, waiting: boolean, rev?: string) => (r: AccountRow) => r.userId === userId && r.provider === provider && r.waiting === waiting && (rev === undefined || r.rev === rev);
  return {
    async load(): Promise<Db> { await chain; return read(); },
    putUser: (u) => tx((db) => { db.users[u.id] = { ...u, created: db.users[u.id]?.created ?? u.created }; }),
    addKey: (k) => tx((db) => { db.keys.push(k); }),
    revokeKey: (id) => tx((db) => { const k = db.keys.find((x) => x.id === id); if (k) k.revoked = true; }),
    async getProvider(userId) { await chain; return ((read() as Db & { providers?: Record<string, ProviderRow> }).providers ?? {})[userId] ?? null; },
    putProvider: (row) => tx((db) => { ((db as Db & { providers?: Record<string, ProviderRow> }).providers ??= {})[row.userId] = row; }),
    deleteProvider: (userId) => tx((db) => { delete (db as Db & { providers?: Record<string, ProviderRow> }).providers?.[userId]; }),
    async loginOf(userId) { await chain; return read().users[userId]?.login ?? null; },
    async accounts(userId) { await chain; return (read().accounts ?? []).filter((r) => r.userId === userId); },
    putAccount: (row, was) => tx((db) => {
      const rows = (db.accounts ??= []), at = rows.findIndex(isRow(row.userId, row.provider, row.waiting));
      if (was !== undefined && rows[at]?.rev !== was) return false;
      rows.splice(at < 0 ? rows.length : at, 1, row);
      return true;
    }),
    deleteAccount: (userId, provider, waiting, rev) => tx((db) => {
      const gone = isRow(userId, provider, waiting, rev);
      db.accounts = (db.accounts ?? []).filter((r) => !gone(r));
    }),
    async sttUsage(day, userId) {
      await chain;
      const per = read().stt?.[day] ?? {};
      return { total: Object.values(per).reduce((a, b) => a + b, 0), mine: per[userId] ?? 0 };
    },
    recordStt: (userId, day) => tx((db) => {
      const per = ((db.stt ??= {})[day] ??= {});
      per[userId] = (per[userId] ?? 0) + 1;
      // Keep a week of days, as for neurons.
      for (const x of Object.keys(db.stt ?? {})) if (x < new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10)) delete db.stt?.[x];
    }),
    async takePerson(userId, day, most) {
      let count: number | null = null;
      await tx((db) => {
        const per = ((db.person ??= {})[day] ??= {});
        if ((per[userId] ?? 0) < most) count = per[userId] = (per[userId] ?? 0) + 1;
        for (const x of Object.keys(db.person)) if (x < new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10)) delete db.person[x];
      });
      return count;
    },
    givePerson: (userId, day) => tx((db) => { const per = db.person?.[day]; if (per?.[userId]) per[userId]--; }),
    async personDay(day) { await chain; return read().person?.[day] ?? {}; },
    recordUse: (keyId, day, use) => tx((db) => {
      const k = db.keys.find((x) => x.id === keyId);
      if (k) {
        k.requests++; k.input += use.input; k.output += use.output; k.lastUsed = new Date().toISOString();
        const d = ((k.daily ??= {})[day] ??= { requests: 0, input: 0, output: 0 });
        d.requests++; d.input += use.input; d.output += use.output;
      }
      if (use.choice) {
        // /v1/choices: its own budget, so the chat totals and neurons do not move.
        (db.choices ??= {})[day] = (db.choices[day] ?? 0) + 1;
        for (const x of Object.keys(db.choices)) if (x < new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10)) delete db.choices[x];
        return;
      }
      if (use.own) return;
      (db.total ??= {})[day] = (db.total[day] ?? 0) + 1;
      if (use.neurons) {
        (db.neurons ??= {})[day] = Math.round((db.neurons[day] ?? 0) + use.neurons);
        // Keep a week of neuron days.
        for (const x of Object.keys(db.neurons)) if (x < new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10)) delete db.neurons[x];
      }
    }),
    async choicesToday(day) { await chain; return read().choices?.[day] ?? 0; },
    fallbackToday: async (keyId, day) => { await chain; const f = read().fallback?.[day]; return { requests: f?.requests[keyId] ?? 0, neurons: f?.neurons ?? 0 }; },
    fallbackUse: (keyId, day, neurons) => tx((db) => {
      const fb = (db.fallback ??= {});
      const f = (fb[day] ??= { neurons: 0, requests: {} });
      f.neurons += neurons; f.requests[keyId] = (f.requests[keyId] ?? 0) + 1;
      for (const x of Object.keys(fb)) if (x < new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10)) delete fb[x];
    }),
    async secret() {
      if (!existsSync(secretFile)) writeFileSync(secretFile, randomBytes(32).toString("hex"), { mode: 0o600 });
      return readFileSync(secretFile, "utf-8").trim();
    },
  };
}
