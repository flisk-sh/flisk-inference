// AI without a key: POST /v1/guest/messages, the Anthropic Messages format, for Flisk apps that must work the moment they are opened
// (Flisk Control, the Control panel in Flisk Browser). Same model as /v1/messages, with its own small limits and never the chat limits:
// a share per visitor a day, a ceiling for everybody a day, and a neuron budget after which only the free backup models answer.
// Text only and small, so it is of little use as a general free API. A web page cannot call it: a request with an Origin is refused.
import { IN_A_MINUTE, untilMidnight } from "./retry-after";
import { createHmac } from "node:crypto";
import { type agentUpstream, anthropicError } from "./anthropic";
import type { D1 } from "./d1-store";

type Json = Record<string, unknown>;
export const GUEST_PATH = "/v1/guest/messages";
export const GUEST_MAX_BODY = 32 * 1024;
export const GUEST_MAX_TOKENS = 700;
export const MAX_MESSAGES = 10;
const PER_MINUTE = 20;

export interface GuestCounter {
  /** Adds one request for `who` (or `amount`: guest-speech.ts counts seconds) and returns the new count, with the neurons spent so far that day. */
  take(who: string, day: string, amount?: number): Promise<{ requests: number; neurons: number }>;
  spend(day: string, neurons: number): Promise<void>;
}
export interface GuestOptions {
  run: ReturnType<typeof agentUpstream>; counter: GuestCounter; secret: () => string;
  dailyLimit: number; totalLimit: number; dailyNeurons: number; perInputToken: number; perOutputToken: number;
  now?: () => number;
}

/** The address to count by. One home or phone has a whole IPv6 /64, so only its first half counts. */
export function guestAddress(ip: string): string {
  if (!ip.includes(":")) return ip;
  const [head, tail] = ip.toLowerCase().split("::") as [string, string | undefined];
  const a = head ? head.split(":") : [];
  const b = tail ? tail.split(":") : [];
  const all = tail === undefined ? a : [...a, ...Array<string>(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b];
  return all.slice(0, 4).map((h) => h.replace(/^0+(?=.)/, "")).join(":");
}

/** Who is asking, as a keyed hash that changes every day. The address is never stored. */
export const guestVisitor = (secret: string, day: string, req: Request) =>
  createHmac("sha256", secret).update(`guest:${day}:${guestAddress(req.headers.get("cf-connecting-ip") ?? "")}`).digest("base64url").slice(0, 22);

const hasPicture = (body: Json) => JSON.stringify(body.messages ?? []).includes('"type":"image"');

export function createGuest(opts: GuestOptions) {
  const now = opts.now ?? Date.now;
  const recent = new Map<string, number[]>(); // per instance, best effort, like the other per-minute limits
  return {
    async handle(req: Request): Promise<Response> {
      if (req.method !== "POST") return anthropicError(405, "method not allowed");
      if (req.headers.get("origin")) return anthropicError(403, "the guest AI is for Flisk apps, not for web pages; get a free key at https://inference.flisk.si", "permission_error");
      const text = await req.text();
      if (text.length > GUEST_MAX_BODY) return anthropicError(413, "body too large", "request_too_large");
      let body: Json;
      try { body = JSON.parse(text) as Json; } catch { return anthropicError(400, "invalid JSON"); }
      if (!body || !Array.isArray(body.messages) || !body.messages.length || body.messages.length > MAX_MESSAGES) return anthropicError(400, `messages must hold 1 to ${MAX_MESSAGES} messages`);
      if (hasPicture(body)) return anthropicError(400, "the guest AI reads text only");

      const at = now();
      const day = new Date(at).toISOString().slice(0, 10);
      const who = guestVisitor(opts.secret(), day, req);
      const last = (recent.get(who) ?? []).filter((t) => at - t < 60_000);
      if (last.length >= PER_MINUTE) return anthropicError(429, `rate limit: ${PER_MINUTE} requests per minute`, "rate_limit_error", IN_A_MINUTE);
      if (recent.size > 5000) recent.clear();
      recent.set(who, [...last, at]);

      // The visitor's own share first: one who is over it must not use up everybody's.
      if ((await opts.counter.take(who, day)).requests > opts.dailyLimit) return anthropicError(429, `your daily limit of ${opts.dailyLimit} free requests is used up; it resets at 00:00 UTC`, "rate_limit_error", untilMidnight(at));
      const all = await opts.counter.take("*", day);
      if (all.requests > opts.totalLimit) return anthropicError(429, "today's free requests for everybody are used up; they reset at 00:00 UTC", "rate_limit_error", untilMidnight(at));

      const r = await opts.run({ ...body, max_tokens: Math.min(Number(body.max_tokens) || GUEST_MAX_TOKENS, GUEST_MAX_TOKENS) }, AbortSignal.timeout(40_000), { backupOnly: all.neurons >= opts.dailyNeurons });
      // The reason stays here: it can name a provider.
      if (!r.ok) return anthropicError(503, "the free AI is busy; try again in a minute", "api_error");
      if (!r.backup) await opts.counter.spend(day, r.usage.prompt_tokens * opts.perInputToken + r.usage.completion_tokens * opts.perOutputToken);
      return Response.json(r.message, { headers: { "cache-control": "no-store" } });
    },
  };
}

export function d1GuestCounter(db: D1): GuestCounter {
  return {
    async take(who, day, amount = 1) {
      const row = await db.prepare("INSERT INTO guest_days (who, day, requests) VALUES (?, ?, ?) ON CONFLICT(who, day) DO UPDATE SET requests = requests + excluded.requests RETURNING requests, neurons").bind(who, day, amount).first<{ requests: number; neurons: number }>();
      if (!row) throw new Error("guest counter returned nothing");
      // The first request of a day clears old rows.
      if (who.endsWith("*") && row.requests === amount) await db.prepare("DELETE FROM guest_days WHERE day < ?").bind(new Date(Date.parse(day) - 7 * 864e5).toISOString().slice(0, 10)).run();
      return { requests: row.requests, neurons: Number(row.neurons) };
    },
    async spend(day, neurons) { await db.prepare("UPDATE guest_days SET neurons = neurons + ? WHERE who = '*' AND day = ?").bind(neurons, day).run(); },
  };
}
