// Speech to text without a key: POST /v1/guest/transcribe, for Flisk Control (the Mac app and the panel in Flisk Browser).
// One web page may call it too: our own voice frame (voice-frame.ts), as the backup of tinyasr. It has its own ceiling for everybody.
// The body is the sound itself: WAV, 16 kHz, mono, 16 bit, at most 15 seconds. Only that format, so the length of what is paid for is
// known from the size of the body before any model runs. Answer: {text, language}. The sound is not stored or logged.
// Counted in seconds of sound, per visitor and for everybody, in the table the guest AI uses (guest.ts).
import { IN_A_MINUTE, untilMidnight } from "./retry-after";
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
  /** The one web page that may ask, by its origin, and the seconds all its visitors share a day. Missing or 0: no web page may. */
  page?: { origin: string; totalSeconds: number };
  dailySeconds: number; totalSeconds: number; tryAgainMs?: number[]; fast?: ReturnType<typeof groqSpeech>; now?: () => number;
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

// vad_filter: without it Whisper answers silence and noise with "Thank you.". The hint makes it write addresses as addresses
// ("docs.new", not "Docs New"). Keep it in English only: with Ukrainian in it, German came out in Cyrillic.
const HOW = { vad_filter: true, initial_prompt: "Commands for a browser: open docs.new, sheets.new, github.com, flisk.si, Google Chrome." };

/** Cloudflare's queue decides how long an answer takes: 0.6 to 11 seconds for the same sound. So it asks again after each of `waits` ms,
 *  or at once when every try so far has failed, and takes whichever answers first. */
async function quickest<T>(run: () => Promise<T>, waits: number[], onMore: () => void): Promise<T> {
  return new Promise<T>((ok, no) => {
    let left = waits.length, open = 0, over = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const go = (more: boolean) => {
      if (over) return;
      if (more) { if (left === 0) return; left--; onMore(); }
      open++;
      run().then((v) => { over = true; timers.forEach(clearTimeout); ok(v); }, (e) => {
        open--;
        if (over || open > 0) return;
        if (left > 0) return go(true);
        over = true; timers.forEach(clearTimeout); no(e);
      });
    };
    for (const ms of waits) timers.push(setTimeout(() => go(true), ms));
    go(false);
  });
}

/** Whisper on Groq, which answers in a fraction of a second. Only used when the owner sets GROQ_API_KEY. Throws when it cannot answer. */
export function groqSpeech(key: string, fetcher: typeof fetch = fetch): (sound: Uint8Array, language: string | null) => Promise<{ text: string; language: string | null }> {
  return async (sound, language) => {
    const form = new FormData();
    form.set("file", new File([sound as BlobPart], "speech.wav", { type: "audio/wav" }));
    form.set("model", "whisper-large-v3-turbo");
    form.set("response_format", "verbose_json");
    form.set("temperature", "0");
    form.set("prompt", HOW.initial_prompt);
    if (language) form.set("language", language);
    const r = await fetcher("https://api.groq.com/openai/v1/audio/transcriptions", { method: "POST", headers: { authorization: `Bearer ${key}` }, body: form, signal: AbortSignal.timeout(1500) });
    if (!r.ok) throw new Error(`speech provider: ${r.status}`);
    const o = (await r.json()) as { text?: unknown; segments?: Array<{ no_speech_prob?: number }> };
    if (typeof o.text !== "string") throw new Error("speech provider: no text");
    // It has no filter for silence: when every part is most likely not speech, the words are made up.
    const made = !!o.segments?.length && o.segments.every((s) => (s.no_speech_prob ?? 0) > 0.6);
    return { text: made ? "" : o.text.trim(), language: null };
  };
}

export function createGuestSpeech(opts: GuestSpeechOptions) {
  const now = opts.now ?? Date.now;
  const recent = new Map<string, number[]>(); // per instance, best effort
  return {
    async handle(req: Request): Promise<Response> {
      if (req.method !== "POST") return sttError(405, "method_not_allowed", "use POST");
      const origin = req.headers.get("origin");
      const page = origin && opts.page && opts.page.totalSeconds > 0 && origin === opts.page.origin ? opts.page : undefined;
      if (origin && !page) return sttError(403, "not_for_web_pages", "this is for Flisk apps, not for web pages; get a free key at https://inference.flisk.si");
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
      if (last.length >= PER_MINUTE) return sttError(429, "rate_limited", `rate limit: ${PER_MINUTE} requests per minute`, IN_A_MINUTE);
      if (recent.size > 5000) recent.clear();
      recent.set(who, [...last, at]);
      const cost = Math.max(1, Math.ceil(seconds));
      // The visitor's own share first, so one who is over it does not use up everybody's.
      if ((await opts.counter.take(`speech:${who}`, day, cost)).requests > opts.dailySeconds) return sttError(429, "visitor_daily_limit", "your free speech for today is used up; it resets at 00:00 UTC", untilMidnight(at));
      const everybody = page ? "speech:web" : "speech:*"; // web visitors cannot use up what Control needs
      if ((await opts.counter.take(everybody, day, cost)).requests > (page?.totalSeconds ?? opts.totalSeconds)) return sttError(429, "daily_limit", "today's free speech for everybody is used up; it resets at 00:00 UTC", untilMidnight(at));

      if (opts.fast) {
        try { return Response.json(await opts.fast(body, asked), { headers: { "cache-control": "no-store" } }); }
        catch { /* busy, slow or over its limit: Workers AI answers instead */ }
      }
      let out: unknown;
      const input = { audio: base64(body), ...(page ? { vad_filter: true } : HOW), ...(asked ? { language: asked } : {}) };
      // Another try costs the account too, so it counts for everybody's seconds, but not for the visitor's.
      const also = () => { opts.counter.take(everybody, day, cost).catch(() => {}); };
      try { out = await quickest(async () => opts.ai.run(opts.model, input), opts.tryAgainMs ?? [300, 1800], also); }
      catch (e) {
        if (/\b4006\b|daily free allocation/i.test((e as Error)?.message ?? "")) return sttError(429, "daily_limit", "today's free speech for everybody is used up; it resets at 00:00 UTC", untilMidnight(at));
        return sttError(502, "model_error", "the speech model failed; try again"); // the reason stays here
      }
      if (!out || typeof out !== "object" || typeof (out as { text?: unknown }).text !== "string") return sttError(502, "model_invalid_result", "the speech model answered without a text");
      const info = (out as { transcription_info?: { language?: unknown } }).transcription_info;
      return Response.json({ text: (out as { text: string }).text.trim(), language: typeof info?.language === "string" ? info.language : null }, { headers: { "cache-control": "no-store" } });
    },
  };
}
