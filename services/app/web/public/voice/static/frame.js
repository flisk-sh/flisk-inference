// The page in the frame: opens the microphone, and sends words (never sound) to the Flisk page around it. The messages are described in
// src/voice-frame.ts. Two ways to hear: tinyasr on this device (engine.js), or Whisper on this service when the language pack is not here
// yet or cannot run.
const list = JSON.parse(document.getElementById("files").textContent);
const FROM = "flisk-voice";
const OK = /^https:\/\/([a-z0-9-]+\.)*flisk\.si$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const RATE = 16000;
const LONGEST = 60; // seconds of one recording
const CLIP = 14; // seconds: the server takes at most 15 at once
const PAUSE = 1.6; // seconds of quiet after speech that end the recording
const PATIENCE = 8; // seconds to wait for a first word

let app = ""; // the origin that talks to us
let worker = null;
const loaded = new Set(); // the pack that the engine holds
let broken = false; // tinyasr failed on this device: not tried again on this page
let now = null; // the recording
let runs = 0;
/** Is this still the recording? Another one, or a cancel, may have come while something was awaited. */
const isNow = (me) => now === me;
const send = (o) => { if (app) parent.postMessage({ from: FROM, ...o }, app); };

const short = (lang) => String(lang || navigator.language || "en").toLowerCase().split(/[-_]/)[0].slice(0, 3);
const packOf = (lang) => list.languages[lang];
const canRun = () => !broken && typeof WebAssembly === "object" && typeof DecompressionStream === "function" && typeof caches === "object";
/** Is the whole pack in this browser's store? */
async function here(lang) {
  const name = packOf(lang);
  if (!name || !canRun()) return false;
  if (loaded.has(name)) return true;
  try {
    const cache = await caches.open(`flisk-voice-${list.path}`), parts = Math.ceil(list.files[name].bytes / list.partBytes);
    for (let i = 0; i < parts; i++) if (!(await cache.match(`/voice/tinyasr/${list.path}/${name}.${i}`))) return false;
    return true;
  } catch { return false; }
}
async function status(lang) {
  const l = short(lang), pack = packOf(l);
  send({ ev: "ready", lang: l, device: await here(l), download: pack && canRun() ? list.files[pack].bytes : 0 });
}

function engine() {
  if (worker) return worker;
  worker = new Worker("/voice/static/engine.js");
  worker.postMessage({ type: "list", list });
  const fail = (net) => {
    broken = !net;
    worker?.terminate();
    worker = null;
    loaded.clear();
    if (now?.device) { now.device = false; send({ id: now.id, ev: "listening", where: "server" }); if (now.over) void byServer(now); }
    else send({ ev: "kept", ok: false, net: !!net });
  };
  worker.onerror = (e) => { e.preventDefault?.(); fail(); };
  worker.onmessage = ({ data: m }) => {
    if (m.type === "loading") send({ ev: "loading", got: m.got, total: m.total });
    else if (m.type === "loaded") { loaded.clear(); loaded.add(m.pack); takeOver(m.pack); send({ ev: "kept", ok: true }); }
    else if (m.type === "not_loaded") send({ ev: "kept", ok: false, net: true }); // only the download: a recording in another language goes on
    else if (m.type === "failed") { console.warn("tinyasr:", m.why); fail(m.net); }
    else if (m.type === "words" && now?.device && m.run === now.run) {
      if (m.last) done(now, m.text);
      else if (!now.over && m.text !== now.text) { now.quiet = 0; send({ id: now.id, ev: "partial", text: now.text = m.text }); } // the engine answers every bit of sound
    }
  };
  return worker;
}

/** Gives the recording to the engine, with what was heard so far. */
function toDevice(me) {
  engine().postMessage({ type: "start", lang: me.lang, run: me.run });
  for (const x of me.sound) worker.postMessage({ type: "audio", x });
  me.device = true;
}
/** The pack came while the person talks: from here on this device writes, and nothing is sent. */
function takeOver(pack) {
  if (!now?.live || now.over || now.device || packOf(now.lang) !== pack) return;
  toDevice(now);
  send({ id: now.id, ev: "listening", where: "device" });
}
/** Fetches the pack of a language, or takes it from this browser's store, so that it is ready before the person talks. */
function fetchPack(lang) {
  if (packOf(lang) && canRun() && !loaded.has(packOf(lang))) engine().postMessage({ type: "load", lang });
}

async function start(m) {
  if (now) cancel();
  const me = now = { run: ++runs, id: String(m.id ?? "").slice(0, 40), lang: short(m.lang), sound: [], n: 0, lastLoud: 0, spoke: 0, quiet: 0, levels: [], over: false, device: false, autoStop: m.autoStop !== false };
  try {
    me.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (!isNow(me)) return close(me);
    me.ctx = new AudioContext();
    if (me.ctx.state === "suspended") {
      // A browser may want a touch on this very frame before it lets it listen. Then the app shows the frame, which is one button.
      void me.ctx.resume().catch(() => {});
      await new Promise((ok) => setTimeout(ok, 250));
      if (me.ctx.state === "suspended") {
        send({ id: me.id, ev: "tap" });
        await new Promise((ok) => { document.getElementById("go").onclick = () => me.ctx.resume().then(ok, ok); });
      }
    }
    await me.ctx.audioWorklet.addModule("/voice/static/pcm.js");
    if (!isNow(me)) return close(me);
    const node = new AudioWorkletNode(me.ctx, "pcm");
    node.port.onmessage = ({ data }) => heard(me, data);
    me.ctx.createMediaStreamSource(me.stream).connect(node);
  } catch (e) {
    close(me);
    if (isNow(me)) now = null;
    const code = e?.name === "NotAllowedError" ? "blocked" : e?.name === "NotFoundError" ? "no_microphone" : "failed";
    return send({ id: me.id, ev: "error", code });
  }
  const local = await here(me.lang);
  if (!isNow(me)) return;
  if (local || loaded.has(packOf(me.lang))) toDevice(me);
  else if (m.download === true) fetchPack(me.lang);
  me.live = true;
  send({ id: me.id, ev: "listening", where: me.device ? "device" : "server" });
  if (me.over) { close(me); finish(me); } // stopped while the microphone was still opening
}

function heard(me, x) {
  if (!isNow(me) || me.over) return;
  me.sound.push(x);
  me.n += x.length;
  if (me.device) worker?.postMessage({ type: "audio", x });
  const loud = Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length), sec = x.length / RATE;
  // The noise of the room is the level of the quietest tenth of the last three seconds: people pause between words.
  me.levels.push(loud);
  if (me.levels.length > 75) me.levels.shift();
  const room = Math.min(0.02, [...me.levels].sort((a, b) => a - b)[Math.floor(me.levels.length / 10)]);
  if (loud > Math.max(0.008, room * 3)) { me.spoke += sec; me.quiet = 0; me.lastLoud = me.n; } else me.quiet += sec;
  const started = me.spoke > 0.2 || !!me.text; // a quiet microphone: the model hears what the level does not show
  if (me.n / RATE >= LONGEST || (me.autoStop && (started ? me.quiet > PAUSE : me.quiet > PATIENCE))) stop();
}

function close(me) { me.stream?.getTracks().forEach((t) => t.stop()); void me.ctx?.close().catch(() => {}); me.stream = me.ctx = null; }
function stop() {
  const me = now;
  if (!me || me.over) return;
  me.over = true;
  const ready = !!me.ctx; // else start() is still opening the microphone, and finishes it
  close(me);
  if (ready) finish(me);
}
function finish(me) {
  if (!isNow(me) || me.ended) return;
  me.ended = true;
  if (!me.device && me.spoke <= 0.2) return done(me, ""); // nobody spoke: do not pay for it
  send({ id: me.id, ev: "writing" });
  if (me.device) worker.postMessage({ type: "finish" });
  else void byServer(me);
}
function cancel() { const me = now; now = null; if (me) { close(me); if (me.device) worker?.postMessage({ type: "finish" }); } }
function done(me, text) { if (!isNow(me)) return; now = null; send({ id: me.id, ev: "final", text }); }

/** Cuts long sound at the quietest place in the last three seconds before the limit, not in the middle of a word. */
function clips(all) {
  const out = [], most = CLIP * RATE, hop = RATE / 10;
  let from = 0;
  while (all.length - from > most) {
    let best = from + most, least = Infinity;
    for (let at = from + most - 3 * RATE; at + hop <= from + most; at += hop) {
      let e = 0;
      for (let i = at; i < at + hop; i++) e += all[i] * all[i];
      if (e < least) { least = e; best = at + hop / 2; }
    }
    out.push(all.subarray(from, best));
    from = best;
  }
  return [...out, all.subarray(from)];
}
function wav(x) {
  const b = new DataView(new ArrayBuffer(44 + 2 * x.length));
  const tag = (at, s) => { for (let i = 0; i < s.length; i++) b.setUint8(at + i, s.charCodeAt(i)); };
  tag(0, "RIFF"); b.setUint32(4, 36 + 2 * x.length, true); tag(8, "WAVEfmt "); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
  b.setUint32(24, RATE, true); b.setUint32(28, RATE * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); tag(36, "data"); b.setUint32(40, 2 * x.length, true);
  for (let i = 0; i < x.length; i++) b.setInt16(44 + 2 * i, Math.max(-1, Math.min(1, x[i])) * 32767, true);
  return b.buffer;
}
async function byServer(me) {
  if (me.spoke <= 0.2) return done(me, me.text || "");
  const all = new Float32Array(me.n);
  let at = 0;
  for (const x of me.sound) { all.set(x, at); at += x.length; }
  const said = [];
  try {
    for (const clip of clips(all.subarray(0, me.lastLoud + RATE / 2))) { // not the quiet at the end: every second counts
      const res = await fetch(`/v1/guest/transcribe${me.lang.length === 2 ? `?language=${me.lang}` : ""}`, { method: "POST", headers: { "content-type": "audio/wav" }, body: wav(clip) });
      const answer = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(res.status === 429 ? "used_up" : "failed", { cause: answer.error?.code });
      if (answer.text) said.push(answer.text);
    }
    done(me, said.join(" "));
  } catch (e) {
    if (!isNow(me)) return;
    now = null;
    // Words from the first clips are worth keeping when a later one fails.
    if (said.length) send({ id: me.id, ev: "final", text: said.join(" "), cut: true });
    else send({ id: me.id, ev: "error", code: e.message === "used_up" ? "used_up" : "failed" });
  }
}

addEventListener("message", (e) => {
  if (e.source !== parent || !OK.test(e.origin)) return;
  app = e.origin;
  const m = e.data || {};
  if (m.cmd === "status") void status(m.lang);
  else if (m.cmd === "load") fetchPack(short(m.lang));
  else if (m.cmd === "start") void start(m);
  else if (m.cmd === "stop") stop();
  else if (m.cmd === "cancel") cancel();
});
addEventListener("pagehide", cancel);
