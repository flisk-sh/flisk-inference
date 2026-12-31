// Drawing a photo and judging a short text for Flisk's own apps, behind the `Draw` and `Judge` entrypoints (entry.ts, docs/adr/0015):
//   Draw:  POST {"prompt": "..."}                  ->  {"image": "<base64 JPEG>"}
//   Judge: POST {"state": "...", "questions": {}}  ->  the classifier's own answer, {"answers": {...}}
// This service picks the model. The neurons count in this service's share (ai-share.ts) and each has its own daily number.
import { sharedAi } from "./ai-share";
import type { D1 } from "./d1-store";
import { d1GuestCounter } from "./guest";
import type { AiBinding } from "./workers-ai";

export interface AppAiEnv { AI: AiBinding; DB: D1; AI_SHARE_NEURONS?: string; APP_DRAW_DAILY_LIMIT?: string; APP_JUDGE_DAILY_LIMIT?: string }

export const DRAW_MODEL = "@cf/black-forest-labs/flux-1-schnell";
export const JUDGE_MODEL = "typesafe/jev";
// The classifier has no public price: about 5 neurons a call. ai-share.ts counts a call with no token numbers as 300 answer tokens.
const JUDGE_RATES: [number, number] = [0, 5 / 300];

const fail = (status: number, message: string) => Response.json({ error: { message } }, { status });

async function run(env: AppAiEnv, who: string, limit: number, model: string, input: Record<string, unknown>): Promise<Response | { out: unknown }> {
  const day = new Date().toISOString().slice(0, 10);
  if ((await d1GuestCounter(env.DB).take(who, day)).requests > limit) return fail(429, "today's part is used up");
  try {
    return { out: await sharedAi(env.AI, env.DB, Number(env.AI_SHARE_NEURONS), () => JUDGE_RATES).run(model, input) };
  } catch (e) {
    return /\b4006\b|daily free allocation/i.test((e as Error)?.message ?? "") ? fail(429, "daily free allocation is used up") : fail(502, "the model failed");
  }
}

const read = async (req: Request) => (req.method === "POST" ? ((await req.json().catch(() => null)) as Record<string, unknown> | null) : null);

export async function appDraw(req: Request, env: AppAiEnv): Promise<Response> {
  const body = await read(req);
  const prompt = typeof body?.prompt === "string" ? body.prompt.slice(0, 2000) : "";
  if (!prompt) return fail(400, "send a prompt");
  const r = await run(env, "app:draw", Number(env.APP_DRAW_DAILY_LIMIT) || 100, DRAW_MODEL, { prompt, steps: 4 });
  if (r instanceof Response) return r;
  const image = (r.out as { image?: unknown } | null)?.image;
  return typeof image === "string" && image ? Response.json({ image }) : fail(502, "no picture came back");
}

export async function appJudge(req: Request, env: AppAiEnv): Promise<Response> {
  const body = await read(req);
  const state = typeof body?.state === "string" ? body.state.slice(0, 2000) : "";
  const questions = body?.questions;
  if (!state || !questions || typeof questions !== "object" || Array.isArray(questions) || JSON.stringify(questions).length > 8000) return fail(400, "send a state and questions");
  const r = await run(env, "app:judge", Number(env.APP_JUDGE_DAILY_LIMIT) || 2000, JUDGE_MODEL, { state, questions });
  return r instanceof Response ? r : Response.json(r.out);
}
