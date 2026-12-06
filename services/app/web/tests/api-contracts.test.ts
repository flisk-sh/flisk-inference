import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileStore } from "../src/file-store";
import { IMAGE_MODEL } from "../src/images";
import { createPortal } from "../src/portal";
import { createStt } from "../src/stt";
import { VISION_MODEL } from "../src/vision";
import { workersAiUpstream } from "../src/workers-ai";

const origin = "http://portal.test";
const key = "local-contract-test";
const docs = readFileSync(new URL("../../../../docs/api-contracts.md", import.meta.url), "utf8");
const examples = new Map(
  Array.from(docs.matchAll(/<!-- contract: ([a-z-]+) -->\r?\n```json\r?\n([\s\S]*?)\r?\n```/g),
    ([, name, json]) => [name, json] as const),
);

function example(name: string) {
  const json = examples.get(name);
  if (!json) throw new Error(`Missing contract example ${name}`);
  return JSON.parse(json);
}

const jpeg = "/9j/" + "QUJD".repeat(300);
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR2kAAAAASUVORK5CYII=";
const visionModel = "@cf/meta/llama-3.2-11b-vision-instruct";
const fallbackModel = "flisk-wolf-chat-lite";
let dir: string | undefined;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function makePortal(limited = false) {
  dir = mkdtempSync(join(tmpdir(), "inference-contract-"));
  const store = fileStore(dir);
  if (limited) {
    store.choicesToday = async () => 100;
    store.sttUsage = async () => ({ total: 200, mine: 0 });
  }

  return createPortal({
    publicUrl: origin,
    store,
    indexHtml: () => "",
    bootstrapKey: key,
    upstream: async () => {
      throw new Error("Contract requests must not reach the generic upstream");
    },
    choices: {
      model: "test-choices",
      dailyLimit: 100,
      run: async () => ({ response: { kind: { choice: "image", confidence: 0.9 } } }),
    },
    stt: createStt({
      ai: { run: async () => ({
        text: "Hello.",
        transcription_info: { language: "en" },
        segments: [{ start: 0, end: 1, text: "Hello.", no_speech_prob: 0.01, avg_logprob: -0.2 }],
      }) },
      model: "test-stt",
      dailyLimit: 200,
      perLoginDailyLimit: 20,
    }),
    images: {
      run: async () => ({ image: jpeg }),
      model: IMAGE_MODEL,
      counter: { claim: async () => limited ? "all" : "ok" },
      perLoginDaily: 6,
      dailyLimit: 40,
      now: () => Date.parse("2026-12-06T12:00:00Z"),
    },
    vision: {
      publicModel: VISION_MODEL,
      models: [visionModel],
      ai: { run: async () => ({ response: "A red square.", usage: { prompt_tokens: 12, completion_tokens: 4 } }) },
      dailyLimit: 10,
      totalLimit: 50,
      counter: {
        count: async () => ({ key: limited ? 10 : 0, total: 0 }),
        record: async () => {},
      },
    },
    fallback: {
      publicModel: fallbackModel,
      dailyLimit: 300,
      dailyNeurons: limited ? 0 : 2000,
      perInputToken: 1,
      perOutputToken: 1,
      maxOutputTokens: 1024,
      upstream: workersAiUpstream({
        publicModel: fallbackModel,
        model: "test-fallback",
        prelude: [],
        ai: { run: async () => ({ response: "Hello.", usage: { prompt_tokens: 3, completion_tokens: 1 } }) },
      }),
    },
  });
}

const routes = [
  ["choices", "/v1/choices"],
  ["stt", "/v1/audio/transcribe"],
  ["stt", "/v1/audio/transcriptions"],
  ["images", "/v1/images/generate"],
  ["vision", "/v1/chat/completions"],
  ["fallback", "/v1/chat/completions"],
] as const;

function post(portal: ReturnType<typeof makePortal>, name: string, path: string) {
  const json = JSON.stringify(example(`${name}-request`))
    .replace("<base64 audio>", "AAEC")
    .replace("<base64 PNG>", png);
  return portal.fetch(new Request(origin + path, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: json,
  }));
}

for (const [name, path] of routes) {
  test(`${name} ${path} matches the documented success example`, async () => {
    const res = await post(makePortal(), name, path);
    expect(res.status).toBe(200);
    const actual = await res.json() as Record<string, unknown>;
    const documented = example(`${name}-response`);
    if (name === "vision" || name === "fallback") {
      expect(actual.id).toMatch(/^chatcmpl-[\da-f-]+$/);
      expect(typeof actual.created).toBe("number");
      actual.id = documented.id;
      actual.created = documented.created;
    }
    if (name === "images") {
      expect(actual.image).toBe(jpeg);
      actual.image = "<base64 JPEG>";
    }
    expect(actual).toEqual(documented);
  });

  test(`${name} ${path} matches the documented daily-limit example`, async () => {
    const res = await post(makePortal(true), name, path);
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual(example(`${name}-budget`));
    if (name === "images") expect(res.headers.get("retry-after")).toBe("43200");
  });
}
