// The AI accounts a person brings (docs/adr/0011). Inference runs the sign-in at the provider, keeps what the provider gave (sealed), renews
// it, and sends the person's calls there. An app holds only the person's Flisk key and never sees a login or key of a provider.
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { PROVIDERS } from "./providers";
import { IN_A_MINUTE } from "./retry-after";
import { meterStream, SSE_HEADERS, type StreamUsage } from "./sse";
import { PROVIDER_HEADER } from "./trace";

/** `waiting`: a sign-in that is not finished. It is a row of its own, so that a new try never replaces an account that works. */
export interface AccountRow { userId: string; provider: string; waiting: boolean; sealed: string; rev: string; updated: string }
export interface AccountStore {
  /** The GitHub name of a person, or null when they never signed in here. */
  loginOf(userId: string): Promise<string | null>;
  accounts(userId: string): Promise<AccountRow[]>;
  /** Writes the row. With `was` only when the saved one still has that `rev`; false: somebody else changed it first. */
  putAccount(row: AccountRow, was?: string): Promise<boolean>;
  /** With `rev` only when the saved one still has it. */
  deleteAccount(userId: string, provider: string, waiting: boolean, rev?: string): Promise<void>;
}

export interface AccountProvider { label: string; api: string; manage?: string; signIn: boolean; note?: string }
const atKey = (id: string): AccountProvider => ({ label: PROVIDERS[id].label, api: PROVIDERS[id].url.replace(/\/chat\/completions$/, ""), signIn: false });
/** Every provider an app can offer, in this order. `signIn`: connected with one press; the others with a key pasted in the console.
 *  A login is only ever sent to `api`, which nobody can change. A new provider is one entry here, and no app changes. */
export const ACCOUNT_PROVIDERS: Record<string, AccountProvider> = {
  openrouter: { label: "OpenRouter", api: "https://openrouter.ai/api/v1", manage: "https://openrouter.ai/settings/keys", signIn: true,
    // https://openrouter.ai/docs/faq, read on 2026-12-30.
    note: "Free models: 50 requests a day, or 1,000 once you have bought 10 credits." },
  "opencode-go": { label: "OpenCode Go", api: "https://opencode.ai/inference/go/openai/v1", manage: "https://opencode.ai/console", signIn: true },
  martllm: { ...atKey("martllm"), signIn: true, manage: "https://martllm.com/dashboard/keys", note: "Calls are paid from your MartLLM balance. Independent sellers serve them and may be able to read them." },
  ...Object.fromEntries(["openai", "anthropic", "opencode", "bedrock"].map((id) => [id, atKey(id)])),
  fireworks: { label: "Fireworks", api: "https://api.fireworks.ai/inference/v1", manage: "https://app.fireworks.ai/settings/users/api-keys", signIn: false },
};
const known = (id: string): AccountProvider | undefined => (Object.hasOwn(ACCOUNT_PROVIDERS, id) ? ACCOUNT_PROVIDERS[id] : undefined);

/** The addresses an app calls with a Flisk key, as the OpenAPI description names them. */
export const ACCOUNT_PATHS = ["/v1/ai-accounts", "/v1/ai-accounts/{provider}", "/providers/{provider}/v1/models", "/providers/{provider}/v1/chat/completions"];

/** What is sealed. OpenRouter gives a key that does not end; OpenCode an access token and the refresh token for the next one. */
interface Login { token: string; since?: string; pasted?: true; refresh?: string; expires?: number; renewing?: number }
interface Pending { device: string; until: number; every: number; next: number }

const OPENCODE = "https://opencode.ai/console";
const CLIENT_ID = "flisk-code";
// MartLLM's browser approval: https://martllm.com/SKILL.md section 1, read on 2026-12-31.
const MARTLLM = "https://api.martllm.com/api/v1/cli/link";
const MARTLLM_PAGE = "https://martllm.com";
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
const EARLY_MS = 5 * 60_000; // an access token is renewed this long before it ends
const RENEW_MS = 25_000; // how long one request may take to renew; after that another one tries
const TRY_MS = 10 * 60_000; // how long a person has at OpenRouter
const MAX_BODY = 4 * 1024 * 1024; // a coding task sends its files and tool results again with every request
const CALL_MS = 10 * 60_000;
const USER_AGENT = "flisk-inference/1.0";

const sha256url = (s: string) => createHash("sha256").update(s).digest("base64url");
const newRev = () => randomBytes(9).toString("base64url");
const said = (status: number, code: string, message: string, headers: Record<string, string> = {}) =>
  Response.json({ error: { code, message, type: status === 429 ? "rate_limit_error" : "invalid_request_error" } }, { status, headers: { "cache-control": "no-store", ...headers } });

export interface Ran { provider: string; model: string; usage: StreamUsage }
export function createAccounts(o: { publicUrl: string; store: AccountStore; key: string; fetch: typeof fetch; perMinute: number; wait?: (ms: number) => Promise<void> }) {
  const wait = o.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const secure = o.publicUrl.startsWith("https");
  // A redirect is never followed: it could take a login to another host. ("error" is not allowed on Workers.)
  // Taken off `o` first: a Worker's fetch refuses to be called as a method ("Illegal invocation"). async: any failure is a rejection.
  const { fetch: ask } = o;
  const send = async (url: string, init: RequestInit, ms = 20_000) => ask(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(ms) });
  const rowOf = async (userId: string, provider: string, waiting: boolean) => (await o.store.accounts(userId)).find((r) => r.provider === provider && r.waiting === waiting);
  // Each row has its own key, and opens only as the row it was written as: v1.<base64url of iv, tag and text>.
  const keyFor = (r: Pick<AccountRow, "userId" | "provider" | "waiting">) => ({ about: Buffer.from(`${r.userId}|${r.provider}|${r.waiting ? "waiting" : "account"}`), key: Buffer.from(hkdfSync("sha256", o.key, "flisk-inference-v1", `account:${r.userId}:${r.provider}`, 32)) });
  const seal = (r: Pick<AccountRow, "userId" | "provider" | "waiting">, what: Login | Pending) => {
    const { about, key } = keyFor(r), iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key, iv).setAAD(about);
    const text = Buffer.concat([c.update(JSON.stringify(what), "utf8"), c.final()]);
    return `v1.${Buffer.concat([iv, c.getAuthTag(), text]).toString("base64url")}`;
  };
  const open = (r: AccountRow): string | null => {
    try {
      const { about, key } = keyFor(r), b = Buffer.from(r.sealed.replace(/^v1\./, ""), "base64url");
      const d = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12)).setAAD(about);
      d.setAuthTag(b.subarray(12, 28));
      return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
    } catch { return null; }
  };
  const read = <T>(row: AccountRow | undefined): T | null => {
    const text = row && open(row);
    return text ? (JSON.parse(text) as T) : null;
  };
  const put = (userId: string, provider: string, waiting: boolean, what: Login | Pending, was?: string) =>
    o.store.putAccount({ userId, provider, waiting, sealed: seal({ userId, provider, waiting }, what), rev: newRev(), updated: new Date().toISOString() }, was);

  // ---- OpenCode: OAuth's device flow, and tokens that end
  const opencode = async (path: string, fields: Record<string, unknown>) => {
    const res = await send(OPENCODE + path, { method: "POST", headers: { "content-type": "application/json", accept: "application/json", "user-agent": USER_AGENT }, body: JSON.stringify({ client_id: CLIENT_ID, ...fields }) });
    return { ok: res.ok, status: res.status, body: ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown> };
  };
  const loginOf = (t: Record<string, unknown>, refresh?: string): Login | null =>
    typeof t.access_token === "string" ? { token: t.access_token, refresh: typeof t.refresh_token === "string" ? t.refresh_token : refresh, expires: Date.now() + (Number(t.expires_in) || 3600) * 1000 } : null;
  const revoke = async (refresh: string | undefined) => {
    if (!refresh) return true;
    try {
      return (await send(`${OPENCODE}/auth/oauth/revoke`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": USER_AGENT }, body: new URLSearchParams({ token: refresh, token_type_hint: "refresh_token", client_id: CLIENT_ID }).toString() })).ok;
    } catch { return false; }
  };
  /** Saves a finished sign-in, and ends the one it replaces. */
  async function keep(userId: string, provider: string, login: Login) {
    const old = read<Login>(await rowOf(userId, provider, false));
    await put(userId, provider, false, { ...login, since: new Date().toISOString() });
    if (provider === "opencode-go") await revoke(old?.refresh);
  }

  // ---- MartLLM: a device flow of its own, and a key that does not end
  const martllm = async (path: "start" | "poll", fields: Record<string, unknown>) => {
    const res = await send(`${MARTLLM}/${path}`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json", "user-agent": USER_AGENT }, body: JSON.stringify(fields) });
    return { ok: res.ok, status: res.status, body: ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown> };
  };

  /** One question to the provider: has the person said yes? A login, "waiting" or "slower", or null: it will not happen. */
  async function approval(provider: string, device: string): Promise<Login | "waiting" | "slower" | null> {
    if (provider === "martllm") {
      const res = await martllm("poll", { device_code: device }).catch(() => null);
      if (!res || res.status >= 500 || res.body.status === "pending") return "waiting";
      if (res.status === 429) return "slower";
      // The key is shown once, so it is kept by the caller before anything else can fail.
      return res.body.status === "approved" && typeof res.body.api_key === "string" && res.body.api_key ? { token: res.body.api_key } : null;
    }
    const res = await opencode("/auth/device/token", { grant_type: DEVICE_GRANT, device_code: device }).catch(() => null);
    if (!res || res.status >= 500 || res.status === 429 || res.body.error === "authorization_pending") return "waiting";
    if (res.body.error === "slow_down") return "slower";
    return res.ok ? loginOf(res.body) : null;
  }

  /** Asks the provider if the person has said yes. Only one request asks at a time, and not more often than the provider wants. */
  async function look(row: AccountRow): Promise<"waiting" | "connected" | "no"> {
    const p = read<Pending>(row), now = Date.now();
    if (!p || now > p.until) { await o.store.deleteAccount(row.userId, row.provider, true, row.rev); return "no"; }
    if (now < p.next) return "waiting";
    const mine: AccountRow = { ...row, rev: newRev(), sealed: seal(row, { ...p, next: now + p.every }) };
    if (!(await o.store.putAccount(mine, row.rev))) return "waiting";
    const login = await approval(row.provider, p.device);
    if (login === "waiting") return "waiting";
    if (login === "slower") {
      await put(row.userId, row.provider, true, { ...p, every: p.every + 5000, next: now + p.every + 5000 }, mine.rev);
      return "waiting";
    }
    if (login) await keep(row.userId, row.provider, login);
    await o.store.deleteAccount(row.userId, row.provider, true, mine.rev);
    return login ? "connected" : "no";
  }

  /** What to send to the provider, renewed when it is about to end. null: not connected, or the provider ended it. */
  async function tokenOf(userId: string, provider: string): Promise<string | null> {
    for (let tries = 0; tries < 20; tries++) {
      const row = await rowOf(userId, provider, false);
      const login = read<Login>(row);
      if (!row || !login) return null;
      const now = Date.now(), left = login.expires === undefined ? Infinity : login.expires - now;
      if (left > EARLY_MS) return login.token;
      if (!login.refresh) return left > 0 ? login.token : null;
      // A refresh token works once, so one request renews. The others go on with the old token, or wait when it has ended.
      const busy = login.renewing !== undefined && now - login.renewing < RENEW_MS;
      const rev = newRev();
      if (busy || !(await o.store.putAccount({ ...row, rev, sealed: seal(row, { ...login, renewing: now }) }, row.rev))) {
        if (left > 0) return login.token;
        await wait(500);
        continue;
      }
      const res = await opencode("/auth/device/token", { grant_type: "refresh_token", refresh_token: login.refresh }).catch(() => null);
      const fresh = res?.ok ? loginOf(res.body, login.refresh) : null;
      if (fresh) {
        // false: the person disconnected or connected again meanwhile, and that wins.
        if (await put(userId, provider, false, { ...fresh, since: login.since }, rev)) return fresh.token;
        await revoke(fresh.refresh);
        continue;
      }
      if (res?.body.error === "invalid_grant") { await o.store.deleteAccount(userId, provider, false, rev); return null; }
      await put(userId, provider, false, login, rev);
      if (left > 0) return login.token;
      throw Object.assign(new Error("the sign-in was not renewed"), { code: "not_renewed" });
    }
    throw Object.assign(new Error("the sign-in was not renewed"), { code: "not_renewed" });
  }

  // ---- OpenRouter: OAuth with PKCE. The try travels in a signed cookie, bound to the person who started it.
  const COOKIE = "fi_connect";
  const cookie = (value: string, seconds: number) => `${COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/connect; Max-Age=${seconds}${secure ? "; Secure" : ""}`;
  const sign = (p: string) => createHmac("sha256", o.key).update(`connect:${p}`).digest("base64url");
  function attempt(req: Request): { state: string; verifier: string; user: string; until: number } | null {
    const [p, sig] = (new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(req.headers.get("cookie") ?? "")?.[1] ?? "").split(".");
    if (!p || !sig) return null;
    const want = Buffer.from(sign(p)), got = Buffer.from(sig);
    if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
    const a = JSON.parse(Buffer.from(p, "base64url").toString()) as { state: string; verifier: string; user: string; until: number };
    return a.until > Date.now() ? a : null;
  }
  const goTo = (location: string, setCookie?: string) => new Response(null, { status: 302, headers: { location, "cache-control": "no-store", ...(setCookie ? { "set-cookie": setCookie } : {}) } });

  /** Keeps a started device sign-in, to be asked about when the person's list is read. */
  async function keepWaiting(userId: string, provider: string, device: string, d: Record<string, unknown>) {
    const every = Math.max(1, Number(d.interval) || 5) * 1000, now = Date.now();
    await put(userId, provider, true, { device, until: now + Math.min(Number(d.expires_in) || 600, 3600) * 1000, every, next: now + every });
  }

  type Page = (title: string, text: string, status: number) => Response;
  /** /connect/<provider>, for a signed-in person: sends them to the provider. null: not one of ours. */
  async function connect(provider: string, userId: string, page: Page, login = ""): Promise<Response | null> {
    const p = known(provider);
    if (!p) return null;
    if (!p.signIn) return goTo(`${o.publicUrl}/model`);
    if (provider === "openrouter") {
      const state = randomBytes(16).toString("hex"), verifier = randomBytes(32).toString("base64url");
      const packed = Buffer.from(JSON.stringify({ state, verifier, user: userId, until: Date.now() + TRY_MS })).toString("base64url");
      const q = new URLSearchParams({ callback_url: `${o.publicUrl}/connect/openrouter/${state}`, code_challenge: sha256url(verifier), code_challenge_method: "S256", key_label: "Flisk" });
      return goTo(`https://openrouter.ai/auth?${q}`, cookie(`${packed}.${sign(packed)}`, TRY_MS / 1000));
    }
    if (provider === "martllm") {
      const res = await martllm("start", { client_name: login ? `Flisk Inference for @${login}` : "Flisk Inference", client_platform: "web" }).catch(() => null);
      const d = res?.ok ? res.body : {};
      const to = URL.parse(String(d.verification_url ?? ""));
      // The person is only ever sent to martllm.com.
      if (typeof d.device_code !== "string" || to?.origin !== MARTLLM_PAGE) return page("MartLLM did not answer", "The sign-in could not start. Nothing was saved. Try again in a minute.", 502);
      await keepWaiting(userId, provider, d.device_code, d);
      return goTo(to.href);
    }
    const res = await opencode("/auth/device/code", { supports_org_scope: true }).catch(() => null);
    const d = res?.ok ? res.body : {};
    const to = URL.parse(String(d.verification_uri_complete ?? d.verification_uri ?? ""), `${OPENCODE}/`);
    // The person is only ever sent to opencode.ai.
    if (typeof d.device_code !== "string" || to?.origin !== new URL(OPENCODE).origin) return page("OpenCode did not answer", "The sign-in could not start. Nothing was saved. Try again in a minute.", 502);
    await keepWaiting(userId, provider, d.device_code, d);
    return goTo(to.href);
  }

  /** Where OpenRouter sends the person back. */
  async function back(req: Request, state: string, userId: string | undefined, page: Page): Promise<Response> {
    const done = (title: string, text: string, status = 200) => { const r = page(title, text, status); r.headers.append("set-cookie", cookie("", 0)); return r; };
    const a = attempt(req), code = new URL(req.url).searchParams.get("code");
    if (!a || a.state !== state || !userId || a.user !== userId) return done("Not connected", "This sign-in ran out or was already used. Nothing was saved. Try again.", 400);
    if (!code) return done("Not connected", "OpenRouter did not give access. Nothing was saved.", 400);
    const res = await send("https://openrouter.ai/api/v1/auth/keys", { method: "POST", headers: { "content-type": "application/json", "user-agent": USER_AGENT }, body: JSON.stringify({ code, code_verifier: a.verifier, code_challenge_method: "S256" }) }).catch(() => null);
    const key = res?.ok ? ((await res.json().catch(() => null)) as { key?: unknown } | null)?.key : undefined;
    if (typeof key !== "string" || !key) return done("Not connected", `OpenRouter did not finish the sign-in${res ? ` (${res.status})` : ""}. Nothing was saved. Try again.`, 502);
    await keep(userId, "openrouter", { token: key });
    return done("OpenRouter is connected", "You can close this page and go back to the app. Your calls to OpenRouter now run on your own account there.");
  }

  /** Every provider an app can offer, and where this person stands with it. */
  async function list(userId: string) {
    const [rows, login] = await Promise.all([o.store.accounts(userId), o.store.loginOf(userId)]);
    // The browser may be signed in as somebody else: the page then asks for this person (portal.ts, `as`).
    const as = login ? `?as=${encodeURIComponent(login)}` : "";
    return Promise.all(Object.entries(ACCOUNT_PROVIDERS).map(async ([id, p]) => {
      const waiting = rows.find((r) => r.provider === id && r.waiting);
      const now = waiting ? await look(waiting) : "no";
      const saved = now === "connected" ? await rowOf(userId, id, false) : rows.find((r) => r.provider === id && !r.waiting);
      const connected = !!saved && read(saved) !== null;
      return { provider: id, name: p.label, sign_in: p.signIn, state: now === "waiting" ? "waiting" : connected ? "connected" : "none", connected, ...(connected ? { since: read<Login>(saved)?.since } : {}), connect: `${o.publicUrl}/connect/${id}${as}`, base_url: `${o.publicUrl}/providers/${id}/v1`, ...(p.note ? { note: p.note } : {}) };
    }));
  }

  /** `ended`: the provider does not know the login any more. false: we forgot it, and the person ends it at `manage`. */
  async function remove(userId: string, provider: string): Promise<{ ended: boolean; manage: string | null } | null> {
    const p = known(provider);
    if (!p) return null;
    const login = read<Login>(await rowOf(userId, provider, false));
    await o.store.deleteAccount(userId, provider, true);
    await o.store.deleteAccount(userId, provider, false);
    return { ended: !login || (provider === "opencode-go" && (await revoke(login.refresh))), manage: p.manage ?? null };
  }

  /** A key that the person pasted in the console. */
  const paste = (userId: string, provider: string, key: string) => keep(userId, provider, { token: key, pasted: true });
  const has = async (userId: string, provider: string) => !!(await rowOf(userId, provider, false));
  /** Forgets a pasted key, and leaves an account that was connected by signing in. */
  async function unpaste(userId: string, provider: string) {
    const row = await rowOf(userId, provider, false);
    if (row && read<Login>(row)?.pasted) await o.store.deleteAccount(userId, provider, false, row.rev);
  }

  const rate = new Map<string, number[]>();
  /** /providers/<provider>/v1/…: the provider's own API on the person's account. The body and the answer pass through as they are. */
  async function call(req: Request, provider: string, path: string, who: { keyId: string; userId: string }, ran: (r: Ran) => Promise<void>): Promise<Response> {
    const to = known(provider);
    if (!to) return said(404, "unknown_provider", "there is no such provider");
    const chat = req.method === "POST" && path === "chat/completions";
    if (!chat && !(req.method === "GET" && path === "models")) return said(404, "not_found", "only GET models and POST chat/completions are offered here");
    const now = Date.now(), recent = (rate.get(who.keyId) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= o.perMinute) return said(429, "rate_limited", `rate limit: ${o.perMinute} requests per minute`, IN_A_MINUTE);
    rate.set(who.keyId, [...recent, now]);
    const text = chat ? await req.text() : "";
    if (text.length > MAX_BODY) return said(413, "too_large", "the body is too large");
    const body = chat ? (JSON.parse(text) as Record<string, unknown> | null) : null;
    if (chat && (!body || typeof body.model !== "string" || !body.model)) return said(400, "invalid_request", "name a model");
    const { label, api } = to;
    const again = said(403, "not_connected", `Connect ${label} first: ${o.publicUrl}/connect/${provider}`);
    let token: string | null;
    try { token = await tokenOf(who.userId, provider); } catch { return said(503, "not_renewed", `${label} did not renew your sign-in. Try again in a minute.`); }
    if (!token) return again;
    const headers: Record<string, string> = { authorization: `Bearer ${token}`, accept: req.headers.get("accept") ?? "*/*", "user-agent": USER_AGENT };
    if (chat) headers["content-type"] = "application/json";
    // OpenCode keeps one conversation together by this id and refuses a request without it: https://opencode.ai/docs/go/.
    if (provider === "opencode-go") headers["x-opencode-session"] = /^[\w-]{8,100}$/.exec(req.headers.get("x-opencode-session") ?? "")?.[0] ?? crypto.randomUUID();
    else if (provider === "openrouter") Object.assign(headers, { "http-referer": o.publicUrl, "x-title": "Flisk" });
    // The last event of a stream says how many tokens it took only when it is asked to.
    const out = body?.stream === true && body.stream_options === undefined ? JSON.stringify({ ...body, stream_options: { include_usage: true } }) : text;
    const up = await send(`${api}/${path}`, { method: req.method, headers, body: chat ? out : undefined }, chat ? CALL_MS : 20_000).catch(() => null);
    if (!up || (up.status >= 300 && up.status < 400)) return said(502, "no_answer", `${label} did not answer`);
    // 401 would tell the app that the Flisk key is wrong.
    if (up.status === 401) return said(403, "not_connected", `${label} no longer accepts this account. Connect it again: ${o.publicUrl}/connect/${provider}`);
    const type = up.headers.get("content-type") ?? "application/json", retry = up.headers.get("retry-after") ?? (up.status === 429 ? IN_A_MINUTE["retry-after"] : null);
    const more: Record<string, string> = { "cache-control": "no-store", ...(retry ? { "retry-after": retry } : {}) };
    if (!up.ok) return new Response(up.body, { status: up.status, headers: { "content-type": type, ...more, [PROVIDER_HEADER]: provider } });
    if (!chat) return new Response(up.body, { status: up.status, headers: { "content-type": type, ...more } });
    const used = (usage: StreamUsage) => ran({ provider, model: String(body?.model), usage });
    if (up.body && type.includes("text/event-stream")) return new Response(meterStream(up.body, used), { headers: SSE_HEADERS });
    const answer = await up.text();
    let usage: StreamUsage = {};
    try { usage = (JSON.parse(answer) as { usage?: StreamUsage }).usage ?? {}; } catch { /* count the request only */ }
    await used(usage);
    return new Response(answer, { status: up.status, headers: { "content-type": type, ...more } });
  }

  return { connect, back, list, remove, call, has, paste, unpaste, tokenOf };
}
