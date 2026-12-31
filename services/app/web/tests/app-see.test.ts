import { expect, test } from "bun:test";
import { appSee, type AppSeeEnv, SEE_MODELS } from "../src/app-see";

function env(answer: (model: string) => unknown, over: Partial<AppSeeEnv> = {}) {
  let count = 0;
  const ran: string[] = [];
  const DB = { prepare: (sql: string) => ({ bind: () => ({ first: async () => (sql.includes("guest_days") ? { requests: ++count, neurons: 0 } : null), run: async () => ({}) }) }) } as unknown as AppSeeEnv["DB"];
  const AI = { run: async (model: string) => { ran.push(model); const a = answer(model); if (a instanceof Error) throw a; return a; } } as AppSeeEnv["AI"];
  return { ran, env: { AI, DB, ...over } as AppSeeEnv };
}
const ask = (body: unknown = { prompt: "what is here?", image: "iVBORw==" }) => new Request("https://inference.internal/see", { method: "POST", body: JSON.stringify(body) });

test("the first model that writes something answers", async () => {
  const w = env((m) => (m === SEE_MODELS[0] ? new Error("boom") : { choices: [{ message: { content: "<think>hm</think>A cat." } }] }));
  const res = await appSee(ask(), w.env);
  expect(await res.json()).toEqual({ text: "A cat." });
  expect(w.ran).toEqual(SEE_MODELS);
});

test("a bad call runs no model, and the daily number ends it", async () => {
  const w = env(() => ({ response: "ok" }), { APP_SEE_DAILY_LIMIT: "1" });
  expect((await appSee(ask({ prompt: "x" }), w.env)).status).toBe(400);
  expect((await appSee(ask(), w.env)).status).toBe(200);
  expect((await appSee(ask(), w.env)).status).toBe(429);
  expect(w.ran).toHaveLength(1);
});

test("a used up allowance is told apart from a failure", async () => {
  expect((await appSee(ask(), env(() => new Error("4006: daily free allocation")).env)).status).toBe(429);
  expect((await appSee(ask(), env(() => new Error("boom")).env)).status).toBe(502);
});
