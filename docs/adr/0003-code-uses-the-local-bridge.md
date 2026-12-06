---
status: proposed
date: 2026-12-06
---
# 0003. flisk-code may call the local AI bridge, if the person turns it on

## Context

[ADR 0002](0002-claude-login-runs-on-your-computer.md) lets chat.flisk.si use the Claude the person is signed in to, through a small program on their computer (`bridge/ai-bridge.mjs`, `http://127.0.0.1:17821`). The bridge answers only inference's own page: exact `Host`, exact `Origin`, a secret token.

flisk-code is a local coding agent. Its server runs on the same computer, on a port such as `http://127.0.0.1:3000`. It would like to use the same Claude without an API key. Today the bridge says no, because that origin is not inference's page.

The open question from ADR 0002 is still open: Anthropic's pages do not say whether a small local program may drive the unmodified `claude -p` for the same person who signed in. This ADR does not answer it. It is our reading, not legal advice.

## Decision

- A new flag, `--allow-origin <origin>`, names one more origin the bridge will answer. It can be repeated.
- **Off by default.** With no flag the bridge behaves exactly as in ADR 0002: inference's page only. The flag is typed by the person on their own computer; nothing in a browser, a server or a config we host can set it.
- **For named people only.** It is a local opt-in on top of ADR 0002, which already limits the rows in chat to the GitHub logins in `AI_LOGIN_OWNERS`. Nobody else is told about it. Opening it to everyone needs Anthropic's written approval first, and a new ADR.
- An allowed origin must be `http://127.0.0.1:PORT` or `http://localhost:PORT`, with an explicit port. https, wildcards, paths, other hosts, other loopback names and the bridge's own port are refused when the program starts.
- Plain chat only, as before: no tools, files, web or computers. The same limits apply (one answer at a time, two minutes, 120 an hour), shared with the browser.

### How the checks apply to a server

| Check | Browser (inference) | Local server (allowed origin) |
|---|---|---|
| `Host` | exactly `127.0.0.1:17821` | the same, unchanged |
| `Origin` | exactly inference's page | must be one of the allowed origins. A missing `Origin` is refused, so one rule covers everyone. A server sets the header itself |
| Token | `Authorization: Bearer <token>` on every call, mandatory | the same, mandatory |
| CORS answer | the exact origin, never `*` | the exact origin that matched |

`Origin` is not a secret: any program on the computer can send any value. For a server it only says who it claims to be, and stops a browser page from another site, which cannot choose its `Origin`. The token is what keeps other programs out, and it stays mandatory.

### Where the token is

The bridge keeps the token in `~/.flisk-ai-bridge/token`, mode 0600 in a 0700 folder. When started with `--allow-origin` it prints that path. A local program may read the file with the owner's permission; the person decides which program that is. The program should read it at each start, so `--rotate` cuts it off at once.

### Risks

| Risk | Guard |
|---|---|
| A website calls the bridge pretending to be flisk-code | A page cannot set `Origin`; `Host` is exact; the token is needed |
| Another program on the computer reads the token | File mode 0600 and the owner's folder. Any program running as the same person can read it: that is the same trust as their shell. `--rotate` to cut it off |
| A wildcard or a public https origin is allowed by mistake | Refused at start-up: only loopback `http` with a port |
| A web page on an allowed `localhost` port is hostile (another app took that port) | The person names the port; only a program that owns it can send that origin from a browser, and it still needs the token |
| flisk-code stores or forwards the token | It must read it from the file at each start and keep it in memory only. See the flisk-code docs |
| Use grows past one person's plan | The same one-answer-at-a-time, two-minute and 120-an-hour limits |
| Anthropic's terms do not allow it | **Open.** See Context. The bridge is off by default and for named people only |

## Considered options

- **Store a Claude token on a Flisk server, or in flisk-code's server.** Rejected. Anthropic does not allow collecting or storing the login, and a server holding it could be breached.
- **Let the server skip `Origin` and use the token only.** Rejected. Two rules are harder to review than one, and a browser without `Origin` on some requests would slip through.
- **Allow any loopback origin by default.** Rejected. Off by default is the point; the person must name the port.
- **Allow `https` or a wildcard origin.** Rejected. A public site would then be able to reach a program on the computer.
- **A second bridge or port for servers.** Rejected. More to run and explain for the same guards.
- **An explicit `--allow-origin` on the same bridge (chosen).**

## Consequences

- Good: flisk-code can use the person's own Claude without a key, and nothing leaves the computer except through `claude`.
- Good: with no flag, nothing changes for anyone.
- Bad: the person must start the bridge with the flag and give flisk-code the token path. A port change means restarting the bridge.
- Bad: a program running as the same person can read the token. This is the cost of a local secret.
- Neutral: the terms question stays open. If Anthropic says no, we remove the flag.
