// AI logins: a person uses an AI account they already have, with no API key (docs/adr/0001, 0002, 0003). Each one is a local
// connector defined in flisk-sh/connectors (ADR 0121) and copied to ./connectors/; edit it there, then copy it here. An app
// (chat.flisk.si) asks for the rows below, adds them to its model list, and opens a row's `runner` page in a hidden iframe.
// A new login is one connector file plus an adapter in bridge/adapters.mjs; the app does not change.
import claudeLocal from "./connectors/claude-local.json";

export interface AiLogin {
  id: string;
  provider: string; // the logo an app shows
  providerName: string;
  models: { id: string; name: string; description: string }[]; // id: what the bridge passes to the program
  setup: string; // one line for the person: what to do before the first message
}

/** The program on the person's computer. One fixed port, because the runner's CSP has to name it. Same port in bridge/core.mjs. */
export const BRIDGE_URL = "http://127.0.0.1:17821";
/** The apps that may put the runner in an iframe. Exact origins: other *.flisk.si sites show pages that visitors wrote. */
export const LOGIN_APPS = ["https://chat.flisk.si"];

// The connectors copies, one per login. The runner address in them is the public one; the rows use the address asked on.
export const AI_LOGINS: AiLogin[] = [claudeLocal].map((c) => c.login);

/** True for a GitHub login named in AI_LOGIN_OWNERS ("ann,bob"). Unset means nobody, so a login is off until somebody is named. */
export const isLoginOwner = (login: string | null, owners = ""): boolean =>
  !!login && owners.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean).includes(login.toLowerCase());

/** The model rows for one person, in the shape of the model list (catalog.ts) plus `login`, `runner` and `setup`. */
export const loginRows = (origin: string) =>
  AI_LOGINS.flatMap((l) => l.models.map((m) => ({ id: `login:${l.id}:${m.id}`, name: m.name, provider: l.provider, providerName: l.providerName, description: m.description, login: l.id, model: m.id, runner: `${origin}/ai-login`, setup: l.setup })));

// Which rows are shown is decided by a header the app's server sends. It is not what keeps a login safe: the bridge's own token is.
export const aiLoginsResponse = (req: Request, owners?: string): Response =>
  Response.json({ object: "list", data: isLoginOwner(req.headers.get("x-flisk-login"), owners) ? loginRows(new URL(req.url).origin) : [] }, { headers: { "cache-control": "no-store" } });
