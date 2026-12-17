// Speech without a key (src/guest-speech.ts). No test calls a real model.
import { describe, expect, it } from "bun:test";
import { d1GuestCounter } from "../src/guest";
import { createGuestSpeech, groqSpeech, type GuestSpeechOptions, wavSeconds } from "../src/guest-speech";
import { d1 } from "./fixtures/guest-db";

export function wav(seconds: number, rate = 16_000): Uint8Array {
  const n = Math.round(seconds * 16_000) * 2, b = new Uint8Array(44 + n), v = new DataView(b.buffer);
  const tag = (at: number, s: string) => { for (let i = 0; i < 4; i++) b[at + i] = s.charCodeAt(i); };
  tag(0, "RIFF"); v.setUint32(4, 36 + n, true); tag(8, "WAVE"); tag(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); tag(36, "data"); v.setUint32(40, n, true);
  return b;
}
const post = (body: Uint8Array | string, headers: Record<string, string> = {}, query = "") =>
  new Request(`https://i.test/v1/guest/transcribe${query}`, { method: "POST", headers: { "content-type": "audio/wav", "cf-connecting-ip": "1.2.3.4", ...headers }, body: body as BodyInit });
function setup(over: Partial<GuestSpeechOptions> = {}, answer: unknown = { text: " Scroll down.", transcription_info: { language: "en" } }) {
  const db = d1(), seen: Array<{ audio: string; language?: string }> = [];
  const ai = { run: async (_m: string, i: unknown) => { seen.push(i as never); if (answer instanceof Error) throw answer; return answer; } } as never;
  return { db, seen, speech: createGuestSpeech({ ai, model: "w", counter: d1GuestCounter(db), secret: () => "s", dailySeconds: 10, totalSeconds: 14, ...over }) };
}
const code = async (r: Response) => ((await r.json()) as { error: { code: string } }).error.code;

describe("guest speech", () => {
  it("turns sound into words with no key, and stores no address and no sound", async () => {
    const { speech, seen, db } = setup();
    const r = await speech.handle(post(wav(2.2), {}, "?language=en"));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ text: "Scroll down.", language: "en" });
    expect(seen[0]?.language).toBe("en");
    expect(atob(seen[0]!.audio).length).toBe(wav(2.2).length);
    const rows = db.sql.query("SELECT who, requests FROM guest_days ORDER BY who").all() as Array<{ who: string; requests: number }>;
    expect(rows.map((x) => x.requests)).toEqual([3, 3]); // seconds, rounded up
    expect(JSON.stringify(rows)).not.toContain("1.2.3.4");
  });
  it("stops a visitor at their seconds without using up the others'", async () => {
    const { speech, seen } = setup();
    expect((await speech.handle(post(wav(9)))).status).toBe(200);
    for (let i = 0; i < 3; i++) expect(await code(await speech.handle(post(wav(4))))).toBe("visitor_daily_limit");
    expect((await speech.handle(post(wav(4), { "cf-connecting-ip": "5.6.7.8" }))).status).toBe(200);
    expect(await code(await speech.handle(post(wav(4), { "cf-connecting-ip": "9.9.9.9" })))).toBe("daily_limit");
    expect(seen).toHaveLength(2);
  });
  it("asks the model to skip silence, and passes on that nothing was said", async () => {
    const { speech, seen } = setup({}, { text: "", segments: [] });
    expect(await (await speech.handle(post(wav(1)))).json()).toEqual({ text: "", language: null });
    expect((seen[0] as { vad_filter?: boolean }).vad_filter).toBe(true);
  });
  it("refuses web pages, other formats, long and lying files before any model or counter", async () => {
    const { speech, seen, db } = setup();
    expect((await speech.handle(post(wav(1), { origin: "https://evil.test" }))).status).toBe(403);
    expect((await speech.handle(post(wav(15.5)))).status).toBe(413);
    const lies = wav(1); new DataView(lies.buffer).setUint32(40, 100, true);
    for (const b of ["", "hello", wav(1, 8000), lies, wav(0)]) expect((await speech.handle(post(b))).status).toBe(400);
    expect((await speech.handle(post(wav(1), {}, "?language=english"))).status).toBe(400);
    expect((await speech.handle(new Request("https://i.test/v1/guest/transcribe"))).status).toBe(405);
    expect(seen).toHaveLength(0);
    expect(db.sql.query("SELECT * FROM guest_days").all()).toHaveLength(0);
  });
  it("never says why a provider failed, and says when the free allowance is gone", async () => {
    const r = await setup({}, new Error("account 123 key SECRET")).speech.handle(post(wav(1)));
    expect(r.status).toBe(502);
    expect(await r.text()).not.toContain("SECRET");
    expect(await code(await setup({}, new Error("4006: daily free allocation")).speech.handle(post(wav(1))))).toBe("daily_limit");
  });
  it("asks again when the model is slow or fails, and counts that for everybody only", async () => {
    let n = 0;
    const ai = { run: async () => { n++; if (n === 1) await new Promise((r) => setTimeout(r, 300)); if (n === 3) throw new Error("busy"); return { text: `try ${n}` }; } } as never;
    const { speech, db } = setup({ ai, tryAgainMs: [20] });
    expect(await (await speech.handle(post(wav(2)))).json()).toEqual({ text: "try 2", language: null });
    expect(await (await speech.handle(post(wav(2)))).json()).toEqual({ text: "try 4", language: null });
    const rows = db.sql.query("SELECT who, requests FROM guest_days ORDER BY requests").all() as Array<{ who: string; requests: number }>;
    expect(rows.map((x) => x.requests)).toEqual([4, 8]);
    expect(rows[1]?.who).toBe("speech:*");
  });
  it("tries a third time when the first two are slow, and no more", async () => {
    let n = 0;
    const ai = { run: async () => { const me = ++n; await new Promise((r) => setTimeout(r, me === 3 ? 1 : 300)); return { text: `try ${me}` }; } } as never;
    expect(await (await setup({ ai, tryAgainMs: [10, 30] }).speech.handle(post(wav(1)))).json()).toEqual({ text: "try 3", language: null });
    expect(n).toBe(3);
    let bad = 0;
    const down = { run: async () => { bad++; throw new Error("down"); } } as never;
    expect((await setup({ ai: down, tryAgainMs: [10, 30] }).speech.handle(post(wav(1)))).status).toBe(502);
    await new Promise((r) => setTimeout(r, 60));
    expect(bad).toBe(3);
  });
  it("uses the fast provider when there is one, and Workers AI when that fails", async () => {
    const calls: RequestInit[] = [];
    const answer = (status: number, body: unknown) => groqSpeech("KEY", (async (_u: unknown, i: RequestInit) => { calls.push(i); return Response.json(body, { status }); }) as never);
    const good = setup({ fast: answer(200, { text: " Open docs.new. ", segments: [{ no_speech_prob: 0.01 }] }) });
    expect(await (await good.speech.handle(post(wav(1), {}, "?language=en"))).json()).toEqual({ text: "Open docs.new.", language: null });
    expect(good.seen).toHaveLength(0);
    expect((calls[0]!.body as FormData).get("language")).toBe("en");
    expect((calls[0]!.body as FormData).get("model")).toBe("whisper-large-v3-turbo");
    const noise = setup({ fast: answer(200, { text: "Thank you.", segments: [{ no_speech_prob: 0.9 }] }) });
    expect(await (await noise.speech.handle(post(wav(1)))).json()).toEqual({ text: "", language: null });
    const busy = setup({ fast: answer(429, { error: "KEY" }) });
    expect(await (await busy.speech.handle(post(wav(1)))).json()).toEqual({ text: "Scroll down.", language: "en" });
    expect(busy.seen).toHaveLength(1);
  });
  it("knows how long a WAV is", () => { expect(wavSeconds(wav(1.5))).toBe(1.5); expect(wavSeconds(new Uint8Array(10))).toBeNull(); });
});
