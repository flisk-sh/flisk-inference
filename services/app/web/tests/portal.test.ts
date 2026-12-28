import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileStore } from "../src/file-store";
import { createPortal, type GithubUser } from "../src/portal";

const BASE = "http://portal.test";
const ME: GithubUser = { id: 4242, login: "octocat", name: "Octo Cat", avatar_url: "https://example.com/a.png" };
let dir: string;
let upstreamCalls: Array<{ url: string; body: string | undefined }>;

function make(extra: Partial<Parameters<typeof createPortal>[0]> = {}) {
  upstreamCalls = [];
  return createPortal({
    publicUrl: BASE,
    upstreamUrl: "http://upstream.test",
    store: fileStore(dir),
    indexHtml: () => readFileSync(join(import.meta.dir, "..", "public", "index.html"), "utf-8"),
    devLogin: async () => ME,
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
      upstreamCalls.push({ url: String(input), body: init?.body as string | undefined });
      return new Response(JSON.stringify({ ok: true, usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch,
    ...extra,
  });
}
const req = (path: string, init: RequestInit & { cookie?: string } = {}) =>
  new Request(BASE + path, { ...init, headers: { ...(init.cookie ? { cookie: init.cookie } : {}), ...(init.headers as Record<string, string> | undefined) } });

it("revalidates the public home page without caching session API responses", async () => {
  let html = "<h1>Inference</h1>";
  const portal = make({ indexHtml: () => html });
  const first = await portal.fetch(req("/"));
  const tag = first.headers.get("etag");
  expect(first.headers.get("cache-control")).toBe("public, max-age=300");
  expect(tag).toMatch(/^W\/"[a-f0-9]{64}"$/);
  const repeat = await portal.fetch(req("/", { headers: { "if-none-match": `"other", ${tag}` } }));
  expect(repeat.status).toBe(304);
  expect(await repeat.text()).toBe("");
  const head = await portal.fetch(req("/", { method: "HEAD" }));
  expect(head.headers.get("etag")).toBe(tag);
  expect(await head.text()).toBe("");
  html = "<h1>New Inference</h1>";
  const changed = await portal.fetch(req("/", { headers: { "if-none-match": tag! } }));
  expect(changed.status).toBe(200);
  expect(changed.headers.get("etag")).not.toBe(tag);
  expect(await changed.text()).toBe(html);
  const api = await portal.fetch(req("/api/me"));
  expect(api.headers.get("cache-control")).toBe("no-store");
});
async function login(portal: ReturnType<typeof make>) {
  const res = await portal.fetch(req("/auth/dev"));
  expect(res.status).toBe(302);
  return (res.headers.get("set-cookie") ?? "").split(";")[0];
}
async function newKey(portal: ReturnType<typeof make>, cookie: string, name = "test") {
  const res = await portal.fetch(req("/api/keys", { method: "POST", cookie, headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) }));
  expect(res.status).toBe(201);
  return (await res.json()) as { id: string; key: string };
}
// Start the GitHub flow the way a browser does: the state is in the redirect, and the signed cookie comes back on the callback.
async function startOauth(portal: ReturnType<typeof make>) {
  const res = await portal.fetch(req("/auth/github"));
  const state = new URL(res.headers.get("location") ?? "").searchParams.get("state") ?? "";
  const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
  return { state, cookie };
}
const chat = (key: string, body: unknown = { model: "m", messages: [] }) =>
  req("/v1/chat/completions", { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(body) });

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "portal-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("visit counting", () => {
  it("serves the console with the Flisk Analytics script once, before the bar, and sends no policy that would block its beacon", async () => {
    const res = await make().fetch(req("/"));
    expect(res.status).toBe(200);
    const html = await res.text();
    const tag = '<script defer data-domain="inference.flisk.si" src="https://flisk.sh/a.js"></script>';
    expect(html.split(tag)).toHaveLength(2);
    expect(html.indexOf(tag)).toBeLessThan(html.indexOf("https://flisk.si/assets/bar.js"));
    // a policy, if one is ever added, has to let the script load and the beacon leave
    const csp = res.headers.get("content-security-policy");
    if (csp) {
      expect(csp).toMatch(/script-src [^;]*https:\/\/flisk\.sh/);
      expect(csp).toMatch(/connect-src [^;]*https:\/\/analytics\.flisk\.si/);
    }
  });
});

describe("sign-in", () => {
  it("refuses the console API without a session, but answers who-am-I with null so browsers log no error", async () => {
    const p = make();
    const me = await p.fetch(req("/api/me"));
    expect(me.status).toBe(200);
    expect(await me.json()).toBeNull();
    expect((await p.fetch(req("/api/keys"))).status).toBe(401);
    expect((await p.fetch(req("/api/usage"))).status).toBe(401);
  });
  it("signs in through the local gh login and returns the GitHub profile", async () => {
    const p = make();
    const me = (await (await p.fetch(req("/api/me", { cookie: await login(p) }))).json()) as { login: string };
    expect(me.login).toBe("octocat");
  });
  it("has no dev login unless one is passed", async () => {
    expect((await make({ devLogin: undefined }).fetch(req("/auth/dev"))).status).toBe(403);
  });
  it("rejects a forged or tampered session cookie", async () => {
    const p = make();
    const cookie = await login(p);
    for (const bad of [`${cookie}x`, "flisk_inference=e30.abc"]) {
      expect(await (await p.fetch(req("/api/me", { cookie: bad }))).json()).toBeNull();
      expect((await p.fetch(req("/api/keys", { cookie: bad }))).status).toBe(401);
    }
  });
  it("starts the GitHub flow only when OAuth is configured, and rejects an unknown state", async () => {
    expect((await make().fetch(req("/auth/github"))).status).toBe(501);
    const p = make({ github: { clientId: "id", clientSecret: "secret" } });
    const start = await p.fetch(req("/auth/github"));
    expect(start.headers.get("location")).toContain("https://github.com/login/oauth/authorize?client_id=id");
    expect((await p.fetch(req("/auth/callback?state=nope&code=x"))).status).toBe(400);
  });
  describe("the sign-in state is a signed cookie, not memory", () => {
    const gh = { clientId: "id", clientSecret: "secret" };
    const githubFetch = (async (input: RequestInfo | URL) =>
      new Response(JSON.stringify(String(input).includes("access_token") ? { access_token: "tok" } : ME))) as typeof fetch;
    it("signs in when the callback reaches a different portal instance than the start", async () => {
      const first = make({ github: gh, fetchImpl: githubFetch }); // same data folder, so the same signing secret
      const second = make({ github: gh, fetchImpl: githubFetch });
      const { state, cookie } = await startOauth(first);
      const done = await second.fetch(req(`/auth/callback?state=${state}&code=abc`, { cookie }));
      expect(done.status).toBe(302);
      expect(done.headers.get("set-cookie")).toContain("flisk_inference=");
    });
    it("refuses a callback whose cookie is missing, forged, for another state, or expired", async () => {
      const p = make({ github: gh, fetchImpl: githubFetch });
      const { state, cookie } = await startOauth(p);
      const other = await startOauth(p);
      const url = `/auth/callback?state=${state}&code=abc`;
      expect((await p.fetch(req(url))).status).toBe(400);
      expect((await p.fetch(req(url, { cookie: `${cookie}x` }))).status).toBe(400); // signature broken
      expect((await p.fetch(req(url, { cookie: other.cookie }))).status).toBe(400); // a valid cookie, but for a different state
      expect((await p.fetch(req(url, { cookie: "fi_oauth=e30.e30" }))).status).toBe(400);
      const now = Date.now;
      Date.now = () => now() + 11 * 60_000;
      try { expect((await p.fetch(req(url, { cookie }))).status).toBe(400); } finally { Date.now = now; }
      expect((await p.fetch(req(url, { cookie }))).status).toBe(302); // and the real one still works
    });
    it("sets the state cookie HttpOnly, Lax, scoped to /auth and short-lived", async () => {
      const res = await make({ github: gh }).fetch(req("/auth/github"));
      const c = res.headers.get("set-cookie") ?? "";
      expect(c).toMatch(/^fi_oauth=/);
      expect(c).toContain("HttpOnly");
      expect(c).toContain("SameSite=Lax");
      expect(c).toContain("Path=/auth");
      expect(c).toContain("Max-Age=600");
    });
  });
  it("refuses a GitHub login that is not on the allowlist", async () => {
    const p = make({
      github: { clientId: "id", clientSecret: "secret" },
      allowedLogins: ["someone-else"],
      fetchImpl: (async (input: RequestInfo | URL) =>
        new Response(JSON.stringify(String(input).includes("access_token") ? { access_token: "tok" } : ME))) as typeof fetch,
    });
    const { state, cookie } = await startOauth(p);
    const res = await p.fetch(req(`/auth/callback?state=${state}&code=abc`, { cookie }));
    expect(res.status).toBe(403);
    expect(res.headers.get("set-cookie")).toBeNull();
  });
  it("completes the OAuth callback with a valid state", async () => {
    const calls: string[] = [];
    const p = make({
      github: { clientId: "id", clientSecret: "secret" },
      fetchImpl: (async (input: RequestInfo | URL) => {
        calls.push(String(input));
        return new Response(JSON.stringify(String(input).includes("access_token") ? { access_token: "tok" } : ME));
      }) as typeof fetch,
    });
    const { state, cookie } = await startOauth(p);
    const done = await p.fetch(req(`/auth/callback?state=${state}&code=abc`, { cookie }));
    expect(done.status).toBe(302);
    expect(done.headers.get("set-cookie")).toContain("flisk_inference=");
    expect(done.headers.get("set-cookie")).toContain("fi_oauth=; Max-Age=0"); // the state cookie is cleared
    expect(calls).toEqual(["https://github.com/login/oauth/access_token", "https://api.github.com/user"]);
    expect((await p.fetch(req(`/auth/callback?state=${state}&code=abc`))).status).toBe(400); // no state cookie: not the browser that started it
  });
});

describe("API keys", () => {
  it("shows the key once and stores only its hash", async () => {
    const p = make();
    const cookie = await login(p);
    const { key } = await newKey(p, cookie);
    expect(key.startsWith("fi-")).toBe(true);
    const list = (await (await p.fetch(req("/api/keys", { cookie }))).json()) as Array<Record<string, string>>;
    expect(list).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain(key);
    expect(readFileSync(join(dir, "db.json"), "utf-8")).not.toContain(key);
  });
  it("revokes a key and then refuses it", async () => {
    const p = make();
    const cookie = await login(p);
    const { id, key } = await newKey(p, cookie);
    expect((await p.fetch(chat(key))).status).toBe(200);
    expect((await p.fetch(req(`/api/keys/${id}`, { method: "DELETE", cookie }))).status).toBe(200);
    expect((await p.fetch(chat(key))).status).toBe(401);
  });
  it("limits active keys per user", async () => {
    const p = make({ maxActiveKeys: 2 });
    const cookie = await login(p);
    await newKey(p, cookie, "a");
    await newKey(p, cookie, "b");
    const res = await p.fetch(req("/api/keys", { method: "POST", cookie, body: "{}" }));
    expect(res.status).toBe(400);
  });
  it("refuses a cross-origin state change", async () => {
    const p = make();
    const cookie = await login(p);
    const { id } = await newKey(p, cookie);
    const res = await p.fetch(req(`/api/keys/${id}`, { method: "DELETE", cookie, headers: { origin: "http://evil.example" } }));
    expect(res.status).toBe(403);
  });
  it("does not let one user revoke another user's key", async () => {
    const a = make();
    const cookieA = await login(a);
    const { id } = await newKey(a, cookieA);
    const b = make({ devLogin: async () => ({ id: 1, login: "mallory" }) });
    const cookieB = await login(b);
    expect((await b.fetch(req(`/api/keys/${id}`, { method: "DELETE", cookie: cookieB }))).status).toBe(404);
  });
});

describe("/v1 proxy", () => {
  it("needs a valid key", async () => {
    const p = make();
    expect((await p.fetch(req("/v1/models"))).status).toBe(401);
    expect((await p.fetch(chat("fi-nope"))).status).toBe(401);
  });
  it("forwards to the upstream and meters tokens per key", async () => {
    const p = make();
    const cookie = await login(p);
    const { key } = await newKey(p, cookie);
    await p.fetch(chat(key));
    await p.fetch(chat(key));
    expect(upstreamCalls[0].url).toBe("http://upstream.test/v1/chat/completions");
    const usage = (await (await p.fetch(req("/api/usage", { cookie }))).json()) as { totals: { requests: number; input: number; output: number } };
    expect(usage.totals).toEqual({ requests: 2, input: 20, output: 10 });
  });
  it("applies the model allowlist", async () => {
    const p = make({ allowedModels: ["flisk-wolf"] });
    const { key } = await newKey(p, await login(p));
    expect((await p.fetch(chat(key, { model: "other" }))).status).toBe(400);
    expect((await p.fetch(chat(key, { model: "flisk-wolf" }))).status).toBe(200);
  });
  it("passes a streamed answer through and meters it when the stream ends", async () => {
    const e = new TextEncoder();
    const events = [`data: ${JSON.stringify({ choices: [{ delta: { content: "Hi" } }] })}\n\n`, `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 6, completion_tokens: 2 } })}\n\n`, "data: [DONE]\n\n"];
    const p = make({ upstream: async () => new Response(new ReadableStream({ start(c) { for (const x of events) c.enqueue(e.encode(x)); c.close(); } }), { headers: { "content-type": "text/event-stream" } }) });
    const cookie = await login(p);
    const { key } = await newKey(p, cookie);
    const res = await p.fetch(chat(key, { model: "m", messages: [], stream: true }));
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(await res.text()).toContain('"content":"Hi"');
    const usage = (await (await p.fetch(req("/api/usage", { cookie }))).json()) as { totals: { requests: number; input: number; output: number } };
    expect(usage.totals).toEqual({ requests: 1, input: 6, output: 2 });
  });
  it("sends a whole answer as events when the upstream cannot stream", async () => {
    const p = make();
    const { key } = await newKey(p, await login(p));
    const res = await p.fetch(chat(key, { model: "m", messages: [], stream: true }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect((await res.text()).trim().endsWith("data: [DONE]")).toBe(true);
  });
  it("rate limits per key", async () => {
    const p = make({ ratePerMinute: 2 });
    const { key } = await newKey(p, await login(p));
    expect((await p.fetch(chat(key))).status).toBe(200);
    expect((await p.fetch(chat(key))).status).toBe(200);
    expect((await p.fetch(chat(key))).status).toBe(429);
  });
  it("refuses an oversized body", async () => {
    const p = make({ maxBody: 100 });
    const { key } = await newKey(p, await login(p));
    expect((await p.fetch(chat(key, { model: "m", pad: "x".repeat(500) }))).status).toBe(413);
  });
  // Chat's instructions for an interface with a connector are about 80,000 characters. Each was refused before (docs/adr/0008).
  it("answers chat's longest question, and refuses one over 128 KB", async () => {
    const p = make();
    const { key } = await newKey(p, await login(p));
    expect((await p.fetch(chat(key, { model: "m", messages: [{ role: "system", content: "x".repeat(80_000) }] }))).status).toBe(200);
    expect((await p.fetch(chat(key, { model: "m", messages: [{ role: "system", content: "x".repeat(129 * 1024) }] }))).status).toBe(413);
  });
  it("does not meter a failed upstream call", async () => {
    const p = make({ fetchImpl: (async () => new Response('{"error":"down"}', { status: 502 })) as unknown as typeof fetch });
    const cookie = await login(p);
    const { key } = await newKey(p, cookie);
    expect((await p.fetch(chat(key))).status).toBe(502);
    const usage = (await (await p.fetch(req("/api/usage", { cookie }))).json()) as { totals: { requests: number } };
    expect(usage.totals.requests).toBe(0);
  });
});

describe("bootstrap key", () => {
  it("accepts a fixed key with no sign-in and stores only its hash", async () => {
    const p = make({ devLogin: undefined, bootstrapKey: "fi-preview-secret-1234" });
    expect((await p.fetch(chat("fi-preview-secret-1234"))).status).toBe(200);
    expect((await p.fetch(chat("fi-other"))).status).toBe(401);
    expect(readFileSync(join(dir, "db.json"), "utf-8")).not.toContain("fi-preview-secret-1234");
  });
  it("does not add the key twice across restarts", async () => {
    await make({ bootstrapKey: "fi-once" }).fetch(req("/health"));
    await make({ bootstrapKey: "fi-once" }).fetch(req("/health"));
    const db = JSON.parse(readFileSync(join(dir, "db.json"), "utf-8")) as { keys: unknown[] };
    expect(db.keys).toHaveLength(1);
  });
});

describe("pages for people", () => {
  it("serves robots.txt that names the sitemap, and a sitemap with the home page", async () => {
    const p = make();
    const robots = await p.fetch(req("/robots.txt"));
    expect(robots.status).toBe(200);
    expect(await robots.text()).toContain(`Sitemap: ${BASE}/sitemap.xml`);
    const sitemap = await p.fetch(req("/sitemap.xml"));
    expect(sitemap.headers.get("content-type")).toContain("application/xml");
    expect(await sitemap.text()).toContain(`<loc>${BASE}/</loc>`);
  });
  it("publishes a security.txt with a contact and a future expiry", async () => {
    const p = make();
    const res = await p.fetch(req("/.well-known/security.txt"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/plain");
    const text = await res.text();
    expect(text).toContain("Contact: https://github.com/flisk-sh/flisk-inference/security/advisories/new");
    expect(text).toContain(`Canonical: ${BASE}/.well-known/security.txt`);
    const expires = text.match(/^Expires: (\S+)$/m)?.[1];
    expect(expires).toBeTruthy();
    // Only that it has not lapsed: a fixed look-ahead window would fail on its own as the date approaches.
    expect(Date.parse(expires!)).toBeGreaterThan(Date.now());
  });
  it("shows a 404 page to a browser and JSON to a program", async () => {
    const p = make();
    const page = await p.fetch(req("/nope", { headers: { accept: "text/html,application/xhtml+xml" } }));
    expect(page.status).toBe(404);
    expect(page.headers.get("content-type")).toContain("text/html");
    expect(await page.text()).toContain("Page not found");
    const api = await p.fetch(req("/nope"));
    expect(api.status).toBe(404);
    expect(await api.json()).toEqual({ error: "not found" });
  });
  it("escapes the address it echoes on the 404 page", async () => {
    const page = await make().fetch(req("/%3Cscript%3E", { headers: { accept: "text/html" } }));
    expect(await page.text()).not.toContain("<script>");
  });
  it("turns an expired or replayed sign-in into a page with a way to try again", async () => {
    const p = make({ github: { clientId: "id", clientSecret: "s" } });
    const res = await p.fetch(req("/auth/callback?state=x&code=y"));
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain("Sign-in did not finish");
    expect(html).toContain('href="/auth/github"');
  });
  it("serves the share preview image", async () => {
    const p = make({ asset: (path) => new Response(path) });
    expect(await (await p.fetch(req("/og.png"))).text()).toBe("/og.png");
  });
});

describe("free tier limits", () => {
  it("stops model calls at the shared daily limit across all keys", async () => {
    const p = make({ dailyLimit: 2 });
    const cookie = await login(p);
    const a = await newKey(p, cookie, "a"), b = await newKey(p, cookie, "b");
    expect((await p.fetch(chat(a.key))).status).toBe(200);
    expect((await p.fetch(chat(b.key))).status).toBe(200);
    const over = await p.fetch(chat(a.key));
    expect(over.status).toBe(429);
    expect(Number(over.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(((await over.json()) as { error: { message: string } }).error.message).toContain("daily limit");
    expect(upstreamCalls).toHaveLength(2);
  });
  it("calls the limit the free tier's, not a beta's", async () => {
    const p = make({ dailyLimit: 1 });
    const { key } = await newKey(p, await login(p));
    expect((await p.fetch(chat(key))).status).toBe(200);
    const over = await p.fetch(chat(key));
    expect(over.status).toBe(429);
    const message = ((await over.json()) as { error: { message: string } }).error.message;
    expect(message).toContain("the free tier's shared daily limit");
    expect(message.toLowerCase()).not.toContain("beta");
  });
  it("runs on the overflow upstream past the daily limit or the neuron budget, up to its own cap", async () => {
    const spilled: string[] = [];
    const overflow = { dailyLimit: 2, upstream: async () => { spilled.push("x"); return Response.json({ choices: [], usage: { prompt_tokens: 1, completion_tokens: 1 } }); } };
    const p = make({ dailyLimit: 1, overflow });
    const { key } = await newKey(p, await login(p));
    expect((await p.fetch(chat(key))).status).toBe(200); // free allowance
    expect((await p.fetch(chat(key))).status).toBe(200); // overflow 1
    expect((await p.fetch(chat(key))).status).toBe(200); // overflow 2
    expect((await p.fetch(chat(key))).status).toBe(429); // overflow cap reached
    expect(spilled).toHaveLength(2);
    expect(upstreamCalls).toHaveLength(1);
    spilled.length = 0;
    const b = make({ dailyNeurons: { budget: 1, perInputToken: 2, perOutputToken: 4 }, overflow: { ...overflow, dailyLimit: 10 } }); // the store is shared, so earlier calls count
    const k = await newKey(b, await login(b));
    expect((await b.fetch(chat(k.key))).status).toBe(200);
    expect(spilled).toHaveLength(1);
  });
  it("runs on the overflow upstream when the account's allowance is used up before the portal's own budget", async () => {
    const overflow = { dailyLimit: 5, upstream: async () => Response.json({ choices: [{ message: { content: "from the backup" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }) };
    const upstream = async () => Response.json({ error: { message: "used up" } }, { status: 429 });
    const p = make({ upstream, overflow, dailyLimit: 1000 });
    const res = await p.fetch(chat((await newKey(p, await login(p))).key));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("from the backup");
    const none = make({ upstream, dailyLimit: 1000 });
    const refused = await none.fetch(chat((await newKey(none, await login(none))).key));
    // The model's service said no and not how long to wait: a minute.
    expect([refused.status, refused.headers.get("retry-after")]).toEqual([429, "60"]);
  });
  it("adds the sponsor link to both daily-limit errors, and to the config, only when one is set", async () => {
    const p = make({ dailyLimit: 1, sponsorUrl: "https://example.test/sponsor" });
    const { key } = await newKey(p, await login(p));
    expect((await p.fetch(chat(key))).status).toBe(200);
    const over = await p.fetch(chat(key));
    expect(((await over.json()) as { error: { message: string } }).error.message).toContain("Sponsors pay for these free calls: https://example.test/sponsor");
    expect(((await (await p.fetch(new Request("http://x/api/config"))).json()) as { sponsorUrl: string }).sponsorUrl).toBe("https://example.test/sponsor");
    const budget = make({ dailyNeurons: { budget: 1, perInputToken: 2, perOutputToken: 4 }, sponsorUrl: "https://example.test/sponsor" });
    const b = await newKey(budget, await login(budget));
    expect(((await (await budget.fetch(chat(b.key))).json()) as { error: { message: string } }).error.message).toContain("https://example.test/sponsor");
    const plain = make({ dailyLimit: 1 });
    const k = await newKey(plain, await login(plain));
    await plain.fetch(chat(k.key));
    expect(((await (await plain.fetch(chat(k.key))).json()) as { error: { message: string } }).error.message).not.toContain("Sponsors");
    expect(((await (await plain.fetch(new Request("http://x/api/config"))).json()) as { sponsorUrl: null }).sponsorUrl).toBeNull();
  });
  it("stops model calls at the shared daily neuron budget, priced from the upstream's token counts", async () => {
    // Each fake call reports 10 tokens in and 5 out: 10*2 + 5*4 = 40 neurons; the third would pass 90 (80 + its worst case of 18).
    const p = make({ dailyNeurons: { budget: 90, perInputToken: 2, perOutputToken: 4 }, maxOutputTokens: 1 });
    const cookie = await login(p);
    const { key } = await newKey(p, cookie);
    expect((await p.fetch(chat(key))).status).toBe(200);
    expect((await p.fetch(chat(key))).status).toBe(200);
    const over = await p.fetch(chat(key));
    expect(over.status).toBe(429);
    expect(((await over.json()) as { error: { message: string } }).error.message).toContain("daily model budget");
    expect(upstreamCalls).toHaveLength(2);
    const u = (await (await p.fetch(req("/api/usage", { cookie }))).json()) as { today: { neurons: number; neuronBudget: number } };
    expect(u.today).toMatchObject({ neurons: 80, neuronBudget: 90 });
  });
  it("refuses a prompt that alone could cross the neuron budget, before calling the model", async () => {
    const p = make({ dailyNeurons: { budget: 1000, perInputToken: 1, perOutputToken: 0 } });
    const cookie = await login(p);
    const { key } = await newKey(p, cookie);
    const long = { model: "m", messages: [{ role: "user", content: "x".repeat(8000) }] };
    expect((await p.fetch(chat(key, long))).status).toBe(429);
    expect(upstreamCalls).toHaveLength(0);
    expect((await p.fetch(chat(key))).status).toBe(200);
  });
  it("prices a model listed in dailyNeurons.models at its own rates and output cap", async () => {
    // "cheap" costs a tenth: each fake call (10 in, 5 out) is 10*0.2 + 5*0.4 = 4 neurons instead of 40.
    const p = make({ dailyNeurons: { budget: 70, perInputToken: 2, perOutputToken: 4, models: { cheap: { perInputToken: 0.2, perOutputToken: 0.4, maxOutputTokens: 2 } } }, maxOutputTokens: 1 });
    const cookie = await login(p);
    const { key } = await newKey(p, cookie);
    const cheap = { model: "cheap", messages: [] };
    for (let i = 0; i < 5; i++) expect((await p.fetch(chat(key, cheap))).status).toBe(200);
    const u = (await (await p.fetch(req("/api/usage", { cookie }))).json()) as { today: { neurons: number } };
    expect(u.today.neurons).toBeCloseTo(20);
    // The dear model still costs 40 a call: one fits (20 + 40), the next (worst case 18) would pass 70; a cheap one still fits.
    expect((await p.fetch(chat(key))).status).toBe(200);
    expect((await p.fetch(chat(key))).status).toBe(429);
    expect((await p.fetch(chat(key, cheap))).status).toBe(200);
  });
  it("reports today's shared use against the daily limit in /api/usage", async () => {
    const p = make({ dailyLimit: 5 });
    const cookie = await login(p);
    const { key } = await newKey(p, cookie);
    await p.fetch(chat(key));
    await p.fetch(chat(key));
    const u = (await (await p.fetch(req("/api/usage", { cookie }))).json()) as { today: { used: number; limit: number } };
    expect(u.today).toMatchObject({ used: 2, limit: 5 });
  });
  it("lists every free limit in /api/config so the console can show them", async () => {
    const cfg = (await (await make({ dailyLimit: 100 }).fetch(req("/api/config"))).json()) as { limits: Record<string, number> };
    expect(cfg.limits).toEqual({ perMinute: 30, perDay: 100, maxKeys: 10, maxOutputTokens: 1024, maxBodyKb: 128 });
  });
  it("says beta and the daily limit in /api/config", async () => {
    const cfg = (await (await make({ beta: true, dailyLimit: 300 }).fetch(req("/api/config"))).json()) as { beta: boolean; dailyLimit: number };
    expect(cfg).toMatchObject({ beta: true, dailyLimit: 300 });
  });
  it("calls a custom upstream function instead of HTTP when one is given", async () => {
    const seen: string[] = [];
    const p = make({ upstream: async (path) => { seen.push(path); return Response.json({ ok: true }); } });
    const { key } = await newKey(p, await login(p));
    expect((await p.fetch(chat(key))).status).toBe(200);
    expect(seen).toEqual(["/v1/chat/completions"]);
    expect(upstreamCalls).toHaveLength(0);
  });
});

describe("status, models and daily usage", () => {
  it("answers /api/status without a key, from the upstream's own health", async () => {
    const up = make({ allowedModels: ["flisk-wolf"] });
    const ok = (await (await up.fetch(req("/api/status"))).json()) as { ok: boolean; models: string[] };
    expect(ok).toMatchObject({ ok: true, models: ["flisk-wolf"] });
    const down = make({ fetchImpl: (async () => { throw new Error("refused"); }) as unknown as typeof fetch });
    expect(((await (await down.fetch(req("/api/status"))).json()) as { ok: boolean }).ok).toBe(false);
  });
  it("uses a probe instead of /v1/models when the upstream cannot answer health on its own", async () => {
    let calls = 0;
    const p = make({ probe: async () => { calls++; return false; } });
    const res = await p.fetch(req("/api/status"));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { ok: boolean }).ok).toBe(false);
    expect(calls).toBe(1);
    expect(upstreamCalls).toHaveLength(0);
  });
  it("shares one probe between concurrent status requests instead of probing per request", async () => {
    let calls = 0;
    const p = make({ probe: async () => { calls++; await new Promise((resolve) => setTimeout(resolve, 10)); return true; } });
    const [a, b] = await Promise.all([p.fetch(req("/api/status")), p.fetch(req("/api/status"))]);
    expect(calls).toBe(1);
    expect(((await a.json()) as { ok: boolean }).ok).toBe(true);
    expect(((await b.json()) as { ok: boolean }).ok).toBe(true);
  });
  it("says not ok rather than 500 when the probe itself throws", async () => {
    const p = make({ probe: async () => { throw new Error("binding unavailable"); } });
    const res = await p.fetch(req("/api/status"));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { ok: boolean }).ok).toBe(false);
  });
  it("lists only the models it serves, not everything the upstream has", async () => {
    const p = make({ allowedModels: ["flisk-wolf"] });
    const { key } = await newKey(p, await login(p));
    const res = (await (await p.fetch(req("/v1/models", { headers: { authorization: `Bearer ${key}` } }))).json()) as { data: Array<{ id: string }> };
    expect(res.data.map((m) => m.id)).toEqual(["flisk-wolf"]);
    expect(upstreamCalls).toHaveLength(0);
  });
  it("returns 30 zero-filled days of usage and counts today", async () => {
    const p = make();
    const cookie = await login(p);
    const { key } = await newKey(p, cookie);
    await p.fetch(chat(key));
    const u = (await (await p.fetch(req("/api/usage", { cookie }))).json()) as { daily: Array<{ date: string; requests: number; input: number }> };
    expect(u.daily).toHaveLength(30);
    expect(u.daily[29]).toMatchObject({ requests: 1, input: 10 });
    expect(u.daily.slice(0, 29).every((d) => d.requests === 0)).toBe(true);
  });
  it("shows a readable page, not JSON, to a login that is not allowed", async () => {
    const p = make({
      github: { clientId: "id", clientSecret: "secret" },
      allowedLogins: ["someone-else"],
      fetchImpl: (async (input: RequestInfo | URL) => new Response(JSON.stringify(String(input).includes("access_token") ? { access_token: "t" } : ME))) as typeof fetch,
    });
    const { state, cookie } = await startOauth(p);
    const res = await p.fetch(req(`/auth/callback?state=${state}&code=x`, { cookie }));
    expect(res.status).toBe(403);
    expect(res.headers.get("content-type")).toContain("text/html");
    const page = await res.text();
    expect(page).toContain("Private preview");
    expect(page).toContain('<link rel="icon" href="/icon.svg" type="image/svg+xml">');
  });
});

describe("pages", () => {
  it("serves the console and /health", async () => {
    const p = make();
    expect((await p.fetch(req("/health"))).status).toBe(200);
    const home = await p.fetch(req("/"));
    expect(home.headers.get("content-type")).toContain("text/html");
    expect(await home.text()).toContain("Sign in with GitHub");
  });
});

describe("site icons", () => {
  it("caches successful icon GET and HEAD responses without changing their content", async () => {
    const headers = { "content-type": "image/vnd.microsoft.icon", "cache-control": "public, max-age=0, must-revalidate", etag: '"mark-v1"' };
    const portal = make({ asset: () => new Response("icon bytes", { headers }) });
    for (const path of ["/favicon.ico", "/icon.svg", "/apple-touch-icon.png", "/og.png"]) {
      for (const method of ["GET", "HEAD"]) {
        const res = await portal.fetch(req(path, { method }));
        expect(res.status).toBe(200);
        expect(res.headers.get("cache-control")).toBe("public, max-age=86400");
        expect(res.headers.get("content-type")).toBe(headers["content-type"]);
        expect(res.headers.get("etag")).toBe(headers.etag);
        expect(await res.text()).toBe(method === "GET" ? "icon bytes" : "");
      }
    }
  });

  it("does not add a cache lifetime to missing icon responses", async () => {
    const portal = make({ asset: () => new Response("not found", { status: 404 }) });
    const res = await portal.fetch(req("/favicon.ico"));
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBeNull();
  });

  it("serves the icons from public/ and links them in <head>", async () => {
    const pub = join(import.meta.dir, "..", "public");
    const portal = make({ asset: (path) => new Response(Bun.file(join(pub, path))) });
    for (const path of ["/icon.svg", "/favicon.ico", "/apple-touch-icon.png", "/og.png"]) {
      const res = await portal.fetch(req(path));
      expect(res.status).toBe(200);
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array(readFileSync(join(pub, path))));
    }
    expect(readFileSync(join(pub, "icon.svg"), "utf-8")).toContain('aria-label="Flisk Inference"');
    const html = await (await portal.fetch(req("/"))).text();
    expect(html).toContain('<link rel="icon" href="/favicon.ico" sizes="32x32">');
    expect(html).toContain('<link rel="icon" href="/icon.svg" type="image/svg+xml">');
    expect(html).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png">');
    // The org bar card already shows the logo, so the site's own header (home page and signed-in sidebar) carries the wordmark only.
    expect(readFileSync(join(pub, "home.html"), "utf-8")).toContain('<a class="brand" href="/"><span>Inference</span></a>');
    expect(html).not.toContain('<img src=\\"/icon.svg\\"');
    expect(html).toContain('html:"<span>Inference</span>"');
    expect(html).toContain('html:"<span>Inference</span>"');
    expect(html).toContain('<meta property="og:image" content="https://inference.flisk.si/og.png">');
    expect(html).not.toContain("SVG.logo");
  });
  it("names the product first in the homepage title and share tags", async () => {
    const html = await (await make().fetch(req("/"))).text();
    const title = "Flisk Inference: a free AI model API, no card";
    expect(html).toContain(`<title>${title}</title>`);
    expect(html).toContain(`<meta property="og:title" content="${title}">`);
    expect(html).toContain(`<meta name="twitter:title" content="${title}">`);
    expect(html).toContain('<meta property="og:site_name" content="Flisk Inference">');
    expect(html).toContain('<link rel="canonical" href="https://inference.flisk.si/">');
    expect(html).toContain('<meta name="theme-color" content="#0b0b0d" media="(prefers-color-scheme: dark)">');
  });
  it("serves the share card as a 1200x630 PNG, on GET and HEAD, at the absolute og:image and twitter:image URL", async () => {
    const pub = join(import.meta.dir, "..", "public");
    const portal = make({ asset: (path) => new Response(Bun.file(join(pub, path))) });
    const png = new Uint8Array(await (await portal.fetch(req("/og.png"))).arrayBuffer());
    expect([...png.slice(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
    const dv = new DataView(png.buffer);
    expect([dv.getUint32(16), dv.getUint32(20)]).toEqual([1200, 630]);
    const head = await portal.fetch(new Request("http://localhost/og.png", { method: "HEAD" }));
    expect(head.status).toBe(200);
    expect(head.headers.get("content-type")).toContain("image/png");
    expect(await head.text()).toBe("");
    expect((await portal.fetch(new Request("http://localhost/", { method: "HEAD" }))).status).toBe(200);
    const html = await (await portal.fetch(req("/"))).text();
    expect(html).toContain('<meta name="twitter:image" content="https://inference.flisk.si/og.png">');
    expect(html).toContain('<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">');
  });
  it("answers 404 for the icons when no asset handler is given", async () => {
    expect((await make().fetch(req("/icon.svg"))).status).toBe(404);
  });
});

describe("a failure says its cause (docs/adr/0007)", () => {
  const ask = async (portal: ReturnType<typeof make>) => {
    const { key } = await newKey(portal, await login(portal));
    return portal.fetch(req("/v1/chat/completions", { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }) }));
  };
  it("logs one line with the cause and no stack", async () => {
    const lines: unknown[][] = [];
    const real = console.error;
    console.error = (...a: unknown[]) => { lines.push(a); };
    try {
      const res = await ask(make({ upstream: async () => { throw new DOMException("it broke", "TimeoutError"); } }));
      expect(res.status).toBe(500);
    } finally { console.error = real; }
    expect(lines).toEqual([["/v1/chat/completions failed: TimeoutError: it broke"]]);
  });
  it("keeps the mark of a busy backup on the answer", async () => {
    const res = await ask(make({ upstream: async () => Response.json({ error: { message: "busy" } }, { status: 503, headers: { "x-flisk-busy": "1" } }) }));
    expect(res.status).toBe(503);
    expect(res.headers.get("x-flisk-busy")).toBe("1");
  });
});
