// The bridge: a small server on this computer that lets inference's /ai-login page use an AI program you are signed in to.
// What it guards against, and why, is in docs/adr/0002-claude-login-runs-on-your-computer.md.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ADAPTERS } from './adapters.mjs';

export const PORT = 17821; // the same port as BRIDGE_URL in services/app/web/src/ai-logins.ts
export const ORIGIN = 'https://inference.flisk.si';
const MAX_BODY = 1024 * 1024, MAX_MESSAGES = 40, MAX_CHARS = 200_000;
// The program gets these variables and no others, so an API key in your shell is never billed by mistake.
const KEEP = ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'LC_ALL', 'TERM'];

/** The secret a browser needs, kept in `dir` so it is paired once. `rotate` makes a new one and disconnects every browser. */
export function loadToken(dir, rotate = false) {
  const file = tokenFile(dir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!rotate) {
    try {
      const saved = readFileSync(file, 'utf8').trim();
      if (/^[A-Za-z0-9_-]{43}$/.test(saved)) { chmodSync(file, 0o600); return saved; }
    } catch { /* none yet */ }
  }
  const token = randomBytes(32).toString('base64url');
  rmSync(file, { force: true });
  writeFileSync(file, token, { mode: 0o600, flag: 'wx' });
  return token;
}

/** Where the secret is kept, so a local program run by the same person can read it (the file is 0600). */
export const tokenFile = (dir) => join(dir, 'token');

/** One extra origin a local server may use: http, 127.0.0.1 or localhost, an explicit port. Never https, a wildcard, a path or another host. */
export function parseAllowedOrigin(value) {
  const m = /^http:\/\/(127\.0\.0\.1|localhost):([1-9]\d{0,4})$/.exec(String(value));
  if (!m || Number(m[2]) > 65535 || Number(m[2]) === PORT) throw new Error(`--allow-origin must look like http://127.0.0.1:PORT or http://localhost:PORT (got "${String(value).slice(0, 80).replace(/[\r\n]/g, " ")}")`);
  return value;
}

/** Every `--allow-origin <origin>` in `argv` (repeatable; `--allow-origin=<origin>` works too). Throws on anything else. */
export function allowedOriginsFrom(argv) {
  const list = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--allow-origin') list.push(parseAllowedOrigin(argv[++i] ?? ''));
    else if (argv[i].startsWith('--allow-origin=')) list.push(parseAllowedOrigin(argv[i].slice(15)));
  }
  return [...new Set(list)];
}

const hash = (s) => createHash('sha256').update(s).digest();

function cleanMessages(list) {
  if (!Array.isArray(list) || !list.length || list.length > MAX_MESSAGES || list.at(-1)?.role !== 'user') return null;
  let size = 0;
  for (const m of list) {
    if (!m || typeof m.content !== 'string' || !['user', 'assistant'].includes(m.role)) return null;
    size += m.content.length;
  }
  return size <= MAX_CHARS ? list : null;
}

async function readJson(req) {
  const parts = [];
  let size = 0;
  for await (const part of req) {
    if ((size += part.length) > MAX_BODY) return null;
    parts.push(part);
  }
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { return null; }
}

// The limits the README and ADR 0002 state. A test pins them.
export const LIMITS = { timeoutMs: 120_000, perHour: 120 };

export function createBridge({ token, origin = ORIGIN, allowOrigins = [], adapters = ADAPTERS, timeoutMs = LIMITS.timeoutMs, perHour = LIMITS.perHour, now = Date.now }) {
  const allowed = new Set([origin, ...allowOrigins.map(parseAllowedOrigin)]); // inference's page, plus only what the person named
  const want = hash(`Bearer ${token}`);
  let busy = false, asked = [];

  return createServer(async (req, res) => {
    const reply = (status, body) => {
      if (res.headersSent || res.destroyed) return;
      res.writeHead(status, { 'content-type': 'application/json', connection: 'close' }).end(JSON.stringify(body));
    };
    // Host: stops a hostile site whose name was pointed at 127.0.0.1. Origin: inference's page or an origin the person allowed, never another site.
    // A local server must send its own allowed origin too: a missing Origin is refused, so the rule is the same for everyone. The token is still checked after this.
    const from = req.headers.origin;
    // The reply names the allow-list's own copy of the origin, never the request's header value (S8348).
    const named = typeof from === 'string' ? [...allowed].find((o) => o === from) : undefined;
    if (req.headers.host !== `127.0.0.1:${req.socket.localPort}` || named === undefined) return reply(403, { error: 'forbidden' });
    res.setHeader('access-control-allow-origin', named);
    res.setHeader('vary', 'origin');
    res.setHeader('cache-control', 'no-store');
    if (req.method === 'OPTIONS') {
      return res.writeHead(204, { 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST', 'access-control-max-age': '600' }).end();
    }
    if (!timingSafeEqual(hash(req.headers.authorization || ''), want)) return reply(401, { error: 'unpaired' });
    if (req.method === 'GET' && req.url === '/health') return reply(200, { ok: true });
    if (req.method !== 'POST' || req.url !== '/v1/chat') return reply(404, { error: 'bad_request' });

    const body = await readJson(req).catch(() => null);
    const adapter = Object.hasOwn(adapters, String(body?.login)) ? adapters[body.login] : null;
    const messages = cleanMessages(body?.messages);
    if (!adapter || !adapter.models.includes(body.model) || !messages) return reply(400, { error: 'bad_request' });
    if (busy) return reply(429, { error: 'busy' });
    asked = asked.filter((t) => now() - t < 3_600_000);
    if (asked.length >= perHour) return reply(429, { error: 'too_many' });
    asked.push(now());
    busy = true;
    run(adapter, body.model, messages, res, timeoutMs, () => { busy = false; });
  });
}

function run(adapter, model, messages, res, timeoutMs, finished) {
  const cwd = mkdtempSync(join(tmpdir(), 'ai-bridge-')); // an empty folder: there is nothing here to read
  const env = { ...Object.fromEntries(KEEP.filter((k) => process.env[k]).map((k) => [k, process.env[k]])), ...adapter.env };
  const child = spawn(adapter.bin, adapter.args(model), { cwd, env, stdio: ['pipe', 'pipe', 'ignore'] });
  const read = adapter.reader();
  let over = false, killer, rest = '';

  const write = (o) => {
    if (res.destroyed) return;
    if (!res.headersSent) res.writeHead(200, { 'content-type': 'application/x-ndjson' });
    res.write(JSON.stringify(o) + '\n');
  };
  // Says how it ended, once, and stops the program. The next question waits until the program has really gone (`gone`).
  const end = (last) => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    if (last) { write(last); res.end(); }
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      killer = setTimeout(() => child.kill('SIGKILL'), 2000);
    }
  };
  let left = false;
  const gone = () => {
    if (left) return;
    left = true;
    clearTimeout(killer);
    rmSync(cwd, { recursive: true, force: true });
    finished();
  };
  const timer = setTimeout(() => end({ t: 'error', error: 'timeout' }), timeoutMs);

  res.on('close', () => end());
  child.on('error', (e) => { end({ t: 'error', error: e.code === 'ENOENT' ? 'not_installed' : 'failed' }); if (child.pid === undefined) gone(); });
  child.on('close', () => { end({ t: 'error', error: 'failed' }); gone(); });
  child.stdin.on('error', () => {}); // the program ended before it read everything: 'close' reports it
  child.stdin.end(adapter.input(messages));
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    for (const line of lines) {
      if (over) return;
      const ev = read(line);
      if (ev?.error) return end({ t: 'error', error: ev.error });
      if (ev?.text) write({ t: 'delta', text: ev.text });
      if (ev?.done) return end({ t: 'done' });
    }
  });
}
