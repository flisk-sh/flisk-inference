// The page at /voice: how an app talks to the frame. The shared mic for all sites (flisk-sh/gel) starts from this.
const $ = (id) => document.getElementById(id);
const FROM = "flisk-voice";
const box = $("q"), mic = $("mic"), lang = $("lang");
let frame = null, ready = null, on = false, before = "", id = 0, size = 0, asked = false, where = "", now = false;

const say = (t) => { $("say").textContent = t; };
const tell = (m) => frame.contentWindow.postMessage(m, location.origin);
const mb = (n) => `${Math.round(n / 1e6)} MB`;
const mine = (navigator.languages || []).map((l) => l.slice(0, 2)).find((l) => [...lang.options].some((o) => o.value === l));
lang.value = mine || "en";

/** The frame, made at the first press: before that nothing is loaded. */
function open() {
  if (!ready) ready = new Promise((ok) => {
    frame = document.createElement("iframe");
    frame.title = "Voice";
    frame.allow = "microphone; autoplay";
    frame.src = "/voice/frame";
    addEventListener("message", (e) => {
      if (e.source !== frame.contentWindow || e.origin !== location.origin || e.data?.from !== FROM) return;
      hear(e.data);
    });
    frame.onload = ok; // its script has run then, so it can take messages
    $("frame").append(frame);
  });
  return ready;
}
function listening(yes) {
  on = yes;
  mic.setAttribute("aria-pressed", String(yes));
  mic.setAttribute("aria-label", yes ? "Stop" : "Talk");
  if (!yes) frame.classList.remove("tap");
}
const write = (text) => { box.value = before + (before && text ? " " : "") + text; box.scrollLeft = box.scrollWidth; };

async function start(download) {
  $("ask").hidden = true;
  before = box.value.trim();
  listening(true);
  say("Opening the microphone…");
  tell({ cmd: "start", id: String(++id), lang: lang.value, download });
}
mic.onclick = async () => {
  await open();
  if (on) { tell({ cmd: "stop" }); return; }
  tell({ cmd: "status", lang: lang.value });
};
$("yes").onclick = () => start(true);
$("no").onclick = () => { asked = true; void start(false); };
lang.onchange = () => { asked = false; $("ask").hidden = true; };

const WRONG = {
  blocked: "The microphone is blocked. Allow it for this site in your browser, and press again.",
  no_microphone: "No microphone was found.",
  used_up: "Today's free voice is used up. It is back at 00:00 UTC. Download the language to talk without a limit.",
  failed: "That did not work. Press again.",
};
function hear(m) {
  if (m.ev === "ready") {
    if (on) return;
    if (m.device || !m.download || asked) return void start(false);
    size = m.download;
    $("why").textContent = `Download ${mb(size)} once, and your voice stays on this device. Without it, Flisk turns the sound into words and does not keep it.`;
    $("ask").hidden = false;
    $("yes").focus();
    return;
  }
  if (m.ev === "loading") { if (!on) say(`Downloading the language: ${mb(m.got)} of ${mb(m.total)}`); return; }
  if (m.ev === "kept") { now = m.ok; if (!on) say(m.ok ? "Your voice now stays on this device." : m.net ? "The download stopped. Press again to go on with it." : "This device cannot run the language pack, so Flisk turns the sound into words."); return; }
  if (m.id !== String(id)) return;
  if (m.ev === "tap") { frame.classList.add("tap"); say("Your browser wants one more tap."); }
  if (m.ev === "listening") { where = m.where; frame.classList.remove("tap"); say(where === "device" ? "Listening, on this device." : "Listening. Flisk writes it down when you stop."); }
  if (m.ev === "partial") write(m.text);
  if (m.ev === "writing") say("Writing…");
  if (m.ev === "final") { listening(false); write(m.text); say(!m.text ? "I heard nothing. Press and try again." : m.cut ? "The last part is missing." : where === "device" ? "Written on this device." : `Written by Flisk. The sound was not kept.${now ? " From now on your voice stays on this device." : ""}`); box.focus(); }
  if (m.ev === "error") { listening(false); say(WRONG[m.code] || WRONG.failed); }
}
