---
status: accepted, except the limit for each person, which is proposed
date: 2026-12-26
---
# 0006. People bring their own AI account, and we give a little of our free model

The owner decided on 2026-12-26 that this belongs here, and not in an app such as Learn. Computers are decided in [Fleet](https://github.com/flisk-sh/fleet/blob/main/docs/adr/own-accounts.md) and [Host](https://github.com/flisk-sh/host/blob/main/docs/adr/own-accounts.md).

## Decision

1. **The normal way is a person's own account.** They save a key of OpenAI, Claude, OpenRouter, OpenCode Zen or Amazon Bedrock in the console. Their chat calls then run on that account. They pay for them, and the calls do not count in our shared limits.
2. **Everybody also gets a little of the free models that Flisk already runs.** No key of a provider is needed. When the day's part is used up, the answer says so.
3. **"Free" means what exists today:** our share of the free Workers AI allowance and the free OpenRouter models behind it. No paid service and no paid Cloudflare plan is added for this. `wrangler.toml` says that `flisk-wolf-large` needs the paid plan, so do not count on it as part of the free share.
4. **Apps do not decide this.** Learn, Chat and the others link here. They do not choose who pays or how much is free.

## How much is free

These limits exist (`services/app/web/wrangler.toml`, read on 2026-12-26):

| What | For one person or key a day | For everybody a day |
| --- | --- | --- |
| Chat (`flisk-wolf`, `flisk-wolf-chat`) | **No limit of its own** | 100 requests, then 100 on the free backup |
| Small chat model (`flisk-wolf-chat-lite`) | 300 a key | 2,000 neurons |
| Agent (`/v1/messages`) | 2,000 a key | Only the ceiling below |
| Pictures drawn | 6 a person | 40 |
| Pictures read | 10 a key | 50 |
| Speech to text | 20 a person | 200 |
| Text without a key, in Flisk's own apps | 40 a visitor | 400 |
| Speech without a key, in Flisk's own apps | 40 minutes a visitor | 60 minutes |

Over all of them stands this service's ceiling of 1,900 neurons a day ([ADR-0012](https://github.com/flisk-sh/.github/blob/main/docs/adr/0012-each-service-has-a-share-of-the-free-ai.md)). It does not change.

**Proposed, not built: 20 chat requests a day for each person.** The owner said "a little" and gave no number. Today one person can use all 100 shared requests. With 20, one person can take a fifth at most. The number is a guess, not measured. It should count by account, because one person may have 10 keys. The keys of Flisk's own services (chat, learn, bot, founder and grow) must stay outside it, because one such key answers many people. Building it needs the owner's yes to the number.

## What a saved account does not cover yet

Only `/v1/chat/completions` with the two chat models and `flisk-wolf-large` uses the saved account. The small chat model, the agent, pictures, speech and `/v1/choices` run on the free part, also for a person who saved a key.

## What does not change

[0002](0002-claude-login-runs-on-your-computer.md) keeps one kind of own account closed: the Claude plan a person is signed in to on their computer is offered only to people we name. That is about Anthropic's terms, not about who pays. A Claude API key works for everybody.

## Considered options

- **Only own accounts.** Rejected by the owner: a person could try nothing before opening an account somewhere.
- **A larger free part on a paid plan.** Rejected: there is no budget for it.
- **Each app decides.** Rejected by the owner: the same question would get a different answer in every app.

## Consequences

- Good: the cost to Flisk stays $0, whatever a person does on their own account.
- Good: a new app has nothing to decide. It uses this service.
- Bad: the free part is small and shared, so on a busy day it can be used up before a person's first question.
