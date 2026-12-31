// Cloudflare entry: the portal on a Worker, users and keys in D1, the model on Workers AI. Deploy: see DEPLOY.md.
import modelfile from "../../../../deploy/Modelfile";
import { type D1, d1Store, d1VisionCounter } from "./d1-store";
import { sharedAi } from "./ai-share";
import { aiLoginsResponse } from "./ai-logins";
import { loginRunnerResponse } from "./ai-login-runner";
import { browserModelsResponse } from "./browser-models";
import { runnerResponse } from "./browser-runner";
import { catalogResponse } from "./catalog";
import { createStt } from "./stt";
import { CHOICES_DEFAULT_DAILY_LIMIT, CHOICES_DEFAULT_MODEL } from "./choices";
import { agentUpstream } from "./anthropic";
import { BUSY_HEADER, freeBackup, modelList, withBackup } from "./backup";
import { gatewayOverflow, openaiUpstream } from "./openai";
import { imageOptions } from "./images";
import { fallbackConfig } from "./fallback";
import { createGuest, d1GuestCounter } from "./guest";
import { createGuestSpeech, groqSpeech } from "./guest-speech";
import { openapiResponse } from "./openapi";
import { createPortal } from "./portal";
import { personRoutes } from "./person";
import { servicePerson } from "./service-callers";
import { voiceFrameResponse, voiceTryResponse } from "./voice-frame";
import { withSecurityHeaders } from "./security-headers";
import { callEvents, PERSON_LIMIT_HEADER, PROVIDER_HEADER, sendTrace, type TraceEnv } from "./trace";
import { type AiBinding, parseModelfile, workersAiProbe, workersAiUpstream } from "./workers-ai";
import { type UsageBinding, usageReporter } from "./usage";
import { DEFAULT_VISION_BASE_MODELS, VISION_MODEL } from "./vision";

interface Env {
  DB: D1; AI: AiBinding; ASSETS: { fetch(req: Request): Promise<Response> };
  PUBLIC_URL: string; MODEL: string; PUBLIC_MODEL: string; CHAT_MODEL?: string; CHAT_BASE_MODEL?: string; LARGE_MODEL?: string; LARGE_BASE_MODEL?: string; DAILY_LIMIT?: string; PERSON_DAILY_LIMIT?: string; PERSON_LIMIT_REFUSES?: string; OUR_ACCOUNTS?: string; SPONSOR_URL?: string; DAILY_NEURONS?: string; PORTAL_NAME?: string; ALLOWED_LOGINS?: string;
  CHOICES_BASE_MODEL?: string; CHOICES_DAILY_LIMIT?: string; // POST /v1/choices (choices.ts): its model and its own daily call cap
  GITHUB_CLIENT_ID?: string; GITHUB_CLIENT_SECRET?: string; SESSION_SECRET: string;
  LOGIN_PUBLIC_KEY?: string; LOGIN_ORIGIN?: string; // set: people sign in through login.flisk.si (src/flisk-session.js); the GITHUB_* pair is then not used
  AGENT_MODEL?: string; AGENT_BASE_MODEL?: string; AGENT_DAILY_LIMIT?: string; OPENROUTER_API_KEY?: string; AGENT_FALLBACK_MODEL?: string; BACKUP_DAILY_LIMIT?: string; // POST /v1/messages (Anthropic format)
  GUEST_DAILY_LIMIT?: string; GUEST_DAILY_REQUESTS?: string; GUEST_DAILY_NEURONS?: string; GUEST_SPEECH_DAILY_SECONDS?: string; GUEST_SPEECH_TOTAL_SECONDS?: string; WEB_SPEECH_TOTAL_SECONDS?: string; // POST /v1/guest/messages, no key (guest.ts). GUEST_DAILY_REQUESTS unset or 0: off
  OPENAI_API_KEY?: string; OPENAI_MODEL?: string; OPENAI_DAILY_LIMIT?: string; // overflow on OpenAI when the free allowance is used up
  IMAGE_BASE_MODEL?: string; IMAGE_PER_LOGIN_DAILY_LIMIT?: string; IMAGE_DAILY_LIMIT?: string; // POST /v1/images/generate (FLUX.1 schnell), see images.ts
  OMNIROUTE_API_KEY?: string; OMNIROUTE_BASE_URL?: string; OMNIROUTE_MODEL?: string; OMNIROUTE_DAILY_LIMIT?: string; // or on an OmniRoute gateway (wins over OpenAI)
  VISION_MODEL?: string; VISION_BASE_MODELS?: string; VISION_DAILY_LIMIT?: string; VISION_DAILY_REQUESTS?: string; // one image on /v1/chat/completions (src/vision.ts)
  GROQ_API_KEY?: string; // POST /v1/guest/transcribe: faster Whisper, optional
  AI_SHARE_NEURONS?: string; // the ceiling over every Workers AI call of this service (ai-share.ts)
  STT_BASE_MODEL?: string; STT_DAILY_LIMIT?: string; STT_PER_LOGIN_DAILY_LIMIT?: string; // POST /v1/audio/transcribe (stt.ts): its own budget
  AI_ACCOUNTS_KEY?: string; // seals the AI accounts (ai-accounts.ts). Made once by flisk-sh/secrets, never replaced. Unset: no accounts
  USAGE?: UsageBinding; USAGE_CHAT?: UsageBinding; // Flisk Usage (usage.ts). Unset: nothing is told
  AI_LOGIN_OWNERS?: string; // GitHub logins that see the AI logins, "ann,bob" (ai-logins.ts). Unset: nobody
  FALLBACK_MODEL?: string; FALLBACK_BASE_MODEL?: string; FALLBACK_DAILY_LIMIT?: string; FALLBACK_DAILY_NEURONS?: string; // small fallback chat model with its own limits (src/fallback.ts)
}
type Bindings = Env & TraceEnv;
const list = (names: string | undefined) => (names ?? "").split(",").map((x) => x.trim()).filter(Boolean);

// Workers AI neurons per token, [in, out], from Cloudflare's price list (neurons per million tokens / 1,000,000).
// A base model missing here is counted at the dearest rate, so a new model can never overspend the allowance unseen.
const RATES: Record<string, [number, number]> = {
  "@cf/qwen/qwen2.5-coder-32b-instruct": [0.06, 0.0909],
  "@cf/qwen/qwen3-30b-a3b-fp8": [0.004625, 0.030475],
  "@cf/qwen/qwen3.8-27b": [0.040909, 0.290909],
  "@cf/mistralai/mistral-small-3.1-24b-instruct": [0.031876, 0.050488],
  // $0.30 and $1.00 per million tokens at $0.011 per 1,000 neurons. Paid Workers AI only: on the free plan a call fails.
  "@cf/thinkingmachines/inkling-2-small": [0.027273, 0.090909],
  "@cf/google/gemma-4-26b-a4b-it": [0.009091, 0.027273],
  "@cf/meta/llama-3.2-11b-vision-instruct": [0.00441, 0.061493],
  "@cf/ibm-granite/granite-4.0-h-micro": [0.001542, 0.010158],
};
const DEAREST: [number, number] = [0.06, 0.0909];
// The chat model's answers may be longer: a whole web page does not fit in 1,024 tokens, and its output is cheap.
const CHAT_MAX_TOKENS = 2048;

let portal: ReturnType<typeof createPortal> | undefined;
export default {
  async fetch(req: Request, env: Bindings, ctx?: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
    const url = new URL(req.url);
    if (url.protocol === "http:" && url.hostname !== "127.0.0.1" && url.hostname !== "localhost") {
      url.protocol = "https:";
      return withSecurityHeaders(new Response(null, { status: 301, headers: { location: url.href } }));
    }
    const started = Date.now();
    let res: Response;
    try {
      // account.flisk.si: a person downloads or deletes their data (src/person.ts).
      res = (await personRoutes(req, env)) ?? (await handle(req, { ...env, AI: sharedAi(env.AI, env.DB, Number(env.AI_SHARE_NEURONS), (model) => RATES[model] ?? DEAREST) }, ctx && ((work) => ctx.waitUntil(work))));
    } catch (e) {
      const t = sendTrace(env, { route: new URL(req.url).pathname, kind: "error", why: `the Worker threw: ${String((e as Error)?.message ?? e).slice(0, 150)}`, ms: Date.now() - started });
      if (ctx) ctx.waitUntil(t); else await t;
      throw e;
    }
    // A normal call writes nothing; a refused, failed or slow model call is one row (status and time only, never the prompt or answer).
    for (const event of callEvents(new URL(req.url).pathname, req.method, res.status, Date.now() - started, res.headers.has(PERSON_LIMIT_HEADER), res.headers.has(BUSY_HEADER), res.headers.has(PROVIDER_HEADER))) {
      const t = sendTrace(env, event);
      if (ctx) ctx.waitUntil(t); else await t;
    }
    return withSecurityHeaders(res);
  },
};

function handle(req: Request, env: Env, after?: (work: Promise<unknown>) => void): Promise<Response> {
  {
    // The public model list for Flisk apps: no key needed, nothing secret in it.
    if (req.method === "GET" && new URL(req.url).pathname === "/v1/catalog") return Promise.resolve(catalogResponse());
    // Here and not in portal.ts: a copy that somebody hosts themselves has fewer calls than it describes.
    if (req.method === "GET" && new URL(req.url).pathname === "/openapi.json") return Promise.resolve(openapiResponse(env.PUBLIC_URL));
    // Models that run in the visitor's tab (see browser-models.ts): public, and not in the catalog every picker draws from.
    if (req.method === "GET" && new URL(req.url).pathname === "/v1/browser-models") return Promise.resolve(browserModelsResponse());
    // The page those models run in, for another *.flisk.si site to put in an iframe (see browser-runner.ts).
    if (req.method === "GET" && new URL(req.url).pathname === "/browser-model") return Promise.resolve(runnerResponse());
    // Voice: the page that listens, for another *.flisk.si site to put in an iframe, and a page to try it on (voice-frame.ts).
    if (req.method === "GET" && new URL(req.url).pathname === "/voice/frame") return Promise.resolve(voiceFrameResponse());
    if (req.method === "GET" && new URL(req.url).pathname === "/voice") return Promise.resolve(voiceTryResponse());
    // AI logins (ai-logins.ts): the model rows one person may use, and the page that talks to the program on their computer.
    if (req.method === "GET" && new URL(req.url).pathname === "/v1/ai-logins") return Promise.resolve(aiLoginsResponse(req, env.AI_LOGIN_OWNERS));
    if (req.method === "GET" && new URL(req.url).pathname === "/ai-login") return Promise.resolve(loginRunnerResponse());
    const [perInputToken, perOutputToken] = RATES[env.MODEL] ?? DEAREST;
    // The chat model on its own base model: Qwen3 answers at once with "/no_think" (its thinking would use up the answer).
    const chatBase = env.CHAT_MODEL && env.CHAT_BASE_MODEL ? env.CHAT_BASE_MODEL : undefined;
    const [chatIn, chatOut] = chatBase ? (RATES[chatBase] ?? DEAREST) : DEAREST;
    // Flisk Wolf Large: Inkling 2 Small (594B mixture of experts) behind the same API, no Flisk config rules, reasoning at low effort.
    const largeBase = env.LARGE_MODEL && env.LARGE_BASE_MODEL ? env.LARGE_BASE_MODEL : undefined;
    const gw = gatewayOverflow(env);
    // The fallback chat model: offered only when FALLBACK_MODEL and FALLBACK_BASE_MODEL are both set (wrangler.toml). Its base model
    // is priced at the dearest rate unless RATES has it, and it has no neuron share with Wolf (see src/fallback.ts).
    const fallback = fallbackConfig(env);
    const [fbIn, fbOut] = fallback ? (RATES[fallback.baseModel] ?? DEAREST) : DEAREST;
    const [largeIn, largeOut] = largeBase ? (RATES[largeBase] ?? DEAREST) : DEAREST;
    // Vision: VISION_MODEL unset means flisk-wolf-vision; set to an empty string to turn it off. Its models are tried in order.
    const visionModel = env.VISION_MODEL ?? VISION_MODEL;
    const visionModels = (env.VISION_BASE_MODELS ?? "").split(",").map((m) => m.trim()).filter(Boolean);
    const agentRun = env.AGENT_MODEL && env.AGENT_BASE_MODEL ? agentUpstream({ ai: env.AI, model: env.AGENT_BASE_MODEL, publicModel: env.AGENT_MODEL, fallback: env.OPENROUTER_API_KEY ? { key: env.OPENROUTER_API_KEY, model: modelList(env.AGENT_FALLBACK_MODEL) } : undefined }) : undefined;
    const [guestIn, guestOut] = RATES[env.AGENT_BASE_MODEL ?? ""] ?? DEAREST;
    // Past the free allowance, chat runs on the same free OpenRouter models as /v1/messages (backup.ts), unless a paid overflow is set.
    const preludes = { [env.PUBLIC_MODEL]: parseModelfile(modelfile), ...(env.CHAT_MODEL ? { [env.CHAT_MODEL]: [] } : {}), ...(largeBase ? { [env.LARGE_MODEL as string]: [] } : {}), ...(fallback ? { [fallback.publicModel]: [] } : {}) };
    const backup = env.OPENROUTER_API_KEY ? freeBackup({ key: env.OPENROUTER_API_KEY, models: modelList(env.AGENT_FALLBACK_MODEL), publicModel: env.PUBLIC_MODEL, preludes, maxTokens: CHAT_MAX_TOKENS }) : undefined;
    portal ??= createPortal({
      name: env.PORTAL_NAME ?? "Flisk Inference",
      publicUrl: env.PUBLIC_URL,
      store: d1Store(env.DB, () => env.SESSION_SECRET),
      service: (req) => servicePerson(req, env),
      serviceModel: env.CHAT_MODEL,
      upstream: workersAiUpstream({ ai: env.AI, model: env.MODEL, publicModel: env.PUBLIC_MODEL, prelude: parseModelfile(modelfile), others: { ...(env.CHAT_MODEL ? { [env.CHAT_MODEL]: [] } : {}), ...(largeBase ? { [env.LARGE_MODEL as string]: [] } : {}) },
        overrides: { ...(env.CHAT_MODEL && chatBase ? { [env.CHAT_MODEL]: { model: chatBase, systemSuffix: chatBase.includes("qwen3-30b") ? "\n/no_think" : undefined, reasoningEffort: chatBase.includes("qwen3.8") ? "low" : undefined, maxTokens: CHAT_MAX_TOKENS } } : {}),
          ...(largeBase ? { [env.LARGE_MODEL as string]: { model: largeBase, reasoningEffort: "low", maxTokens: CHAT_MAX_TOKENS } } : {}) } }),
      // /api/status asks the model, not /v1/models: the Workers AI upstream answers that route from memory.
      probe: workersAiProbe(env.AI, env.MODEL, { backup: backup?.healthy }),
      allowedModels: [env.PUBLIC_MODEL, ...(env.CHAT_MODEL ? [env.CHAT_MODEL] : []), ...(largeBase ? [env.LARGE_MODEL as string] : []), ...(visionModel ? [visionModel] : []), ...(fallback ? [fallback.publicModel] : [])],
      vision: visionModel ? { publicModel: visionModel, models: visionModels.length ? visionModels : DEFAULT_VISION_BASE_MODELS, ai: env.AI, dailyLimit: Number(env.VISION_DAILY_LIMIT) || 10,
        totalLimit: Number(env.VISION_DAILY_REQUESTS) || 50, counter: d1VisionCounter(env.DB) } : undefined,
      login: env.LOGIN_PUBLIC_KEY ? { publicKey: env.LOGIN_PUBLIC_KEY, origin: env.LOGIN_ORIGIN } : undefined,
      github: env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET ? { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET } : undefined,
      allowedLogins: (env.ALLOWED_LOGINS ?? "").split(",").map((x) => x.trim()).filter(Boolean),
      dailyLimit: Number(env.DAILY_LIMIT) || undefined,
      personLimit: Number(env.PERSON_DAILY_LIMIT) > 0 ? { perDay: Number(env.PERSON_DAILY_LIMIT), refuse: env.PERSON_LIMIT_REFUSES === "1",
        ours: list(env.OUR_ACCOUNTS) } : undefined,
      usage: env.USAGE ? { report: usageReporter(env.USAGE, list(env.OUR_ACCOUNTS), undefined, env.USAGE_CHAT), models: { [env.PUBLIC_MODEL]: env.MODEL, ...(env.CHAT_MODEL ? { [env.CHAT_MODEL]: chatBase ?? env.MODEL } : {}),
        ...(largeBase ? { [env.LARGE_MODEL as string]: largeBase } : {}), ...(fallback ? { [fallback.publicModel]: fallback.baseModel } : {}), ...(env.AGENT_MODEL && env.AGENT_BASE_MODEL ? { [env.AGENT_MODEL]: env.AGENT_BASE_MODEL } : {}) } } : undefined,
      sponsorUrl: env.SPONSOR_URL || undefined,
      dailyNeurons: Number(env.DAILY_NEURONS) ? { budget: Number(env.DAILY_NEURONS), perInputToken, perOutputToken,
        models: { ...(env.CHAT_MODEL && chatBase ? { [env.CHAT_MODEL]: { perInputToken: chatIn, perOutputToken: chatOut, maxOutputTokens: CHAT_MAX_TOKENS } } : {}),
          ...(largeBase ? { [env.LARGE_MODEL as string]: { perInputToken: largeIn, perOutputToken: largeOut, maxOutputTokens: CHAT_MAX_TOKENS } } : {}) } } : undefined,
      overflow: gw || env.OPENAI_API_KEY ? { dailyLimit: gw?.dailyLimit ?? (Number(env.OPENAI_DAILY_LIMIT) || 100),
        upstream: openaiUpstream({ key: gw?.key ?? env.OPENAI_API_KEY as string, model: gw?.model ?? (env.OPENAI_MODEL || "gpt-4o-mini"), publicModel: env.PUBLIC_MODEL, ...(gw ? { url: gw.url, tokenParam: gw.tokenParam } : {}),
          preludes: { [env.PUBLIC_MODEL]: parseModelfile(modelfile), ...(env.CHAT_MODEL ? { [env.CHAT_MODEL]: [] } : {}), ...(largeBase ? { [env.LARGE_MODEL as string]: [] } : {}) } }) } : backup ? { dailyLimit: Number(env.BACKUP_DAILY_LIMIT) || 100, upstream: backup.upstream } : undefined,
      accountsKey: env.AI_ACCOUNTS_KEY || undefined,
      ownProviders: { publicModel: env.PUBLIC_MODEL, preludes: { [env.PUBLIC_MODEL]: parseModelfile(modelfile), ...(env.CHAT_MODEL ? { [env.CHAT_MODEL]: [] } : {}), ...(largeBase ? { [env.LARGE_MODEL as string]: [] } : {}) } },
      agent: agentRun ? { run: agentRun, dailyLimit: Number(env.AGENT_DAILY_LIMIT) || 500, maxBody: 8 * 1024 * 1024 } : undefined,
      guest: agentRun && Number(env.GUEST_DAILY_REQUESTS) > 0 ? createGuest({ run: agentRun, counter: d1GuestCounter(env.DB), secret: () => env.SESSION_SECRET, dailyLimit: Number(env.GUEST_DAILY_LIMIT) || 40, totalLimit: Number(env.GUEST_DAILY_REQUESTS),
        dailyNeurons: Number(env.GUEST_DAILY_NEURONS) || 2000, perInputToken: guestIn, perOutputToken: guestOut }) : undefined,
      guestSpeech: Number(env.GUEST_SPEECH_TOTAL_SECONDS) > 0 ? createGuestSpeech({ ai: env.AI, model: env.STT_BASE_MODEL || "@cf/openai/whisper-large-v3-turbo", counter: d1GuestCounter(env.DB), secret: () => env.SESSION_SECRET,
        dailySeconds: Number(env.GUEST_SPEECH_DAILY_SECONDS) || 300, totalSeconds: Number(env.GUEST_SPEECH_TOTAL_SECONDS), page: { origin: new URL(env.PUBLIC_URL).origin, totalSeconds: Number(env.WEB_SPEECH_TOTAL_SECONDS) || 0 }, fast: env.GROQ_API_KEY ? groqSpeech(env.GROQ_API_KEY) : undefined }) : undefined,
      images: imageOptions(env),
      // Speech to text (stt.ts): Whisper on Workers AI. Defaults are placeholders that need a decision (see wrangler.toml).
      stt: createStt({ ai: env.AI, model: env.STT_BASE_MODEL || "@cf/openai/whisper-large-v3-turbo", dailyLimit: Number(env.STT_DAILY_LIMIT) || 200, perLoginDailyLimit: Number(env.STT_PER_LOGIN_DAILY_LIMIT) || 20 }),
      // POST /v1/choices: Workers AI only (no overflow), its own call budget, not in the chat totals or neurons.
      choices: { run: (model, input, options) => env.AI.run(model, input, options), model: env.CHOICES_BASE_MODEL || CHOICES_DEFAULT_MODEL, dailyLimit: Number(env.CHOICES_DAILY_LIMIT) || CHOICES_DEFAULT_DAILY_LIMIT },
      fallback: fallback && { publicModel: fallback.publicModel, dailyLimit: fallback.dailyLimit, dailyNeurons: fallback.dailyNeurons, perInputToken: fbIn, perOutputToken: fbOut, maxOutputTokens: 1024,
        upstream: withBackup(workersAiUpstream({ ai: env.AI, model: fallback.baseModel, publicModel: fallback.publicModel, prelude: [], maxTokens: 1024 }), backup?.upstream) },
      beta: true,
      asset: (path) => env.ASSETS.fetch(new Request(new URL(path, env.PUBLIC_URL))),
      indexHtml: async () => (await env.ASSETS.fetch(new Request(new URL("/index.html", env.PUBLIC_URL)))).text(),
      homeHtml: async () => (await env.ASSETS.fetch(new Request(new URL("/home.html", env.PUBLIC_URL)))).text(),
    });
    return portal.fetch(req, after);
  }
}
