// The guest table in memory, behind the D1 interface, for guest.test.ts and guest-speech.test.ts.
import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { D1, D1Statement } from "../../src/d1-store";

export function d1(): D1 & { sql: Database } {
  const sql = new Database(":memory:");
  sql.exec(readFileSync(join(import.meta.dir, "..", "..", "migrations", "0009_guest.sql"), "utf-8"));
  const stmt = (q: string, v: unknown[] = []): D1Statement => ({
    bind: (...b: unknown[]) => stmt(q, b),
    first: async <T>() => (sql.query(q).get(...(v as never[])) ?? null) as T | null,
    run: async () => sql.query(q).run(...(v as never[])),
    all: async <T>() => ({ results: sql.query(q).all(...(v as never[])) as T[] }),
  });
  return { sql, prepare: (q: string) => stmt(q), batch: async (s: D1Statement[]) => { for (const x of s) await x.run(); } };
}
