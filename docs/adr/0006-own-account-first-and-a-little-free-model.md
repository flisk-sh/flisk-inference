---
status: accepted
date: 2026-12-26
---
# 0006. People bring their own AI account, and we give a little of our free model

The owner decided on 2026-12-26 that this belongs here, and not in an app such as Learn. Computers are decided in [Fleet](https://github.com/flisk-sh/fleet/blob/main/docs/adr/own-accounts.md) and [Host](https://github.com/flisk-sh/host/blob/main/docs/adr/own-accounts.md).

## Decision

1. **The normal way is a person's own account.** They save a key of OpenAI, Claude, OpenRouter, OpenCode Zen or Amazon Bedrock in the console. Their chat calls then run on that account. They pay for them, and the calls do not count in our shared limits.
2. **Everybody also gets a little of the free models that Flisk already runs.** No key of a provider is needed. When the day's part is used up, the answer says so.
3. **"Free" means what exists today:** our share of the free Workers AI allowance and the free OpenRouter models behind it. No paid service and no paid Cloudflare plan is added for this. `wrangler.toml` says that `flisk-wolf-large` needs the paid plan, so do not count on it as part of the free share.
4. **Apps do not decide who pays or how large the free part is.** Learn, Chat and the others link here. An app may still share its part fairly among its own visitors, as [Chat does](https://github.com/flisk-sh/chat/blob/main/docs/adr/0029-everyone-gets-their-own-free-answers.md).

## How much is free

These limits exist (`services/app/web/wrangler.toml`, read on 2026-12-26):

| What | For one person or key a day | For everybody a day |
| --- | --- | --- |
| Chat (`flisk-wolf`, `flisk-wolf-chat`) | **20 a person**, over all their keys (below) | 100 requests, then 100 on the free backup |
| Small chat model (`flisk-wolf-chat-lite`) | 300 a key | 2,000 neurons |
| Agent (`/v1/messages`) | 2,000 a key | Only the ceiling below |
| Pictures drawn | 6 a person | 40 |
| Pictures read | 10 a key | 50 |
| Speech to text | 20 a person | 200 |
| Text without a key, in Flisk's own apps | 40 a visitor | 400 |
| Speech without a key, in Flisk's own apps | 40 minutes a visitor | 60 minutes |

Over all of them stands this service's ceiling of 1,900 neurons a day ([ADR-0012](https://github.com/flisk-sh/.github/blob/main/docs/adr/0012-each-service-has-a-share-of-the-free-ai.md)). It does not change.

**These are limits, not promises.** Chat estimates that 1,900 neurons are about 5 answers with its full rules. The free OpenRouter account behind them gives 50 requests a day.

**One person gets up to 20 free chat requests a day.** The owner decided the number on 2026-12-26. Before that, one person could use all 100 shared requests. With 20, one person can take a fifth at most.

- **It is the number Chat already uses:** 20 tasks a day for a signed-in person and 10 for a guest (Chat's ADR 0029, accepted on 2026-12-26). The two are counted apart. Chat counts tasks, and one task can take several requests here.
- **It counts by account,** because one person may have 10 keys.
- **The keys of Flisk's own services stay outside it** (chat, learn, bot, founder and grow). One such key answers many people, so 20 would stop Chat for everybody. Chat's own limits hold there. The account that made the keys is outside too, with all its keys.
- **It first only counted.** The accounts outside it are listed in `OUR_ACCOUNTS`, and nobody wrote down which account made which app's key. `GET /api/person-limit` shows, in numbers only, if a request of an app counts under `ours`. A live request of each of the five apps did, so refusing is on. `PERSON_LIMIT_REFUSES = "0"` goes back to counting.
- **The count is one small row for each person a day, in D1.** A request writes it once, in the same statement that checks it. A refused request writes nothing. If only this count fails, the request goes through, because the shared limits still hold.
- A request that got no answer is given back.
- **Flisk Search asks for a person** when their key of Search calls `/v1/answer` ([connectors ADR 0172](https://github.com/flisk-sh/connectors/blob/main/docs/adr/0172-search-asks-inference-for-an-answer.md)). It is one of their 20, and never runs on their saved account.

## What a saved account does not cover yet

Only `/v1/chat/completions` with the two chat models and `flisk-wolf-large` uses the saved account. The small chat model, the agent, pictures, speech and `/v1/choices` run on the free part, also for a person who saved a key.

## What does not change

[0002](0002-claude-login-runs-on-your-computer.md) keeps one kind of own account closed: the Claude plan a person is signed in to on their computer is offered only to people we name. That is about Anthropic's terms, not about who pays, and [Chat's ADR 0030](https://github.com/flisk-sh/chat/blob/main/docs/adr/0030-connect-the-ai-you-already-have.md) says the same for its website. A Claude API key works for everybody.

## Considered options

- **Only own accounts.** Rejected by the owner: a person could try nothing before opening an account somewhere.
- **A larger free part on a paid plan.** Rejected: there is no budget for it.
- **Each app decides who pays.** Rejected by the owner: the same question would get a different answer in every app.

## Consequences

- Good: the cost to Flisk stays $0, whatever a person does on their own account.
- Good: a new app has nothing to decide. It uses this service.
- Bad: the free part is small and shared, so on a busy day it can be used up before a person's first question.
