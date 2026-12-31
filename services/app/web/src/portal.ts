// The portal: GitHub sign-in, API keys, and a metered proxy to an upstream HTTP API. No dependencies.
// createPortal() returns a fetch handler over standard Request/Response, so tests drive it without a socket.
// Storage, the model call and the page are passed in, so the same code runs under Bun (files + Ollama, src/index.ts)
// and on Cloudflare (D1 + Workers AI, src/worker.ts).
import { IN_A_MINUTE, untilMidnight } from "./retry-after";
import { GUEST_PATH } from "./guest";
import { GUEST_SPEECH_PATH } from "./guest-speech";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { fliskSession } from "./flisk-session.js";
import { type AccountRow, type AccountStore, createAccounts, ACCOUNT_PROVIDERS } from "./ai-accounts";
import { llmsTxt } from "./llms";
import { openaiUpstream } from "./openai";
import { meterStream, SSE_HEADERS, watchForAnswer, wholeAsChunks } from "./sse";
import { open, PROVIDERS, seal } from "./providers";
import { BUSY_HEADER } from "./backup";
import { PERSON_LIMIT_HEADER } from "./trace";
import { pickerHtml, PICKER_JS } from "./picker";
import { anthropicError, messageAsEvents, type agentUpstream } from "./anthropic";
import { imageDraw, imageError, type ImagesOptions } from "./images";
import { COGITO_HEADERS, cogitoFrames, cogitoLevel, wantsCogito } from "./cogito";
import type { AiBinding, ChatMessage } from "./workers-ai";
import { zhPage } from "./zh";
import { zhHome } from "./home-zh";
import { answerImage, visionCheck, visionCompletion, type VisionCounter } from "./vision";
import type { ServicePerson } from "./service-callers";
import { type SttStore, sttError, STT_PATHS } from "./stt";
import { BACKUP_HEADER } from "./backup";
import { FOR_HEADER, type UsedModel } from "./usage";
import { answerChoices, choiceError, parseChoicesRequest, type ChoicesConfig } from "./choices";

export interface GithubUser { id: number | string; login: string; name?: string | null; avatar_url?: string }
type After = (work: Promise<unknown>) => void;
export interface PortalOptions {
  name?: string;                      // product name shown in the console
  publicUrl: string;                  // the address people use, no trailing slash
  upstreamUrl?: string;               // what /v1/* is forwarded to, unless `upstream` is set
  upstream?: (path: string, init: RequestInit) => Promise<Response>; // replaces the HTTP forward (Workers AI)
  // Replaces the /v1/models health check behind /api/status. Workers AI answers /v1/models from memory, so for that
  // upstream only a real model call can report whether the binding is working.
  probe?: (signal: AbortSignal) => Promise<boolean>;
  store: Store;                       // users, hashed keys, usage, cookie secret
  dailyLimit?: number;                // model requests per UTC day across all keys; missing: no cap
  sponsorUrl?: string;                // where to sponsor the free tier; added to the daily-limit errors and shown in the console
  // Workers AI neurons per UTC day across all keys, priced per token; missing: no cap. The account's free allowance
  // (10,000 neurons a day) is shared with other Workers, so a request cap alone is not enough: one long prompt costs ten short ones.
  // `models` prices a public model name that runs on another base model (and may allow it a longer answer).
  dailyNeurons?: { budget: number; perInputToken: number; perOutputToken: number; models?: Record<string, { perInputToken: number; perOutputToken: number; maxOutputTokens?: number }> };
  // When the free allowance is used up (the daily request limit or the neuron budget), calls go here instead of getting a 429,
  // until the day's total reaches dailyLimit + `dailyLimit` here. This one is paid by the operator, so it has its own cap.
  overflow?: { upstream: (path: string, init: RequestInit) => Promise<Response>; dailyLimit: number };
  // Free chat requests of one account per UTC day, over all its keys (docs/adr/0006). `ours`: the accounts that hold the keys of Flisk's own
  // apps, where one key answers many people; they are counted and never refused. `refuse` false: everybody is only counted.
  personLimit?: { perDay: number; ours: string[]; refuse: boolean };
  // Lets a signed-in person run their own calls on their own provider account (OpenAI, Claude, OpenRouter): see providers.ts.
  // `preludes` are the Flisk rules in front of each public model, the same as for the overflow upstream.
  ownProviders?: { publicModel: string; preludes: Record<string, ChatMessage[]> };
  accountsKey?: string;               // seals the AI accounts (ai-accounts.ts, docs/adr/0011). Missing: no accounts, and a pasted key is kept as before
  beta?: boolean;                     // the console says the service is in beta
  maxOutputTokens?: number;           // shown in the console; the upstream enforces it
  allowedModels?: string[];           // empty or missing: any model
  // How people sign in. `login` set (LOGIN_PUBLIC_KEY): through login.flisk.si, the way the hosted portal does it (flisk-sh/connectors ADR 0142);
  // then `github` is not used. `login` missing: directly with this copy's own GitHub OAuth app (`github`), for copies that run without login.flisk.si.
  login?: { publicKey: string; origin?: string };
  github?: { clientId: string; clientSecret: string };
  devLogin?: () => Promise<GithubUser>; // local sign-in as the machine's gh user; never set in production
  indexHtml: () => string | Promise<string>; // the console (/overview, /keys, /usage, ...)
  homeHtml?: () => string | Promise<string>; // the home page (/, docs/adr/0009); missing: the console answers / too
  asset?: (path: string) => Response | Promise<Response>; // the icons in public/ (ICONS); missing: 404
  maxBody?: number;                   // bytes
  // POST /v1/messages (Anthropic format, e.g. Claude Code): one vision + tool model, its own daily request limit and body size (screenshots).
  agent?: { run: ReturnType<typeof agentUpstream>; dailyLimit: number; maxBody: number };
  // POST /v1/chat/completions with one image (vision.ts): its own per-key and all-key daily request limits, never the chat limits.
  vision?: { publicModel: string; models: string[]; ai: AiBinding; dailyLimit: number; totalLimit: number; counter: VisionCounter };
  // POST /v1/images/generate (images.ts): its own per-login and per-day caps, separate from the chat totals. Missing: 404.
  images?: ImagesOptions;
  // POST /v1/audio/transcribe (see stt.ts): speech to text with its own budget; missing: those paths are not served.
  stt?: { handle(req: Request, who: { keyId: string; userId: string }, store: SttStore): Promise<Response> };
  // POST /v1/choices (choices.ts): one Workers AI model with its own daily call budget (`dailyLimit`), apart from the chat totals and neurons.
  choices?: ChoicesConfig;
  // The fallback chat model (src/fallback.ts): `publicModel` is answered by `upstream` and counted apart from everything else.
  // Its own daily request limit per key, its own neuron budget for all keys, and its own per-minute limit (ratePerMinute, counted apart).
  fallback?: { publicModel: string; upstream: (path: string, init: RequestInit) => Promise<Response>; dailyLimit: number; dailyNeurons: number; perInputToken: number; perOutputToken: number; maxOutputTokens: number };
  // POST /v1/guest/messages (guest.ts): the agent model without a key, with its own limits. Missing: that path asks for a key like any other.
  guest?: { handle(req: Request): Promise<Response> };
  // POST /v1/guest/transcribe (guest-speech.ts): speech to text without a key, with its own limits. Missing: the same.
  guestSpeech?: { handle(req: Request): Promise<Response> };
  // Tells Flisk Usage what each answered call used (usage.ts). `models` gives the model that runs behind a public name. Missing: nothing is told.
  usage?: { report(used: UsedModel): Promise<void>; models: Record<string, string> };
  ratePerMinute?: number;             // per API key
  maxActiveKeys?: number;             // per user
  allowedLogins?: string[];           // only these GitHub logins may sign in (case-insensitive); empty or missing: anyone
  bootstrapKey?: string;              // a fixed API key accepted from the start, for a preview that has no sign-in
  // Another Flisk service that calls /api/keys, /api/usage or chat for a person (service-callers.ts). null: the request carries no service token.
  service?: (req: Request) => Promise<ServicePerson | null>;
  serviceModel?: string;              // the one model such a chat call may name. Missing: none
  fetchImpl?: typeof fetch;           // for tests
}
export interface User { id: string; login: string; name: string; avatar: string; created: string }
interface Day { requests: number; input: number; output: number }
export interface Key { daily?: Record<string, Day>; id: string; userId: string; name: string; hash: string; prefix: string; last4: string; created: string; lastUsed: string | null; requests: number; input: number; output: number; revoked: boolean }
export interface Db { users: Record<string, User>; keys: Key[]; total?: Record<string, number>; neurons?: Record<string, number>; choices?: Record<string, number>; fallback?: Record<string, { neurons: number; requests: Record<string, number> }>; stt?: Record<string, Record<string, number>>; person?: Record<string, Record<string, number>>; accounts?: AccountRow[] }
// `fallback` is the fallback chat model's own counters per UTC day (src/fallback.ts): its neurons, and each key's requests.
// What one successful model call adds. `neurons` is the Workers AI cost of the call (0 when there is no neuron budget).
export interface Use { input: number; output: number; neurons: number; own?: boolean; choice?: boolean } // own: ran on the person's own provider account, so it does not count against the shared daily totals. choice: a /v1/choices call, counted only in the choices budget
export interface ProviderRow { userId: string; provider: string; model: string; sealed: string; last4: string; updated: string }
// Every write changes one thing and never replaces the whole state, so two requests that overlap cannot undo each other:
// a revoke is `UPDATE keys SET revoked = 1`, and usage is added to (`n = n + ?`), never read, changed and written back.
export interface Store extends SttStore, AccountStore {
  load(keyHash?: string): Promise<Db>;                       // with a hash: the day totals and that one key, no users, so an API call reads a few rows
  secret(): Promise<string>;
  putUser(user: User): Promise<void>;                         // insert, or update login/name/avatar and keep `created`
  addKey(key: Key): Promise<void>;
  revokeKey(id: string): Promise<void>;                       // sets revoked and nothing else
  getProvider(userId: string): Promise<ProviderRow | null>;
  putProvider(row: ProviderRow): Promise<void>;
  deleteProvider(userId: string): Promise<void>;
  recordUse(keyId: string, day: string, use: Use): Promise<void>; // adds one request and the tokens to the key, its day and the day's totals
  takePerson(userId: string, day: string, most: number): Promise<number | null>; // counts one free chat request of an account on a UTC day, and returns its new count; null, and nothing added, when it already has `most`
  givePerson(userId: string, day: string): Promise<void>;     // takes one back: the call got no answer
  personDay(day: string): Promise<Record<string, number>>;    // every account's count on that day
  choicesToday(day: string): Promise<number>;                 // /v1/choices calls on that UTC day, all keys
  fallbackToday(keyId: string, day: string): Promise<{ requests: number; neurons: number }>; // this key's fallback calls on the day, and the fallback's neurons on the day (all keys)
  fallbackUse(keyId: string, day: string, neurons: number): Promise<void>; // one fallback call: this key's count and the fallback's neurons, not the shared totals
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
// The session is the shared file's: cookie __Host-flisk_inference (flisk_inference over plain http), the same for both ways of signing in.
const SESSION_DAYS = 7;
/** /auth/github is the old address, as /auth/logout is of /auth/signout. */
/** The console's pages: each has its own path, under /zh/ too (flisk-sh/.github ADR-0024). */
const PAGES = ["overview", "use-cases", "keys", "model", "usage", "integrations", "docs"];
const PAGE_PATH = new RegExp(`^/(zh/)?(${PAGES.join("|")})$`);
/** `?section=x`, the address these pages had before, leads to the path. */
const oldPage = (url: URL): string | null => {
  const section = url.searchParams.get("section");
  if (section === null) return null;
  const name = section === "usecases" ? "use-cases" : section;
  const query = new URLSearchParams(url.searchParams);
  query.delete("section");
  return `${url.pathname}${PAGES.includes(name) ? name : "overview"}${query.size ? `?${query}` : ""}`;
};
const isSignIn = (path: string) => path === "/auth/start" || path === "/auth/github";
const auth = fliskSession({ slug: "inference", days: SESSION_DAYS, donePath: "/auth/done" });
const GH_LOGIN = /^[A-Za-z0-9-]{1,39}$/;
const avatarOf = (id: number | string) => `https://avatars.githubusercontent.com/u/${id}?v=4`;

// The site icons in public/: the canonical mark from flisk-sh/flisk-emoji (apps/flisk-inference.svg) and PNGs made from it.
export const ICONS = ["/icon.svg", "/favicon.ico", "/apple-touch-icon.png", "/og.png"]; // og.png: the 1200x630 share card, rendered from og.svg with rsvg-convert

// RFC 9116 contact for security researchers, published at /.well-known/security.txt.
export const securityTxt = (publicUrl: string) => `Contact: https://github.com/flisk-sh/flisk-inference/security/advisories/new
Expires: 2027-12-01T00:00:00Z
Preferred-Languages: en
Canonical: ${publicUrl}/.well-known/security.txt
`;
const ICON_LINKS = `<link rel="icon" href="/favicon.ico" sizes="32x32"><link rel="icon" href="/icon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple-touch-icon.png">`;
const ICON_CACHE = "public, max-age=86400";
// robots.txt and sitemap.xml change only when the site is redeployed; crawlers should not re-run the Worker for them.
const CRAWL_CACHE = { "cache-control": "public, max-age=86400" };

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// A small page in the site's style for the few answers a person sees outside the app: not found, sign-in failed, not invited.
// `title`, `text` and the link are escaped here; callers pass plain text.
function infoPage(name: string, title: string, text: string, link: [string, string], status: number): Response {
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · ${esc(name)}</title><script src="https://flisk.si/assets/bar.js" defer></script><script src="https://flisk.si/assets/footer.js" defer></script>${ICON_LINKS}<link rel="stylesheet" href="https://flisk.si/assets/fonts/flisk-sans.css?v=2">
<style>:root{color-scheme:light dark}body{margin:0;font:16px/1.55 "Flisk Sans",system-ui,sans-serif;background:#eeece5;color:#121212}main{max-width:34rem;margin:14vh auto;padding:28px;border:1px solid rgba(18,18,18,.82);background:#f6f4ee}
small{font:600 11px ui-monospace,Menlo,monospace;letter-spacing:.1em;text-transform:uppercase;color:#585860}h1{font:450 34px/1.05 "Flisk Sans",system-ui,sans-serif;letter-spacing:-.016em;margin:10px 0 12px}p{color:#3d3d42;margin:0 0 22px}
a{display:inline-block;background:#22c55e;color:#04120a;font:600 12px ui-monospace,Menlo,monospace;letter-spacing:.08em;text-transform:uppercase;padding:12px 20px;text-decoration:none}
.skip-link{position:absolute;left:-9999px;top:0;z-index:100;background:#f6f4ee;color:#121212;border:1px solid rgba(18,18,18,.82)}.skip-link:focus{left:12px;top:12px;outline:2px solid #22c55e;outline-offset:2px}
@media(prefers-color-scheme:dark){body{background:#0b0b0d;color:#ececf1}main{background:#111114;border-color:rgba(255,255,255,.62)}p{color:rgba(236,236,241,.68)}.skip-link{background:#111114;color:#ececf1;border-color:rgba(255,255,255,.62)}}</style>
<a class="skip-link" href="#main">Skip to content</a><main id="main"><small>${esc(name)} · ${status}</small><h1>${esc(title)}</h1><p>${esc(text)}</p><a href="${esc(link[1])}">${esc(link[0])}</a></main></html>`;
  return new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
const wantsHtml = (req: Request) => req.method === "GET" && (req.headers.get("accept") ?? "").includes("text/html");

export function createPortal(opts: PortalOptions) {
  const maxBody = opts.maxBody ?? 128 * 1024; // chat's longest instructions are 80,000 characters (docs/adr/0008)
  const ratePerMinute = opts.ratePerMinute ?? 30;
  const maxActiveKeys = opts.maxActiveKeys ?? 10;
  const doFetch = opts.fetchImpl ?? fetch;
  const secure = opts.publicUrl.startsWith("https");
  const upstream = opts.upstream ?? ((path: string, init: RequestInit) => doFetch(`${opts.upstreamUrl}${path}`, init));
  let secret = "";
  const sign = (p: string) => createHmac("sha256", secret).update(p).digest("base64url");

  // A preview run (a CI runner with a public link) has no sign-in: one key comes from a secret instead. Only its hash is stored.
  const ready = (async () => {
    secret = await opts.store.secret();
    if (!opts.bootstrapKey) return;
    const db = await opts.store.load();
    const hash = sha(opts.bootstrapKey);
    if (!db.keys.some((k) => k.hash === hash)) {
      await opts.store.putUser({ id: "bootstrap", login: "preview", name: "Preview key", avatar: "", created: new Date().toISOString() });
      await opts.store.addKey({ id: randomBytes(6).toString("hex"), userId: "bootstrap", name: "preview", hash, prefix: opts.bootstrapKey.slice(0, 5), last4: opts.bootstrapKey.slice(-4), created: new Date().toISOString(), lastUsed: null, requests: 0, input: 0, output: 0, revoked: false });
    }
  })();

  // The sign-in state is not kept here: GitHub's callback can reach a different Worker instance than /auth/start did.
  // It travels in a signed, short-lived cookie (oauthCookie below) that any instance can check.
  // The rate limit below is still counted per instance (see README: best-effort).
  const rate = new Map<string, number[]>();
  let statusCache: { at: number; ok: Promise<boolean> } | undefined;
  let personCache: { at: number; body: unknown } | undefined;

  // The mark of a busy backup (backup.ts) stays on the answer, so that the traces can tell it from a fault.
  const answerHeaders = (up: Response) => ({ "content-type": up.headers.get("content-type") ?? "application/json", ...(up.headers.has(BUSY_HEADER) ? { [BUSY_HEADER]: "1" } : {}), ...(up.status === 429 ? { "retry-after": up.headers.get("retry-after") ?? IN_A_MINUTE["retry-after"] } : {}) });
  const json = (code: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status: code, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
  const redirect = (to: string, headers: Record<string, string> = {}) => new Response(null, { status: 302, headers: { location: to, ...headers } });
  // What the shared file reads: this site's origin, the secret that signs the cookie (the store's), and login.flisk.si's public key.
  const sessionEnv = () => ({ PUBLIC_ORIGIN: opts.publicUrl, SESSION_SECRET: secret, LOGIN_PUBLIC_KEY: opts.login?.publicKey, LOGIN_ORIGIN: opts.login?.origin });
  // Signs the person in: the user row, then the shared session cookie. A login or number that is not GitHub's shape is refused.
  async function sessionCookie(gh: GithubUser): Promise<string | null> {
    const id = Number(gh.id);
    if (!Number.isSafeInteger(id) || id <= 0 || !GH_LOGIN.test(String(gh.login))) return null;
    await upsertUser(gh);
    return auth.cookie(sessionEnv(), { login: gh.login, id });
  }
  async function sessionUser(req: Request, db: Db): Promise<User | null> {
    const s = await auth.read(req, sessionEnv());
    return s ? (db.users[String(s.id)] ?? null) : null;
  }
  const OAUTH_MINUTES = 10;
  const oauthCookie = (state: string) => {
    const p = b64({ state, exp: Date.now() + OAUTH_MINUTES * 60_000 });
    return `fi_oauth=${p}.${sign(p)}; HttpOnly; SameSite=Lax; Path=/auth; Max-Age=${OAUTH_MINUTES * 60}${secure ? "; Secure" : ""}`;
  };
  const clearOauthCookie = `fi_oauth=; Max-Age=0; Path=/auth; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
  // The state from the cookie, or null when it is missing, forged or older than OAUTH_MINUTES.
  function oauthState(req: Request): string | null {
    const m = /(?:^|;\s*)fi_oauth=([^;]+)/.exec(req.headers.get("cookie") ?? "");
    if (!m) return null;
    const [p, sig] = m[1].split(".");
    if (!p || !sig) return null;
    const want = Buffer.from(sign(p)), got = Buffer.from(sig);
    if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
    try {
      const s = JSON.parse(Buffer.from(p, "base64url").toString()) as { state: string; exp: number };
      return s.exp > Date.now() && typeof s.state === "string" ? s.state : null;
    } catch { return null; }
  }
  // One free chat request of an account. A counter that is down must not stop the service: the shared limits still hold.
  async function countPerson(userId: string, day: string, { perDay, ours, refuse }: NonNullable<PortalOptions["personLimit"]>): Promise<"counted" | "refused" | "free"> {
    const mine = ours.includes(userId);
    try {
      const n = await opts.store.takePerson(userId, day, refuse && !mine ? perDay : Number.MAX_SAFE_INTEGER);
      if (n === null) return "refused";
      return "counted";
    } catch (e) {
      console.error(`person limit: not counted: ${(e as Error)?.message ?? e}`);
      return "free";
    }
  }
  // The name and the picture are optional: login.flisk.si's token has only the login and GitHub's number, so the name is the login and the picture is GitHub's own address for the number.
  async function upsertUser(gh: GithubUser): Promise<string> {
    const id = String(gh.id);
    await opts.store.putUser({ id, login: gh.login, name: gh.name || gh.login, avatar: gh.avatar_url ?? avatarOf(id), created: new Date().toISOString() });
    return id;
  }
  async function readJson(req: Request, limit = maxBody): Promise<Record<string, unknown>> {
    const text = await req.text();
    if (text.length > limit) throw Object.assign(new Error("body too large"), { status: 413 });
    return text ? (JSON.parse(text) as Record<string, unknown>) : {};
  }
  // The fallback chat model (opts.fallback). Its per-minute counter is `fallbackRate`, apart from `rate`, and its daily count and
  // neurons are its own (Store.fallbackToday / fallbackUse), so it never adds to the shared totals and Wolf never counts here.
  const fallbackRate = new Map<string, number[]>();
  type Tokens = { prompt_tokens?: number; completion_tokens?: number } | undefined;
  type Asker = Pick<UsedModel, "userId" | "for">; // whose key called, and for whom (usage.ts)
  // After an answer. `publicName`: undefined when a backup answered, so it is not priced as a model that did not run.
  // Nobody waits for it: `after` keeps the Worker alive until it is sent.
  const told = (after: After, used: UsedModel) => { if (opts.usage) after(opts.usage.report(used)); };
  const tellUsage = (after: After, asker: Asker, u: Tokens, publicName: string | undefined) => {
    const models = opts.usage?.models ?? {};
    const model = publicName !== undefined && Object.hasOwn(models, publicName) ? models[publicName] : undefined;
    told(after, { ...asker, input: u?.prompt_tokens, output: u?.completion_tokens, model, provider: publicName === undefined ? "backup" : "workers-ai" });
  };
  async function fallbackChat(after: After, keyId: string, asker: Asker, parsed: Record<string, unknown>, fb: NonNullable<PortalOptions["fallback"]>): Promise<Response> {
    const now = Date.now();
    const recent = (fallbackRate.get(keyId) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= ratePerMinute) return json(429, { error: { message: `rate limit: ${ratePerMinute} requests per minute` } }, IN_A_MINUTE);
    fallbackRate.set(keyId, [...recent, now]);
    const day = new Date(now).toISOString().slice(0, 10);
    const used = await opts.store.fallbackToday(keyId, day);
    if (used.requests >= fb.dailyLimit) return json(429, { error: { message: `this key's daily limit of ${fb.dailyLimit} ${fb.publicModel} requests is used up; it resets at 00:00 UTC` } }, untilMidnight(now));
    // Refuse before the call when this one could cross the budget: about 4 characters a token in, the output cap out.
    const body = JSON.stringify(parsed);
    const outCap = Math.min(Number(parsed.max_tokens) || fb.maxOutputTokens, fb.maxOutputTokens);
    const worst = Math.ceil(body.length / 4) * fb.perInputToken + outCap * fb.perOutputToken;
    if (used.neurons + worst > fb.dailyNeurons) return json(429, { error: { message: `the ${fb.publicModel} daily budget is used up; it resets at 00:00 UTC` } }, untilMidnight(now));
    const up = await fb.upstream("/v1/chat/completions", { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(120_000) });
    // A failed call is not counted, as for the other models.
    if (!up.ok) return new Response(await up.text(), { status: up.status, headers: answerHeaders(up) });
    const spent = (u: { prompt_tokens?: number; completion_tokens?: number } | undefined) => (u?.prompt_tokens ?? 0) * fb.perInputToken + (u?.completion_tokens ?? 0) * fb.perOutputToken;
    const ran = up.headers.has(BACKUP_HEADER) ? undefined : fb.publicModel;
    if (up.body && (up.headers.get("content-type") ?? "").includes("text/event-stream")) {
      return new Response(meterStream(up.body, async (u) => { await opts.store.fallbackUse(keyId, day, spent(u)); tellUsage(after, asker, u, ran); }), { headers: SSE_HEADERS });
    }
    const text = await up.text();
    let usage: { prompt_tokens?: number; completion_tokens?: number } | undefined;
    try { usage = (JSON.parse(text) as { usage?: typeof usage }).usage; } catch { /* not JSON: count the request only */ }
    await opts.store.fallbackUse(keyId, day, spent(usage));
    tellUsage(after, asker, usage, ran);
    return new Response(text, { headers: { "content-type": "application/json" } });
  }

  const accounts = opts.accountsKey && opts.ownProviders ? createAccounts({ publicUrl: opts.publicUrl, store: opts.store, key: opts.accountsKey, fetch: doFetch, perMinute: ratePerMinute * 4 }) : undefined;
  /** The person's AI accounts. A key saved before there was a list (sealed in provider_keys) is moved into it first. */
  async function accountsOf(userId: string) {
    const row = await opts.store.getProvider(userId), old = row?.sealed ? open(secret, row.sealed) : null;
    if (row && old && accounts) {
      if (!(await accounts.has(userId, row.provider))) await accounts.paste(userId, row.provider, old);
      await opts.store.putProvider({ ...row, sealed: "" });
    }
    return accounts?.list(userId);
  }
  // A cross-site page cannot set a same-origin Origin header; SameSite=Lax cookies cover the rest.
  const sameOrigin = (req: Request) => !req.headers.get("origin") || req.headers.get("origin") === opts.publicUrl;

  async function handle(req: Request, after: After): Promise<Response> {
    await ready;
    const url = new URL(req.url);
    const path = url.pathname;

    if (req.method === "GET" && path === "/health") return json(200, { status: "ok" });
    // HEAD too: link-preview crawlers and `curl -I` check the image and page before fetching them.
    const read = req.method === "GET" || req.method === "HEAD";
    const bodyFor = (res: Response) => (req.method === "HEAD" ? new Response(null, { status: res.status, headers: res.headers }) : res);
    if (read && opts.asset && ICONS.includes(path)) {
      const asset = await opts.asset(path);
      if (asset.status !== 200) return bodyFor(asset);
      const response = new Response(req.method === "HEAD" ? null : asset.body, {
        status: asset.status,
        statusText: asset.statusText,
        headers: asset.headers,
      });
      response.headers.set("cache-control", ICON_CACHE);
      return response;
    }
    // Search engines: crawl the page, keep off the API and sign-in routes, and find the sitemap.
    if (read && path === "/robots.txt")
      return bodyFor(new Response(`User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /auth/\nDisallow: /v1/\n\nSitemap: ${opts.publicUrl}/sitemap.xml\n`, { headers: { "content-type": "text/plain; charset=utf-8", ...CRAWL_CACHE } }));
    if (read && path === "/llms.txt")
      return bodyFor(new Response(llmsTxt(opts.publicUrl), { headers: { "content-type": "text/plain; charset=utf-8", ...CRAWL_CACHE } }));
    if (read && path === "/.well-known/security.txt")
      return bodyFor(new Response(securityTxt(opts.publicUrl), { headers: { "content-type": "text/plain; charset=utf-8", ...CRAWL_CACHE } }));
    if (read && path === "/sitemap.xml")
      return bodyFor(new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${["", "/zh"].map((p) => `<url><loc>${opts.publicUrl}${p}/</loc><xhtml:link rel="alternate" hreflang="en" href="${opts.publicUrl}/"/><xhtml:link rel="alternate" hreflang="zh" href="${opts.publicUrl}/zh/"/><xhtml:link rel="alternate" hreflang="x-default" href="${opts.publicUrl}/"/></url>`).join("")}</urlset>\n`, { headers: { "content-type": "application/xml; charset=utf-8", ...CRAWL_CACHE } }));
    if (read && path === "/index.html") {
      const target = new URL("/", opts.publicUrl);
      target.search = new URL(req.url).search;
      return bodyFor(new Response(null, { status: 301, headers: { location: target.href } }));
    }
    // Chinese: the same pages and scripts under /zh/. /zh gets its trailing slash.
    if (read && path === "/zh") {
      const target = new URL("/zh/", opts.publicUrl);
      target.search = url.search;
      return bodyFor(new Response(null, { status: 301, headers: { location: target.href } }));
    }
    const cachedHtml = (html: string, extraHeaders: Record<string, string> = {}) => {
      const tag = `"${sha(html)}"`;
      const headers = {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "public, max-age=300",
        etag: `W/${tag}`,
        ...extraHeaders,
      };
      const matches = req.headers.get("if-none-match")?.split(",").some((value) => {
        const candidate = value.trim();
        return candidate === "*" || candidate.replace(/^W\//, "") === tag;
      });
      return new Response(matches || req.method === "HEAD" ? null : html, { status: matches ? 304 : 200, headers });
    };
    if (read && (path === "/" || path === "/zh/")) {
      const to = oldPage(url);
      if (to) return bodyFor(new Response(null, { status: 301, headers: { location: new URL(to, opts.publicUrl).href } }));
    }
    const page = PAGE_PATH.exec(path);
    if (read && (path === "/" || path === "/zh/" || page)) {
      const home = opts.homeHtml && !page;
      const html = home ? await opts.homeHtml!() : await opts.indexHtml();
      if (path === "/" || (page && !page[1])) return cachedHtml(html);
      return cachedHtml(home ? zhHome(html, opts.publicUrl) : zhPage(html, opts.publicUrl), { "content-language": "zh-Hans" });
    }
    // The model picker: a small page that other *.flisk.si sites put in an iframe (frame-ancestors below), and the script that does it.
    if (read && opts.ownProviders && path === "/picker")
      return bodyFor(new Response(pickerHtml(), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store",
        "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://flisk.si; font-src https://raw.githubusercontent.com; img-src data:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors https://*.flisk.si https://flisk.si" } }));
    if (read && opts.ownProviders && path === "/picker.js")
      return bodyFor(new Response(PICKER_JS(opts.publicUrl), { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=300", "access-control-allow-origin": "*" } }));
    if (req.method === "GET" && path === "/api/status") {
      let cache = statusCache;
      if (!cache || Date.now() - cache.at > 15_000) {
        const at = Date.now();
        // One probe per window, shared by every request that arrives while it is still running: the Workers AI probe
        // is a real model call, so a probe per waiter would spend neurons per waiter. A probe that throws reads as down.
        const probe = async () => {
          try {
            return opts.probe
              ? await opts.probe(AbortSignal.timeout(2500))
              : (await upstream("/v1/models", { signal: AbortSignal.timeout(2500) })).ok;
          } catch { return false; }
        };
        cache = { at, ok: probe() };
        statusCache = cache;
      }
      return json(200, { ok: await cache.ok, models: opts.allowedModels ?? [], checkedAt: new Date(cache.at).toISOString() });
    }
    // How the limit for one person works out today and yesterday, in numbers only: which side a request of an app was counted on, before `refuse` is on.
    if (req.method === "GET" && path === "/api/person-limit" && opts.personLimit) {
      const { perDay, ours, refuse } = opts.personLimit;
      if (!personCache || Date.now() - personCache.at > 15_000) {
        const sides = async (day: number) => {
          const people = { requests: 0, atLimit: 0 }, own = { requests: 0 };
          for (const [id, n] of Object.entries(await opts.store.personDay(new Date(day).toISOString().slice(0, 10)))) {
            if (ours.includes(id)) own.requests += n;
            else { people.requests += n; if (n >= perDay) people.atLimit++; }
          }
          return { people, ours: own };
        };
        const now = Date.now();
        const [today, yesterday] = await Promise.all([sides(now), sides(now - 86_400_000)]);
        personCache = { at: now, body: { perDay, refuse, ...today, yesterday } };
      }
      return json(200, personCache.body);
    }
    if (path === "/api/config") return json(200, { name: opts.name ?? "Portal", oauth: Boolean(opts.github || opts.login), dev: Boolean(opts.devLogin), base: opts.publicUrl, models: opts.allowedModels ?? [], beta: Boolean(opts.beta), dailyLimit: opts.dailyLimit ?? null, sponsorUrl: opts.sponsorUrl ?? null,
      limits: { perMinute: ratePerMinute, perDay: opts.dailyLimit ?? null, ...(opts.personLimit?.refuse ? { perPerson: opts.personLimit.perDay } : {}), maxKeys: maxActiveKeys, maxOutputTokens: opts.maxOutputTokens ?? 1024, maxBodyKb: Math.round(maxBody / 1024) } });

    // ---- sign-in
    // Two ways in, one session. With `opts.login` (the hosted portal): /auth/start sends the person to login.flisk.si and /auth/done takes them back.
    // Without it (a copy that runs on its own): /auth/start and /auth/callback talk to this copy's own GitHub OAuth app. Both end in sessionCookie().
    const notListed = (login: string) => infoPage(opts.name ?? "Portal", "Private preview", `@${login} is not on the list yet. ${opts.name ?? "Portal"} is open to a few people while it is tested.`, ["Back to the site", "/"], 403);
    const listed = (login: string) => !opts.allowedLogins?.length || opts.allowedLogins.some((l) => l.toLowerCase() === login.toLowerCase());
    if (isSignIn(path) && opts.login) return auth.start(req, sessionEnv(), { next: "/keys" });
    if (path === "/auth/done" && opts.login) {
      const env = sessionEnv();
      const withState = (res: Response) => { res.headers.append("set-cookie", auth.clearState(env)); return res; };
      const { user, next } = await auth.done(req, env);
      if (!user) return withState(infoPage(opts.name ?? "Portal", "Sign-in did not finish", "This sign-in link expired or was already used, for example after going back in the browser. Nothing was saved; try again.", ["Sign in with GitHub", "/auth/start"], 400));
      if (!listed(user.login)) return withState(notListed(user.login));
      await upsertUser({ id: user.id, login: user.login });
      return auth.finish(env, user, next);
    }
    if (isSignIn(path)) {
      if (!opts.github) return json(501, { error: "GitHub OAuth is not configured (set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET)" });
      const state = randomBytes(16).toString("hex");
      const q = new URLSearchParams({ client_id: opts.github.clientId, redirect_uri: `${opts.publicUrl}/auth/callback`, state });
      return redirect(`https://github.com/login/oauth/authorize?${q}`, { "set-cookie": oauthCookie(state) });
    }
    if (path === "/auth/callback" && !opts.login) {
      const state = url.searchParams.get("state"), code = url.searchParams.get("code");
      const expected = oauthState(req);
      const signInFailed = (why: string) => infoPage(opts.name ?? "Portal", "Sign-in did not finish", `${why} Nothing was saved; try again.`, ["Sign in with GitHub", "/auth/start"], 400);
      if (!opts.github || !state || !code || !expected || expected !== state) return signInFailed("This sign-in link expired or was already used, for example after going back in the browser.");
      const tok = (await (await doFetch("https://github.com/login/oauth/access_token", { method: "POST", headers: { accept: "application/json", "content-type": "application/json" }, body: JSON.stringify({ client_id: opts.github.clientId, client_secret: opts.github.clientSecret, code }) })).json()) as { access_token?: string };
      if (!tok.access_token) return signInFailed("GitHub did not confirm the sign-in.");
      const gh = (await (await doFetch("https://api.github.com/user", { headers: { authorization: `Bearer ${tok.access_token}`, "user-agent": "flisk-portal" } })).json()) as GithubUser;
      if (!gh.id || !gh.login) return signInFailed("We could not read your GitHub profile.");
      if (!listed(String(gh.login))) return notListed(String(gh.login));
      const session = await sessionCookie(gh);
      if (!session) return signInFailed("We could not read your GitHub profile.");
      const headers = new Headers({ location: "/keys" });
      headers.append("set-cookie", session);
      headers.append("set-cookie", clearOauthCookie);
      return new Response(null, { status: 302, headers });
    }
    if (path === "/auth/dev") {
      if (!opts.devLogin) return json(403, { error: "dev login is off" });
      const session = await sessionCookie(await opts.devLogin());
      if (!session) return json(400, { error: "dev login: gh answered with an unusable user" });
      return redirect("/keys", { "set-cookie": session });
    }
    // ---- connecting an AI account (ai-accounts.ts, docs/adr/0011): the person signs in here if needed, then at the provider
    const connecting = accounts && req.method === "GET" ? /^\/connect\/([a-z-]+)(?:\/([0-9a-f]{32}))?$/.exec(path) : null;
    if (connecting && accounts) {
      const person = await auth.read(req, sessionEnv());
      const page = (title: string, text: string, status: number) => infoPage(opts.name ?? "Portal", title, text, ["Your AI accounts", "/model"], status);
      if (connecting[2]) return accounts.back(req, connecting[2], person ? String(person.id) : undefined, page);
      // `as`: the account of the app that sent the person. Another one here would get the connection, and the app would never see it.
      const as = url.searchParams.get("as");
      const other = as && person && as.toLowerCase() !== person.login.toLowerCase();
      if (!person || other) return opts.login ? auth.start(req, sessionEnv(), { next: path }) : redirect("/auth/start");
      const res = await accounts.connect(connecting[1], String(person.id), page, person.login);
      if (res) return res;
    }
    if (path === "/auth/signout" || path === "/auth/logout") return redirect("/", { "set-cookie": auth.signOut(sessionEnv()) });

    // ---- console API (session cookie)
    if (path.startsWith("/api/")) {
      const db = await opts.store.load();
      const service = opts.service ? await opts.service(req) : null;
      if (service && "refused" in service) {
        console.warn(JSON.stringify({ service_token_refused: service.refused }));
        return json(401, { error: "service token refused" });
      }
      if (service && !listed(service.login)) return json(403, { error: `@${service.login} is not on the list yet` });
      // Looking keeps nothing about a person who was never here. Their first key does, as a sign-in would.
      if (service && req.method === "POST" && !db.users[String(service.id)]) await upsertUser(service);
      const user = service ? (db.users[String(service.id)] ?? { id: String(service.id), login: service.login, name: service.login, avatar: avatarOf(service.id), created: "" }) : await sessionUser(req, db);
      if (path === "/api/me" && req.method === "GET" && !user) return json(200, null);
      if (!user) return json(401, { error: "not signed in" });
      if (req.method !== "GET" && !sameOrigin(req)) return json(403, { error: "cross-origin request refused" });
      const mine = db.keys.filter((k) => k.userId === user.id);
      if (path === "/api/me") return json(200, user);
      if (path === "/api/keys" && req.method === "GET")
        return json(200, mine.filter((k) => !k.revoked).map(({ id, name, prefix, last4, created, lastUsed }) => ({ id, name, prefix, last4, created, lastUsed })));
      if (path === "/api/keys" && req.method === "POST") {
        const body = await readJson(req);
        if (mine.filter((k) => !k.revoked).length >= maxActiveKeys) return json(400, { error: `limit of ${maxActiveKeys} active keys` });
        const key = `fi-${randomBytes(24).toString("base64url")}`;
        const rec: Key = { id: randomBytes(6).toString("hex"), userId: user.id, name: String(body.name || "default").slice(0, 40), hash: sha(key), prefix: key.slice(0, 5), last4: key.slice(-4), created: new Date().toISOString(), lastUsed: null, requests: 0, input: 0, output: 0, revoked: false };
        await opts.store.addKey(rec);
        return json(201, { id: rec.id, name: rec.name, key }); // the only time the full key is returned
      }
      const del = /^\/api\/keys\/([0-9a-f]+)$/.exec(path);
      if (del && req.method === "DELETE") {
        const k = mine.find((x) => x.id === del[1]);
        if (!k) return json(404, { error: "no such key" });
        await opts.store.revokeKey(k.id);
        return json(200, { ok: true });
      }
      if (path === "/api/provider" && opts.ownProviders) {
        const row = await opts.store.getProvider(user.id);
        const forgetChoice = async () => { await opts.store.deleteProvider(user.id); if (row) await accounts?.unpaste(user.id, row.provider); };
        if (req.method === "GET") return json(200, { providers: Object.fromEntries(Object.entries(PROVIDERS).map(([id, p]) => [id, { label: p.label, defaultModel: p.defaultModel, keyHint: p.keyHint }])), current: row ? { provider: row.provider, model: row.model, last4: row.last4 } : null });
        if (req.method === "DELETE") { await forgetChoice(); return json(200, { ok: true }); }
        if (req.method === "PUT") {
          const body = await readJson(req);
          const provider = String(body.provider ?? "");
          if (provider === "wolf") { await forgetChoice(); return json(200, { ok: true, current: null }); }
          const def = Object.hasOwn(PROVIDERS, provider) ? PROVIDERS[provider] : undefined;
          if (!def) return json(400, { error: "unknown provider" });
          const model = String(body.model || def.defaultModel).trim();
          if (!/^[\w./:@+-]{1,80}$/.test(model)) return json(400, { error: "that model name is not valid" });
          const keyText = typeof body.key === "string" ? body.key.trim() : "";
          let sealed: string, last4: string;
          if (keyText) {
            if (keyText.length < 12 || keyText.length > 300 || /\s/.test(keyText)) return json(400, { error: "that does not look like an API key" });
            // With accounts, the key is in the one list (ai_accounts), and this row says only what the person chose.
            if (accounts) await accounts.paste(user.id, provider, keyText);
            sealed = accounts ? "" : seal(secret, keyText); last4 = keyText.slice(-4);
          } else if (row && row.provider === provider) { sealed = row.sealed; last4 = row.last4; } // same provider, new model: keep the saved key
          else if (await accounts?.tokenOf(user.id, provider).catch(() => null)) { sealed = ""; last4 = ""; } // already in the list of accounts
          else return json(400, { error: `paste your ${def.label} API key` });
          await opts.store.putProvider({ userId: user.id, provider, model, sealed, last4, updated: new Date().toISOString() });
          return json(200, { ok: true, current: { provider, model, last4 } }); // the key itself is never sent back
        }
      }
      if (path === "/api/ai-accounts" && req.method === "GET" && accounts) return json(200, { data: await accountsOf(user.id) });
      const cut = /^\/api\/ai-accounts\/([a-z-]+)$/.exec(path);
      if (cut && req.method === "DELETE" && accounts) {
        const gone = await accounts.remove(user.id, cut[1]);
        return gone ? json(200, gone) : json(404, { error: "unknown provider" });
      }
      if (path === "/api/usage") {
        const keys = mine.map((k) => ({ name: k.name, revoked: k.revoked, requests: k.requests, input: k.input, output: k.output, lastUsed: k.lastUsed }));
        const sum = (f: "requests" | "input" | "output") => keys.reduce((n, k) => n + k[f], 0);
        // The last 30 days across all of this user's keys, zero-filled so a chart needs no gaps logic.
        const daily = Array.from({ length: 30 }, (_, i) => {
          const date = new Date(Date.now() - (29 - i) * 864e5).toISOString().slice(0, 10);
          const d = mine.reduce((a, k) => ({ requests: a.requests + (k.daily?.[date]?.requests ?? 0), input: a.input + (k.daily?.[date]?.input ?? 0), output: a.output + (k.daily?.[date]?.output ?? 0) }), { requests: 0, input: 0, output: 0 });
          return { date, ...d };
        });
        const date = new Date().toISOString().slice(0, 10);
        // `today` is everyone's requests today: the daily limit is shared, so this is what is left for this user too.
        return json(200, { totals: { requests: sum("requests"), input: sum("input"), output: sum("output") }, keys, daily, today: { date, used: db.total?.[date] ?? 0, limit: opts.dailyLimit ?? null, ...(opts.dailyNeurons ? { neurons: db.neurons?.[date] ?? 0, neuronBudget: opts.dailyNeurons.budget } : {}) } });
      }
      return json(404, { error: "not found" });
    }

    // ---- the person's own AI accounts, with their Flisk key
    const viaProvider = /^\/providers\/([a-z-]+)\/v1\/(.+)$/.exec(path);
    const cut = /^\/v1\/ai-accounts(?:\/([a-z-]+))?$/.exec(path);
    if (accounts && (viaProvider || cut)) {
      const bearer = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1];
      const hash = bearer ? sha(bearer) : "";
      const key = bearer ? (await opts.store.load(hash)).keys.find((k) => !k.revoked && k.hash === hash) : undefined;
      if (!key) return json(401, { error: { code: "unauthorized", message: "invalid or missing API key", type: "invalid_request_error" } });
      // One key of Flisk Chat answers everybody, so it must never run on the account of the person who made it.
      if (req.headers.has(FOR_HEADER)) return json(403, { error: { message: "a key that answers other people cannot use an AI account" } });
      if (viaProvider) return accounts.call(req, viaProvider[1], viaProvider[2], { keyId: key.id, userId: key.userId }, async ({ provider, model, usage }) => {
        await opts.store.recordUse(key.id, new Date().toISOString().slice(0, 10), { input: usage.prompt_tokens ?? 0, output: usage.completion_tokens ?? 0, neurons: 0, own: true });
        told(after, { userId: key.userId, input: usage.prompt_tokens, output: usage.completion_tokens, model, provider, own: true });
      });
      if (!cut?.[1] && req.method === "GET") return json(200, { object: "list", data: await accountsOf(key.userId) });
      // A key that the person already has, handed over by their app (Flisk Code, for Fireworks). It is sealed like any login.
      if (cut?.[1] && req.method === "PUT") {
        if (!Object.hasOwn(ACCOUNT_PROVIDERS, cut[1])) return json(404, { error: { message: "there is no such provider" } });
        const sent = (await readJson(req)).key;
        const pasted = typeof sent === "string" ? sent.trim() : "";
        if (pasted.length < 12 || pasted.length > 300 || /\s/.test(pasted)) return json(400, { error: { message: "that does not look like an API key" } });
        await accounts.paste(key.userId, cut[1], pasted);
        return json(200, { ok: true });
      }
      if (cut?.[1] && req.method === "DELETE") {
        const gone = await accounts.remove(key.userId, cut[1]);
        return gone ? json(200, gone) : json(404, { error: { message: "there is no such provider" } });
      }
      return json(405, { error: { message: "method not allowed" } });
    }

    // ---- /v1/*: API-key auth, metered, forwarded to the upstream
    if (path.startsWith("/v1/")) {
      if (opts.guest && path === GUEST_PATH) return opts.guest.handle(req);
      if (opts.guestSpeech && path === GUEST_SPEECH_PATH) return opts.guestSpeech.handle(req);
      // Opt-in: a POST that accepts cogito frames gets them (stream is forced on, the SSE events are re-framed). Everyone else is unchanged.
      const co = req.method === "POST" && path === "/v1/chat/completions" && wantsCogito(req);
      const sendStream = (s: ReadableStream<Uint8Array>) => co ? new Response(cogitoFrames(s, cogitoLevel(req)), { headers: COGITO_HEADERS }) : new Response(s, { headers: SSE_HEADERS });
      // Another Flisk service asks for a person: the person's free requests are counted, and the use of all of them is in one row for that service.
      const service = opts.service && req.method === "POST" && path === "/v1/chat/completions" ? await opts.service(req) : null;
      if (service && "refused" in service) {
        console.warn(JSON.stringify({ service_token_refused: service.refused }));
        return json(401, { error: { code: "unauthorized", message: "service token refused", type: "invalid_request_error" } });
      }
      if (service && !listed(service.login)) return json(403, { error: { message: `@${service.login} is not on the list yet` } });
      if (service && (!opts.serviceModel || (await readJson(req.clone())).model !== opts.serviceModel)) return json(400, { error: { message: "a service may only use the chat model" } });
      const m = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "") ?? (opts.agent ? /^(.+)$/.exec(req.headers.get("x-api-key") ?? "") : null);
      const hash = m ? sha(m[1]) : "";
      const db = await opts.store.load(hash);
      const key: Pick<Key, "id" | "userId" | "daily"> | undefined = service ? { id: `service-${service.caller}`, userId: String(service.id) } : m ? db.keys.find((k) => !k.revoked && k.hash === hash) : undefined;
      if (path === "/v1/images/generate") {
        if (!key) return imageError(401, "invalid_api_key", "invalid or missing API key");
        return opts.images ? imageDraw(req, opts.images) : json(404, { error: { message: "not found" } });
      }
      const stt = opts.stt && STT_PATHS.includes(path) ? opts.stt : undefined;
      if (!key) return stt ? sttError(401, "invalid_api_key", "invalid or missing API key") : json(401, { error: { code: "unauthorized", message: "invalid or missing API key", type: "invalid_request_error" } });
      const asker: Asker = { userId: key.userId, for: req.headers.get(FOR_HEADER) ?? undefined };
      if (req.method !== "GET" && req.method !== "POST") return json(405, { error: { message: "method not allowed" } });
      if (stt) return stt.handle(req, { keyId: key.id, userId: key.userId }, opts.store);
      if (opts.agent && req.method === "POST" && (path === "/v1/messages" || path === "/v1/messages/count_tokens")) {
        const parsed = await readJson(req, opts.agent.maxBody);
        // A rough count (about 4 characters a token, a picture about 1,500): enough for a client that wants one before it sends.
        if (path === "/v1/messages/count_tokens") return json(200, { input_tokens: Math.ceil(JSON.stringify(parsed).replace(/"data":"[^"]{200,}"/g, '"data":"x"').length / 4) + 1500 * (JSON.stringify(parsed).match(/"type":"image"/g)?.length ?? 0) });
        const nowMs = Date.now();
        const day = new Date(nowMs).toISOString().slice(0, 10);
        const recentMs = (rate.get(key.id) ?? []).filter((t) => nowMs - t < 60_000);
        if (recentMs.length >= ratePerMinute * 4) return anthropicError(429, `rate limit: ${ratePerMinute * 4} requests per minute`, "rate_limit_error", IN_A_MINUTE);
        rate.set(key.id, [...recentMs, nowMs]);
        // Counted per key (own: true keeps these calls out of the shared totals chat and the free API run on).
        if ((key.daily?.[day]?.requests ?? 0) >= opts.agent.dailyLimit) return anthropicError(429, `this key's daily limit of ${opts.agent.dailyLimit} agent requests is used up; it resets at 00:00 UTC`, "rate_limit_error", untilMidnight(nowMs));
        const r = await opts.agent.run(parsed, AbortSignal.timeout(120_000));
        if (!r.ok) return anthropicError(r.status, r.message, "api_error");
        await opts.store.recordUse(key.id, day, { input: r.usage.prompt_tokens, output: r.usage.completion_tokens, neurons: 0, own: true });
        tellUsage(after, asker, r.usage, r.backup ? undefined : String(r.message.model));
        return parsed.stream === true ? messageAsEvents(r.message) : json(200, r.message);
      }
      // An image (or the vision model's name) on chat: answered by vision.ts with its own limits. Checked before the chat limits, so a
      // refused or invalid image costs nothing, and the chat model's upstream never sees it.
      if (opts.vision && !service && req.method === "POST" && path === "/v1/chat/completions") {
        const v = opts.vision;
        const check = visionCheck(await req.clone().text(), { publicModel: v.publicModel, forceStream: co });
        if (check) {
          if (!check.ok) return json(check.status, { error: { message: check.message, type: "invalid_request_error" } });
          const nowMs = Date.now();
          const vkey = `vision:${key.id}`; // its own per-minute count, apart from the chat one
          const recentV = (rate.get(vkey) ?? []).filter((t) => nowMs - t < 60_000);
          if (recentV.length >= ratePerMinute) return json(429, { error: { message: `rate limit: ${ratePerMinute} requests per minute`, type: "rate_limit_error" } }, IN_A_MINUTE);
          rate.set(vkey, [...recentV, nowMs]);
          const day = new Date(nowMs).toISOString().slice(0, 10);
          const used = await v.counter.count(key.id, day);
          if (used.key >= v.dailyLimit) return json(429, { error: { message: `this key's daily limit of ${v.dailyLimit} image requests is used up; it resets at 00:00 UTC`, type: "rate_limit_error" } }, untilMidnight(nowMs));
          if (used.total >= v.totalLimit) return json(429, { error: { message: `the daily limit of ${v.totalLimit} image requests for all keys is used up; it resets at 00:00 UTC`, type: "rate_limit_error" } }, untilMidnight(nowMs));
          await v.counter.record(key.id, day);
          const answer = await answerImage(v.ai, v.models, check.request);
          if (!answer) return json(503, { error: { message: "no image model answered; try again later", type: "api_error" } });
          await opts.store.recordUse(key.id, day, { input: answer.usage.prompt_tokens, output: answer.usage.completion_tokens, neurons: 0, own: true });
          told(after, { ...asker, input: answer.usage.prompt_tokens, output: answer.usage.completion_tokens, model: answer.model, provider: "workers-ai" });
          return json(200, visionCompletion(answer));
        }
      }
      // The fallback model is answered and counted apart, before the shared limits below (which Wolf uses). Other models pass through.
      if (opts.fallback && req.method === "POST" && path === "/v1/chat/completions") {
        const peek = await readJson(req.clone());
        if (peek.model === opts.fallback.publicModel) return fallbackChat(after, key.id, asker, peek, opts.fallback);
      }
      if (req.method === "GET" && path === "/v1/models" && opts.allowedModels?.length)
        return json(200, { object: "list", data: opts.allowedModels.map((id) => ({ id, object: "model", owned_by: opts.name ?? "portal" })) });
      const now = Date.now();
      const rateId = service ? `${key.id}:${key.userId}` : key.id;
      const recent = (rate.get(rateId) ?? []).filter((t) => now - t < 60_000);
      if (recent.length >= ratePerMinute) return json(429, { error: { code: "rate_limited", message: `rate limit: ${ratePerMinute} requests per minute` } }, IN_A_MINUTE);
      rate.set(rateId, [...recent, now]);
      const today = new Date(now).toISOString().slice(0, 10);
      // POST /v1/choices: one Workers AI model under its own daily call budget. Its calls count only there (see recordUse).
      if (opts.choices && req.method === "POST" && path === "/v1/choices") {
        const text = await req.text();
        if (text.length > maxBody) return choiceError(400, "invalid_request", "the body is too large");
        let body: unknown;
        try { body = text ? JSON.parse(text) : undefined; } catch { return choiceError(400, "invalid_request", "the body must be JSON"); }
        const parsed = parseChoicesRequest(body);
        if (!parsed.ok) return choiceError(400, "invalid_request", parsed.message);
        if ((await opts.store.choicesToday(today)) >= opts.choices.dailyLimit) return choiceError(429, "budget_exhausted", `the choices daily limit of ${opts.choices.dailyLimit} calls is used up; it resets at 00:00 UTC`, untilMidnight(now));
        const out = await answerChoices(opts.choices, parsed.value);
        if (out.used) await opts.store.recordUse(key.id, today, { input: out.used.input, output: out.used.output, neurons: 0, choice: true });
        // A failed call is counted above, against the budget, but it used no tokens that anybody knows of.
        if (out.used?.input || out.used?.output) told(after, { ...asker, ...out.used, model: opts.choices.model, provider: "workers-ai" });
        return out.res;
      }
      // A person who saved their own provider runs on that account: it is theirs to pay for, so the shared daily limit and the
      // Workers AI budget do not apply, and the call is not counted in them.
      const saved = opts.ownProviders && !service && req.method === "POST" ? await opts.store.getProvider(key.userId) : null;
      const ownKey = saved ? (saved.sealed ? open(secret, saved.sealed) : await accounts?.tokenOf(key.userId, saved.provider).catch(() => null)) : null;
      if (saved && ownKey && opts.ownProviders) {
        const parsed = await readJson(req);
        if (co) parsed.stream = true;
        const wantsStream = parsed.stream === true;
        if (opts.allowedModels?.length && !opts.allowedModels.includes(String(parsed.model))) return json(400, { error: { message: `model must be one of: ${opts.allowedModels.join(", ")}` } });
        const def = PROVIDERS[saved.provider];
        if (!def) return json(502, { error: { message: "your saved provider is no longer offered; pick another in the console" } });
        const run = openaiUpstream({ key: ownKey, model: saved.model, publicModel: opts.ownProviders.publicModel, preludes: opts.ownProviders.preludes, url: def.url, tokenParam: def.tokenParam, maxTokens: opts.maxOutputTokens ?? 1024, fetchImpl: doFetch });
        const res = await run(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(parsed), signal: AbortSignal.timeout(120_000) });
        const out = await res.text();
        let u: { prompt_tokens?: number; completion_tokens?: number } | undefined;
        try { u = (JSON.parse(out) as { usage?: typeof u }).usage; } catch { /* count the request only */ }
        if (res.ok) await opts.store.recordUse(key.id, today, { input: u?.prompt_tokens ?? 0, output: u?.completion_tokens ?? 0, neurons: 0, own: true });
        if (res.ok) told(after, { ...asker, input: u?.prompt_tokens, output: u?.completion_tokens, model: saved.model, provider: saved.provider, own: true });
        if (wantsStream && res.ok) { try { return sendStream(wholeAsChunks(JSON.parse(out))); } catch { /* send it as it came */ } }
        return new Response(out, { status: res.status, headers: answerHeaders(res) });
      }
      const sponsor = opts.sponsorUrl ? `. Sponsors pay for these free calls: ${opts.sponsorUrl}` : "";
      const canSpill = !!opts.overflow && (db.total?.[today] ?? 0) < (opts.dailyLimit ?? 0) + opts.overflow.dailyLimit;
      let spill = false; // this call runs on the overflow upstream, not on the free allowance
      if (opts.dailyLimit && (db.total?.[today] ?? 0) >= opts.dailyLimit) {
        if (!canSpill) return json(429, { error: { message: `the free tier's shared daily limit of ${opts.dailyLimit} requests is used up; it resets at 00:00 UTC${sponsor}` } }, untilMidnight(now));
        spill = true;
      }

      let body: string | undefined;
      let wantsStream = false;
      let price = opts.dailyNeurons;
      let asked = "";
      if (req.method === "POST") {
        const parsed = await readJson(req);
        if (co) parsed.stream = true;
        wantsStream = parsed.stream === true;
        if (opts.allowedModels?.length && !opts.allowedModels.includes(String(parsed.model))) return json(400, { error: { message: `model must be one of: ${opts.allowedModels.join(", ")}` } });
        body = JSON.stringify(parsed);
        asked = String(parsed.model);
        if (opts.dailyNeurons && !spill) {
          // Refuse before the call when this one could cross the budget: about 4 characters a token in, the full output cap out.
          const own = Object.hasOwn(opts.dailyNeurons.models ?? {}, String(parsed.model)) ? opts.dailyNeurons.models?.[String(parsed.model)] : undefined;
          const n = { ...opts.dailyNeurons, ...own };
          price = n;
          const cap = own?.maxOutputTokens ?? opts.maxOutputTokens ?? 1024;
          const outCap = Math.min(Number(parsed.max_tokens) || cap, cap);
          const worst = Math.ceil(body.length / 4) * n.perInputToken + outCap * n.perOutputToken;
          if ((db.neurons?.[today] ?? 0) + worst > n.budget) {
            if (!canSpill) return json(429, { error: { message: `the free tier's shared daily model budget is used up; it resets at 00:00 UTC${sponsor}` } }, untilMidnight(now));
            spill = true;
          }
        }
      }
      if (spill) price = undefined; // the overflow upstream costs no Workers AI neurons
      let overflowed = spill;
      const upstreamFn = spill && opts.overflow ? opts.overflow.upstream : upstream;
      // The person's own part of the free requests, last of the checks: a request that the shared limits refuse does not count.
      const counted = opts.personLimit && req.method === "POST" ? await countPerson(key.userId, today, opts.personLimit) : "free";
      if (counted === "refused") return json(429, { error: { code: "person_limit_reached", type: "rate_limit_error", message: `your ${opts.personLimit?.perDay} free chat requests for today are used up; they are back at 00:00 UTC.${service ? "" : ` To go on now, save the key of your own AI account at ${opts.publicUrl}/model`}` } }, { [PERSON_LIMIT_HEADER]: "person", ...untilMidnight(now) });
      const askUpstream = async () => {
        const init = () => ({ method: req.method, headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(120_000) });
        const first = await upstreamFn(path, init());
        // Other Workers share the account's allowance, so it can run out while this portal's own budget still has room.
        if (first.status !== 429 || spill || !canSpill || !opts.overflow || req.method !== "POST") return first;
        price = undefined;
        overflowed = true;
        return opts.overflow.upstream(path, init());
      };
      const callUpstream = async () => {
        if (counted !== "counted") return askUpstream();
        // No answer, so it does not count: a failed call, a stream that breaks before its first word, or an empty answer.
        const giveBack = async () => { await opts.store.givePerson(key.userId, today).catch((e) => console.error(`person limit: not given back: ${(e as Error)?.message ?? e}`)); };
        try {
          const up = await askUpstream();
          if (up.ok && up.body && (up.headers.get("content-type") ?? "").includes("text/event-stream")) return new Response(watchForAnswer(up.body, giveBack), up);
          const text = await up.text();
          let first: { message?: { content?: unknown; tool_calls?: unknown } } | undefined;
          try { first = (JSON.parse(text) as { choices?: Array<typeof first> }).choices?.[0]; } catch { /* another shape: an answer */ }
          if (!up.ok || (first?.message && !first.message.content && !first.message.tool_calls)) await giveBack();
          return new Response(text, { status: up.status, headers: answerHeaders(up) });
        } catch (e) { await giveBack(); throw e; }
      };
      const finish = async (up: Response, sendStream: (s: ReadableStream<Uint8Array>) => Response): Promise<Response> => {
      const spent = (u: { prompt_tokens?: number; completion_tokens?: number } | undefined) => (price ? (u?.prompt_tokens ?? 0) * price.perInputToken + (u?.completion_tokens ?? 0) * price.perOutputToken : 0);
      if (up.ok && up.body && (up.headers.get("content-type") ?? "").includes("text/event-stream")) {
        // Words are passed on as they come; the call is counted when the stream ends.
        const count = async (u: { prompt_tokens?: number; completion_tokens?: number }) => { await opts.store.recordUse(key.id, today, { input: u.prompt_tokens ?? 0, output: u.completion_tokens ?? 0, neurons: spent(u) }); tellUsage(after, asker, u, overflowed ? undefined : asked); };
        return sendStream(meterStream(up.body, count));
      }
      const text = await up.text();
      let usage: { prompt_tokens?: number; completion_tokens?: number } | undefined;
      try { usage = (JSON.parse(text) as { usage?: typeof usage }).usage; } catch { /* not JSON: count the request only */ }
      if (up.ok) {
        // Add this call to the counters. Nothing is read first and nothing is written back whole, so a key revoked or
        // created while the (slow) model call ran is left alone.
        await opts.store.recordUse(key.id, today, { input: usage?.prompt_tokens ?? 0, output: usage?.completion_tokens ?? 0, neurons: spent(usage) });
        if (req.method === "POST") tellUsage(after, asker, usage, overflowed ? undefined : asked);
        if (wantsStream) { try { return sendStream(wholeAsChunks(JSON.parse(text))); } catch { /* send it as it came */ } }
      }
      return new Response(text, { status: up.status, headers: answerHeaders(up) });
      };
      // cogito: answer at once (hello + "thinking") and run the model inside the stream, so a slow model is not silent. Auth, limits and body
      // checks above still fail fast as plain JSON; a failure after the first byte becomes an `e` frame.
      if (co) {
        const settle = async (): Promise<ReadableStream<Uint8Array>> => {
          const r = await finish(await callUpstream(), (s) => new Response(s, { headers: SSE_HEADERS }));
          if (!r.ok || !r.body) {
            let m = `upstream answered ${r.status}`;
            try { m = (JSON.parse(await r.text()) as { error?: { message?: string } }).error?.message ?? m; } catch { /* keep the status line */ }
            throw Object.assign(new Error(m), { code: r.status === 429 ? "rate_limit" : "upstream" });
          }
          return r.body;
        };
        return new Response(cogitoFrames(settle(), cogitoLevel(req)), { headers: COGITO_HEADERS });
      }
      return finish(await callUpstream(), sendStream);
    }
    if (wantsHtml(req)) return infoPage(opts.name ?? "Portal", "Page not found", `There is nothing at ${path}.`, ["Back to the site", "/"], 404);
    return json(404, { error: "not found" });
  }

  return {
    // `after`: takes work that goes on once the answer is sent (a Worker's waitUntil). A server that keeps running needs none.
    fetch: async (req: Request, after: After = () => {}): Promise<Response> => {
      try { return await handle(req, after); }
      catch (e) {
        const status = (e as { status?: number }).status;
        if (status === 413) return json(413, { error: "body too large" });
        if (e instanceof SyntaxError) return json(400, { error: "invalid JSON" });
        // One line with the cause first: Traces keeps one line of an error, and of a printed stack that was "at async worker.js" (docs/adr/0007).
        console.error(`${new URL(req.url).pathname} failed: ${(e as Error)?.name ?? "Error"}: ${(e as Error)?.message ?? e}`.replace(/[\r\n]+/g, " "));
        return json(500, { error: "server error" });
      }
    },
  };
}
