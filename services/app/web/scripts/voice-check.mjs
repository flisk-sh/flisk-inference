// Tries the voice page in a real browser with a recorded voice. The unit tests cannot hear; this can.
//   node scripts/voice-files.mjs
//   bunx wrangler@4 dev --port 8787
//   node scripts/voice-check.mjs <recording.wav> "<words it must hear>" [address] [language]
// Needs Playwright with Chromium. The backup is answered by this script, so no model on a server runs.
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");

const [wav, words, at = "http://localhost:8787", lang = "en"] = process.argv.slice(2);
if (!wav || !words) throw new Error('usage: node scripts/voice-check.mjs <recording.wav> "<words>" [address] [language]');
const browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${wav}%noloop`] });
try {
  const page = await (await browser.newContext()).newPage();
  let sent = 0;
  const said = (re) => page.waitForFunction((s) => new RegExp(s).test(document.getElementById("say").innerText), re, { timeout: 90_000 });
  const must = (ok, what) => { console.log(ok ? "ok  " : "FAIL", what); if (!ok) process.exitCode = 1; };

  const fresh = async (parts) => { // a page with nothing kept; `parts` says what happens to the language pack
    await page.context().route("**/v1/guest/transcribe*", (r) => { sent++; return r.fulfill({ json: { text: "by the server" } }); });
    await page.context().route("**/voice/tinyasr/**", parts);
    await page.goto(`${at}/voice`);
    await page.evaluate(async () => { for (const k of await caches.keys()) await caches.delete(k); });
    await page.reload();
    await page.selectOption("#lang", lang);
    sent = 0;
  };
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

  await fresh(() => {}); // it never comes
  await page.click("#mic");
  await said("Written by Flisk");
  must(sent > 0 && (await page.inputValue("#q")).startsWith("by the server"), "while the pack loads, the server writes");

  await page.context().unrouteAll();
  await fresh(async (r) => { await wait(3000); await r.continue(); });
  await page.click("#mic");
  await said("Written on this device");
  must(sent === 0 && (await page.inputValue("#q")).toLowerCase().includes(words.toLowerCase()), "when the pack comes while the person talks, this device writes all of it");

  await page.context().unrouteAll();
  await page.context().route("**/v1/guest/transcribe*", (r) => { sent++; return r.fulfill({ json: { text: "by the server" } }); });
  await page.reload();
  await page.selectOption("#lang", lang);
  sent = 0;
  await page.click("#mic");
  await said("Written on this device");
  const heard = await page.inputValue("#q");
  console.log(`     heard: ${heard}`);
  must(heard.toLowerCase().includes(words.toLowerCase()), "the next time, this device writes the right words");
  must(sent === 0, "and no sound leaves it");
} finally { await browser.close(); }
