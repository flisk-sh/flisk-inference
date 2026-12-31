import { expect, test } from "bun:test";
import { appHomework, type AppHomeworkEnv, OPENROUTER_MODELS, WORKERS_MODEL } from "../src/app-homework";

function env(out: unknown = { response: "x = 2" }, over: Partial<AppHomeworkEnv> = {}) {
  let count = 0;
  const ran: unknown[] = [];
  const DB = { prepare: (sql: string) => ({ bind: () => ({ first: async () => (sql.includes("guest_days") ? { requests: ++count, neurons: 0 } : null), run: async () => ({}) }) }) } as unknown as AppHomeworkEnv["DB"];
  const AI = { run: async (_m: string, input: unknown) => { ran.push(input); return out; } } as AppHomeworkEnv["AI"];
  return { ran, env: { AI, DB, OPENROUTER_API_KEY: "k", ...over } as AppHomeworkEnv };
}
const post = (body: unknown) => new Request("https://inference.internal/homework", { method: "POST", headers: { authorization: "Bearer theirs" }, body: JSON.stringify(body) });

test("a free model is asked with this service's key, and its answer passes back untouched", async () => {
  const seen: { url: string; auth: string | null; body: Record<string, unknown> }[] = [];
  const upstream = (async (url: string, init: RequestInit) => {
    seen.push({ url, auth: new Headers(init.headers).get("authorization"), body: JSON.parse(String(init.body)) });
    return new Response("busy", { status: 429 });
  }) as unknown as typeof fetch;
  const res = await appHomework(post({ model: OPENROUTER_MODELS[0], messages: [], stream: true, secret: 1 }), env().env, upstream);
  expect(res.status).toBe(429);
  expect(res.headers.has("x-inference-error")).toBe(false);
  expect(seen[0].auth).toBe("Bearer k");
  expect(seen[0].body).toEqual({ model: OPENROUTER_MODELS[0], messages: [], stream: true });
});

test("the Workers AI model runs here", async () => {
  const w = env();
  const res = await appHomework(post({ model: WORKERS_MODEL, messages: [], max_tokens: 8000 }), w.env);
  expect(await res.json()).toEqual({ response: "x = 2" });
  expect(w.ran).toEqual([{ messages: [], max_tokens: 8000 }]);
});

test("another model is refused, and so is a call past the daily number", async () => {
  const w = env(undefined, { APP_HOMEWORK_DAILY_LIMIT: "1" });
  const other = await appHomework(post({ model: "openai/gpt-5", messages: [] }), w.env);
  expect(other.status).toBe(400);
  expect(other.headers.has("x-inference-error")).toBe(true);
  expect((await appHomework(post({ model: WORKERS_MODEL, messages: [] }), w.env)).status).toBe(200);
  expect((await appHomework(post({ model: WORKERS_MODEL, messages: [] }), w.env)).status).toBe(429);
});
