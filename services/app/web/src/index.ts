// Entry point. Everything is configured by environment variables; see the README.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileStore } from "./file-store";
import { withSecurityHeaders } from "./security-headers";
import { createPortal, type GithubUser } from "./portal";

const production = process.env.NODE_ENV === "production";
const port = Number(process.env.PORT ?? 4000);
const publicUrl = (process.env.PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/$/, "");
const clientId = process.env.GITHUB_CLIENT_ID;
const clientSecret = process.env.GITHUB_CLIENT_SECRET;
const wantDev = process.env.FLISK_DEV_LOGIN === "1";

// Dev login signs you in as whoever `gh` is logged in as on this machine. It is for local runs only.
if (wantDev && production) {
  console.error("FLISK_DEV_LOGIN=1 is refused when NODE_ENV=production.");
  process.exit(1);
}
const devLogin = wantDev
  ? async (): Promise<GithubUser> => {
      const proc = Bun.spawn(["gh", "api", "user"], { stdout: "pipe", stderr: "pipe" });
      const out = await new Response(proc.stdout).text();
      if ((await proc.exited) !== 0) throw new Error("gh is not logged in: run `gh auth login`");
      return JSON.parse(out) as GithubUser;
    }
  : undefined;

const portal = createPortal({
  name: process.env.PORTAL_NAME ?? "Portal",
  publicUrl,
  upstreamUrl: (process.env.UPSTREAM_URL ?? "http://127.0.0.1:11434").replace(/\/$/, ""),
  store: fileStore(process.env.DATA_DIR ?? join(import.meta.dir, "..", "data")),
  indexHtml: () => readFileSync(join(import.meta.dir, "..", "public", "index.html"), "utf-8"),
  homeHtml: () => readFileSync(join(import.meta.dir, "..", "public", "home.html"), "utf-8"),
  asset: (path) => new Response(Bun.file(join(import.meta.dir, "..", "public", path))),
  allowedModels: (process.env.ALLOWED_MODELS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  login: process.env.LOGIN_PUBLIC_KEY ? { publicKey: process.env.LOGIN_PUBLIC_KEY, origin: process.env.LOGIN_ORIGIN } : undefined,
  github: clientId && clientSecret ? { clientId, clientSecret } : undefined,
  devLogin,
  allowedLogins: (process.env.ALLOWED_LOGINS ?? "").split(",").map((x) => x.trim()).filter(Boolean),
  bootstrapKey: process.env.BOOTSTRAP_API_KEY || undefined,
});

Bun.serve({ port, hostname: process.env.HOST ?? (production ? "0.0.0.0" : "127.0.0.1"), fetch: async (req) => {
  // The files Cloudflare serves without the Worker on the hosted site (run_worker_first in wrangler.toml).
  const path = new URL(req.url).pathname;
  if (/^\/(home|vendor)(\/[\w-][\w.-]*)+$/.test(path)) {
    const file = Bun.file(join(import.meta.dir, "..", "public", path));
    if (await file.exists()) return withSecurityHeaders(new Response(file, { headers: { "cache-control": "public, max-age=300" } }));
  }
  return portal.fetch(req);
} });
console.log(`Portal on ${publicUrl} (sign-in: ${process.env.LOGIN_PUBLIC_KEY ? "login.flisk.si" : clientId && clientSecret ? "own GitHub app" : "none"}, dev login: ${wantDev})`);
