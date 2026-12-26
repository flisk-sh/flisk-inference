import { Database } from "bun:sqlite";
import { expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type D1, d1Store } from "../src/d1-store";

const migration = (n: string) => readFileSync(join(import.meta.dir, "..", "migrations", n), "utf-8");

it("an API call reads its own key and its days, never whole tables", async () => {
  const sql = new Database(":memory:");
  for (const n of ["0001_kv.sql", "0002_tables.sql"]) sql.exec(migration(n));
  const asked: { q: string; v: unknown[] }[] = [];
  const stmt = (q: string, v: unknown[] = []): ReturnType<D1["prepare"]> => ({
    bind: (...args) => stmt(q, args),
    first: async <T>() => (sql.query(q).get(...(v as never[])) as T | null) ?? null,
    run: async () => { sql.query(q).run(...(v as never[])); return {}; },
    all: async <T>() => { asked.push({ q, v }); return { results: sql.query(q).all(...(v as never[])) as T[] }; },
  });
  const store = d1Store({ prepare: (q) => stmt(q), batch: async (list) => { for (const s of list) await s.run(); } }, () => "s");
  const day = new Date().toISOString().slice(0, 10);
  for (const id of ["a", "b"]) {
    await store.putUser({ id: `u-${id}`, login: id, name: id, avatar: "", created: day });
    await store.addKey({ id, userId: `u-${id}`, name: id, hash: `hash-${id}`, prefix: "p", last4: "4444", created: day, lastUsed: null, requests: 0, input: 0, output: 0, revoked: false });
    await store.recordUse(id, day, { input: 1, output: 2, neurons: 3 });
  }
  const all = await store.load();
  asked.length = 0;
  const one = await store.load("hash-a");
  expect(one.keys).toEqual(all.keys.filter((k) => k.id === "a"));
  expect(one.keys[0].daily?.[day]?.requests).toBe(1);
  expect([one.total, one.neurons]).toEqual([all.total, all.neurons]);
  // SCAN means the whole table is read; day_totals keeps a week's rows and is keyed by day.
  for (const { q, v } of asked) {
    const plan = sql.query(`EXPLAIN QUERY PLAN ${q}`).all(...(v as never[])) as { detail: string }[];
    expect(plan.map((p) => p.detail).filter((d) => d.startsWith("SCAN"))).toEqual([]);
  }
  await store.revokeKey("a");
  expect((await store.load("hash-a")).keys[0].revoked).toBe(true);
  expect((await store.load("no-such-hash")).keys).toEqual([]);
});
