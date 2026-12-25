// This service's share of the account's free Workers AI allowance. Cloudflare gives the whole account 10,000 neurons a day (reset at
// 00:00 UTC) and every Flisk service on it draws from the same pot: on 2026-12-25 it was empty before noon and translate.flisk.si could
// not translate. The limits per feature (DAILY_NEURONS, GUEST_*, FALLBACK_*, IMAGE_*, STT_*, VISION_*, ...) each allow a part, and together
// far more than 10,000; some count requests only. This is the one ceiling over all of them. Shares of all services: flisk-sh/.github ADR-0012.
import type { D1 } from "./d1-store";
import type { AiBinding } from "./workers-ai";

interface Usage { prompt_tokens?: number; completion_tokens?: number }
interface Part { type?: string; text?: string }

const PICTURE_TOKENS = 2000; // a guess for one picture
const TYPICAL_ANSWER = 300; // tokens: most answers stop well before max_tokens
const WHISPER_SECOND = 46.63 / 60;

const textLength = (content: unknown): number => (Array.isArray(content) ? (content as Part[]).reduce((n, p) => n + (p?.type === "image_url" ? PICTURE_TOKENS * 3 : JSON.stringify(p ?? "").length), 0) : String(content ?? "").length);

/** Seconds of sound in a base64 recording: exact for 16 kHz WAV, a guess for a compressed one. */
const soundSeconds = (base64: string) => (base64.length * 0.75) / (base64.startsWith("UklGR") ? 32_000 : 6000);

/** What a call will about cost: counted before the call, and corrected when the answer says what it used. `rates` are neurons per token, [in, out]. */
export function aboutNeurons(model: string, input: Record<string, unknown>, [perIn, perOut]: [number, number]): number {
  if (typeof input.audio === "string") return soundSeconds(input.audio) * WHISPER_SECOND;
  if (model.includes("flux-1-schnell")) return 4 * 4.8 + (Number(input.steps) || 4) * 9.6; // 1024 x 1024 is four tiles
  const messages = (Array.isArray(input.messages) ? input.messages : []) as Array<{ content?: unknown }>;
  const chars = messages.reduce((n, m) => n + textLength(m.content), 0) + String(input.prompt ?? "").length + (input.tools ? JSON.stringify(input.tools).length : 0);
  return (chars / 3 + (input.image ? PICTURE_TOKENS : 0)) * perIn + Math.min(Number(input.max_tokens) || TYPICAL_ANSWER, TYPICAL_ANSWER) * perOut;
}

/** Passes a streamed answer on unchanged and reports the token counts from its last lines, if it has them. */
function watchUsage(stream: ReadableStream<Uint8Array>, report: (usage: Usage) => Promise<void>): ReadableStream<Uint8Array> {
  const dec = new TextDecoder();
  let tail = "";
  return stream.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, out) {
      tail = (tail + dec.decode(chunk, { stream: true })).slice(-2000);
      out.enqueue(chunk);
    },
    async flush() {
      const last = [...tail.matchAll(/"usage":(\{[^{}]*)/g)].pop()?.[1] ?? "";
      const count = (name: string) => Number(new RegExp(`"${name}":(\\d+)`).exec(last)?.[1] ?? Number.NaN);
      await report({ prompt_tokens: count("prompt_tokens"), completion_tokens: count("completion_tokens") });
    },
  }));
}

// A day that has reached its budget is refused, so it can end over it by about one call.
const TAKE = "INSERT INTO ai_share (day, neurons) VALUES (?1, ?2) ON CONFLICT(day) DO UPDATE SET neurons = neurons + ?2 WHERE neurons < ?3 RETURNING neurons";
const GIVE_BACK = "UPDATE ai_share SET neurons = MAX(0, neurons - ?2) WHERE day = ?1";

/** Workers AI behind the share: the same run(), which throws once today's share is used up. The words "daily free
 *  allocation" are what every caller already looks for in Cloudflare's own error 4006, so chat goes to the free OpenRouter models and the
 *  rest say that today's part is used up. Without a budget nothing is counted. */
export function sharedAi(ai: AiBinding, db: D1, budget: number, rates: (model: string) => [number, number], now: () => number = Date.now): AiBinding {
  if (!(budget > 0)) return ai;
  return {
    async run(model, input, options) {
      const day = new Date(now()).toISOString().slice(0, 10);
      const about = aboutNeurons(model, input, rates(model));
      let row: { neurons: number } | null | undefined;
      try { row = await db.prepare(TAKE).bind(day, about, budget).first<{ neurons: number }>(); }
      catch (e) { console.error(`ai share: not counted: ${(e as Error)?.message ?? e}`); } // a counter that is down must not stop the service: Cloudflare's own limit still holds
      if (row === null) throw new Error("this service's share of the daily free allocation of Workers AI is used up");
      // The first call of a day clears old rows.
      if (row?.neurons === about) await db.prepare("DELETE FROM ai_share WHERE day < ?1").bind(new Date(Date.parse(day) - 7 * 864e5).toISOString().slice(0, 10)).run().catch(() => {});
      const settle = async (spent: number) => {
        if (row && spent !== about) await db.prepare(GIVE_BACK).bind(day, about - spent).run().catch((e) => console.error(`ai share: not given back: ${(e as Error)?.message ?? e}`));
      };
      const cost = (answer: { usage?: Usage; transcription_info?: { duration?: number } } | null) => {
        const { prompt_tokens: read, completion_tokens: wrote } = answer?.usage ?? {};
        if (Number.isFinite(read) && Number.isFinite(wrote)) return Number(read) * rates(model)[0] + Number(wrote) * rates(model)[1];
        const seconds = answer?.transcription_info?.duration;
        return Number.isFinite(seconds) ? Number(seconds) * WHISPER_SECOND : about;
      };
      let answer: unknown;
      try { answer = await ai.run(model, input, options); }
      catch (e) { await settle(0); throw e; } // a call that failed cost nothing
      if (answer instanceof ReadableStream) return watchUsage(answer, (usage) => settle(cost({ usage })));
      await settle(cost(answer as Parameters<typeof cost>[0]));
      return answer;
    },
  };
}
