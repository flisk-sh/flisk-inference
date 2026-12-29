// gel:no-site-chrome runs inside another site's frame
// Speech to text for Flisk's web pages (docs/adr/0010). A page that wants a mic puts this frame in, and gets words back:
//   <iframe src="https://inference.flisk.si/voice/frame" allow="microphone; autoplay" title="Voice"></iframe>
// It also needs, in its own headers: frame-src https://inference.flisk.si and
//   Permissions-Policy: microphone=(self "https://inference.flisk.si")
//
//   app -> frame   { cmd: "status", lang }
//                  { cmd: "start", id, lang, download, autoStop }   download: true lets it fetch the language pack for next time
//                  { cmd: "stop" }     the person is done: the words follow
//                  { cmd: "cancel" }   no words, please
//   frame -> app   { from: "flisk-voice", ev: "here" }                       it can take messages
//                  { ..., ev: "ready", lang, device, download }              device: the pack is here. download: its size in bytes, 0: there is none
//                  { ..., id, ev: "listening", where: "device" | "server" }  "server": the sound goes to us after the person stops
//                  { ..., id, ev: "tap" }                                    the browser wants a touch: show the frame, all of it is one button
//                  { ..., id, ev: "partial", text }                          everything heard so far (device only)
//                  { ..., id, ev: "writing" }                                it stopped listening
//                  { ..., id, ev: "final", text, cut }                       cut: the last part is missing
//                  { ..., id, ev: "error", code }                            blocked, no_microphone, used_up or failed
//                  { ..., ev: "loading", got, total } and { ..., ev: "kept", ok, net }   the language pack, in the background; net: only the download stopped
//
// Words only: the sound never goes to the page around it. The scripts are in public/voice/static, the language packs in
// public/voice/tinyasr (scripts/voice-files.mjs puts them there before a deploy).
import files from "./voice-files.json";

export const VOICE_FRAME_CSP =
  "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'; " +
  "frame-ancestors https://*.flisk.si http://localhost:* http://127.0.0.1:*";

/** What the scripts need to know of voice-files.json: no checksums. */
const list = { commit: files.commit, partBytes: files.partBytes, languages: files.languages, files: Object.fromEntries(Object.entries(files.files).map(([name, f]) => [name, { bytes: f.bytes }])) };

export const voiceFrameHtml = (): string => `<!doctype html><html lang="en"><meta charset="utf-8"><title>Flisk voice</title><meta name="robots" content="noindex">
<style>html,body{margin:0;height:100%}button{width:100%;height:100%;border:0;font:600 16px system-ui,sans-serif;background:#111;color:#fff}</style>
<button id="go" type="button">Tap to talk</button>
<script id="files" type="application/json">${JSON.stringify(list)}</script>
<script src="/voice/static/frame.js" data-from="flisk-voice"></script></html>`;

const page = (html: string, csp: string) =>
  new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": csp, "permissions-policy": "camera=(), microphone=(self), geolocation=()" } });
export const voiceFrameResponse = (): Response => page(voiceFrameHtml(), VOICE_FRAME_CSP);

/** The languages with a pack, named in themselves. */
const NAMES: Record<string, string> = { en: "English", uk: "Українська", ru: "Русский", es: "Español", it: "Italiano", pt: "Português", fr: "Français", de: "Deutsch", pl: "Polski", cs: "Čeština", sk: "Slovenčina",
  bg: "Български", sr: "Српски", hr: "Hrvatski", bs: "Bosanski", sl: "Slovenščina", mk: "Македонски", nl: "Nederlands", sv: "Svenska", da: "Dansk", is: "Íslenska", af: "Afrikaans", tr: "Türkçe", az: "Azərbaycanca", hi: "हिन्दी", mr: "मराठी", ur: "اردو" };

/** inference.flisk.si/voice: one box and one mic, to try the frame on a real phone before other sites use it. */
export const voiceTryHtml = (): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Try Flisk voice</title><meta name="description" content="Talk, and the words appear in the box."><meta name="robots" content="noindex">
<link rel="icon" href="/favicon.ico">
<style>
:root{color-scheme:light dark;--line:light-dark(#d5d5da,#3a3a42);--soft:light-dark(#5b5b66,#a5a5b0)}
body{margin:0;font:17px/1.5 system-ui,sans-serif;background:light-dark(#fff,#131316);color:light-dark(#17171a,#f2f2f5)}
main{max-width:620px;margin:0 auto;padding:48px 20px}
h1{font-size:30px;line-height:1.2;margin:0 0 8px}p{margin:0 0 20px;color:var(--soft)}
.box{display:flex;gap:4px;border:1px solid var(--line);border-radius:14px;padding:5px}
.box:focus-within{border-color:#c2307c}
#q{flex:1;min-width:0;border:0;background:none;color:inherit;font:inherit;font-size:18px;padding:8px 10px;outline:0}
#mic{width:48px;height:48px;border:0;border-radius:10px;background:none;color:inherit;cursor:pointer}
#mic[aria-pressed=true]{background:#c2307c;color:#fff}
#mic:focus-visible,select:focus-visible,.ask button:focus-visible{outline:2px solid #c2307c;outline-offset:2px}
#say{min-height:26px;margin:12px 2px 20px;color:var(--soft)}
label{color:var(--soft)}select{font:inherit;padding:8px;margin-left:8px;border-radius:8px}
.ask{border:1px solid var(--line);border-radius:14px;padding:16px;margin:0 0 20px}.ask p{margin:0 0 12px;color:inherit}
.ask button{font:inherit;min-height:44px;padding:0 16px;margin:0 8px 0 0;border-radius:10px;border:1px solid var(--line);background:none;color:inherit;cursor:pointer}
.ask .yes{background:#c2307c;border-color:#c2307c;color:#fff}
iframe{border:0;width:0;height:0;position:absolute}iframe.tap{position:static;width:100%;height:56px;border-radius:12px;margin-bottom:20px}
[hidden]{display:none!important}
</style></head><body>
<main id="main"><h1>Talk, and it types</h1><p>Press the microphone and say something. The words appear in the box, and you can change them.</p>
<div class="box"><input id="q" aria-label="Your words" placeholder="Your words appear here" autocomplete="off"><button id="mic" type="button" aria-label="Talk" aria-pressed="false"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="9" y="2.5" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3.5"/></svg></button></div>
<div id="say" role="status"></div>
<div class="ask" id="ask" hidden><p id="why"></p><button class="yes" id="yes" type="button">Download</button><button id="no" type="button">Not now</button></div>
<div id="frame"></div>
<label>Language<select id="lang">${Object.keys(files.languages).sort((a, b) => (NAMES[a] ?? a).localeCompare(NAMES[b] ?? b)).map((l) => `<option value="${l}">${NAMES[l] ?? l}</option>`).join("")}</select></label>
</main><script src="/voice/static/try.js"></script><script src="https://flisk.si/assets/bar.js" defer></script></body></html>`;
export const VOICE_TRY_CSP = "default-src 'none'; script-src 'self' https://flisk.si; frame-src 'self'; style-src 'unsafe-inline' https://flisk.si; img-src 'self' data: https://flisk.si; font-src https://raw.githubusercontent.com https://flisk.si; connect-src https://flisk.si; form-action 'none'; base-uri 'none'";
export const voiceTryResponse = (): Response => page(voiceTryHtml(), VOICE_TRY_CSP);
