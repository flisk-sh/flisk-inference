// The free backup for /v1/chat/completions: when the account's Workers AI allowance is used up (error 4006), the same call runs on
// OpenRouter's free models, the ones /v1/messages already falls back to. They are often rate-limited. OpenRouter counts
// every request against the account's free day (50, or 1,000 once 10 credits were bought), a failed one too, and chat uses the same account.
// So one request names three models, and after all were busy nothing is asked for a minute (flisk-sh/chat ADR 0029).
import { openaiUpstream, REFUSED_HEADER } from "./openai";
import type { ChatMessage } from "./workers-ai";

const OPENROUTER = "https://openrouter.ai/api/v1";
const FAILED_FOR_MS = 5 * 60_000;
const REST_MS = 60_000;
const LIST = 3; // models in one request
const LIST_MS = 25_000; // one silent request must not use up the whole call
const TOTAL_MS = 45_000; // all of them together: chat waits 60 s for us, and then asks backups of its own (docs/adr/0007)
/** On the 503 of a busy backup: a free model that is busy is a limit, not a fault of this service, and the traces say so. */
export const BUSY_HEADER = "x-flisk-busy";
/** On an answer of withBackup that the backup gave: another model ran than the one it is named after. */
export const BACKUP_HEADER = "x-flisk-backup";
type Upstream = (path: string, init: RequestInit) => Promise<Response>;

export const modelList = (names: string | undefined, fallback = "google/gemma-4-31b-it:free") =>
  (names || fallback).split(",").map((m) => m.trim()).filter(Boolean);

export function freeBackup(opts: { key: string; models: string[]; publicModel: string; preludes: Record<string, ChatMessage[]>; maxTokens: number; listMs?: number; totalMs?: number; fetchImpl?: typeof fetch; now?: () => number }) {
  const doFetch = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now;
  let failedAt = Number.NEGATIVE_INFINITY; // when every model last failed a real call
  let refused = false; // the last failure was a refusal (our key, our credit): that is a fault, and never marked as busy
  const lists = Array.from({ length: Math.ceil(opts.models.length / LIST) }, (_, i) => opts.models.slice(i * LIST, (i + 1) * LIST));
  const tries = lists.map((models) => openaiUpstream({ key: opts.key, model: models[0], models, noThinking: true, publicModel: opts.publicModel, preludes: opts.preludes, maxTokens: opts.maxTokens, url: `${OPENROUTER}/chat/completions`, tokenParam: "max_tokens", fetchImpl: opts.fetchImpl }));
  const busy = () => Response.json({ error: { message: "the free models are busy; try again in a minute", type: "api_error" } }, { status: 503, headers: refused ? {} : { [BUSY_HEADER]: "1" } });
  const upstream: Upstream = async (path, init) => {
    if (now() - failedAt < REST_MS) return busy();
    let refusals = 0;
    const total = AbortSignal.timeout(opts.totalMs ?? TOTAL_MS);
    for (const run of tries) {
      if (total.aborted) break;
      const limit = AbortSignal.any([total, AbortSignal.timeout(opts.listMs ?? LIST_MS)]);
      const res = await run(path, { ...init, signal: init.signal ? AbortSignal.any([init.signal, limit]) : limit });
      if (res.status >= 400 && res.status < 500) return res; // the caller's mistake: the next model would refuse it too
      if (res.headers.has(REFUSED_HEADER)) refusals++;
      if (!res.ok) continue;
      const answer = (await res.clone().json()) as { choices?: Array<{ message?: { content?: string } }> };
      if (!answer.choices?.[0]?.message?.content) continue; // a thinking model can spend all its tokens before it answers
      failedAt = Number.NEGATIVE_INFINITY;
      return res;
    }
    failedAt = now();
    refused = refusals > 0;
    return busy();
  };
  /** For /api/status: is the key accepted, and did the last real call get an answer? Reading the key costs none of the free daily requests. */
  const healthy = async (signal: AbortSignal): Promise<boolean> => {
    if (now() - failedAt < FAILED_FOR_MS) return false;
    try { return (await doFetch(`${OPENROUTER}/key`, { headers: { authorization: `Bearer ${opts.key}` }, signal })).ok; } catch { return false; }
  };
  return { upstream, healthy };
}

/** `primary`, and `backup` when the primary says the free allowance is used up (429, see modelFailure). */
export function withBackup(primary: Upstream, backup: Upstream | undefined): Upstream {
  return async (path, init) => {
    const res = await primary(path, init);
    if (res.status !== 429 || !backup) return res;
    const answer = await backup(path, init);
    const headers = new Headers(answer.headers);
    headers.set(BACKUP_HEADER, "1");
    return new Response(answer.body, { status: answer.status, headers });
  };
}
