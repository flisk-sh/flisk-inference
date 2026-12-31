import { expect, test } from "bun:test";
import { appSpeech, type AppSpeechEnv } from "../src/app-speech";

function env(over: Partial<AppSpeechEnv> = {}) {
  const counts = new Map<string, number>();
  const ran: string[] = [];
  const DB = { prepare: (sql: string) => ({ bind: (...a: unknown[]) => ({
    first: async () => { if (!sql.includes("guest_days")) return null; const k = `${a[0]} ${a[1]}`; counts.set(k, (counts.get(k) ?? 0) + Number(a[2])); return { requests: counts.get(k), neurons: 0 }; },
    run: async () => ({}),
  }) }) } as unknown as AppSpeechEnv["DB"];
  const AI = { run: async (model: string) => { ran.push(model); return { text: "hello", transcription_info: { language: "en" }, segments: [] }; } } as AppSpeechEnv["AI"];
  return { ran, env: { AI, DB, ...over } as AppSpeechEnv };
}
const ask = () => new Request("https://inference.internal/v1/audio/transcribe", { method: "POST", body: JSON.stringify({ audio: "QUJD" }) });

test("an app gets the words without a key", async () => {
  const w = env();
  const res = await appSpeech(ask(), w.env);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ text: "hello", transcription_info: { language: "en" }, segments: [] });
  expect(w.ran).toEqual(["@cf/openai/whisper-large-v3-turbo"]);
});

test("the daily number of calls ends it", async () => {
  const w = env({ APP_SPEECH_DAILY_LIMIT: "2" });
  expect((await appSpeech(ask(), w.env)).status).toBe(200);
  expect((await appSpeech(ask(), w.env)).status).toBe(200);
  expect((await appSpeech(ask(), w.env)).status).toBe(429);
  expect(w.ran).toHaveLength(2);
});
