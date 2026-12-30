import { afterEach, expect, mock, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ACCOUNT_PATHS } from "../src/ai-accounts";
import { anthropicError, openAIToAnthropic } from "../src/anthropic";
import { browserModelsResponse } from "../src/browser-models";
import { catalogResponse } from "../src/catalog";
import { fileStore } from "../src/file-store";
import { GUEST_PATH } from "../src/guest";
import { GUEST_SPEECH_PATH } from "../src/guest-speech";
import { openapi } from "../src/openapi";
import { createPortal } from "../src/portal";
import { STT_PATHS } from "../src/stt";

mock.module("../../../../deploy/Modelfile", () => ({ default: "FROM test" }));
const { default: worker } = await import("../src/worker");

type Json = Record<string, any>;
const origin = "http://portal.test";
const doc = JSON.parse(JSON.stringify(openapi(origin))) as Json;
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const schemaOf = (x: Json): Json => x.content["application/json"].schema;

/** Where a value differs from its description. Empty when it fits. */
function differs(value: any, schema: Json, where: string): string[] {
  if (schema.$ref) return differs(value, doc.components.schemas[schema.$ref.split("/").pop()], where);
  if (schema.oneOf) return schema.oneOf.some((s: Json) => !differs(value, s, where).length) ? [] : [`${where} fits none`];
  if ("const" in schema) return value === schema.const ? [] : [`${where}: ${value}`];
  if (schema.enum) return schema.enum.includes(value) ? [] : [`${where}: ${value}`];
  if (!schema.type) return [];
  const type = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  const types = [schema.type].flat();
  if (!types.includes(type) && !(Number.isInteger(value) && types.includes("integer"))) return [`${where} is ${type}`];
  if (type === "array") return value.flatMap((v: any) => differs(v, schema.items, `${where}[]`));
  if (type !== "object") return [];
  const missing = (schema.required ?? []).filter((k: string) => !(k in value)).map((k: string) => `${where}.${k} is missing`);
  return [...missing, ...Object.entries(value).flatMap(([k, v]) => {
    const said = schema.properties?.[k] ?? schema.additionalProperties;
    return said === false ? [`${where}.${k} is not described`] : said ? differs(v, said, `${where}.${k}`) : [];
  })];
}

let dir: string | undefined;
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = undefined; });
function portal() {
  dir = mkdtempSync(join(tmpdir(), "inference-openapi-"));
  return createPortal({ publicUrl: origin, store: fileStore(dir), indexHtml: () => "", bootstrapKey: "k", accountsKey: "a", ownProviders: { publicModel: "flisk-wolf", preludes: {} }, allowedModels: ["flisk-wolf"], upstream: async () => Response.json({}, { status: 502 }) });
}

test("/openapi.json is served as JSON, and llms.txt links it", async () => {
  const res = await worker.fetch(new Request("https://inference.flisk.si/openapi.json"), { PUBLIC_URL: origin } as never);
  expect(res.headers.get("content-type")).toContain("application/json");
  expect(await res.json()).toEqual(doc);
  expect(await (await portal().fetch(new Request(`${origin}/llms.txt`))).text()).toContain("https://inference.flisk.si/openapi.json");
});

test("it names every /v1 address of the portal and the Worker, and no other", () => {
  const code = read("../src/portal.ts") + read("../src/worker.ts");
  const routes = Array.from(code.matchAll(/(?:path|pathname) === "(\/v1\/[^"]+)"/g), (m) => m[1]);
  // Only chat.flisk.si calls /v1/ai-logins, for people named in a setting.
  const all = new Set([...routes, ...STT_PATHS, ...ACCOUNT_PATHS, GUEST_PATH, GUEST_SPEECH_PATH].filter((p) => p !== "/v1/ai-logins"));
  expect([...all].sort()).toEqual(Object.keys(doc.paths).sort());
});

// The examples are themselves compared with real answers in api-contracts.test.ts.
const examples = Array.from(read("../../../../docs/api-contracts.md").matchAll(/<!-- contract: (\w+)[a-z-]*?-(request|response|budget) -->\r?\n```json\r?\n([\s\S]*?)\r?\n```/g), ([, name, kind, json]) => ({ name, kind, value: JSON.parse(json) }));
const PATHS: Record<string, string> = { chat: "/v1/chat/completions", vision: "/v1/chat/completions", fallback: "/v1/chat/completions", choices: "/v1/choices", stt: "/v1/audio/transcribe", images: "/v1/images/generate" };

test("the examples in docs/api-contracts.md fit it", () => {
  expect(examples.length).toBeGreaterThan(12);
  for (const { name, kind, value } of examples) {
    const { requestBody, responses } = doc.paths[PATHS[name]].post;
    const schema = schemaOf(kind === "request" ? requestBody : responses[kind === "budget" ? 429 : 200]);
    expect(differs(value, schema, `${name}-${kind}`)).toEqual([]);
  }
});

test("lists, errors and an answer in Anthropic's format fit it", async () => {
  const p = portal();
  const call = async (method: string, path: string, body?: string, key = "k") => {
    const res = await p.fetch(new Request(origin + path, { method, headers: { authorization: `Bearer ${key}` }, body }));
    const said = doc.paths[path][method.toLowerCase()].responses[res.status];
    expect([path, res.status, Boolean(said)]).toEqual([path, res.status, true]);
    expect(differs(await res.json(), schemaOf(said), path)).toEqual([]);
    return res.status;
  };
  expect(await call("GET", "/v1/models")).toBe(200);
  expect(await call("GET", "/v1/models", undefined, "wrong")).toBe(401);
  expect(await call("GET", "/v1/ai-accounts")).toBe(200);
  expect(await call("POST", "/v1/chat/completions", "{")).toBe(400);
  expect(await call("POST", "/v1/chat/completions", JSON.stringify({ model: "none", messages: [] }))).toBe(400);
  expect(await call("POST", "/v1/images/generate", "{}", "wrong")).toBe(401);
  for (const [path, res] of [["/v1/catalog", catalogResponse()], ["/v1/browser-models", browserModelsResponse()]] as const) expect(differs(await res.json(), schemaOf(doc.paths[path].get.responses[200]), path)).toEqual([]);
  const said = doc.paths["/v1/messages"].post.responses;
  expect(differs(await anthropicError(429, "wait", "rate_limit_error").json(), schemaOf(said[429]), "error")).toEqual([]);
  expect(differs(openAIToAnthropic({ choices: [{ message: { content: "Hi." }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } }, "flisk-wolf-agent"), schemaOf(said[200]), "message")).toEqual([]);
});

test("every 429 says how long to wait", async () => {
  const silent = Object.entries(doc.paths).flatMap(([path, methods]) => Object.entries(methods as Record<string, { responses?: Record<string, { headers?: Record<string, unknown> }> }>)
    .filter(([, call]) => call.responses?.[429] && !call.responses[429].headers?.["Retry-After"]).map(([method]) => `${method} ${path}`));
  expect(silent).toEqual([]);
  // In the code: a 429 made without a wait would be an answer that the description does not fit.
  for (const file of ["portal", "guest", "guest-speech", "stt", "choices", "images"]) {
    for (const line of read(`../src/${file}.ts`).split("\n")) if (/(?:json|Error)\(429,/.test(line)) expect(line).toMatch(/IN_A_MINUTE|untilMidnight\(/);
  }
});
