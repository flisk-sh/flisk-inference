---
status: accepted
date: 2026-12-06
---
# 0001. Inference owns every AI login; apps only use them

An AI login lets a person use an AI account they already have, with no API key to paste. Claude is the first; more will follow.

## Context

Chat needs a Claude login and will need others. Chat's rule is already "AI reaches chat only through inference" (`docs/ai-via-inference.md` in flisk-sh/chat). If each app wrote its own login, every new login would change every app.

## Decision

Everything about an AI login lives in this repository: its definition (`services/app/web/src/ai-logins.ts`), the page that talks to it (`/ai-login`), the pairing secret (kept in the visitor's browser under inference's origin) and the local program (`bridge/`).

An app does two things and knows nothing else:

1. It asks `GET /v1/ai-logins` (server to server, with the header `x-flisk-login`) and adds the rows it gets to its model list.
2. When the person picks such a row, it opens the row's `runner` page in a hidden iframe and talks to it with the same messages as `/browser-model` (`generate`, `stop`; `delta`, `done`, `error`).

A new login is one entry in `ai-logins.ts` plus, for a local program, one adapter in `bridge/adapters.mjs`. No app changes.

## Considered options

- **The connectors repository.** Its gateway answers with whole JSON, has no streaming, runs on Cloudflare (which cannot reach a person's computer) and asks a person to approve spending calls. Connectors ADR 0114 and 0115 (proposed) keep model calls out of it for the same reasons.
- **The chat repository.** Fastest for one login, but it breaks chat's own rule and has to be repeated for each app.
- **This repository (chosen).** It already lists models for apps and already runs models in an iframe on its own origin.

## Consequences

- Good: chat holds no Claude code, token, port or address. A login can be added or switched off here alone.
- Good: the pairing secret stays on inference's origin, so a script on chat's page cannot read it.
- Bad: an app's login rows depend on inference being up. If it is not, the rows are missing and the rest of the app works.
- Bad: two repositories release in order: inference first, then the app.
- Neutral: OpenRouter's sign-in and the pasted keys still live in chat. They move here when they are next changed.
