// The hosted way in: through login.flisk.si, with the shared src/flisk-session.js. A test key stands in for login's.
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileStore } from "../src/file-store";
import { createPortal } from "../src/portal";

const b64u = (b: ArrayBuffer | Uint8Array) => Buffer.from(b as ArrayBuffer).toString("base64url");
const keys = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair;
const PUBLIC_KEY = b64u((await crypto.subtle.exportKey("raw", keys.publicKey)) as ArrayBuffer);
const token = async (aud: string, claims: Record<string, unknown> = {}) => {
  const payload = b64u(new TextEncoder().encode(JSON.stringify({ login: "octocat", id: 4242, aud, exp: Date.now() / 1000 + 60, ...claims })));
  return `${payload}.${b64u(await crypto.subtle.sign("Ed25519", keys.privateKey, new TextEncoder().encode(payload)))}`;
};

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "portal-login-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function make(base: string, extra: Partial<Parameters<typeof createPortal>[0]> = {}) {
  return createPortal({
    publicUrl: base, upstreamUrl: "http://upstream.test", store: fileStore(dir), login: { publicKey: PUBLIC_KEY },
    indexHtml: () => readFileSync(join(import.meta.dir, "..", "public", "index.html"), "utf-8"), ...extra,
  });
}
const get = (base: string, path: string, cookie = "") => new Request(base + path, { headers: cookie ? { cookie } : {} });

// Press the button, then come back from login with a token, the way a browser does.
async function signIn(portal: ReturnType<typeof make>, base: string, claims: Record<string, unknown> = {}, tokenFor = base) {
  const start = await portal.fetch(get(base, "/auth/github"));
  const state = start.headers.get("set-cookie")!.split(";")[0]!;
  const back = new URL(new URL(start.headers.get("location")!).searchParams.get("return")!);
  back.searchParams.set("flisk_token", await token(tokenFor, claims));
  return { start, done: await portal.fetch(get(base, back.pathname + back.search, state)) };
}

describe("sign-in through login.flisk.si (the hosted portal)", () => {
  const BASE = "https://portal.test";
  it("sends the person to login with a return address on this site, and a state cookie only this browser has", async () => {
    const res = await make(BASE).fetch(get(BASE, "/auth/github"));
    expect(res.status).toBe(302);
    const to = new URL(res.headers.get("location")!);
    expect(to.origin + to.pathname).toBe("https://login.flisk.si/start");
    expect(to.searchParams.get("return")).toStartWith(`${BASE}/auth/done?s=`);
    expect(res.headers.get("set-cookie")).toMatch(/^__Host-flisk_inference_state=.*HttpOnly/);
  });
  it("signs in with the shared session cookie, makes the user from the login and the number, and opens the keys page", async () => {
    const p = make(BASE);
    const { done } = await signIn(p, BASE);
    expect(done.status).toBe(302);
    expect(done.headers.get("location")).toBe("/?section=keys");
    const session = done.headers.getSetCookie().find((c) => c.startsWith("__Host-flisk_inference="))!;
    expect(session).toMatch(/HttpOnly; Secure; SameSite=Lax; Path=\/|Path=\/; HttpOnly; Secure/);
    expect(done.headers.getSetCookie().some((c) => c.startsWith("__Host-flisk_inference_state=;") && c.includes("Max-Age=0"))).toBe(true);
    const me = (await (await p.fetch(get(BASE, "/api/me", session.split(";")[0]))).json()) as { id: string; login: string; name: string; avatar: string };
    expect(me).toMatchObject({ id: "4242", login: "octocat", name: "octocat", avatar: "https://avatars.githubusercontent.com/u/4242?v=4" });
  });
  it("does not sign in without the state from this browser, with a token for another site, or with an expired one", async () => {
    const p = make(BASE);
    const start = await p.fetch(get(BASE, "/auth/github"));
    const back = new URL(new URL(start.headers.get("location")!).searchParams.get("return")!);
    back.searchParams.set("flisk_token", await token(BASE));
    expect((await p.fetch(get(BASE, back.pathname + back.search))).status).toBe(400); // another browser: no state cookie
    for (const [claims, aud] of [[{}, "https://other.flisk.si"], [{ exp: Date.now() / 1000 - 5 }, BASE]] as const) {
      const { done } = await signIn(p, BASE, { ...claims }, aud);
      expect(done.status).toBe(400);
      expect(done.headers.getSetCookie().some((c) => c.startsWith("__Host-flisk_inference="))).toBe(false);
    }
  });
  it("ALLOWED_LOGINS still decides: a name that is not on the list gets no session", async () => {
    const { done } = await signIn(make(BASE, { allowedLogins: ["someone-else"] }), BASE);
    expect(done.status).toBe(403);
    expect(done.headers.getSetCookie().some((c) => c.startsWith("__Host-flisk_inference="))).toBe(false);
    expect((await signIn(make(BASE, { allowedLogins: ["OctoCat"] }), BASE)).done.status).toBe(302);
  });
  it("ignores the portal's own GitHub OAuth app: /auth/callback is not a way in", async () => {
    const p = make(BASE, { github: { clientId: "id", clientSecret: "secret" } });
    expect((await p.fetch(get(BASE, "/auth/callback?state=x&code=y"))).status).toBe(404);
    expect((await p.fetch(get(BASE, "/auth/github"))).headers.get("location")).toStartWith("https://login.flisk.si/start");
  });
  it("signs out with the shared sign-out cookie", async () => {
    const res = await make(BASE).fetch(get(BASE, "/auth/logout"));
    expect(res.headers.get("set-cookie")).toMatch(/^__Host-flisk_inference=; .*Max-Age=0/);
  });
  it("the old cookie is no session: people sign in once more", async () => {
    const p = make(BASE);
    expect(await (await p.fetch(get(BASE, "/api/me", "fi_session=e30.abc"))).json()).toBeNull();
  });
});

describe("a copy without LOGIN_PUBLIC_KEY keeps its own GitHub sign-in, with the same session", () => {
  const BASE = "http://portal.test";
  const ME = { id: 4242, login: "octocat", name: "Octo Cat", avatar_url: "https://example.com/a.png" };
  it("goes to github.com, and the session it makes is the shared file's cookie that auth.read accepts", async () => {
    const gh = (async (input: RequestInfo | URL) => new Response(JSON.stringify(String(input).includes("access_token") ? { access_token: "tok" } : ME))) as typeof fetch;
    const p = make(BASE, { login: undefined, github: { clientId: "id", clientSecret: "secret" }, fetchImpl: gh });
    const start = await p.fetch(get(BASE, "/auth/github"));
    expect(start.headers.get("location")).toStartWith("https://github.com/login/oauth/authorize");
    const state = new URL(start.headers.get("location")!).searchParams.get("state");
    const done = await p.fetch(get(BASE, `/auth/callback?state=${state}&code=c`, start.headers.get("set-cookie")!.split(";")[0]));
    const session = done.headers.getSetCookie().find((c) => c.startsWith("flisk_inference="))!; // plain http: no __Host- prefix
    const me = (await (await p.fetch(get(BASE, "/api/me", session.split(";")[0]))).json()) as { name: string; avatar: string };
    expect(me).toMatchObject({ name: "Octo Cat", avatar: "https://example.com/a.png" });
  });
  it("a GitHub answer with no name still signs in: the name is the login, the picture is built from the number", async () => {
    const gh = (async (input: RequestInfo | URL) => new Response(JSON.stringify(String(input).includes("access_token") ? { access_token: "tok" } : { id: 7, login: "ada" }))) as typeof fetch;
    const p = make(BASE, { login: undefined, github: { clientId: "id", clientSecret: "secret" }, fetchImpl: gh });
    const start = await p.fetch(get(BASE, "/auth/github"));
    const state = new URL(start.headers.get("location")!).searchParams.get("state");
    const done = await p.fetch(get(BASE, `/auth/callback?state=${state}&code=c`, start.headers.get("set-cookie")!.split(";")[0]));
    const cookie = done.headers.getSetCookie().find((c) => c.startsWith("flisk_inference="))!.split(";")[0];
    expect(await (await p.fetch(get(BASE, "/api/me", cookie))).json()).toMatchObject({ login: "ada", name: "ada", avatar: "https://avatars.githubusercontent.com/u/7?v=4" });
  });
});
