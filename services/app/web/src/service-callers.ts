// Which Flisk services may call this service for a person with a signed token, and for what (flisk-sh/connectors ADR 0129, 0132 and 0156).
// A change here changes who can make and revoke a person's keys: keep each list to what the caller uses.
// The public keys are Worker secrets that flisk-sh/secrets sets (FS1_PUB_<CALLER>_<time>). A caller without one is refused.
import type { D1 } from "./d1-store";
import * as jwt from "./service-jwt.js";

export const CALLERS = {
  // The platform. A key is made or revoked only by a button the person pressed there. It never reads a key again, and never sees the
  // key of the person's own AI provider.
  platform: { actions: ["usage_read", "key_list", "key_create", "key_revoke"], why: ["person"] },
  // The sign-in of an app on the person's own computer, such as Flisk Code (ADR 0156). It makes one key when the person allowed the app, and
  // revokes that key when the connection ends. It never lists keys or reads usage. "cleanup": the connection ended.
  connectors: { actions: ["key_create", "key_revoke"], why: ["person", "cleanup"] },
  // Flisk Code in the browser (flisk-sh/code ADR-189). It makes one key when a signed-in person's cloud computer starts, so their first
  // message works, and revokes it when they delete the computer. It never lists keys or reads usage.
  code: { actions: ["key_create", "key_revoke"], why: ["person", "cleanup"] },
  // Flisk Search writes an answer with sources for the person whose key called it (ADR 0172). It is one of that person's free chat requests, on
  // the chat model only. It never runs on the person's own AI provider, and sees no key and no usage.
  search: { actions: ["answer"], why: ["person"] },
};

const ROUTES: [string, RegExp, string][] = [
  ["GET", /^\/api\/usage$/, "usage_read"],
  ["GET", /^\/api\/keys$/, "key_list"],
  ["POST", /^\/api\/keys$/, "key_create"],
  ["DELETE", /^\/api\/keys\/[0-9a-f]+$/, "key_revoke"],
  ["POST", /^\/v1\/chat\/completions$/, "answer"],
];
/** The action a route runs, or null: every other route has none, so no service token opens it. */
export const actionOf = (method: string, path: string) => ROUTES.find(([m, re]) => m === method && re.test(path))?.[2] ?? null;

/** Runs once per token, so a copied token cannot make a second key. */
export async function firstUse(db: D1, { jti, exp }: { jti: string; exp: number }, now: number) {
  await db.prepare("DELETE FROM inference_once WHERE expires <= ?").bind(now).run();
  const row = await db.prepare("INSERT OR IGNORE INTO inference_once (state, expires) VALUES (?, ?) RETURNING state").bind(`fs1:${jti}`, exp).first();
  return row !== null;
}

export type ServicePerson = { login: string; id: number; caller: string } | { refused: string };

/** null when the request carries no service token. Else the person it is for, or why it was refused. */
export async function servicePerson(req: Request, env: { DB: D1; PUBLIC_URL: string }, now = Math.floor(Date.now() / 1000)): Promise<ServicePerson | null> {
  try {
    const token = jwt.serviceJwtOf(req);
    if (!token) return null;
    const got = await jwt.verifyServiceJwt(token, { callers: jwt.callersWithKeys(CALLERS, env), aud: env.PUBLIC_URL, action: actionOf(req.method, new URL(req.url).pathname), now });
    // People are kept by GitHub's number here. A name alone does not say whose keys these are.
    if (!got.githubId) return { refused: "no_github_id" };
    if (req.method !== "GET" && !(await firstUse(env.DB, got, now))) return { refused: "used" };
    console.log(JSON.stringify({ service: got.iss, login: got.login, action: got.action, jti: got.jti }));
    return { login: got.login, id: got.githubId, caller: got.iss };
  } catch (err) {
    if (err instanceof jwt.ServiceJwtError) return { refused: err.reason };
    throw err;
  }
}
