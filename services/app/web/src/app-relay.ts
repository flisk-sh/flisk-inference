// Passing a chat call of Flisk's own apps on to its provider, behind the `Relay` entrypoint (entry.ts, docs/adr/0017).
// The app sends the call as it would send it to the provider, with the key it uses (a person's own, or the app's OpenRouter key)
// and the provider's address in `x-flisk-target`. Only the addresses below are allowed, so a key can't be sent anywhere else.
// Nothing is kept or logged, and the answer passes back untouched. An answer of this service's own carries `x-inference-error`.
export const RELAY_TARGETS = [
  "https://api.anthropic.com/v1/chat/completions",
  "https://api.openai.com/v1/chat/completions",
  "https://openrouter.ai/api/v1/chat/completions",
  "https://api.martllm.com/v1/chat/completions",
];
const PASS_HEADERS = ["content-type", "authorization", "user-agent", "http-referer", "x-title"];
const MAX_CHARS = 16_000_000; // a chat with photos

const fail = (status: number, message: string) => Response.json({ error: { message } }, { status, headers: { "x-inference-error": "1" } });

export async function appRelay(req: Request, doFetch: typeof fetch = fetch): Promise<Response> {
  if (req.method !== "POST") return fail(405, "use POST");
  const target = req.headers.get("x-flisk-target") ?? "";
  if (!RELAY_TARGETS.includes(target)) return fail(400, "this service does not pass calls to that address");
  const body = await req.text();
  if (body.length > MAX_CHARS) return fail(413, "too large");
  const headers = new Headers();
  for (const name of PASS_HEADERS) {
    const value = req.headers.get(name);
    if (value) headers.set(name, value);
  }
  try {
    // A redirect would carry the key to an address that is not on the list.
    return await doFetch(target, { method: "POST", headers, body, signal: req.signal, redirect: "manual" });
  } catch {
    return fail(502, "the provider could not be reached");
  }
}
