---
status: accepted
date: 2026-12-06
---
> Amended by [0003](0003-code-uses-the-local-bridge.md): an explicit `--allow-origin` flag lets a local server (Flisk Code) call the bridge. The default below is unchanged.

# 0002. The Claude login runs on your own computer, for named people only

## Context

Anthropic has no "Sign in with Claude" for other sites. Its pages, read on 2026-12-06, say third-party developers may not offer claude.ai login unless previously approved, and may not collect, store or pass on those credentials ([legal and compliance](https://code.claude.com/docs/en/legal-and-compliance), [Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview)). They do let a person sign in to the unmodified Claude Code program with their own plan. They do not say whether a small local program may drive it for that same person. This is our reading, not legal advice.

## Decision

- A small program on the person's computer (`bridge/ai-bridge.mjs`) runs the official, unmodified `claude -p`. Claude keeps its own login. No Flisk code reads, copies or sends it.
- The path is: app page, inference's `/ai-login` iframe, `http://127.0.0.1:17821`, `claude`. No Flisk server sees the messages.
- **Off by default.** Chat shows the rows only to GitHub logins in the Worker variable `AI_LOGIN_OWNERS`. This is a way to keep the feature to its owners, not access control: `/v1/ai-logins` reads a header that any client can send, and `/ai-login` is a public page. Both hold no secret; the bridge's own token and origin check are what protect the login. Opening it to everyone needs Anthropic's written approval first, and a new ADR.
- Plain chat only: no tools, files, web or computers.

### How the bridge stays safe

| Risk | Guard |
|---|---|
| Another site calls the bridge | Listens on 127.0.0.1 only; exact `Host` and `Origin` (inference only); secret token on every call |
| A message makes Claude act on the computer | `--tools ""`, no MCP, no slash commands, no user settings or hooks; the run is killed if Claude reports any |
| A message such as `@/Users/me/secret` makes Claude read that file. **Seen in testing, with tools off** | Attachments switched off in the environment, and every `@` broken with a zero-width space (removed again from the answer) |
| An API key in the shell is billed instead of the plan | The child gets a short list of variables; keys are not on it |
| Runaway use | One answer at a time, two minutes each, 120 an hour |

## Considered options

- **Store a Claude token on our server.** Not allowed by Anthropic.
- **The program dials out to a Flisk server.** Works in every browser, but all messages pass through us and our server could command the person's computer.
- **A local program the page calls (chosen).**

## Consequences

- Good: no key to paste, and the login never leaves the computer.
- Bad: works in Chrome (tested on 158) after the person allows local access once. WebKit blocked it in testing, so expect Safari not to work. Firefox is untested.
- Bad: the program must be running. Windows is untested.
- Neutral: usage counts against the person's own Claude plan.
