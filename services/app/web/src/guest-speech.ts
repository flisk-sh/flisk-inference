// Speech to text without a key: POST /v1/guest/transcribe, for Flisk Control (the Mac app and the panel in Flisk Browser).
// The body is the sound itself: WAV, 16 kHz, mono, 16 bit, at most 15 seconds. Only that format, so the length of what is paid for is
// known from the size of the body before any model runs. Answer: {text, language}. The sound is not stored or logged.
// Counted in seconds of sound, per visitor and for everybody, in the table the guest AI uses (guest.ts).
import { type GuestCounter, guestVisitor } from "./guest";
import { sttError } from "./stt";
import type { AiBinding } from "./workers-ai";

export const GUEST_SPEECH_PATH = "/v1/guest/transcribe";
export const GUEST_SPEECH_MAX_SECONDS = 15;
const RATE = 16_000;
const HEADER = 44;
const PER_MINUTE = 60; // a spoken request asks a few times, so the words show while the person talks

export interface GuestSpeechOptions {
  ai: AiBinding; model: string; counter: GuestCounter; secret: () => string;
  dailySeconds: number; totalSeconds: number; secondTryMs?: number; now?: () => number;
}

/** Seconds of sound in a plain 16 kHz mono 16 bit WAV, or null for anything else. */
export function wavSeconds(b: Uint8Array): number | null {
  if (b.length <= HEADER) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const tag = (at: number) => String.fromCharCode(...b.subarray(at, at + 4));
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE" || tag(12) !== "fmt " || tag(36) !== "data") return null;
  if (v.getUint32(16, true) !== 16 || v.getUint16(20, true) !== 1 || v.getUint16(22, true) !== 1 || v.getUint32(24, true) !== RATE || v.getUint16(34, true) !== 16) return null;
  if (v.getUint32(40, true) !== b.length - HEADER) return null;
  return (b.length - HEADER) / (RATE * 2);
}

function base64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

// vad_filter: without it Whisper answers silence and noise with "Thank you.". The hint makes it write addresses as addresses.
const HOW = { vad_filter: true, initial_prompt: "Commands for a browser: open github.com, go to flisk.si, scroll down." };

/** Most answers take a second, some take six. After `wait` ms, or when the first try fails, it asks once more and takes whichever is first. */
async function quickest<T>(run: () => Promise<T>, wait: number, onSecond: () => void): Promise<T> {
  const first = run();
  const second = new Promise<T>((ok, no) => {
    const go = () => { onSecond(); run().then(ok, no); };
    const timer = setTimeout(go, wait);
    first.then(() => clearTimeout(timer), () => { clearTimeout(timer); go(); });
  });
  try { return await Promise.any([first, second]); } catch (e) { throw (e as AggregateError).errors[0]; }
}

export function createGuestSpeech(opts: GuestSpeechOptions) {
  const now = opts.now ?? Date.now;
  const recent = new Map<string, number[]>(); // per instance, best effort
  return {
    async handle(req: Request): Promise<Response> {
      if (req.method !== "POST") return sttError(405, "method_not_allowed", "use POST");
      if (req.headers.get("origin")) return sttError(403, "not_for_web_pages", "this is for Flisk apps, not for web pages; get a free key at https://inference.flisk.si");
      const max = HEADER + GUEST_SPEECH_MAX_SECONDS * RATE * 2;
      if (Number(req.headers.get("content-length") ?? 0) > max) return sttError(413, "payload_too_large", `at most ${GUEST_SPEECH_MAX_SECONDS} seconds of sound`);
      const body = new Uint8Array(await req.arrayBuffer());
      if (body.length > max) return sttError(413, "payload_too_large", `at most ${GUEST_SPEECH_MAX_SECONDS} seconds of sound`);
      const seconds = wavSeconds(body);
      if (seconds === null) return sttError(400, "invalid_request", "send WAV sound: 16 kHz, mono, 16 bit");
      const asked = new URL(req.url).searchParams.get("language");
      if (asked !== null && !/^[a-z]{2}$/.test(asked)) return sttError(400, "invalid_request", "language must be two letters, such as en");

      const at = now();
      const day = new Date(at).toISOString().slice(0, 10);
      const who = guestVisitor(opts.secret(), day, req);
      const last = (recent.get(who) ?? []).filter((t) => at - t < 60_000);
      if (last.length >= PER_MINUTE) return sttError(429, "rate_limited", `rate limit: ${PER_MINUTE} requests per minute`);
      if (recent.size > 5000) recent.clear();
      recent.set(who, [...last, at]);
      const cost = Math.max(1, Math.ceil(seconds));
      // The visitor's own share first, so one who is over it does not use up everybody's.
      if ((await opts.counter.take(`speech:${who}`, day, cost)).requests > opts.dailySeconds) return sttError(429, "visitor_daily_limit", "your free speech for today is used up; it resets at 00:00 UTC");
      if ((await opts.counter.take("speech:*", day, cost)).requests > opts.totalSeconds) return sttError(429, "daily_limit", "today's free speech for everybody is used up; it resets at 00:00 UTC");

      let out: unknown;
      const input = { audio: base64(body), ...HOW, ...(asked ? { language: asked } : {}) };
      // A second try costs the account too, so it counts for everybody's seconds, but not for the visitor's.
      const also = () => { opts.counter.take("speech:*", day, cost).catch(() => {}); };
      try { out = await quickest(async () => opts.ai.run(opts.model, input), opts.secondTryMs ?? 800, also); }
      catch (e) {
        if (/\b4006\b|daily free allocation/i.test((e as Error)?.message ?? "")) return sttError(429, "daily_limit", "today's free speech for everybody is used up; it resets at 00:00 UTC");
        return sttError(502, "model_error", "the speech model failed; try again"); // the reason stays here
      }
      if (!out || typeof out !== "object" || typeof (out as { text?: unknown }).text !== "string") return sttError(502, "model_invalid_result", "the speech model answered without a text");
      const info = (out as { transcription_info?: { language?: unknown } }).transcription_info;
      return Response.json({ text: (out as { text: string }).text.trim(), language: typeof info?.language === "string" ? info.language : null }, { headers: { "cache-control": "no-store" } });
    },
  };
}
