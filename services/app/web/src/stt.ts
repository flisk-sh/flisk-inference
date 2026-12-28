// Speech to text on Workers AI (Whisper), behind the portal's API keys. Two routes, one contract:
//   POST /v1/audio/transcribe       JSON {"audio": "<base64 audio>"}                          (Flisk's name)
//   POST /v1/audio/transcriptions   the same JSON, or multipart/form-data with a `file` part  (OpenAI's name)
// 200 {text, transcription_info: {language}, segments: [{start, end, text, no_speech_prob, avg_logprob}]}, or 4xx/5xx as
// {error: {code, message}}. Its own budget (STT_DAILY_LIMIT, STT_PER_LOGIN_DAILY_LIMIT): it never reads or writes the chat
// limits, the neuron budget or the day totals. Every call that reaches the model counts, even one that then fails.
import { IN_A_MINUTE, untilMidnight } from "./retry-after";
import type { AiBinding } from "./workers-ai";

export const STT_PATHS = ["/v1/audio/transcribe", "/v1/audio/transcriptions"];
export const STT_MAX_BASE64 = 1_400_000; // base64 characters of audio: about 1 MB of sound
const STT_MAX_BODY = 2 * 1024 * 1024; // bytes read at most, before any check
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export interface SttOptions { ai: AiBinding; model: string; dailyLimit: number; perLoginDailyLimit: number; perKeyPerMinute?: number }
/** Transcriptions today: across all keys (`total`) and by this key's owner (`mine`). */
export interface SttStore { sttUsage(day: string, userId: string): Promise<{ total: number; mine: number }>; recordStt(userId: string, day: string): Promise<void> }
export interface SttCaller { keyId: string; userId: string }

export const sttError = (status: number, code: string, message: string, headers: Record<string, string> = {}) =>
  Response.json({ error: { code, message } }, { status, headers: { "cache-control": "no-store", ...headers } });
const tooLarge = () => sttError(413, "payload_too_large", "the audio is over 1,400,000 base64 characters (about 1 MB); send a shorter clip");

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object";

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** The audio from the body, still unchecked: a JSON `audio` field, or the `file` part of a multipart form (encoded here). */
async function audioFrom(req: Request): Promise<{ audio: unknown } | { res: Response }> {
  if (Number(req.headers.get("content-length") ?? 0) > STT_MAX_BODY) return { res: tooLarge() };
  if ((req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    let file: unknown;
    try { file = (await req.formData()).get("file"); } catch { return { res: sttError(400, "invalid_request", "the multipart body could not be read") }; }
    if (!isObject(file) || typeof file.arrayBuffer !== "function") return { res: sttError(400, "invalid_request", "missing the file part") };
    const size = (file as unknown as Blob).size;
    if (size > (STT_MAX_BASE64 / 4) * 3) return { res: tooLarge() };
    return { audio: toBase64(new Uint8Array(await (file as unknown as Blob).arrayBuffer())) };
  }
  let text: string;
  try { text = await req.text(); } catch { return { res: sttError(400, "invalid_request", "the body could not be read") }; }
  if (text.length > STT_MAX_BODY) return { res: tooLarge() };
  let body: unknown;
  try { body = JSON.parse(text); } catch { return { res: sttError(400, "invalid_request", "the body must be JSON with an audio field") }; }
  return { audio: isObject(body) ? body.audio : undefined };
}

export function createStt(opts: SttOptions) {
  const perMinute = opts.perKeyPerMinute ?? 30;
  const rate = new Map<string, number[]>();
  return {
    async handle(req: Request, who: SttCaller, store: SttStore): Promise<Response> {
      if (req.method !== "POST") return sttError(405, "method_not_allowed", "use POST");
      const now = Date.now();
      const recent = (rate.get(who.keyId) ?? []).filter((t) => now - t < 60_000);
      if (recent.length >= perMinute) return sttError(429, "rate_limited", `rate limit: ${perMinute} transcriptions a minute per key`, IN_A_MINUTE);
      rate.set(who.keyId, [...recent, now]);

      const read = await audioFrom(req);
      if ("res" in read) return read.res;
      const audio = read.audio;
      if (audio === undefined) return sttError(400, "invalid_request", 'missing audio: send {"audio": "<base64>"}');
      if (typeof audio !== "string" || audio === "") return sttError(400, "invalid_request", "audio must be a non-empty base64 string");
      if (audio.length > STT_MAX_BASE64) return tooLarge();
      if (audio.length % 4 !== 0 || !BASE64.test(audio)) return sttError(400, "invalid_request", "audio is not valid base64 (no data: prefix, no line breaks)");

      const day = new Date(now).toISOString().slice(0, 10);
      const used = await store.sttUsage(day, who.userId);
      if (used.total >= opts.dailyLimit) return sttError(429, "daily_limit", `the shared daily limit of ${opts.dailyLimit} transcriptions is used up; it resets at 00:00 UTC`, untilMidnight(now));
      if (used.mine >= opts.perLoginDailyLimit) return sttError(429, "login_daily_limit", `this account's daily limit of ${opts.perLoginDailyLimit} transcriptions is used up; it resets at 00:00 UTC`, untilMidnight(now));
      // Counted before the model runs and never deduplicated: two identical requests at once both run and both count.
      await store.recordStt(who.userId, day);

      let out: unknown;
      try {
        out = await opts.ai.run(opts.model, { audio });
      } catch (e) {
        if (/\b4006\b|daily free allocation/i.test((e as Error)?.message ?? "")) return sttError(503, "model_unavailable", "the free model allowance is used up for today; it resets at 00:00 UTC");
        return sttError(502, "model_error", "the speech model failed; try again");
      }
      const r = isObject(out) ? out : null;
      if (!r || typeof r.text !== "string") return sttError(502, "model_invalid_result", "the speech model answered without a text field");
      // Only what the model returned is passed on. A missing language is null, not a guess; a silent clip has text "" and is a valid answer.
      const info = isObject(r.transcription_info) ? r.transcription_info : {};
      const language = typeof info.language === "string" ? info.language : typeof r.language === "string" ? r.language : null;
      const segments = (Array.isArray(r.segments) ? r.segments : []).filter(isObject).map((s) => ({
        start: num(s.start), end: num(s.end), text: typeof s.text === "string" ? s.text : null,
        no_speech_prob: num(s.no_speech_prob), avg_logprob: num(s.avg_logprob),
      }));
      return Response.json({ text: r.text, transcription_info: { language }, segments }, { headers: { "cache-control": "no-store" } });
    },
  };
}
