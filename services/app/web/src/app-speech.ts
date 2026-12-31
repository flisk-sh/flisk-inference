// Speech to text for Flisk's own apps, behind the `Speech` entrypoint (entry.ts, docs/adr/0013). The same Whisper call and answer as
// POST /v1/audio/transcribe, with its own count of calls, so it never uses up what people with keys get. The neurons are
// counted in this service's share (ai-share.ts). The app limits each person itself.
import { sharedAi } from "./ai-share";
import { type D1 } from "./d1-store";
import { d1GuestCounter } from "./guest";
import { createStt, type SttStore } from "./stt";
import type { AiBinding } from "./workers-ai";

export interface AppSpeechEnv { AI: AiBinding; DB: D1; AI_SHARE_NEURONS?: string; STT_BASE_MODEL?: string; APP_SPEECH_DAILY_LIMIT?: string }

export function appSpeech(req: Request, env: AppSpeechEnv): Promise<Response> {
  const limit = Number(env.APP_SPEECH_DAILY_LIMIT) || 600;
  const counter = d1GuestCounter(env.DB);
  const store: SttStore = {
    async sttUsage(day) {
      const before = (await counter.take("app:speech", day)).requests - 1;
      return { total: before, mine: before };
    },
    async recordStt() {},
  };
  const ai = sharedAi(env.AI, env.DB, Number(env.AI_SHARE_NEURONS), () => [0, 0]);
  // The app asks twice when the first call waits in a queue, so the per-minute limit is wide.
  return createStt({ ai, model: env.STT_BASE_MODEL || "@cf/openai/whisper-large-v3-turbo", dailyLimit: limit, perLoginDailyLimit: limit, perKeyPerMinute: 600 })
    .handle(req, { keyId: "app:speech", userId: "app:speech" }, store);
}
