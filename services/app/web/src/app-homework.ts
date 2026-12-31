// Reading photos of homework for Flisk's own apps, behind the `Homework` entrypoint (entry.ts, docs/adr/0016). The app sends an
// OpenAI-shaped chat call that names one of the models below, and keeps its own order, waits and per-person limits.
// An OpenRouter model is asked with this service's key and its answer passes back untouched, so the app reads "busy" and
// "used up" as before. The Workers AI model runs here, and only in the first half of this service's share: one long answer is dear.
// An answer of this service's own making carries `x-inference-error`, so the app can tell it from the provider's.
import { sharedAi } from "./ai-share";
import type { D1 } from "./d1-store";
import { d1GuestCounter } from "./guest";
import type { AiBinding } from "./workers-ai";

export interface AppHomeworkEnv { AI: AiBinding; DB: D1; AI_SHARE_NEURONS?: string; APP_HOMEWORK_DAILY_LIMIT?: string; OPENROUTER_API_KEY?: string }

export const OPENROUTER_MODELS = ["particle-ai/particle-1:free", "google/gemma-4-31b-it:free", "google/gemma-4-26b-a4b-it:free", "nvidia/nemotron-3.5-super-vl:free"];
export const WORKERS_MODEL = "@cf/google/gemma-4-26b-a4b-it";
const RATES: [number, number] = [0.009091, 0.027273];
const MAX_CHARS = 16_000_000; // several photos
const PASS = ["model", "messages", "max_tokens", "temperature", "stream", "stream_options", "reasoning"];

const fail = (status: number, message: string) => Response.json({ error: { message } }, { status, headers: { "x-inference-error": "1" } });

export async function appHomework(req: Request, env: AppHomeworkEnv, doFetch: typeof fetch = fetch): Promise<Response> {
  if (req.method !== "POST") return fail(405, "use POST");
  const text = await req.text();
  if (text.length > MAX_CHARS) return fail(413, "too large");
  let body: Record<string, unknown>;
  try { body = JSON.parse(text) as Record<string, unknown>; } catch { return fail(400, "invalid JSON"); }
  const model = String(body?.model ?? "");
  if (!Array.isArray(body?.messages) || !(model === WORKERS_MODEL || OPENROUTER_MODELS.includes(model))) return fail(400, "send messages and a model this service reads homework with");
  if (model !== WORKERS_MODEL && !env.OPENROUTER_API_KEY) return fail(503, "no key");

  const day = new Date().toISOString().slice(0, 10);
  if ((await d1GuestCounter(env.DB).take("app:homework", day)).requests > (Number(env.APP_HOMEWORK_DAILY_LIMIT) || 500)) return fail(429, "today's part is used up");
  const input = Object.fromEntries(Object.entries(body).filter(([k]) => PASS.includes(k)));

  if (model !== WORKERS_MODEL) {
    return doFetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${env.OPENROUTER_API_KEY}`, "http-referer": "https://chat.flisk.si", "x-title": "Flisk Chat" },
      body: JSON.stringify(input),
      signal: req.signal,
    });
  }
  const ai = sharedAi(env.AI, env.DB, Number(env.AI_SHARE_NEURONS) / 2, () => RATES);
  try {
    const { model: _named, ...rest } = input;
    const out = await ai.run(WORKERS_MODEL, rest);
    return out instanceof ReadableStream ? new Response(out, { headers: { "content-type": "text/event-stream" } }) : Response.json(out);
  } catch (e) {
    return /\b4006\b|daily free allocation/i.test((e as Error)?.message ?? "") ? fail(429, "daily free allocation is used up") : fail(502, String((e as Error)?.message ?? e).slice(0, 200));
  }
}
