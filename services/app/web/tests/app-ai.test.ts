import { expect, test } from "bun:test";
import { appDraw, appJudge, type AppAiEnv, DRAW_MODEL, JUDGE_MODEL } from "../src/app-ai";

function env(out: unknown, over: Partial<AppAiEnv> = {}) {
  let count = 0;
  const ran: [string, unknown][] = [];
  const DB = { prepare: (sql: string) => ({ bind: () => ({ first: async () => (sql.includes("guest_days") ? { requests: ++count, neurons: 0 } : null), run: async () => ({}) }) }) } as unknown as AppAiEnv["DB"];
  const AI = { run: async (model: string, input: unknown) => { ran.push([model, input]); if (out instanceof Error) throw out; return out; } } as AppAiEnv["AI"];
  return { ran, env: { AI, DB, ...over } as AppAiEnv };
}
const post = (body: unknown) => new Request("https://inference.internal/", { method: "POST", body: JSON.stringify(body) });

test("a prompt gets a picture, up to the daily number", async () => {
  const w = env({ image: "abc" }, { APP_DRAW_DAILY_LIMIT: "1" });
  expect(await (await appDraw(post({ prompt: "a fox" }), w.env)).json()).toEqual({ image: "abc" });
  expect((await appDraw(post({ prompt: "a fox" }), w.env)).status).toBe(429);
  expect(w.ran).toEqual([[DRAW_MODEL, { prompt: "a fox", steps: 4 }]]);
});

test("the classifier's answer is passed on as it is", async () => {
  const answer = { answers: { wants: { type: "choice", choice: "image", confidence: 0.9 } } };
  const w = env(answer);
  expect(await (await appJudge(post({ state: "draw a fox", questions: { wants: {} } }), w.env)).json()).toEqual(answer);
  expect(w.ran[0][0]).toBe(JUDGE_MODEL);
  expect((await appJudge(post({ state: "x" }), w.env)).status).toBe(400);
  expect((await appJudge(post({ state: "x", questions: {} }), env(new Error("boom")).env)).status).toBe(502);
});
