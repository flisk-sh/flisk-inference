// Puts tinyasr's files where the site serves them: public/voice/tinyasr/<path>/. They are not in git (about 290 MB).
// Run before a deploy (.github/workflows/deploy.yml does) or to try the voice page here: node scripts/voice-files.mjs
// Every file comes from the one commit in src/voice-files.json and must have the SHA-256 written there. Cloudflare takes at most
// 25 MiB for one static file, and small parts load side by side: <name>.0, <name>.1, ... (public/voice/static/engine.js puts them together).
// Browsers keep these addresses for a year, so another `partBytes` needs another `path`.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const web = join(dirname(fileURLToPath(import.meta.url)), "..");
const list = JSON.parse(readFileSync(join(web, "src/voice-files.json"), "utf8"));
const out = join(web, "public/voice/tinyasr", list.path);

if (existsSync(out)) {
  console.log("voice files: already here");
} else {
  const half = `${out}.part`; // renamed at the end, so a run that stops half way is not taken for a finished one
  rmSync(half, { recursive: true, force: true });
  mkdirSync(half, { recursive: true });
  const work = Object.entries(list.files);
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let next = work.shift(); next; next = work.shift()) await take(half, ...next);
  }));
  renameSync(half, out);
}

async function take(dir, name, file) {
  const url = `https://raw.githubusercontent.com/${new URL(list.project).pathname.slice(1)}/${list.commit}/${file.from}`;
  let bytes;
  for (let i = 1; !bytes; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
      if (!res.ok) throw new Error(`${res.status}`);
      bytes = Buffer.from(await res.arrayBuffer());
    } catch (e) {
      if (i === 3) throw new Error(`${url}: ${e.message}`);
      await new Promise((ok) => setTimeout(ok, i * 2000));
    }
  }
  const sum = createHash("sha256").update(bytes).digest("hex");
  if (sum !== file.sha256) throw new Error(`${name}: its SHA-256 is ${sum}, not the one in src/voice-files.json`);
  for (let i = 0; i * list.partBytes < bytes.length; i++) writeFileSync(join(dir, `${name}.${i}`), bytes.subarray(i * list.partBytes, (i + 1) * list.partBytes));
  console.log(`voice files: ${name}, ${(bytes.length / 1e6).toFixed(1)} MB`);
}
