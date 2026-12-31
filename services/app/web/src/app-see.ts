// Reading a picture for Flisk's own apps, behind the `See` entrypoint (entry.ts, docs/adr/0014):
//   POST {"prompt": "...", "image": "<base64>", "max_tokens": 600}  ->  {"text": "..."}
// The app says what to look for; this service picks the model. The neurons count in this service's share (ai-share.ts), and the
// calls have their own daily number. The app limits each person itself.
import { sharedAi } from "./ai-share";
import type { D1 } from "./d1-store";
import { d1GuestCounter } from "./guest";
import type { AiBinding } from "./workers-ai";

export interface AppSeeEnv { AI: AiBinding; DB: D1; AI_SHARE_NEURONS?: string; APP_SEE_DAILY_LIMIT?: string }

export const SEE_MODELS = ["@cf/meta/llama-3.2-11b-vision-instruct", "@cf/google/gemma-4-26b-a4b-it"];
const RATES: Record<string, [number, number]> = { [SEE_MODELS[0]]: [0.00441, 0.061493], [SEE_MODELS[1]]: [0.009091, 0.027273] };
const MAX_BASE64 = 4_000_000; // 3 MB of picture
const THINKING = 2000; // tokens: Gemma 4 thinks before it writes

const mime = (b: Uint8Array) => (b[0] === 0x89 ? "png" : b[0] === 0x47 ? "gif" : b[0] === 0x52 ? "webp" : "jpeg");
const fail = (status: number, message: string) => Response.json({ error: { message } }, { status });

export async function appSee(req: Request, env: AppSeeEnv): Promise<Response> {
  if (req.method !== "POST") return fail(405, "use POST");
  const body = (await req.json().catch(() => null)) as { prompt?: unknown; image?: unknown; max_tokens?: unknown } | null;
  const prompt = typeof body?.prompt === "string" ? body.prompt.slice(0, 4000) : "";
  const image = typeof body?.image === "string" ? body.image : "";
  if (!prompt || !image || image.length > MAX_BASE64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image)) return fail(400, "send a prompt and a base64 image of up to 3 MB");
  const maxTokens = Math.min(Math.max(Number(body?.max_tokens) || 600, 1), 1200);
  let bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(image), (c) => c.charCodeAt(0)); } catch { return fail(400, "the image is not base64"); }

  const day = new Date().toISOString().slice(0, 10);
  if ((await d1GuestCounter(env.DB).take("app:see", day)).requests > (Number(env.APP_SEE_DAILY_LIMIT) || 200)) return fail(429, "today's picture reading is used up");

  const ai = sharedAi(env.AI, env.DB, Number(env.AI_SHARE_NEURONS), (model) => RATES[model] ?? [0.06, 0.290909]);
  let usedUp = false;
  for (const model of SEE_MODELS) {
    // Gemma takes a chat message with the picture in it; Llama 3.2 takes the bytes and a prompt.
    const input = model.includes("gemma")
      ? { messages: [{ role: "user", content: [{ type: "text", text: prompt }, { type: "image_url", image_url: { url: `data:image/${mime(bytes)};base64,${image}` } }] }], max_tokens: maxTokens + THINKING }
      : { image: [...bytes], prompt, max_tokens: maxTokens };
    try {
      const r = (await ai.run(model, input)) as { response?: unknown; choices?: { message?: { content?: unknown } }[] } | null;
      const text = String(r?.response || r?.choices?.[0]?.message?.content || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
      if (text) return Response.json({ text });
    } catch (e) {
      if (/\b4006\b|daily free allocation/i.test((e as Error)?.message ?? "")) usedUp = true;
    }
  }
  return usedUp ? fail(429, "daily free allocation is used up") : fail(502, "the picture could not be read");
}
