// Vision on /v1/chat/completions with a mocked Workers AI binding. These prove the plumbing only: the model input shapes and the
// model answers are not checked against the live binding.
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Buffer } from "node:buffer";
import { fileStore } from "../src/file-store";
import { createPortal, type GithubUser } from "../src/portal";
import { answerImage, emptyShape, sanitizeLog, REASONING_HEADROOM, sniffImage, visionCheck, visionInput, type VisionCounter } from "../src/vision";

const BASE = "http://portal.test";
const ME: GithubUser = { id: 4242, login: "octocat", name: "Octo Cat", avatar_url: "https://example.com/a.png" };
const LLAMA = "@cf/meta/llama-3.2-11b-vision-instruct";
const LLAVA = "@cf/llava-hf/llava-1.5-7b-hf";
const PUBLIC = "flisk-wolf-vision";

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
const WEBP = new Uint8Array([...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WEBP")]);
const url = (mime: string, bytes: Uint8Array) => `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;

let dir: string;
let calls: Array<{ model: string; input: Record<string, unknown> }>;
let answer: (model: string) => unknown;
let chatHits: number;
const ai = {
  run: async (model: string, input: Record<string, unknown>) => {
    calls.push({ model, input });
    return answer(model);
  },
};

function memCounter(): VisionCounter {
  const perKey = new Map<string, number>();
  const perDay = new Map<string, number>();
  return {
    async count(keyId, day) { return { key: perKey.get(`${keyId}|${day}`) ?? 0, total: perDay.get(day) ?? 0 }; },
    async record(keyId, day) {
      perKey.set(`${keyId}|${day}`, (perKey.get(`${keyId}|${day}`) ?? 0) + 1);
      perDay.set(day, (perDay.get(day) ?? 0) + 1);
    },
  };
}

function make(extra: Partial<Parameters<typeof createPortal>[0]> = {}, vision: Partial<NonNullable<Parameters<typeof createPortal>[0]["vision"]>> = {}) {
  return createPortal({
    publicUrl: BASE,
    store: fileStore(dir),
    indexHtml: () => "",
    devLogin: async () => ME,
    upstream: async () => { chatHits++; return Response.json({ object: "chat.completion", model: "flisk-wolf", choices: [{ index: 0, message: { role: "assistant", content: "chat answer" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } }); },
    vision: { publicModel: PUBLIC, models: [LLAMA, LLAVA], ai, dailyLimit: 10, totalLimit: 50, counter: memCounter(), ...vision },
    ...extra,
  });
}
const req = (path: string, init: RequestInit & { cookie?: string } = {}) =>
  new Request(BASE + path, { ...init, headers: { ...(init.cookie ? { cookie: init.cookie } : {}), ...(init.headers as Record<string, string> | undefined) } });
async function newKey(portal: ReturnType<typeof make>, name = "test"): Promise<string> {
  const login = await portal.fetch(req("/auth/dev"));
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
  const res = await portal.fetch(req("/api/keys", { method: "POST", cookie, headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) }));
  return ((await res.json()) as { key: string }).key;
}
const ask = (key: string | null, body: unknown) =>
  req("/v1/chat/completions", { method: "POST", headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), "content-type": "application/json" }, body: JSON.stringify(body) });
const visionBody = (image: string, extra: Record<string, unknown> = {}, text = "What is in this picture?") => ({
  model: PUBLIC, messages: [{ role: "user", content: [{ type: "text", text }, { type: "image_url", image_url: { url: image } }] }], ...extra,
});
const textChat = (key: string) => ask(key, { model: "flisk-wolf-chat", messages: [{ role: "user", content: "hi" }] });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "vision-"));
  calls = [];
  chatHits = 0;
  answer = (model) => (model === LLAMA ? { response: "a small red square" } : { description: "a cat on a mat" });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("sniffImage", () => {
  it("knows PNG, JPEG and WebP by their first bytes and nothing else", () => {
    expect(sniffImage(PNG)).toBe("image/png");
    expect(sniffImage(JPEG)).toBe("image/jpeg");
    expect(sniffImage(WEBP)).toBe("image/webp");
    expect(sniffImage(new Uint8Array(ascii("GIF89a")))).toBeNull();
    expect(sniffImage(new Uint8Array(ascii("RIFF0000WAVE")))).toBeNull();
  });
});

describe("visionCheck", () => {
  it("leaves plain chat alone: no image and not the vision name", () => {
    expect(visionCheck(JSON.stringify({ model: "flisk-wolf", messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }] }), { publicModel: PUBLIC })).toBeNull();
  });
  it("cuts max_tokens to 1200 and gives 600 when it is missing", () => {
    const ok = (body: unknown) => visionCheck(JSON.stringify(body), { publicModel: PUBLIC });
    expect(ok(visionBody(url("image/png", PNG), { max_tokens: 5000 }))).toMatchObject({ ok: true, request: { maxTokens: 1200 } });
    expect(ok(visionBody(url("image/png", PNG)))).toMatchObject({ ok: true, request: { maxTokens: 600, prompt: "What is in this picture?" } });
  });
});

describe("accepted images", () => {
  it.each([["image/png", PNG], ["image/jpeg", JPEG], ["image/webp", WEBP]] as const)("answers a %s picture with plain text from the first model", async (mime, bytes) => {
    const portal = make();
    const key = await newKey(portal);
    const res = await portal.fetch(ask(key, visionBody(url(mime, bytes))));
    expect(res.status).toBe(200);
    const json = (await res.json()) as { object: string; model: string; choices: Array<{ index: number; message: { role: string; content: string }; finish_reason: string }>; usage: { total_tokens: number } };
    expect(json.object).toBe("chat.completion");
    expect(json.model).toBe(LLAMA);
    expect(json.choices[0]).toEqual({ index: 0, message: { role: "assistant", content: "a small red square" }, finish_reason: "stop" });
    expect(calls.map((c) => c.model)).toEqual([LLAMA]);
    expect(chatHits).toBe(0);
  });

  it("sends the picture and the question to llama as Workers AI chat input", async () => {
    const portal = make();
    const key = await newKey(portal);
    const image = url("image/png", PNG);
    await portal.fetch(ask(key, visionBody(image, {}, "Describe it")));
    expect(calls[0].input).toEqual({ messages: [{ role: "user", content: [{ type: "text", text: "Describe it" }, { type: "image_url", image_url: { url: image } }] }], max_tokens: 600 });
  });

  it("gives llava the picture's bytes as a list of integers and the prompt", async () => {
    answer = (model) => (model === LLAMA ? { response: "" } : { description: "a cat" });
    const portal = make();
    const key = await newKey(portal);
    const res = await portal.fetch(ask(key, visionBody(url("image/jpeg", JPEG), {}, "What animal?")));
    expect(((await res.json()) as { model: string }).model).toBe(LLAVA);
    expect(calls[1].input).toEqual({ prompt: "What animal?", image: Array.from(JPEG), max_tokens: 600 });
  });

  it.each([300, 600, 1200])("passes max_tokens %i to the model", async (n) => {
    const portal = make();
    const key = await newKey(portal);
    await portal.fetch(ask(key, visionBody(url("image/png", PNG), { max_tokens: n })));
    expect(calls[0].input.max_tokens).toBe(n);
  });

  it("accepts a decoded picture of exactly 3,000,000 bytes", async () => {
    const big = new Uint8Array(3_000_000);
    big.set(PNG.subarray(0, 8));
    const portal = make();
    const key = await newKey(portal);
    expect((await portal.fetch(ask(key, visionBody(url("image/png", big))))).status).toBe(200);
  });
});

describe("model order", () => {
  it("tries llava when llama answers only spaces, and says llava answered", async () => {
    answer = (model) => (model === LLAMA ? { response: "   \n " } : { description: "a cat on a mat" });
    const portal = make();
    const key = await newKey(portal);
    const json = (await (await portal.fetch(ask(key, visionBody(url("image/png", PNG))))).json()) as { model: string; choices: Array<{ message: { content: string } }> };
    expect(json.model).toBe(LLAVA);
    expect(json.choices[0].message.content).toBe("a cat on a mat");
    expect(calls.map((c) => c.model)).toEqual([LLAMA, LLAVA]);
  });

  it("tries llava when llama throws", async () => {
    answer = (model) => { if (model === LLAMA) throw new Error("license not accepted"); return { description: "a cat" }; };
    const portal = make();
    const key = await newKey(portal);
    const json = (await (await portal.fetch(ask(key, visionBody(url("image/webp", WEBP))))).json()) as { model: string };
    expect(json.model).toBe(LLAVA);
  });

  it("answers 503 with no invented text when every model throws or answers nothing", async () => {
    answer = (model) => { if (model === LLAMA) throw new Error("boom"); return { description: "" }; };
    const portal = make();
    const key = await newKey(portal);
    const res = await portal.fetch(ask(key, visionBody(url("image/png", PNG))));
    expect(res.status).toBe(503);
    const json = (await res.json()) as { error: { message: string; type: string }; choices?: unknown };
    expect(json.error.type).toBe("api_error");
    expect(json.error.message).toBeTruthy();
    expect(json.choices).toBeUndefined();
    expect(calls.map((c) => c.model)).toEqual([LLAMA, LLAVA]);
  });

  it("uses the models in VISION_BASE_MODELS order only", async () => {
    const portal = make({}, { models: [LLAVA] });
    const key = await newKey(portal);
    const json = (await (await portal.fetch(ask(key, visionBody(url("image/png", PNG))))).json()) as { model: string };
    expect(json.model).toBe(LLAVA);
    expect(calls.map((c) => c.model)).toEqual([LLAVA]);
  });
});

describe("refusals (no model call)", () => {
  const refused = async (body: unknown, status = 400) => {
    const portal = make();
    const key = await newKey(portal);
    const res = await portal.fetch(ask(key, body));
    expect(res.status).toBe(status);
    expect(((await res.json()) as { error: { type: string } }).error.type).toBeTruthy();
    expect(calls).toEqual([]);
    expect(chatHits).toBe(0);
  };
  it("413 when the decoded picture is 3,000,001 bytes", async () => {
    const big = new Uint8Array(3_000_001);
    big.set(PNG.subarray(0, 8));
    await refused(visionBody(url("image/png", big)), 413);
  });
  it("413 when the whole body is far over the image limit", async () => {
    await refused(visionBody(`data:image/png;base64,${"A".repeat(5_000_000)}`), 413);
  });
  it("400 for two images", async () => {
    await refused({ model: PUBLIC, messages: [{ role: "user", content: [{ type: "text", text: "x" }, { type: "image_url", image_url: { url: url("image/png", PNG) } }, { type: "image_url", image_url: { url: url("image/png", PNG) } }] }] });
  });
  it("400 for no image, when the vision name is sent", async () => {
    await refused({ model: PUBLIC, messages: [{ role: "user", content: [{ type: "text", text: "x" }] }] });
  });
  it("400 for an http(s) link instead of a data: URL", async () => {
    await refused(visionBody("https://example.com/cat.png"));
  });
  it("400 for a GIF, or any type that is not PNG, JPEG or WebP", async () => {
    await refused(visionBody("data:image/gif;base64,R0lGODlhAQABAAAAACw="));
  });
  it("400 when the bytes are not the type the data: URL names", async () => {
    await refused(visionBody(url("image/png", JPEG)));
  });
  it("400 for bytes that are no picture at all", async () => {
    await refused(visionBody(url("image/webp", new Uint8Array(ascii("RIFF0000WAVE")))));
  });
  it("400 for base64 that is not base64", async () => {
    await refused(visionBody("data:image/png;base64,@@@@"));
  });
  it("400 for streaming with an image", async () => {
    await refused(visionBody(url("image/png", PNG), { stream: true }));
  });
  it("400 for a content part that is neither text nor image_url", async () => {
    await refused({ model: PUBLIC, messages: [{ role: "user", content: [{ type: "input_audio", input_audio: { data: "AAAA", format: "wav" } }, { type: "image_url", image_url: { url: url("image/png", PNG) } }] }] });
  });
  it("401 with no key, and the model is not called", async () => {
    const portal = make();
    await newKey(portal);
    const res = await portal.fetch(ask(null, visionBody(url("image/png", PNG))));
    expect(res.status).toBe(401);
    expect(calls).toEqual([]);
  });
});

describe("own limits", () => {
  it("429 after the key's daily limit, with no model call for the refused one", async () => {
    const portal = make({}, { dailyLimit: 2 });
    const key = await newKey(portal);
    expect((await portal.fetch(ask(key, visionBody(url("image/png", PNG))))).status).toBe(200);
    expect((await portal.fetch(ask(key, visionBody(url("image/png", PNG))))).status).toBe(200);
    const third = await portal.fetch(ask(key, visionBody(url("image/png", PNG))));
    expect(third.status).toBe(429);
    expect(((await third.json()) as { error: { type: string } }).error.type).toBe("rate_limit_error");
    expect(calls.length).toBe(2);
  });
  it("a refused picture does not use up the daily limit", async () => {
    const portal = make({}, { dailyLimit: 1 });
    const key = await newKey(portal);
    expect((await portal.fetch(ask(key, visionBody(url("image/gif", PNG))))).status).toBe(400);
    expect((await portal.fetch(ask(key, visionBody(url("image/png", PNG))))).status).toBe(200);
  });
  it("429 once every key together has used the all-key limit", async () => {
    const portal = make({}, { totalLimit: 2 });
    const a = await newKey(portal, "a");
    const b = await newKey(portal, "b");
    expect((await portal.fetch(ask(a, visionBody(url("image/png", PNG))))).status).toBe(200);
    expect((await portal.fetch(ask(b, visionBody(url("image/png", PNG))))).status).toBe(200);
    const again = await portal.fetch(ask(a, visionBody(url("image/png", PNG))));
    expect(again.status).toBe(429);
    expect(((await again.json()) as { error: { message: string } }).error.message).toContain("all keys");
  });
});

describe("independence from the chat budgets", () => {
  it("chat's shared daily limit does not stop vision", async () => {
    const portal = make({ dailyLimit: 1 });
    const key = await newKey(portal);
    expect((await portal.fetch(textChat(key))).status).toBe(200);
    expect((await portal.fetch(textChat(key))).status).toBe(429);
    expect((await portal.fetch(ask(key, visionBody(url("image/png", PNG))))).status).toBe(200);
  });
  it("vision's limit does not stop chat", async () => {
    const portal = make({}, { dailyLimit: 1 });
    const key = await newKey(portal);
    expect((await portal.fetch(ask(key, visionBody(url("image/png", PNG))))).status).toBe(200);
    expect((await portal.fetch(ask(key, visionBody(url("image/png", PNG))))).status).toBe(429);
    expect((await portal.fetch(textChat(key))).status).toBe(200);
  });
  it("a vision call does not count toward chat's shared daily limit", async () => {
    const portal = make({ dailyLimit: 1 });
    const key = await newKey(portal);
    expect((await portal.fetch(ask(key, visionBody(url("image/png", PNG))))).status).toBe(200);
    expect((await portal.fetch(textChat(key))).status).toBe(200);
    expect((await portal.fetch(textChat(key))).status).toBe(429);
  });
});

describe("plain chat is unchanged", () => {
  it("text chat with vision configured still goes to the chat model", async () => {
    const portal = make();
    const key = await newKey(portal);
    const res = await portal.fetch(textChat(key));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { choices: Array<{ message: { content: string } }> }).choices[0].message.content).toBe("chat answer");
    expect(chatHits).toBe(1);
    expect(calls).toEqual([]);
  });
  it("an image sent to the chat model name is answered by vision, which says which model answered", async () => {
    const portal = make();
    const key = await newKey(portal);
    const res = await portal.fetch(ask(key, { model: "flisk-wolf", messages: [{ role: "user", content: [{ type: "text", text: "x" }, { type: "image_url", image_url: { url: url("image/png", PNG) } }] }] }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { model: string }).model).toBe(LLAMA);
    expect(chatHits).toBe(0);
  });
  it("with vision off (no vision option) the vision name is an unknown model", async () => {
    const portal = make({ vision: undefined, allowedModels: ["flisk-wolf", "flisk-wolf-chat"] });
    const key = await newKey(portal);
    const res = await portal.fetch(ask(key, visionBody(url("image/png", PNG))));
    expect(res.status).toBe(400);
    expect(chatHits).toBe(0);
  });
});

describe("vision logging", () => {
  it("sanitizeLog removes CR and LF and caps the length", () => {
    expect(sanitizeLog("a\r\nb\nc")).toBe("a b c");
    expect(sanitizeLog("x".repeat(900)).length).toBe(500);
  });

  it("emptyShape names fields, finish reason and usage, never any text", () => {
    const shape = emptyShape({ choices: [{ finish_reason: "length", message: { content: null, reasoning_content: "secret thoughts" } }], usage: { completion_tokens: 50 } });
    expect(shape).toContain("message_keys=[content,reasoning_content]");
    expect(shape).toContain("finish_reason=length");
    expect(shape).not.toContain("secret thoughts");
    expect(emptyShape(null)).toBe("result is null");
  });

  it("answerImage logs one line per failing model, with no line breaks from the error", async () => {
    const lines: string[] = [];
    const orig = console.error;
    console.error = (m: unknown) => { lines.push(String(m)); };
    try {
      const ai = { run: async () => { throw new Error("5016: agree\nforged: line"); } };
      const out = await answerImage(ai as never, [LLAMA], { prompt: "p", image: { mime: "image/png", dataUrl: "data:image/png;base64,AA==", bytes: PNG }, maxTokens: 10 });
      expect(out).toBeNull();
    } finally { console.error = orig; }
    expect(lines.length).toBe(1);
    expect(lines[0]).toContain(LLAMA);
    expect(lines[0]).not.toMatch(/[\r\n]/);
  });
});

describe("reasoning headroom", () => {
  const req = { prompt: "p", image: { mime: "image/png", dataUrl: "data:image/png;base64,AA==", bytes: PNG }, maxTokens: 50 };
  it("gives gemma room to think on top of the answer length", () => {
    expect(visionInput("@cf/google/gemma-4-26b-a4b-it", req).max_tokens).toBe(50 + REASONING_HEADROOM);
  });
  it("leaves llama and llava at the caller's max_tokens", () => {
    expect(visionInput(LLAMA, req).max_tokens).toBe(50);
    expect(visionInput(LLAVA, req).max_tokens).toBe(50);
  });
});
