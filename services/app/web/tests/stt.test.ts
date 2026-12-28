// Speech to text (src/stt.ts) on a mocked Workers AI binding. These tests prove the plumbing only: the request shape, the
// limits, the error codes and how the model's answer is mapped. They do not show how Whisper actually transcribes anything.
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type D1, d1Store } from "../src/d1-store";
import { fileStore } from "../src/file-store";
import type { Store } from "../src/portal";
import { createPortal, type GithubUser } from "../src/portal";
import { createStt } from "../src/stt";

const BASE = "http://portal.test";
const DEFAULT_MODEL = "@cf/openai/whisper-large-v3-turbo"; // the STT_BASE_MODEL default in src/worker.ts
const SAMPLE = "AAAA"; // valid base64
const T = "/v1/audio/transcribe";
const ALICE: GithubUser = { id: 1001, login: "alice" };
const BOB: GithubUser = { id: 1002, login: "bob" };

type Call = { model: string; input: Record<string, unknown> };
let dir: string;
let calls: Call[];
let chatCalls: number;
let who: GithubUser;
let answer: (call: Call) => unknown;
const ai = { run: async (model: string, input: Record<string, unknown>) => { const call = { model, input }; calls.push(call); return answer(call); } };

function make(opts: { daily?: number; perLogin?: number; chatDaily?: number; store?: Store } = {}) {
  return createPortal({
    publicUrl: BASE, store: opts.store ?? fileStore(dir), indexHtml: () => readFileSync(join(import.meta.dir, "..", "public", "index.html"), "utf-8"),
    devLogin: async () => who,
    dailyLimit: opts.chatDaily,
    upstream: async () => { chatCalls++; return Response.json({ id: "c", object: "chat.completion", choices: [{ message: { role: "assistant", content: "hi" } }], usage: { prompt_tokens: 3, completion_tokens: 1 } }); },
    stt: createStt({ ai, model: DEFAULT_MODEL, dailyLimit: opts.daily ?? 1000, perLoginDailyLimit: opts.perLogin ?? 1000 }),
  });
}
type Portal = ReturnType<typeof make>;

/** Signs `user` in (dev login) and returns a fresh API key of theirs. */
async function keyFor(portal: Portal, user: GithubUser): Promise<string> {
  who = user;
  const login = await portal.fetch(new Request(BASE + "/auth/dev"));
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
  const made = await portal.fetch(new Request(BASE + "/api/keys", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ name: "t" }) }));
  return ((await made.json()) as { key: string }).key;
}
const post = (portal: Portal, key: string | undefined, path: string, body: unknown) =>
  portal.fetch(new Request(BASE + path, { method: "POST", headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: typeof body === "string" ? body : JSON.stringify(body) }));
const chat = (portal: Portal, key: string) =>
  portal.fetch(new Request(BASE + "/v1/chat/completions", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: JSON.stringify({ model: "flisk-wolf", messages: [{ role: "user", content: "hi" }] }) }));
const err = async (res: Response) => (await res.json()) as { error: { code: string; message: string } };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "inference-stt-"));
  calls = [];
  chatCalls = 0;
  answer = () => ({ text: "hello", transcription_info: { language: "en" }, segments: [] });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("POST /v1/audio/transcribe: the answer", () => {
  it("an English clip gives its text and language en, and sends only the audio to the model", async () => {
    answer = () => ({ text: " Hello there.", transcription_info: { language: "en" }, segments: [{ start: 0, end: 1.2, text: "Hello there.", no_speech_prob: 0.02, avg_logprob: -0.2 }] });
    const portal = make();
    const res = await post(portal, await keyFor(portal, ALICE), T, { audio: SAMPLE });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { text: string; transcription_info: { language: string }; segments: Array<{ no_speech_prob: number; avg_logprob: number; start: number; end: number; text: string }> };
    expect(body.text).toBe(" Hello there.");
    expect(body.transcription_info.language).toBe("en");
    expect(body.segments).toEqual([{ start: 0, end: 1.2, text: "Hello there.", no_speech_prob: 0.02, avg_logprob: -0.2 }]);
    expect(calls).toEqual([{ model: DEFAULT_MODEL, input: { audio: SAMPLE } }]);
  });

  it("a Spanish clip gives language es", async () => {
    answer = () => ({ text: "Hola, ¿qué tal?", transcription_info: { language: "es" }, segments: [] });
    const portal = make();
    const body = (await (await post(portal, await keyFor(portal, ALICE), T, { audio: SAMPLE })).json()) as { text: string; transcription_info: { language: string } };
    expect(body.text).toBe("Hola, ¿qué tal?");
    expect(body.transcription_info.language).toBe("es");
  });

  it("a silent clip is a valid 200 with empty text and a high no_speech_prob", async () => {
    answer = () => ({ text: "", transcription_info: { language: "en" }, segments: [{ no_speech_prob: 0.93, avg_logprob: -1.1 }] });
    const portal = make();
    const res = await post(portal, await keyFor(portal, ALICE), T, { audio: SAMPLE });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { text: string; segments: Array<{ no_speech_prob: number; start: number | null }> };
    expect(body.text).toBe("");
    expect(body.segments[0].no_speech_prob).toBeGreaterThan(0.6);
    expect(body.segments[0].start).toBeNull(); // absent in the model's answer, so null, not invented
  });

  it("a model answer without a language gives null, and without segments gives []", async () => {
    answer = () => ({ text: "hi" });
    const portal = make();
    const body = (await (await post(portal, await keyFor(portal, ALICE), T, { audio: SAMPLE })).json()) as { transcription_info: { language: unknown }; segments: unknown[] };
    expect(body.transcription_info.language).toBeNull();
    expect(body.segments).toEqual([]);
  });

  it("the OpenAI-named route takes the same JSON and answers the same way", async () => {
    const portal = make();
    const res = await post(portal, await keyFor(portal, ALICE), "/v1/audio/transcriptions", { audio: SAMPLE });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { text: string }).text).toBe("hello");
  });

  it("a multipart file part is encoded to base64 and sent the same way", async () => {
    const portal = make();
    const form = new FormData();
    form.append("file", new File([new Uint8Array([0, 1, 2])], "clip.wav", { type: "audio/wav" }));
    const key = await keyFor(portal, ALICE);
    const res = await portal.fetch(new Request(BASE + "/v1/audio/transcriptions", { method: "POST", headers: { authorization: `Bearer ${key}` }, body: form }));
    expect(res.status).toBe(200);
    expect(calls[0].input).toEqual({ audio: "AAEC" });
  });
});

describe("POST /v1/audio/transcribe: refusals before the model", () => {
  it("413 when the base64 audio is over 1,400,000 characters, and the model is not called", async () => {
    const portal = make();
    const res = await post(portal, await keyFor(portal, ALICE), T, { audio: "A".repeat(1_400_004) });
    expect(res.status).toBe(413);
    expect((await err(res)).error.code).toBe("payload_too_large");
    expect(calls.length).toBe(0);
  });

  it("400 invalid_request for a missing, non-string, empty, non-base64 or data-URI audio, or a body that is not JSON; the model is not called", async () => {
    const portal = make();
    const key = await keyFor(portal, ALICE);
    const bad: Array<unknown> = [{}, { audio: 5 }, { audio: "" }, { audio: "not base64!!" }, { audio: "AAA" }, { audio: "data:audio/wav;base64,AAAA" }, "{"];
    for (const body of bad) {
      const res = await post(portal, key, T, body);
      expect(res.status).toBe(400);
      expect((await err(res)).error.code).toBe("invalid_request");
    }
    expect(calls.length).toBe(0);
  });

  it("401 with no key or a wrong key, in the same error shape", async () => {
    const portal = make();
    await keyFor(portal, ALICE);
    for (const key of [undefined, "fi-nope"]) {
      const res = await post(portal, key, T, { audio: SAMPLE });
      expect(res.status).toBe(401);
      expect((await err(res)).error.code).toBe("invalid_api_key");
    }
    expect(calls.length).toBe(0);
  });
});

describe("POST /v1/audio/transcribe: limits", () => {
  it("a login's daily limit counts all its keys, and another login is not affected", async () => {
    const portal = make({ perLogin: 2 });
    const k1 = await keyFor(portal, ALICE);
    const k2 = await keyFor(portal, ALICE);
    expect((await post(portal, k1, T, { audio: SAMPLE })).status).toBe(200);
    expect((await post(portal, k2, T, { audio: SAMPLE })).status).toBe(200);
    const res = await post(portal, k1, T, { audio: SAMPLE });
    expect(res.status).toBe(429);
    expect((await err(res)).error.code).toBe("login_daily_limit");
    expect((await post(portal, await keyFor(portal, BOB), T, { audio: SAMPLE })).status).toBe(200);
  });

  it("the shared daily limit stops everyone once it is used up", async () => {
    const portal = make({ daily: 2 });
    const a = await keyFor(portal, ALICE);
    const b = await keyFor(portal, BOB);
    expect((await post(portal, a, T, { audio: SAMPLE })).status).toBe(200);
    expect((await post(portal, b, T, { audio: SAMPLE })).status).toBe(200);
    const res = await post(portal, a, T, { audio: SAMPLE });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await err(res)).error.code).toBe("daily_limit");
    expect((await post(portal, b, T, { audio: SAMPLE })).status).toBe(429);
  });

  it("two identical requests at the same time both succeed and both count toward the login's limit", async () => {
    const portal = make({ perLogin: 2 });
    const key = await keyFor(portal, ALICE);
    const [x, y] = await Promise.all([post(portal, key, T, { audio: SAMPLE }), post(portal, key, T, { audio: SAMPLE })]);
    expect([x.status, y.status]).toEqual([200, 200]);
    expect(calls.length).toBe(2);
    expect((await post(portal, key, T, { audio: SAMPLE })).status).toBe(429);
  });

  it("the budget is separate from chat: STT does not use up chat, and chat does not use up STT", async () => {
    const portal = make({ chatDaily: 1, perLogin: 1 });
    const key = await keyFor(portal, ALICE);
    expect((await post(portal, key, T, { audio: SAMPLE })).status).toBe(200); // STT's one
    expect((await chat(portal, key)).status).toBe(200); // chat's one: the STT call did not use it
    expect((await post(portal, key, T, { audio: SAMPLE })).status).toBe(429); // STT's own limit, reached on its own count
    expect((await chat(portal, key)).status).toBe(429); // chat's limit, reached on its own count
    const db = await fileStore(dir).load();
    expect(db.total).toEqual({ [new Date().toISOString().slice(0, 10)]: 1 }); // chat's count only: STT adds nothing to the day totals
    expect(db.neurons).toBeUndefined();
    expect(chatCalls).toBe(1);
  });
});

// The same limits on the D1 store (SQL from migrations/), over bun:sqlite. A batch is one transaction, as on D1.
function sqliteD1(sql: Database): D1 {
  const stmt = (q: string, v: unknown[] = []): ReturnType<D1["prepare"]> => ({
    bind: (...args: unknown[]) => stmt(q, args),
    first: async <T>() => (sql.query(q).get(...(v as never[])) as T | null) ?? null,
    run: async () => { sql.query(q).run(...(v as never[])); return {}; },
    all: async <T>() => ({ results: sql.query(q).all(...(v as never[])) as T[] }),
  });
  return { prepare: (q) => stmt(q), batch: async (list) => { sql.transaction(() => { for (const s of list) (s as unknown as { run(): void }).run(); })(); } };
}
describe("POST /v1/audio/transcribe: limits on the D1 store", () => {
  const d1 = () => {
    const sql = new Database(":memory:");
    for (const n of ["0001_kv.sql", "0002_tables.sql", "0003_provider_keys.sql", "0006_stt_days.sql"]) sql.exec(readFileSync(join(import.meta.dir, "..", "migrations", n), "utf-8"));
    return d1Store(sqliteD1(sql), () => "test-secret");
  };
  it("counts the login across its keys and the day across logins", async () => {
    const store = d1();
    const portal = make({ perLogin: 2, daily: 3, store });
    const k1 = await keyFor(portal, ALICE);
    const k2 = await keyFor(portal, ALICE);
    expect((await post(portal, k1, T, { audio: SAMPLE })).status).toBe(200);
    expect((await post(portal, k2, T, { audio: SAMPLE })).status).toBe(200);
    expect((await err(await post(portal, k1, T, { audio: SAMPLE }))).error.code).toBe("login_daily_limit");
    const b = await keyFor(portal, BOB);
    expect((await post(portal, b, T, { audio: SAMPLE })).status).toBe(200);
    expect((await err(await post(portal, b, T, { audio: SAMPLE }))).error.code).toBe("daily_limit");
    expect(calls.length).toBe(3);
  });
});

describe("POST /v1/audio/transcribe: model failures", () => {
  it("502 model_error when the model throws, with a one-line message that does not echo the error", async () => {
    answer = () => { throw new Error("secret internal detail"); };
    const portal = make();
    const res = await post(portal, await keyFor(portal, ALICE), T, { audio: SAMPLE });
    expect(res.status).toBe(502);
    const e = await err(res);
    expect(e.error.code).toBe("model_error");
    expect(e.error.message).not.toContain("secret internal detail");
  });

  it("503 model_unavailable when Workers AI's free allowance is used up (error 4006)", async () => {
    answer = () => { throw new Error("4006: you have used up your daily free allocation"); };
    const portal = make();
    const res = await post(portal, await keyFor(portal, ALICE), T, { audio: SAMPLE });
    expect(res.status).toBe(503);
    expect((await err(res)).error.code).toBe("model_unavailable");
  });

  it("502 model_invalid_result when the answer has no text field, never an empty 200", async () => {
    for (const bad of [{}, { segments: [] }, null, "just a string"]) {
      answer = () => bad;
      const portal = make();
      const res = await post(portal, await keyFor(portal, ALICE), T, { audio: SAMPLE });
      expect(res.status).toBe(502);
      expect((await err(res)).error.code).toBe("model_invalid_result");
    }
  });
});
