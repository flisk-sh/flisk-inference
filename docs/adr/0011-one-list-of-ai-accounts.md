---
status: accepted
date: 2026-12-30
---
# 0011. One list of a person's AI accounts, kept here and used by every app

The owner asked for this on 2026-12-30: one-press sign-in with OpenCode and OpenRouter in Flisk Code, no keys made by hand, and "every AI that Flisk Code uses, everything through inference". It carries out [0001](0001-inference-owns-ai-logins.md) for providers on the internet.

## In short

- **If it is AI, it goes to Inference.** Connectors keeps the logins of everything else.
- A person signs in once at the provider. Inference keeps the login, renews it and sends the calls. An app holds only the person's Flisk key.
- An app asks for the list of providers. A new provider is one entry here and no release of an app.

```
 SETUP (once)
 app > Connect ──> /connect/<provider> ──> sign in at the provider
                          └─> ai_accounts (one list, a secret of its own)

 EVERY QUESTION
 app ── Flisk key ──> /providers/<provider>/v1 ─┬─> OpenRouter
  GET /v1/ai-accounts says what to show         ├─> OpenCode Go
                                                └─> OpenAI, Claude, ... (pasted key)
                               └─> Flisk Usage (counts, no text)
```

## Decision

1. **One table, `ai_accounts`:** several providers for each person, from a sign-in or a pasted key. `provider_keys` stays and says only which provider and model the person chose for the shared model names. A key saved there before moves over when the person's list is next read.
2. **A secret of its own, `AI_ACCOUNTS_KEY`.** Before, saved keys were sealed with the session secret, so changing that would have lost them. Each row has its own derived key and opens only as the row it was written as. Without the secret this whole part is off. The secret is made once and never rotated by itself; replacing it means that everybody connects again.
3. **Sign-ins.** OpenRouter: OAuth with PKCE, the try bound to the signed-in person by a signed cookie. OpenCode: OAuth's device flow, with the client id `flisk-code`. `?as=<GitHub name>`, which is already in the address the list gives, keeps the browser and the app on the same person.
4. **A refresh token works once,** so one request renews and the others wait or use the old token. If the provider is down, the account stays. If it ended the login, we forget it and say "connect again".
5. **Calls pass through unchanged,** with tools and streams, up to 4 MB. The older way (a saved provider behind `flisk-wolf`) keeps only text. A login goes only to the provider's fixed address, and a redirect is never followed.
6. **The answer of a provider's 401 is 403 here,** because 401 would tell an app that the Flisk key is wrong.
7. **A key that answers other people** (Flisk Chat's, with `x-flisk-usage-for`) can never use an account.
8. **What we count:** tokens for each provider and model go to Flisk Usage as the person's own account. A provider's failure, limit or slow start goes to Flisk Traces with the provider in the route. Never a prompt.

## What stays on the person's computer

- **Claude on this computer** is a program there ([0002](0002-claude-login-runs-on-your-computer.md)).
- **The ChatGPT plan** of Flisk Code is a personal sign-in to a plan, not an API account. We do not put it on a server.

## Considered options

- **The app signs in and keeps the login** (flisk-sh/code pull request 767, first version). Works without us, but every app repeats it, and the login lies on every computer.
- **Connectors keeps the login, Inference uses it.** One vault for everything, but every model call would need a second service, and 0001 and connectors ADR 0135 decided against it.
- **Inference gives the login to the app, which calls the provider itself.** One hop less, but the login leaves our server and nothing is counted.

## Consequences

- Good: connect once, use it in every Flisk app.
- Bad: when Inference is down, these providers are down for Flisk apps too. Code says so and offers what runs on the computer.
- Bad: the text of these calls passes through our Worker. It is not kept or logged.
- Open: OpenRouter also limits by address, and our calls share Cloudflare's. Not measured. Traces shows the 429s.
- Open: OpenRouter allows 50 free requests a day, or 1,000 after buying 10 credits. A coding task can use 50 quickly, so the list says it before a person connects.
- Fireworks (Nexus in Flisk Code) has no sign-in, so the app hands over the key the person already has: `PUT /v1/ai-accounts/fireworks`.
- Next: Chat's own OpenRouter sign-in.
