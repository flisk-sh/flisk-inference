---
status: accepted
date: 2026-12-27
---
# 0009. The home page shows every kind of model behind one key

The owner approved this on 2026-12-27, after seeing [a design to click through](https://claude.ai/artifact/Vbhceeiy2T3ATZ97HosNwY), and asked for the shared Flisk footer under it.

## Context

The home page presented Inference as one free model that writes Flisk's `service.json` files. That is where it started. Today one key reaches chat, a coding agent, short decisions, pictures in and out, and speech, and a person can put their own OpenAI, Claude, OpenRouter, OpenCode Zen or Bedrock account behind it ([ADR 0006](0006-own-account-first-and-a-little-free-model.md)). A visitor could not see any of that.

The owner likes how [treg.to](https://treg.to/) explains such a product: one large picture of a request that finds its way, then the parts of it one at a time.

## Decision

1. **The first screen shows the idea.** One key goes from your app into Inference and out to nine kinds of model, one after another. A tap on a kind sends a request there.
2. **Then, in this order:** every model by kind, your own account with nothing added to the price, the Flisk apps that run on it, how a busy model is skipped, the free limits, what is kept of a call with the code for each kind, and the makers.
3. **The page says what is not here yet.** A model that Chat, Search or Translate still calls itself is listed as "called by" that app.
4. **We take the way of explaining, not the work.** Text, colours, marks and code are ours. Nothing is copied from treg.to.
5. **The home page and the console are two pages.** `public/home.html` answers `/` and `/zh/`; `public/index.html` answers when the address has a `section`. The use cases, the five real runs and the test results moved to the console's Use cases page, which needs no sign-in. Old links to them (`/#demos`, `/#jobs`, `/#how`) go there.
6. **The shared parts stay shared:** the [Flisk bar](https://github.com/flisk-sh/gel/blob/main/docs/adr/0030-every-flisk-page-carries-the-shared-header.md), the Flisk footer in place of our own, Flisk Sans and JetBrains Mono. One more font, Handjet, draws only the few words in pixels. It is a picture made of letters, so [Flisk Sans as the one typeface](https://github.com/flisk-sh/flisk-themes/blob/main/docs/adr/0001-flisk-sans-is-the-one-typeface.md) still holds for text.
7. **The page never waits for the 3D tile.** three.js (about 150 KB on the wire) loads after everything else. Until then, and without WebGL, a flat star stands in its place. With `prefers-reduced-motion` nothing moves.
8. **Everything is served from here:** three.js, Handjet and the makers' logos are in `public/vendor/`, with their licences. The logos name whose model it is and nothing more.

## Alternatives

- **Restyle the old page and keep its text.** Rejected: the text was the problem.
- **Keep one file for the home page and the console.** Rejected: the console would carry the home page's styles, and the home page would wait for the console's script.
- **A film instead of 3D.** Rejected: it is larger, has one colour scheme and cannot answer a tap.
- **Read the limits from the API when the page opens.** Not now: the page would jump. A test compares them with the settings instead.

## Consequences

- A new model, limit or app has to be added to `public/home/data.js` too. `tests/home.test.ts` fails when a limit in `wrangler.toml` or the number of spare models no longer matches. The names of the models are not checked.
- New text needs its Chinese in `src/home-zh.ts`; `tests/zh.test.ts` fails without it.
- The shared footer is in English on the Chinese page too.
- The same style is meant for Fleet, Host, Code and Run My Agents. Each decides it in its own record.
