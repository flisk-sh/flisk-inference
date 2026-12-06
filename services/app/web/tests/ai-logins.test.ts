import { expect, mock, test } from "bun:test";
import connector from "../src/connectors/claude-local.json";
import { AI_LOGINS, BRIDGE_URL, isLoginOwner, LOGIN_APPS, loginRows } from "../src/ai-logins";
import { LOGIN_RUNNER_CSP, loginRunnerHtml } from "../src/ai-login-runner";

mock.module("../../../../deploy/Modelfile", () => ({ default: "FROM test" }));
const { default: worker } = await import("../src/worker");
const list = async (env: object, headers = {}) => ((await (await worker.fetch(new Request("https://inference.flisk.si/v1/ai-logins", { headers }), env as never)).json()) as { data: unknown[] }).data;

test("off by default: nobody gets a login until they are named", async () => {
  expect(await list({}, { "x-flisk-login": "ann" })).toEqual([]);
  expect(await list({ AI_LOGIN_OWNERS: "" }, { "x-flisk-login": "ann" })).toEqual([]);
  expect(await list({ AI_LOGIN_OWNERS: "ann" })).toEqual([]);
  expect(await list({ AI_LOGIN_OWNERS: "ann, Bob" }, { "x-flisk-login": "bob" })).toEqual(loginRows("https://inference.flisk.si"));
});

test("there is no wildcard, and no part of a name matches", () => {
  for (const [login, owners] of [["ann", "*"], ["an", "ann"], ["ann", "joann"], ["", ","], [null, "null"]] as const) expect(isLoginOwner(login, owners)).toBe(false);
});

test("every row has what an app needs, and no id is used twice", () => {
  const rows = loginRows("https://inference.flisk.si");
  for (const r of rows) expect(r).toMatchObject({ id: `login:${r.login}:${r.model}`, runner: "https://inference.flisk.si/ai-login" });
  expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
  expect(rows.length).toBe(AI_LOGINS.flatMap((l) => l.models).length);
});

test("the page may call only the bridge, and only the named apps may frame it", async () => {
  const res = await worker.fetch(new Request("https://inference.flisk.si/ai-login"), {} as never);
  expect(res.headers.get("content-security-policy")).toBe(LOGIN_RUNNER_CSP);
  expect(/connect-src ([^;]*)/.exec(LOGIN_RUNNER_CSP)![1]).toBe(BRIDGE_URL);
  expect(/frame-ancestors ([^;]*)/.exec(LOGIN_RUNNER_CSP)![1]).toBe("https://chat.flisk.si");
  expect(LOGIN_APPS.some((a) => a.includes("*"))).toBe(false); // pages.flisk.si and others show pages visitors wrote
  expect(res.headers.get("x-frame-options")).toBeNull();
  expect([res.headers.get("cache-control"), res.headers.get("referrer-policy")]).toEqual(["no-store", "no-referrer"]);
});

// ---- the page's own script, run against a stand-in browser ----
type Msg = Record<string, unknown>;
function open({ framed = true, hash = "", token = "", fetch = async (): Promise<Response> => new Response("{}") } = {}) {
  const js = loginRunnerHtml().split("<script>")[1].split("</script>")[0];
  const store: Record<string, string> = token ? { flisk_ai_bridge: token } : {};
  const sent: { m: Msg; to: string }[] = [], calls: { url: string; init: RequestInit }[] = [];
  const el: Record<string, { textContent: string; hidden: boolean; disabled: boolean; onclick?: () => Promise<void> }> = {};
  for (const id of ["m", "b", "top"]) el[id] = { textContent: "", hidden: true, disabled: false };
  const parent = { postMessage: (m: Msg, to: string) => sent.push({ m, to }) };
  const win: { parent?: unknown } = {};
  win.parent = framed ? parent : win;
  let on = async (_: unknown) => {};
  const location = { hash, pathname: "/ai-login" };
  const history = { replaceState: () => { location.hash = ""; } };
  const localStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; } };
  new Function("window", "document", "location", "history", "localStorage", "fetch", "addEventListener", js)(win, { getElementById: (id: string) => el[id] }, location, history, localStorage,
    (url: string, init: RequestInit) => { calls.push({ url, init }); return fetch(); }, (_: string, f: typeof on) => { on = f; });
  return { sent, calls, el, store, location, say: (data: Msg, origin = "https://chat.flisk.si", source: unknown = parent) => on({ data, origin, source }) };
}
const GEN = { cmd: "generate", id: "1", login: "claude", model: "haiku", messages: [{ role: "user", content: "hi" }] };
const stream = (text: string) => async () => new Response(text);

test("it answers chat's page and nobody else", async () => {
  const p = open({ token: "x" });
  for (const bad of ["https://evil.example", "https://pages.flisk.si", "https://chat.flisk.si.evil.example", "null"]) await p.say({ cmd: "status" }, bad);
  await p.say({ cmd: "status" }, "https://chat.flisk.si", {});
  expect(p.sent).toEqual([]);
  await p.say({ cmd: "status" });
  expect(p.sent).toEqual([{ m: { from: "flisk-ai-login", ev: "ready" }, to: "https://chat.flisk.si" }]);
});

test("an answer is passed on piece by piece, and the token goes only to the bridge", async () => {
  const p = open({ token: "SECRET", fetch: stream('{"t":"delta","text":"he"}\n{"t":"delta","text":"llo"}\n{"t":"done"}\n') });
  await p.say(GEN);
  expect(p.sent.map((s) => [s.m.ev, s.m.text])).toEqual([["delta", "he"], ["delta", "llo"], ["done", undefined]]);
  expect(p.calls.map((c) => c.url)).toEqual([`${BRIDGE_URL}/v1/chat`]);
  expect((p.calls[0].init.headers as Record<string, string>).authorization).toBe("Bearer SECRET");
  expect(JSON.stringify(p.sent)).not.toContain("SECRET");
});

test("every failure says what to do, and it can be asked again", async () => {
  const error = async (opts: Parameters<typeof open>[0]) => { const p = open(opts); await p.say(GEN); await p.say(GEN); expect(p.sent.map((s) => s.m.ev)).toEqual(["error", "error"]); expect(p.sent[0].m.error).toBe(p.sent[1].m.error as string); return String(p.sent[0].m.error); };
  expect(await error({})).toContain("not connected yet");
  expect(await error({ token: "x", fetch: async () => { throw new TypeError("Failed to fetch"); } })).toContain("Could not reach the bridge");
  expect(await error({ token: "x", fetch: async () => new Response("{}", { status: 401 }) })).toContain("not connected yet");
  expect(await error({ token: "x", fetch: async () => Response.json({ error: "busy" }, { status: 429 }) })).toContain("still finishing the last answer");
  expect(await error({ token: "x", fetch: stream('{"t":"error","error":"not_logged_in"}\n') })).toContain("not signed in");
  expect(await error({ token: "x", fetch: stream('{"t":"delta"') })).toContain("could not answer"); // cut off
});

test("the link: asks first, keeps the token only when the bridge accepts it, and takes it out of the address", async () => {
  const token = "k".repeat(43);
  const p = open({ framed: false, hash: `#pair=${token}`, token: "old" });
  expect([p.location.hash, p.calls.length, p.store.flisk_ai_bridge, p.el.b.hidden]).toEqual(["", 0, "old", false]);
  await p.el.b.onclick!();
  expect(p.calls[0].url).toBe(`${BRIDGE_URL}/health`);
  expect(p.store.flisk_ai_bridge).toBe(token);
  const bad = open({ framed: false, hash: `#pair=${token}`, token: "old", fetch: async () => new Response("{}", { status: 401 }) });
  await bad.el.b.onclick!();
  expect(bad.store.flisk_ai_bridge).toBe("old");
  expect(open({ framed: false, hash: "#pair=short" }).el.b.hidden).toBe(true);
});

// The login is a connector (flisk-sh/connectors ADR 0121): this copy must agree with what the code runs, and with the original
// when a checkout of connectors sits next to this one.
test("the login comes from its connector file, and the copy agrees with the code and the original", async () => {
  expect(connector.origin).toBe(BRIDGE_URL);
  expect(connector.login.runner).toBe("https://inference.flisk.si/ai-login");
  expect(AI_LOGINS).toEqual([connector.login]);
  const original = Bun.file(new URL("../../../../../connectors/connectors/claude-local.json", import.meta.url));
  if (await original.exists()) expect(connector).toEqual(await original.json());
});
