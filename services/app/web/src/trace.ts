// Sends a problem to traces.flisk.si (flisk-sh/traces): only when a model call failed, hit the daily cap or was slow.
// Never throws, never waits more than 2 s, does nothing until TRACE_KEY is set, and never sends a prompt, answer or key.
export const SLOW_MS = 20_000;

export interface TraceEnv { TRACE_KEY?: string; TRACES?: { fetch(url: string, init: RequestInit): Promise<Response> } }
export interface TraceEvent { route: string; kind: "error" | "slow" | "capped"; why: string; status?: number; ms?: number; model?: string }

export async function sendTrace(env: TraceEnv, event: TraceEvent, fetchImpl: typeof fetch = fetch): Promise<void> {
  if (!env.TRACE_KEY) return;
  try {
    const init: RequestInit = { method: "POST", headers: { authorization: `Bearer ${env.TRACE_KEY}`, "content-type": "application/json" }, body: JSON.stringify(event), signal: AbortSignal.timeout(2000) };
    if (env.TRACES) await env.TRACES.fetch("https://traces.flisk.si/v1/trace", init);
    else await fetchImpl("https://traces.flisk.si/v1/trace", init);
  } catch { /* tracing must never break a request */ }
}

// On the 429 of a person who used up their own part of a day, so that it is not traced as a problem of the service.
export const PERSON_LIMIT_HEADER = "x-flisk-limit";
// On an answer of a person's own provider that failed, so that a trace says it was their answer and not our app.
export const PROVIDER_HEADER = "x-flisk-provider-answer";

// What a finished model call says about itself, from its status and time alone. A normal call returns [].
export function callEvents(path: string, method: string, status: number, ms: number, personLimit = false, backupBusy = false, theirs = false): TraceEvent[] {
  const guest = path === "/v1/guest/messages";
  // A call on the person's own AI account (ai-accounts.ts): the address names the provider. 429 is that provider's limit, which can also be
  // one for the address that all of us share there.
  const provider = /^\/providers\/([a-z-]+)\/v1\/chat\/completions$/.exec(path)?.[1];
  if (method !== "POST" || !(guest || provider || path === "/v1/chat/completions")) return [];
  const route = path;
  if (provider && status === 429) return [{ route, kind: "capped", why: `${provider} or our own limit for a minute refused a call`, status, ms }];
  if (status === 429 && (guest || personLimit)) return []; // a visitor or a person at their own daily share: the limit works as it should
  if (status === 429) return [{ route, kind: "capped", why: "a model call was refused: a daily limit or the neuron budget", status, ms }];
  if (backupBusy) return [{ route, kind: "capped", why: "today's free part is used up, and every free backup model was busy", status, ms }];
  if (status >= 500 && provider) return [{ route, kind: "error", why: theirs ? `${provider} answered a model call with ${status}` : `our app could not call ${provider}: ${status}`, status, ms }];
  if (status >= 500) return [{ route, kind: "error", why: `a model call failed with ${status}`, status, ms }];
  if (ms > SLOW_MS) return [{ route, kind: "slow", why: `a model call took ${Math.round(ms / 1000)} s`, status, ms }];
  return [];
}
