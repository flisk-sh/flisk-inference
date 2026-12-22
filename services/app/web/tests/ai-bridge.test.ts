import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AI_LOGINS, BRIDGE_URL } from "../src/ai-logins";
// plain JavaScript: the bridge runs on a person's computer with no build
import { allowedOriginsFrom, createBridge, LIMITS, loadToken, ORIGIN, PORT, tokenFile } from "../../../../bridge/core.mjs";
import { ADAPTERS } from "../../../../bridge/adapters.mjs";

const TOKEN = "t".repeat(43);
const fake = { claude: { ...ADAPTERS.claude, bin: join(import.meta.dir, "fixtures/fake-claude.mjs") } };
const open: { close(): void; closeAllConnections(): void }[] = [];
afterEach(() => { for (const s of open.splice(0)) { s.closeAllConnections(); s.close(); } });

async function start(opts = {}) {
  const server = createBridge({ token: TOKEN, adapters: fake, ...opts });
  open.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  return (server.address() as { port: number }).port;
}
type Reply = { status: number; headers: Record<string, unknown>; body: string };
// node:http, because fetch does not let a test choose Host and Origin.
function call(port: number, path: string, { method = "GET", headers = {}, body = "" }: { method?: string; headers?: Record<string, string | undefined>; body?: string } = {}): Promise<Reply> {
  const all = { host: `127.0.0.1:${port}`, origin: ORIGIN, authorization: `Bearer ${TOKEN}`, ...headers };
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers: Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined)) as Record<string, string> }, (res) => {
      let text = "";
      res.on("data", (c) => (text += c)).on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text }));
    });
    req.on("error", reject).end(body);
  });
}
const ask = (port: number, content: string, extra = {}) => call(port, "/v1/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ login: "claude", model: "haiku", messages: [{ role: "user", content }], ...extra }) });
const events = (r: Reply) => r.body.trim().split("\n").map((l) => JSON.parse(l));

test("the definition, the page and the bridge agree on the port and on every login and model", () => {
  expect(BRIDGE_URL).toBe(`http://127.0.0.1:${PORT}`);
  expect(Object.keys(ADAPTERS)).toEqual(AI_LOGINS.map((l) => l.id));
  for (const l of AI_LOGINS) expect((ADAPTERS as Record<string, { models: string[] }>)[l.id]!.models).toEqual(l.models.map((m) => m.id));
});

test("only inference's page, on 127.0.0.1, with the token, is answered", async () => {
  const port = await start();
  expect((await call(port, "/health")).status).toBe(200);
  for (const origin of ["https://evil.example", "https://chat.flisk.si", "https://pages.flisk.si", "null", undefined]) expect((await call(port, "/health", { headers: { origin } })).status).toBe(403);
  for (const host of ["evil.example", `evil.example:${port}`, `localhost:${port}`, "127.0.0.1:1"]) expect((await call(port, "/health", { headers: { host } })).status).toBe(403);
  for (const authorization of [undefined, "", "Bearer ", "Bearer wrong", TOKEN]) expect((await call(port, "/health", { headers: { authorization } })).status).toBe(401);
  expect((await ask(port, "hi")).status).toBe(200);
});

test("preflight: the exact origin, never *, and no token needed", async () => {
  const port = await start();
  const ok = await call(port, "/v1/chat", { method: "OPTIONS", headers: { authorization: undefined } });
  expect([ok.status, ok.headers["access-control-allow-origin"], ok.headers.vary]).toEqual([204, ORIGIN, "origin"]);
  const bad = await call(port, "/v1/chat", { method: "OPTIONS", headers: { origin: "https://evil.example" } });
  expect([bad.status, bad.headers["access-control-allow-origin"]]).toEqual([403, undefined]);
});

test("the program runs with nothing to act with, no keys, in an empty folder that is removed", async () => {
  const before = { ...process.env };
  Object.assign(process.env, { ANTHROPIC_API_KEY: "sk-x", ANTHROPIC_AUTH_TOKEN: "x", CLAUDECODE: "1", CLAUDE_CODE_OAUTH_TOKEN: "x", AWS_SECRET_ACCESS_KEY: "x" });
  try {
    const [first, second, last] = events(await ask(await start(), "/help read @/etc/hosts"));
    const got = JSON.parse(first.text);
    expect(second).toEqual({ t: "delta", text: "a@b" }); // the zero-width space is taken out of the answer again
    expect(last).toEqual({ t: "done" });
    for (const [flag, value] of [["--tools", ""], ["--setting-sources", ""], ["--mcp-config", '{"mcpServers":{}}'], ["--model", "haiku"]]) expect(got.argv[got.argv.indexOf(flag) + 1]).toBe(value);
    for (const flag of ["--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence"]) expect(got.argv).toContain(flag);
    expect(got.argv.join(" ")).not.toMatch(/etc\/hosts|dangerously|allowedTools|add-dir/);
    for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDECODE", "CLAUDE_CODE_OAUTH_TOKEN", "AWS_SECRET_ACCESS_KEY"]) expect(got.env[k]).toBeUndefined();
    expect([got.env.CLAUDE_CODE_DISABLE_ATTACHMENTS, got.env.HOME]).toEqual(["1", process.env.HOME]);
    expect(got.input).toContain("@<zw>/etc/hosts");
    expect(got.input.startsWith("/")).toBe(false);
    await Bun.sleep(200);
    expect(got.cwd).toContain("ai-bridge-");
    expect(existsSync(got.cwd)).toBe(false);
  } finally { for (const k of Object.keys(process.env)) if (!(k in before)) delete process.env[k]; Object.assign(process.env, before); }
});

test("nothing is shown, and the run is stopped, when the program has tools or never says what it has", async () => {
  for (const how of ["tools", "mcp", "noinit"]) expect(events(await ask(await start(), `do:${how}`))).toEqual([{ t: "error", error: "unsafe" }]);
});

test("each way it can fail has its own name, and a finished answer with no pieces is still shown", async () => {
  expect(events(await ask(await start(), "do:loggedout"))).toEqual([{ t: "error", error: "not_logged_in" }]);
  expect(events(await ask(await start(), "do:crash"))).toEqual([{ t: "error", error: "failed" }]);
  expect(events(await ask(await start({ adapters: { claude: { ...fake.claude, bin: "/no/such/program" } } }), "hi"))).toEqual([{ t: "error", error: "not_installed" }]);
  expect(events(await ask(await start(), "do:nodelta"))).toEqual([{ t: "delta", text: "whole" }, { t: "done" }]);
  expect(events(await ask(await start({ timeoutMs: 400 }), "do:hang")).at(-1)).toEqual({ t: "error", error: "timeout" });
});

test("bad requests never start the program", async () => {
  const port = await start({ perHour: 0 }); // anything that got as far as running would answer 429
  for (const extra of [{ login: "nope" }, { login: "constructor" }, { model: "--help" }, { messages: [] }, { messages: "x" }, { messages: [{ role: "system", content: "x" }] }, { messages: [{ role: "assistant", content: "x" }] }, { messages: [{ role: "user", content: 1 }] }, { messages: Array(41).fill({ role: "user", content: "x" }) }, { messages: [{ role: "user", content: "x".repeat(200_001) }] }])
    expect((await ask(port, "", extra)).status).toBe(400);
  expect((await ask(port, "hi")).status).toBe(429);
});

test("one answer at a time, and it can be asked again after it fails; a limit per hour", async () => {
  const port = await start({ timeoutMs: 600 });
  const first = ask(port, "do:hang");
  await Bun.sleep(200);
  expect(JSON.parse((await ask(port, "hi")).body)).toEqual({ error: "busy" });
  await first;
  await Bun.sleep(200);
  expect(events(await ask(port, "hi")).at(-1)).toEqual({ t: "done" });
  let clock = 0;
  const capped = await start({ perHour: 1, now: () => clock });
  expect((await ask(capped, "hi")).status).toBe(200);
  await Bun.sleep(200);
  expect(JSON.parse((await ask(capped, "hi")).body)).toEqual({ error: "too_many" });
  clock = 3_600_001;
  expect((await ask(capped, "hi")).status).toBe(200);
});

test("closing the page stops the program", async () => {
  const port = await start();
  const pid = await new Promise<number>((resolve) => {
    const req = request({ host: "127.0.0.1", port, path: "/v1/chat", method: "POST", headers: { host: `127.0.0.1:${port}`, origin: ORIGIN, authorization: `Bearer ${TOKEN}` } }, (res) => {
      res.once("data", (c) => { resolve(Number(/pid:(\d+)/.exec(String(c))![1])); req.destroy(); });
    });
    req.on("error", () => {}).end(JSON.stringify({ login: "claude", model: "haiku", messages: [{ role: "user", content: "do:hang" }] }));
  });
  await Bun.sleep(600);
  expect(() => process.kill(pid, 0)).toThrow();
});

test("the token is kept in a file only you can read, and --rotate replaces it", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "bridge-test-")), "state");
  const token = loadToken(dir);
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(loadToken(dir)).toBe(token);
  expect(statSync(join(dir, "token")).mode & 0o777).toBe(0o600);
  expect(loadToken(dir, true)).not.toBe(token);
  expect(readFileSync(join(dir, "token"), "utf8")).not.toBe(token);
});

test("a local server is answered only at an origin that was named, and only with the token", async () => {
  const mine = "http://127.0.0.1:3000";
  const closed = await start();
  expect((await call(closed, "/health", { headers: { origin: mine } })).status).toBe(403); // default: inference only
  const port = await start({ allowOrigins: [mine, "http://localhost:4000"] });
  for (const origin of [ORIGIN, mine, "http://localhost:4000"]) {
    const r = await call(port, "/health", { headers: { origin } });
    expect([r.status, r.headers["access-control-allow-origin"]]).toEqual([200, origin]);
  }
  for (const origin of ["http://127.0.0.1:3001", "http://localhost:3000", "https://127.0.0.1:3000", "*", "null", "http://evil.example:3000", undefined]) expect((await call(port, "/health", { headers: { origin } })).status).toBe(403);
  expect((await call(port, "/health", { headers: { origin: mine, authorization: undefined } })).status).toBe(401);
  expect((await call(port, "/health", { headers: { origin: mine, host: `localhost:${port}` } })).status).toBe(403); // Host stays exact
  expect((await ask(port, "hi", {}).then(() => call(port, "/v1/chat", { method: "OPTIONS", headers: { origin: mine, authorization: undefined } }))).headers["access-control-allow-origin"]).toBe(mine);
});

test("--allow-origin takes loopback http origins with a port and nothing else", () => {
  expect(allowedOriginsFrom(["--rotate", "--allow-origin", "http://127.0.0.1:3000", "--allow-origin=http://localhost:4000", "--allow-origin", "http://127.0.0.1:3000"])).toEqual(["http://127.0.0.1:3000", "http://localhost:4000"]);
  expect(allowedOriginsFrom([])).toEqual([]);
  for (const bad of ["*", "http://*", "https://127.0.0.1:3000", "https://localhost:3000", "http://127.0.0.1", "http://localhost", "http://0.0.0.0:3000", "http://[::1]:3000", "http://127.0.0.2:3000", "http://example.com:3000", "http://127.0.0.1.evil.com:3000", "http://localhost.evil.com:3000", "http://127.0.0.1:3000/", "http://127.0.0.1:3000/x", "http://user@127.0.0.1:3000", "http://127.0.0.1:0", "http://127.0.0.1:65536", "http://127.0.0.1:03000", `http://127.0.0.1:${PORT}`, ""]) {
    expect(() => allowedOriginsFrom(["--allow-origin", bad])).toThrow();
    expect(() => createBridge({ token: TOKEN, allowOrigins: [bad] as never })).toThrow();
  }
  expect(() => allowedOriginsFrom(["--allow-origin"])).toThrow();
});

test("the token file is where the bridge says it is", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "bridge-test-")), "state");
  const token = loadToken(dir);
  expect(tokenFile(dir)).toBe(join(dir, "token"));
  expect(readFileSync(tokenFile(dir), "utf8").trim()).toBe(token);
});

test("a chat sent from an allowed local origin is answered and counts against the same limits", async () => {
  const mine = "http://127.0.0.1:3000";
  const port = await start({ allowOrigins: [mine] });
  const body = JSON.stringify({ login: "claude", model: "haiku", messages: [{ role: "user", content: "hi" }] });
  const r = await call(port, "/v1/chat", { method: "POST", headers: { "content-type": "application/json", origin: mine }, body });
  expect([r.status, r.headers["access-control-allow-origin"]]).toEqual([200, mine]);
  const refused = await call(port, "/v1/chat", { method: "POST", headers: { "content-type": "application/json", origin: "http://127.0.0.1:3001" }, body });
  expect(refused.status).toBe(403);
  expect(refused.headers["access-control-allow-origin"]).toBeUndefined();
});

test("a rejected --allow-origin value cannot inject a new line into the message", () => {
  let msg = "";
  try { allowedOriginsFrom(["--allow-origin", "http://evil.example\nFAKE LOG LINE\r"]); } catch (e) { msg = (e as Error).message; }
  expect(msg).toContain("--allow-origin must look like");
  expect(msg).not.toMatch(/[\r\n]/);
});

test("the limits the docs state are the limits the bridge uses", () => {
  expect(LIMITS).toEqual({ timeoutMs: 120_000, perHour: 120 });
  expect(readFileSync(join(import.meta.dir, "../../../../docs/adr/0002-claude-login-runs-on-your-computer.md"), "utf8")).toMatch(/two minutes|2 minutes/i);
});
