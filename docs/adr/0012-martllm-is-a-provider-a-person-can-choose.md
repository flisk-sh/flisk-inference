---
status: accepted
date: 2026-12-31
---
# 0012. MartLLM is a provider a person can choose, with their own key

The owner asked for this on 2026-12-31: add [MartLLM](https://martllm.com) to Inference as one of the channels.

## In short

- A person pastes their own MartLLM key in the console. Their calls then run on their own MartLLM balance.
- Flisk's free models do not use it. Nobody's prompt goes to MartLLM unless they chose it.

```
                                 ┌─> Flisk's free models ─> Workers AI ─(used up)─> OpenRouter free
 app ── Flisk key ──> Inference ─┤
                                 └─> the person's own account
                                       ├─> OpenAI, Claude, OpenRouter, OpenCode, Bedrock
                                       └─> MartLLM ──> independent seller ──> the model's maker or host
                                           (their key)  (may read the request)
```

## Context

MartLLM has one OpenAI-compatible address (`https://api.martllm.com/v1`) for models of many makers, paid from a prepaid balance of at least $5. It does not run the models: independent sellers serve each request with their own accounts, and its page says that the seller may be able to read it. Read on [martllm.com](https://martllm.com) on 2026-12-31.

## Decision

1. One entry in `PROVIDERS` (`src/providers.ts`), so `flisk-wolf` can run on it, with `deepseek/deepseek-v4.1-flash-1214` unless the person names another model.
2. One entry in `ACCOUNT_PROVIDERS` (`src/ai-accounts.ts`), so apps can call `/providers/martllm/v1` as in [0011](0011-one-list-of-ai-accounts.md). Its note says who may read a request.
3. One row in the public model list (`src/catalog.ts`), so that the console's picker offers it and takes the key. Chat leaves out rows with a key it does not know, so it does not show MartLLM yet.
4. The key is pasted and kept sealed like every other one. Replaced by [0018](0018-martllm-connects-with-one-approval.md): MartLLM does have a sign-in for other apps.

## Considered options

- **A paid backup behind Flisk's free models, on a key of ours.** Not done. It needs money on a Flisk account, against [0006](0006-own-account-first-and-a-little-free-model.md), and it would send people's prompts to sellers they did not choose. The owner can still decide this.
## Consequences

- Good: no cost to Flisk, and no change for anyone who does not choose it.
- Bad: a person needs a MartLLM account and balance first.

## What keeps it so

`tests/provider.test.ts` (the address and the field for the answer length) and `tests/catalog.test.ts` (the picker offers it).
