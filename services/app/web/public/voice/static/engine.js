// tinyasr in a worker: fetches a language pack once, keeps it, and turns sound into words. Used by frame.js.
// The calls into the WebAssembly follow web/index.html of https://github.com/dkaraush/tinyasr (Apache-2.0; the licence is served
// next to its files). One thread: a frame gets more only when the page around it is cross-origin isolated, and Flisk's pages are not.
//   in   { type: "load", lang }                then { type: "loaded" }, with { type: "loading", got, total } while it downloads
//        { type: "start", lang, run }, { type: "audio", x: Float32Array of 16 kHz sound }, { type: "finish" }
//   out  { type: "words", text, last, run }    everything heard since start; last: nothing more comes
//        { type: "not_loaded", why }          a download stopped; everything else goes on
//        { type: "failed", why, net }         net: only the network failed
let list = null;
let x = null;
let vad = null;
const packs = {}; // file -> pointer
const loads = {}; // file -> the load that is running
let ready = null;
let session = 0;
let run = 0; // which recording: its number comes back with its words
let kept = [];
let open = [];

const mem = () => new Uint8Array(x.memory.buffer);
const put = (bytes) => { const p = x.tinyasr_alloc(bytes.length); mem().set(bytes, p); return [p, bytes.length]; };
const free = ([p, n]) => x.tinyasr_dealloc(p, n);
function str(p) {
  if (!p) return "";
  const m = mem();
  let e = p;
  while (m[e]) e++;
  return new TextDecoder().decode(m.slice(p, e));
}
/** Runs a call that writes the reason of a failure into a buffer, and throws that reason. */
function must(call) {
  const err = x.tinyasr_alloc(512);
  mem()[err] = 0;
  const made = call(err, 512), why = str(err);
  x.tinyasr_dealloc(err, 512);
  if (!made) throw new Error(why || "tinyasr could not start");
  return made;
}

const base = () => `/voice/tinyasr/${list.commit}/`;
const cacheName = () => `flisk-voice-${list.commit}`;
/** One file, from the browser's own store or from us. `on` hears how many bytes came. */
async function file(name, on) {
  const parts = Math.ceil(list.files[name].bytes / list.partBytes);
  const cache = await caches.open(cacheName()).catch(() => null); // a private window may have none
  const got = [];
  for (let i = 0; i < parts; i++) {
    const url = `${base()}${name}.${i}`;
    const old = await cache?.match(url);
    if (old) { const b = await old.arrayBuffer(); on?.(b.byteLength); got.push(b); continue; }
    const chunks = [];
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${res.status}`);
      const reader = res.body.getReader();
      for (let r = await reader.read(); !r.done; r = await reader.read()) { chunks.push(r.value); on?.(r.value.length); }
    } catch (e) { throw Object.assign(new Error(`${name}: ${e.message}`), { net: true }); }
    const blob = new Blob(chunks);
    await cache?.put(url, new Response(blob)).catch(() => {}); // full: it still works now, and is fetched again next time
    got.push(await blob.arrayBuffer());
  }
  const blob = new Blob(got);
  try {
    if (blob.size !== list.files[name].bytes) throw new Error(`${name}: not complete`);
    return new Uint8Array(await new Response(name.endsWith(".gz") ? blob.stream().pipeThrough(new DecompressionStream("gzip")) : blob).arrayBuffer());
  } catch (e) { await drop(name); throw e; }
}
/** Forgets a damaged file, so that it is fetched again. The other languages stay. */
async function drop(name) {
  const cache = await caches.open(cacheName()).catch(() => null);
  for (let i = 0; i * list.partBytes < list.files[name].bytes; i++) await cache?.delete(`${base()}${name}.${i}`).catch(() => {});
}

async function boot() {
  const env = { env: { now: () => performance.now() / 1000 } };
  const fast = await file("tinyasr-relaxed.wasm");
  const code = WebAssembly.validate(fast) ? fast : await file("tinyasr.wasm");
  vad = await file("silero_vad.onnx.gz");
  x = (await WebAssembly.instantiate(code, env)).instance.exports;
}
async function load(lang) {
  const pack = list.languages[lang];
  if (!pack) throw new Error(`no language pack for ${lang}`);
  if (!packs[pack]) await (loads[pack] ??= bring(pack).finally(() => { delete loads[pack]; }));
  return pack;
}
async function bring(pack) {
  const total = list.files[pack].bytes;
  let got = 0;
  await (ready ??= boot().catch((e) => { ready = null; throw e; }));
  const bytes = await file(pack, (n) => { got += n; postMessage({ type: "loading", got, total }); });
  const a = put(bytes), v = put(vad);
  try { packs[pack] = must((err, n) => x.tinyasr_load(a[0], a[1], v[0], v[1], err, n)); }
  catch (e) { await drop(pack); throw e; }
  finally { free(a); free(v); }
}

// A word that is joined to the one before has no space between them. Line breaks are not wanted in a box.
const text = (words) => words.reduce((s, w) => s + (s && !w.join && !/^\s/.test(w.text) ? " " : "") + w.text, "").replace(/\s+/g, " ").trim();
function hear(json, last = false) {
  for (const e of JSON.parse(json || "[]")) {
    if (e.type === "commit") { kept.push(...e.words); open = []; }
    else if (e.type === "replace") { kept = e.words; open = []; }
    else if (e.type === "partial") open = [...e.open, ...e.tail];
  }
  postMessage({ type: "words", text: text([...kept, ...open]), last, run });
}
function end() { if (session) { x.tinyasr_session_free(session); session = 0; } kept = []; open = []; }

let turn = Promise.resolve(); // one message after another: "audio" must not run before "start" has loaded its pack
const why = (e) => String(e?.message ?? e).slice(0, 200);
onmessage = ({ data: m }) => {
  // A download runs beside the queue, so a recording in a language that is already here does not wait for it.
  if (m.type === "list") list = m.list;
  else if (m.type === "load") load(m.lang).then(() => postMessage({ type: "loaded" }), (e) => postMessage({ type: e?.net ? "not_loaded" : "failed", why: why(e) }));
  else turn = turn.then(() => act(m)).catch((e) => { end(); postMessage({ type: "failed", why: why(e), net: !!e?.net }); });
};
async function act(m) {
  if (m.type === "start") {
    const pack = await load(m.lang);
    end();
    run = m.run;
    const l = put(new TextEncoder().encode(`${m.lang}\0`));
    try { session = must((err, n) => x.tinyasr_session_new(packs[pack], l[0], x.tinyasr_clock(), 1, 0, err, n)); } finally { free(l); }
    return;
  }
  if (!session) return;
  if (m.type === "audio") {
    const p = x.tinyasr_alloc(m.x.length * 4);
    new Float32Array(x.memory.buffer, p, m.x.length).set(m.x);
    try { hear(str(x.tinyasr_session_push(session, p, m.x.length))); } finally { x.tinyasr_dealloc(p, m.x.length * 4); }
  }
  if (m.type === "finish") { hear(str(x.tinyasr_session_finish(session)), true); end(); }
}
