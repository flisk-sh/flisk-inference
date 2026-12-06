// Vision on POST /v1/chat/completions: one image and a question in, a plain-text answer out, on Workers AI.
// The public name is VISION_MODEL (flisk-wolf-vision). Each Workers AI model in VISION_BASE_MODELS is tried in order: the next one
// answers when a call throws or its answer is empty, and an answer is never invented. Limits and counters live in portal.ts.
// The model input shapes below are NOT verified against the live Workers AI binding: a mismatch is fixed in visionInput() only.
import { Buffer } from "node:buffer";
import type { AiBinding } from "./workers-ai";

export const VISION_MODEL = "flisk-wolf-vision";
export const DEFAULT_VISION_BASE_MODELS = ["@cf/meta/llama-3.2-11b-vision-instruct", "@cf/google/gemma-4-26b-a4b-it"];
/** The decoded picture, in bytes. Bigger is refused with 413 before any model call. */
export const VISION_MAX_IMAGE_BYTES = 3_000_000;
/** The whole request body, in characters: the largest picture as base64 (4 characters per 3 bytes) and room for the text around it. */
export const VISION_MAX_BODY_CHARS = Math.ceil(VISION_MAX_IMAGE_BYTES / 3) * 4 + 256 * 1024;
/** The most tokens an answer may have. A larger max_tokens is cut to this; a missing or bad one gets the default. */
export const VISION_MAX_TOKENS = 1200;
const DEFAULT_MAX_TOKENS = 600;
/** Extra tokens a reasoning model may think with before it answers. Not shown to the caller. */
export const REASONING_HEADROOM = 2000;
const PROMPT_IF_NO_TEXT = "Describe this image.";
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

/** Counts for one UTC day: this key's image requests, and every key's. Counted per attempted model call (before it), so a failed call still counts. */
export interface VisionCounter { count(keyId: string, day: string): Promise<{ key: number; total: number }>; record(keyId: string, day: string): Promise<void> }

export interface VisionImage { mime: string; dataUrl: string; bytes: Uint8Array }
export interface VisionRequest { prompt: string; image: VisionImage; maxTokens: number }
/** null: not a vision call (plain chat goes on as before). Otherwise the request, or why it is refused. */
export type VisionCheck = null | { ok: true; request: VisionRequest } | { ok: false; status: number; message: string };

const bad = (status: number, message: string): VisionCheck => ({ ok: false, status, message });

/** The sniffed type of the bytes, from their first bytes (magic numbers), or null when they are none of PNG, JPEG or WebP. */
export function sniffImage(b: Uint8Array): string | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}

/** The picture from a data: URL. The size is checked from the base64 length before anything is decoded. */
function imageFrom(url: string): { ok: true; image: VisionImage } | { ok: false; status: number; message: string } {
  const head = /^data:([^;,]*);base64,/.exec(url);
  if (!head) return { ok: false, status: 400, message: "send the image as a base64 data: URL (data:image/png;base64,...); links are not fetched" };
  if (!IMAGE_TYPES.includes(head[1])) return { ok: false, status: 400, message: `unsupported image type ${head[1].slice(0, 30)}: send PNG, JPEG or WebP` };
  const payload = url.slice(head[0].length);
  const pad = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0;
  if (Math.floor((payload.length * 3) / 4) - pad > VISION_MAX_IMAGE_BYTES) return { ok: false, status: 413, message: `the image is larger than ${VISION_MAX_IMAGE_BYTES.toLocaleString("en-US")} bytes` };
  if (payload.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(payload)) return { ok: false, status: 400, message: "the image is not valid base64" };
  const bytes = new Uint8Array(Buffer.from(payload, "base64"));
  if (bytes.length > VISION_MAX_IMAGE_BYTES) return { ok: false, status: 413, message: `the image is larger than ${VISION_MAX_IMAGE_BYTES.toLocaleString("en-US")} bytes` };
  if (sniffImage(bytes) !== head[1]) return { ok: false, status: 400, message: "the image bytes are not a file of the type the data: URL names (PNG, JPEG or WebP)" };
  return { ok: true, image: { mime: head[1], dataUrl: url, bytes } };
}

/** Decides whether a POST /v1/chat/completions body is a vision call, and if it is, whether it is well formed.
 *  A vision call is one whose model is `publicModel`, or whose last user message has an image_url part. */
export function visionCheck(raw: string, o: { publicModel: string; forceStream?: boolean }): VisionCheck {
  // Cheap test first: a plain chat body (no image, not the vision name) is not parsed here and goes on unchanged.
  if (!raw.includes('"image_url"') && !raw.includes(`"${o.publicModel}"`)) return null;
  if (raw.length > VISION_MAX_BODY_CHARS) return bad(413,`the request body is larger than the ${VISION_MAX_IMAGE_BYTES.toLocaleString("en-US")}-byte image limit allows`);
  let body: { model?: unknown; stream?: unknown; max_tokens?: unknown; messages?: unknown };
  try { body = JSON.parse(raw) as typeof body; } catch { return bad(400, "invalid JSON"); }
  const content = lastUserContent(body.messages);
  const named = body.model === o.publicModel;
  const hasImage = Array.isArray(content) && content.some((p) => (p as { type?: unknown })?.type === "image_url");
  if (!named && !hasImage) return null;
  if (body.stream === true || o.forceStream) return bad(400, `${o.publicModel} does not stream: send stream false or leave it out`);
  if (!Array.isArray(content)) return bad(400, "the last user message must have content as an array: one text part and one image_url part");
  const texts: string[] = [];
  const urls: string[] = [];
  for (const p of content as Array<{ type?: unknown; text?: unknown; image_url?: unknown }>) {
    if (p?.type === "text") {
      if (typeof p.text !== "string") return bad(400, "a text part needs a string text");
      texts.push(p.text);
    } else if (p?.type === "image_url") {
      const url = typeof p.image_url === "string" ? p.image_url : (p.image_url as { url?: unknown } | undefined)?.url;
      if (typeof url !== "string") return bad(400, "an image_url part needs a url");
      urls.push(url);
    } else {
      return bad(400, `unsupported content part "${String(p?.type).slice(0, 40)}": send text and one image_url part`);
    }
  }
  if (urls.length !== 1) return bad(400, `send exactly one image; got ${urls.length}`);
  const img = imageFrom(urls[0]);
  if (!img.ok) return bad(img.status, img.message);
  const n = Number(body.max_tokens);
  const maxTokens = Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), VISION_MAX_TOKENS) : DEFAULT_MAX_TOKENS;
  return { ok: true, request: { prompt: texts.join("\n").trim() || PROMPT_IF_NO_TEXT, image: img.image, maxTokens } };
}

/** The text of the last user message with role user, or undefined. */
function lastUserContent(messages: unknown): unknown {
  if (!Array.isArray(messages)) return undefined;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i] as { role?: unknown; content?: unknown } | null;
    if (m?.role === "user") return m.content;
  }
  return undefined;
}

/** The one place that knows each Workers AI model's input. llava takes the bytes as a list of integers and a prompt; llama-3.2 takes
 *  the picture as a data URL inside a chat message, as src/anthropic.ts sends images to Workers AI. Neither is checked against the live binding. */
export function visionInput(model: string, r: VisionRequest): Record<string, unknown> {
  if (model.includes("llava")) return { prompt: r.prompt, image: Array.from(r.image.bytes), max_tokens: r.maxTokens };
  // A reasoning model (Gemma 4) spends max_tokens on its thinking first: live, max_tokens 50 ended with finish_reason "length",
  // reasoning_content full and content empty. So it gets headroom on top of the answer length the caller asked for.
  const maxTokens = model.includes("gemma") ? r.maxTokens + REASONING_HEADROOM : r.maxTokens;
  return { messages: [{ role: "user", content: [{ type: "text", text: r.prompt }, { type: "image_url", image_url: { url: r.image.dataUrl } }] }], max_tokens: maxTokens };
}

/** The answer's text: Workers AI's `response`, llava's `description`, or an OpenAI-shaped `choices`. Anything else is empty. */
export function visionText(res: unknown): string {
  const r = (res ?? {}) as { response?: unknown; description?: unknown; choices?: Array<{ message?: { content?: unknown } }> };
  const raw = r.response ?? r.description ?? r.choices?.[0]?.message?.content;
  return typeof raw === "string" ? raw.replace(/<think>[\s\S]*?<\/think>/g, "").trim() : "";
}

export interface VisionAnswer { model: string; text: string; usage: { prompt_tokens: number; completion_tokens: number } }

/** A log line with no CR or LF (an outside error message could otherwise forge extra log lines), cut to 500 characters. */
export function sanitizeLog(line: string): string {
  return line.replace(/[\r\n]+/g, " ").slice(0, 500);
}

/** What an empty answer looked like, for the log: field names, finish reason and token counts only, never any text. */
export function emptyShape(res: unknown): string {
  if (res === null || typeof res !== "object") return `result is ${res === null ? "null" : typeof res}`;
  const r = res as { choices?: Array<{ finish_reason?: unknown; message?: Record<string, unknown> }>; usage?: unknown };
  const c = r.choices?.[0];
  return `keys=[${Object.keys(r).join(",")}] message_keys=[${Object.keys(c?.message ?? {}).join(",")}] finish_reason=${String(c?.finish_reason)} usage=${JSON.stringify(r.usage ?? null)}`.slice(0, 400);
}

/** Runs the models in order. The first non-empty answer wins; if every model throws or answers nothing, returns null (never a made-up answer). */
export async function answerImage(ai: AiBinding, models: string[], r: VisionRequest): Promise<VisionAnswer | null> {
  for (const model of models) {
    try {
      const res = (await ai.run(model, visionInput(model, r))) as { usage?: { prompt_tokens?: number; completion_tokens?: number } } | null;
      const text = visionText(res);
      if (!text) console.error(sanitizeLog(`vision: ${model} answered with no text; ${emptyShape(res)}`));
      if (text) return { model, text, usage: { prompt_tokens: res?.usage?.prompt_tokens ?? 0, completion_tokens: res?.usage?.completion_tokens ?? 0 } };
    } catch (e) {
      // The next model answers instead. Log which model failed and why (never the image or the prompt), so a 503 is not a mystery.
      console.error(sanitizeLog(`vision: ${model} failed: ${e instanceof Error ? e.message : String(e)}`));
    }
  }
  return null;
}

/** The answer in the chat-completions shape. `model` is the Workers AI model that answered; the name a caller sends is VISION_MODEL. */
export function visionCompletion(a: VisionAnswer) {
  const { prompt_tokens, completion_tokens } = a.usage;
  return {
    id: `chatcmpl-${crypto.randomUUID()}`, object: "chat.completion", created: Math.floor(Date.now() / 1000), model: a.model,
    choices: [{ index: 0, message: { role: "assistant", content: a.text }, finish_reason: "stop" }],
    usage: { prompt_tokens, completion_tokens, total_tokens: prompt_tokens + completion_tokens },
  };
}
