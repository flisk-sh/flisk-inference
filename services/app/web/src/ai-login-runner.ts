// gel:no-site-chrome runs inside another site's frame
// GET /ai-login: the page between an app and the bridge on the person's computer (ai-logins.ts). It does two jobs:
//   Opened by the link the bridge prints (/ai-login#pair=<token>): asks, then keeps the token in this origin's storage.
//   In an app's hidden iframe (allow="loopback-network"): answers the same messages as /browser-model, so the app never sees the token.
//
//   app -> runner   { cmd: "status" } | { cmd: "generate", id, login, model, messages: [{ role, content }] } | { cmd: "stop" }
//   runner -> app   { from: "flisk-ai-login", ev: "ready" } | { ..., id, ev: "delta", text } | { ..., id, ev: "done" }
//                   { ..., id, ev: "error", error }
import { BRIDGE_URL, LOGIN_APPS } from "./ai-logins";

export const LOGIN_RUNNER_CSP = `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://flisk.si; font-src https://raw.githubusercontent.com; connect-src ${BRIDGE_URL}; form-action 'none'; base-uri 'none'; frame-ancestors ${LOGIN_APPS.join(" ")}`;

// Runs in the page, as the text of this function: it may use only its arguments and the browser. (The Worker's bundler wraps
// functions in a helper called __name, so the page defines one.)
function page(BRIDGE: string, APPS: string[]) {
  const FROM = "flisk-ai-login", KEY = "flisk_ai_bridge";
  const HELP: Record<string, string> = {
    unreachable: "Could not reach the bridge on this computer. Start it, use Chrome, and choose Allow if the browser asks to reach this device.",
    unpaired: "This browser is not connected yet. Open the link the bridge prints when it starts.",
    not_logged_in: "The AI program on this computer is not signed in. Run it once in a terminal and sign in.",
    not_installed: "The AI program is not installed on this computer.",
    busy: "The AI login is still finishing the last answer. If you pressed Stop, wait a few seconds and send again.",
    too_many: "The bridge reached its limit for this hour.",
    timeout: "The answer took longer than two minutes and was stopped.",
    unsafe: "Stopped: the AI program had tools switched on. Update it, then try again.",
    bad_request: "The bridge could not read that message. It may be too long.",
    failed: "The AI program could not answer. Your plan's limit may be used up.",
  };
  const load = () => { try { return localStorage.getItem(KEY) || ""; } catch { return ""; } };
  const call = (path: string, token: string, init: RequestInit = {}) =>
    fetch(BRIDGE + path, { ...init, headers: { authorization: "Bearer " + token, ...(init.body ? { "content-type": "application/json" } : {}) } });

  if (window.parent === window) {
    const at = document.getElementById("m")!, button = document.getElementById("b") as HTMLButtonElement;
    const token = (/^#pair=([A-Za-z0-9_-]{43})$/.exec(location.hash) || [])[1] || "";
    history.replaceState(null, "", location.pathname);
    document.getElementById("top")!.hidden = false;
    if (!token) { at.textContent = load() ? "This browser is connected." : HELP.unpaired; return; }
    at.textContent = "Let this browser use the AI login on this computer?";
    button.hidden = false;
    button.onclick = async () => {
      button.disabled = true;
      at.textContent = "Connecting. Choose Allow if the browser asks to reach this device.";
      // Saved only after the bridge accepts it, so a stray link cannot replace a connection that works.
      try {
        const res = await call("/health", token);
        if (!res.ok) throw 0;
        localStorage.setItem(KEY, token);
        at.textContent = "Connected. Go back to the chat and pick a model that says (my login).";
        button.hidden = true;
      } catch { at.textContent = HELP.unreachable; button.disabled = false; }
    };
    return;
  }

  let stop: AbortController | null = null;
  addEventListener("message", async (e) => {
    if (APPS.indexOf(e.origin) < 0 || e.source !== window.parent) return;
    const m = e.data || {}, send = (o: object) => window.parent.postMessage({ from: FROM, ...o }, e.origin);
    if (m.cmd === "status") return send({ ev: "ready" });
    if (m.cmd === "stop") { stop?.abort(); return; }
    if (m.cmd !== "generate") return;
    const id = String(m.id || "").slice(0, 40);
    const fail = (code: string) => send({ id, ev: "error", error: HELP[code] || HELP.failed });
    if (stop) return fail("busy");
    const token = load();
    if (!token) return fail("unpaired");
    const ac = (stop = new AbortController());
    try {
      const res = await call("/v1/chat", token, { method: "POST", signal: ac.signal, body: JSON.stringify({ login: m.login, model: m.model, messages: m.messages }) });
      if (res.status === 401) return fail("unpaired");
      if (!res.ok || !res.body) return fail(((await res.json().catch(() => ({}))) as { error?: string }).error || "failed");
      const reader = res.body.getReader(), decode = new TextDecoder();
      let rest = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return fail("failed"); // the bridge always ends with done or error: a stream that just ends was cut
        const lines = (rest + decode.decode(value, { stream: true })).split("\n");
        rest = lines.pop() || "";
        for (const line of lines) {
          const ev = JSON.parse(line);
          if (ev.t === "delta") send({ id, ev: "delta", text: String(ev.text) });
          else if (ev.t === "done") return send({ id, ev: "done" });
          else if (ev.t === "error") return fail(ev.error);
        }
      }
    } catch { if (!ac.signal.aborted) fail("unreachable"); }
    finally { stop = null; }
  });
}

export const loginRunnerHtml = (): string => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>AI login</title>
<link rel="stylesheet" href="https://flisk.si/assets/fonts/flisk-sans.css?v=2">
<style>body{font:17px/1.5 "Flisk Sans",system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1rem;color:#1b1b18;background:#f7f6f2}button{font:inherit;padding:.6rem 1.2rem}</style>
<main id="top" hidden><h1>AI login</h1><p id="m" role="status"></p><button id="b" hidden>Connect</button><p><a href="${LOGIN_APPS[0]}">Back to chat</a></p></main>
<script>var __name=function(f){return f};(${page.toString()})(${JSON.stringify(BRIDGE_URL)},${JSON.stringify(LOGIN_APPS)})</script></html>`;

export const loginRunnerResponse = (): Response =>
  new Response(loginRunnerHtml(), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": LOGIN_RUNNER_CSP, "referrer-policy": "no-referrer" } });
