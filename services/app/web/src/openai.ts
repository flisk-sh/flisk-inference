// The overflow upstream: when the free Workers AI allowance is used up, the same /v1 calls run on OpenAI with the operator's
// key (a Worker secret). The Flisk rules in front of each public model are the same; the answer keeps the public model name.
import { finishOf } from "./sse";
import type { ChatMessage } from "./workers-ai";

/** On our 502 when the provider refused the call itself (a wrong key, no credit): asking later does not help, unlike a busy model. */
export const REFUSED_HEADER = "x-flisk-refused";
const REFUSALS = new Set([400, 401, 402, 403]);
/** Room for the notes of a model that cannot stop thinking: they count as answer tokens. */
const THINKING_TOKENS = 1000;
/** `models` (OpenRouter only) names several models in one request: it goes down the list itself when one is busy.
 *  `noThinking` (OpenRouter only): thinking counts in max_tokens, and a free model that thinks first often spends all of it and sends no word. */
export function openaiUpstream(opts: { key: string; model: string; models?: string[]; noThinking?: boolean; publicModel: string; preludes: Record<string, ChatMessage[]>; maxTokens?: number; url?: string; tokenParam?: "max_tokens" | "max_completion_tokens"; fetchImpl?: typeof fetch }) {
  const doFetch = opts.fetchImpl ?? fetch;
  const cap = opts.maxTokens ?? 1024;
  return async (path: string, init: RequestInit): Promise<Response> => {
    if (path === "/v1/models") return Response.json({ object: "list", data: Object.keys(opts.preludes).map((id) => ({ id, object: "model", owned_by: "flisk" })) });
    if (path !== "/v1/chat/completions" || init.method !== "POST") return Response.json({ error: { message: "not found" } }, { status: 404 });
    const body = JSON.parse(String(init.body ?? "{}")) as { model?: string; messages?: ChatMessage[]; max_tokens?: number };
    const publicModel = body.model && Object.hasOwn(opts.preludes, body.model) ? body.model : opts.publicModel;
    const messages = (body.messages ?? []).filter((m) => m && typeof m.content === "string").map((m) => ({ role: String(m.role), content: m.content }));
    if (!messages.length) return Response.json({ error: { message: "messages must not be empty", type: "invalid_request_error" } }, { status: 400 });
    const max = Math.min(Number(body.max_tokens) || cap, cap);
    const ask = (reasoning?: { effort: "none" | "low" }) => doFetch(opts.url ?? "https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${opts.key}` },
      body: JSON.stringify({ ...(opts.models ? { models: opts.models } : { model: opts.model }), messages: [...opts.preludes[publicModel], ...messages], [opts.tokenParam ?? "max_completion_tokens"]: reasoning?.effort === "low" ? max + THINKING_TOKENS : max, ...(reasoning ? { reasoning } : {}) }),
      signal: init.signal,
    });
    type Answer = { choices?: Array<{ message?: { content?: string }; finish_reason?: string | null }>; usage?: { prompt_tokens?: number; completion_tokens?: number } } | null;
    let data: Answer;
    try {
      let res = await ask(opts.noThinking ? { effort: "none" } : undefined);
      // Some models cannot stop thinking and refuse the setting: those are asked to think little.
      if (opts.noThinking && res.status === 400) res = await ask({ effort: "low" });
      if (!res.ok) return Response.json({ error: { message: `model call failed with ${res.status}`, type: "api_error" } }, { status: 502, ...(REFUSALS.has(res.status) ? { headers: { [REFUSED_HEADER]: "1" } } : {}) }); // never pass OpenAI's error (it can name the key) on
      // Inside the try: the time limit also ends an answer whose first bytes came and whose rest did not (docs/adr/0007).
      data = (await res.json()) as Answer;
    } catch (e) {
      return Response.json({ error: { message: `model call failed: ${(e as Error).message}`, type: "api_error" } }, { status: 502 });
    }
    const usage = { prompt_tokens: data?.usage?.prompt_tokens ?? 0, completion_tokens: data?.usage?.completion_tokens ?? 0 };
    return Response.json({
      id: `chatcmpl-${crypto.randomUUID()}`, object: "chat.completion", created: Math.floor(Date.now() / 1000), model: publicModel,
      choices: [{ index: 0, message: { role: "assistant", content: String(data?.choices?.[0]?.message?.content ?? "").trim() }, finish_reason: finishOf(data?.choices?.[0]?.finish_reason) }],
      usage: { ...usage, total_tokens: usage.prompt_tokens + usage.completion_tokens },
    });
  };
}

// The overflow can be an OpenAI-compatible gateway (OmniRoute) instead of OpenAI itself: https only, the key is a Worker secret.
// Returns undefined unless both the secret and a valid https address are set, so a typo turns the overflow off, not into a leak.
export function gatewayOverflow(env: { OMNIROUTE_API_KEY?: string; OMNIROUTE_BASE_URL?: string; OMNIROUTE_MODEL?: string; OMNIROUTE_DAILY_LIMIT?: string }) {
  if (!env.OMNIROUTE_API_KEY || !env.OMNIROUTE_BASE_URL) return undefined;
  let base: URL;
  try { base = new URL(env.OMNIROUTE_BASE_URL); } catch { return undefined; }
  if (base.protocol !== "https:") return undefined;
  return { key: env.OMNIROUTE_API_KEY, url: `${base.origin}${base.pathname.replace(/\/+$/, "")}/v1/chat/completions`, model: env.OMNIROUTE_MODEL || "auto", tokenParam: "max_tokens" as const, dailyLimit: Number(env.OMNIROUTE_DAILY_LIMIT) || 100 };
}
