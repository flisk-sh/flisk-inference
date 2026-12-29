# Adding a model

Chat models: pick the kind that matches who pays. For speech to text see [Adding a voice model](adding-a-voice-model.md).

## 1. A model the visitor pays for (their own provider key)

Example: Amazon Ergo on Amazon Bedrock. Needs no secret on our side; the key is sealed per user and never leaves `providers.ts`.

1. Find the provider's OpenAI-compatible chat endpoint and the exact model ID in the provider's own docs. Do not guess either.
2. If the provider is new, add it to `PROVIDERS` in `services/app/web/src/providers.ts`: `label`, full `…/chat/completions` URL, `defaultModel`, `tokenParam` (`max_tokens` or `max_completion_tokens`) and a `keyHint`. Also add its id to the `key` union in `src/catalog.ts`.
3. Add the model to `CATALOG` in `src/catalog.ts`: `id` (public name), `provider`, `key` (the `PROVIDERS` id), `model` (the provider's ID), `price`, `tags`, and `new: true` for a fresh release. Move `new` off older models.
4. Tests: add the provider to the own-account loop in `tests/provider.test.ts`, and a catalog assertion in `tests/catalog.test.ts`. Note the doc and date the model ID was checked against.
5. `bun test` in `services/app/web`.
6. Optional: a logo in `src/picker-logos.ts` (keys are the provider id). Without one the picker shows no logo.

Chat (chat.flisk.si) reads the catalog, so no chat change is needed.

## 2. A model we run for free (Workers AI)

Follow `flisk-wolf-large` (#60): `*_MODEL` / `*_BASE_MODEL` vars in `wrangler.toml`, the env fields, `RATES` and `overrides`/`allowedModels`/`dailyNeurons` in `src/worker.ts`, and a test in `tests/workers-ai.test.ts`. Remember the cost: it spends the shared daily neuron budget.

## 3. An overflow gateway Flisk pays for (OmniRoute)

When the free Workers AI allowance is used up, the same `/v1` calls can run on an OpenAI-compatible gateway with the operator's key. No catalog entry and no `PROVIDERS` row: it is the `overflow` upstream in `src/worker.ts`, built by `gatewayOverflow` in `src/openai.ts`.

1. Host the gateway on a public https address (a Worker cannot reach `localhost`). Create one gateway key and set its spend limit there.
2. `bunx wrangler@4 secret put OMNIROUTE_API_KEY`, and set the var `OMNIROUTE_BASE_URL` (https only; anything else turns the overflow off). Optional: `OMNIROUTE_MODEL` (default `auto`, or a combo name) and `OMNIROUTE_DAILY_LIMIT` (extra requests a day, default 100).
3. It wins over `OPENAI_API_KEY` when both are set. Unset the secret to switch back.
4. Allow only providers whose terms permit shared use. No cookie or consumer-subscription routes.
5. Tests: `tests/openai.test.ts` (`gatewayOverflow`). `bun test` in `services/app/web`.
