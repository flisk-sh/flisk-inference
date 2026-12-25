// POST /v1/images/generate: FLUX.1 schnell on Workers AI, behind the same API keys as chat. Its caps are its own: a draw
// never counts in the chat totals or neurons, and a chat call never uses an image slot. Caps are per UTC day (the day is
// part of each counter's key, so they reset at 00:00 UTC by themselves). A slot is taken BEFORE the model is called and is
// kept when the draw then fails, so a failing model cannot be retried past the cap.
import type { D1 } from "./d1-store";
import type { AiBinding } from "./workers-ai";

export const IMAGE_MODEL = "@cf/black-forest-labs/flux-1-schnell";
export const IMAGE_PER_LOGIN_DAILY_LIMIT = 6;
export const IMAGE_DAILY_LIMIT = 40;
export const IMAGE_TIMEOUT_MS = 25_000;
const PROMPT_MAX = 2000;
const LOGIN_MAX = 64;
const BODY_MAX = 16 * 1024;
const MIN_IMAGE_CHARS = 1000;

/** Takes one slot for `login` and one for everybody today, or none. "login" / "all" says which cap refused it. */
export interface DrawCounter { claim(day: string, login: string, perLogin: number, all: number): Promise<"ok" | "login" | "all"> }

export interface ImagesOptions {
  run: (model: string, input: Record<string, unknown>) => Promise<unknown>;
  model: string;
  counter: DrawCounter;
  perLoginDaily: number;
  dailyLimit: number;
  timeoutMs?: number;   // default IMAGE_TIMEOUT_MS; tests pass a short one
  now?: () => number;   // the clock, in ms; tests inject one to cross UTC midnight
}

/** Counters in D1 (migrations/0007_image_draws.sql): one row per (day, scope), scope "all" or "login:<login>". */
export function d1DrawCounter(db: D1): DrawCounter {
  const take = async (day: string, scope: string, limit: number): Promise<boolean> => {
    await db.prepare("INSERT OR IGNORE INTO image_draws (day, scope, n) VALUES (?, ?, 0)").bind(day, scope).run();
    // One conditional statement: the count only moves when it is still under the limit, so two draws cannot both take the last slot.
    const row = await db.prepare("UPDATE image_draws SET n = n + 1 WHERE day = ? AND scope = ? AND n < ? RETURNING n").bind(day, scope, limit).first<{ n: number }>();
    return row !== null;
  };
  return {
    async claim(day, login, perLogin, all) {
      const who = `login:${login}`;
      if (!(await take(day, who, perLogin))) return "login";
      if (!(await take(day, "all", all))) {
        await db.prepare("UPDATE image_draws SET n = n - 1 WHERE day = ? AND scope = ?").bind(day, who).run(); // refused: give the login slot back
        return "all";
      }
      // Counted back from `day`, not from the real clock: the caller decides what today is.
      await db.prepare("DELETE FROM image_draws WHERE day < ?").bind(new Date(Date.parse(day) - 7 * 864e5).toISOString().slice(0, 10)).run();
      return "ok";
    },
  };
}

/** Options from the Worker's env. Unset (or empty) limits take the defaults; "0" turns that cap into no draws at all. */
export function imageOptions(env: { AI: AiBinding; DB: D1; IMAGE_BASE_MODEL?: string; IMAGE_PER_LOGIN_DAILY_LIMIT?: string; IMAGE_DAILY_LIMIT?: string }): ImagesOptions {
  const int = (v: string | undefined, fallback: number) => {
    if (v === undefined || v.trim() === "") return fallback;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
  };
  return {
    run: (model, input) => env.AI.run(model, input),
    model: env.IMAGE_BASE_MODEL?.trim() || IMAGE_MODEL,
    counter: d1DrawCounter(env.DB),
    perLoginDaily: int(env.IMAGE_PER_LOGIN_DAILY_LIMIT, IMAGE_PER_LOGIN_DAILY_LIMIT),
    dailyLimit: int(env.IMAGE_DAILY_LIMIT, IMAGE_DAILY_LIMIT),
  };
}

export const imageError = (status: number, code: string, message: string, headers: Record<string, string> = {}) =>
  Response.json({ error: { code, message } }, { status, headers: { "cache-control": "no-store", ...headers } });

class TimedOut extends Error {}
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new TimedOut("timed out")), ms); });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

/** A base64 JPEG of a usable size: "/9j/" is base64 for FF D8 FF, the JPEG start marker. */
export function jpegBase64(out: unknown): string | null {
  const img = (out as { image?: unknown } | null)?.image;
  if (typeof img !== "string" || img.length < MIN_IMAGE_CHARS || !/^[A-Za-z0-9+/]+={0,2}$/.test(img) || !img.startsWith("/9j/")) return null;
  return img;
}

const LOGIN_RE = /^[A-Za-z0-9_.-]+$/;

export async function imageDraw(req: Request, o: ImagesOptions): Promise<Response> {
  if (req.method !== "POST") return imageError(405, "method_not_allowed", "use POST");
  const text = await req.text();
  if (text.length > BODY_MAX) return imageError(413, "body_too_large", "the request body is too large");
  let body: Record<string, unknown>;
  try {
    const parsed = text ? JSON.parse(text) : {};
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
    body = parsed as Record<string, unknown>;
  } catch { return imageError(400, "invalid_json", "the body must be a JSON object"); }

  // Everything is checked before a slot is taken: a refused request costs nothing and the model is not called.
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) return imageError(400, "invalid_prompt", "prompt is required");
  if (prompt.length > PROMPT_MAX) return imageError(400, "invalid_prompt", `prompt is longer than ${PROMPT_MAX} characters`);
  const loginRaw = body.login !== undefined ? body.login : req.headers.get("x-flisk-login") ?? undefined;
  if (loginRaw === undefined || loginRaw === null || loginRaw === "") return imageError(400, "invalid_login", "login is required (in the body or the x-flisk-login header)");
  if (typeof loginRaw !== "string" || loginRaw.length > LOGIN_MAX || !LOGIN_RE.test(loginRaw)) return imageError(400, "invalid_login", `login must be 1 to ${LOGIN_MAX} letters, digits, _, . or -`);
  const login = loginRaw.toLowerCase(); // GitHub logins are case-insensitive: "Alice" and "alice" share one cap
  const steps = body.steps === undefined || body.steps === null ? 4 : Number(body.steps);
  const clamped = Number.isFinite(steps) ? Math.min(8, Math.max(1, Math.round(steps))) : 4;

  const now = o.now ?? Date.now;
  const day = new Date(now()).toISOString().slice(0, 10);
  const untilMidnight = () => String(Math.max(60, Math.ceil((Date.parse(day) + 864e5 - now()) / 1000)));
  const taken = await o.counter.claim(day, login, o.perLoginDaily, o.dailyLimit);
  if (taken === "login") return imageError(429, "login_limit_reached", `this login has used its ${o.perLoginDaily} image draws for today; it resets at 00:00 UTC`, { "retry-after": untilMidnight() });
  if (taken === "all") return imageError(429, "daily_limit_reached", `the ${o.dailyLimit} image draws for today are used up; they reset at 00:00 UTC`, { "retry-after": untilMidnight() });

  let out: unknown;
  try {
    out = await withTimeout(Promise.resolve().then(() => o.run(o.model, { prompt, steps: clamped })), o.timeoutMs ?? IMAGE_TIMEOUT_MS);
  } catch (e) {
    // The message is the model's, never the prompt: a provider error can echo its input.
    if (e instanceof TimedOut) return imageError(504, "timeout", "the image took longer than 25 seconds; the draw still used its slot");
    if (/\b4006\b|daily free allocation/i.test((e as Error)?.message ?? "")) return imageError(429, "daily_limit_reached", "today's free image draws are used up; they reset at 00:00 UTC", { "retry-after": untilMidnight() });
    return imageError(503, "model_failed", "the image model failed; the draw still used its slot");
  }
  const image = jpegBase64(out);
  if (!image) return imageError(503, "bad_model_result", "the image model returned no JPEG; the draw still used its slot");
  return Response.json({ image }, { headers: { "cache-control": "no-store" } });
}
