# Adding a model

Two kinds of model. Pick the one that matches who pays.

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
