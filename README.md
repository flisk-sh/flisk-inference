# Flisk Inference

The API, console and landing page behind **[inference.flisk.si](https://inference.flisk.si)**: sign in with GitHub, create API keys, see usage, and call a small model that writes and repairs Flisk `service.json` files through an OpenAI-compatible `/v1` endpoint.

Built on [flisk-template-portal](https://github.com/flisk-sh/flisk-template-portal). The model and how good it is: [flisk-model](https://github.com/flisk-sh/flisk-model).

## What is here

- **Landing page** with live model status, code samples (curl, Python, Node) and an honest results table.
- **Console:** overview with a 30-day chart, API keys (shown once, stored as hashes), per-key usage, docs.
- **API:** `POST /v1/chat/completions` and `GET /v1/models`, one model, 30 requests a minute per key (best-effort: counted in each Worker instance's memory, so the real limit can be higher when requests reach several instances), 1,024 output tokens, no streaming.
- **Safe by default:** GitHub sign-in limited to an allowlist, signed cookies, cross-origin writes refused, rate limits, a body size cap. 25 tests.

## Structured choices: `POST /v1/choices`

For chat.flisk.si. The caller sends a short text (the **state**) and questions, each with instructions and criteria. The model picks one criteria key per question, with a confidence. Same Bearer key as `/v1/chat/completions`. The state is data, never instructions: it sits in its own block and the model is told to ignore instructions inside it.

```json
{"state": "draw a cat in a hat",
 "questions": {"image_or_not": {"instructions": "Is the user asking for a picture?", "criteria": {"image": "asks for a picture", "text": "asks for words only"}}},
 "model": "flisk-choices"}
```

- **Limits:** state 1 to 1,000 characters; `questions` at most 3,000 characters of JSON; `model` optional and only `flisk-choices`; the model answers in at most 600 tokens and within 3 seconds.
- **200:** `{"answers": {"image_or_not": {"choice": "image", "confidence": 0.93}}}`. A question is left out when the model did not answer it, its choice is not a criteria key, or its confidence is not a number from 0 to 1.
- **Errors:** `{"error": {"code": ..., "message": ...}}`. `400 invalid_request` (bad body or over a limit), `401 unauthorized`, `429 budget_exhausted` (the day's choices cap is used up; resets 00:00 UTC), `429 rate_limited`, `502 unparseable` (the model answered without JSON), `502 upstream_error`, `504 timeout` (no answer in 3 seconds; the call is aborted).
- **Config** (`services/app/web/wrangler.toml`): `CHOICES_BASE_MODEL` (default `@cf/meta/llama-3.2-3b-instruct`, not yet confirmed in the Workers AI catalog) and `CHOICES_DAILY_LIMIT` (default 100 calls a day, all keys). It has its own budget: its calls do not count in the chat totals or neurons, and chat does not use its cap. Its calls still draw on the account's free neuron allowance. Apply migration `0005_choice_days.sql` before deploying.
- Tests use a mocked model: they prove the plumbing, not that a real model answers well (`tests/choices.test.ts`).

## Examples

- **[`examples/ci/suggest-fixes.sh`](examples/ci/suggest-fixes.sh):** runs `flisk config verify --json` and, for each rejected `service.json`, asks the model for the smallest fix and writes it next to the file as `service.json.suggested` with a diff. Needs `FLISK_INFERENCE_KEY`, `curl` and `jq`. Post the suggestion for review; do not merge it unread.
- The landing page's **See it work** section shows five real runs (write, a one-shot job, repair, asking the docs, and this CI script), each checked with `flisk config verify`.

## Run it

```bash
cd services/app/web && bun install
FLISK_DEV_LOGIN=1 UPSTREAM_URL=http://127.0.0.1:11434 ALLOWED_MODELS=flisk-wolf bun run dev
```

Open <http://localhost:4000>. To host it on a server, see **[DEPLOY.md](DEPLOY.md)**. Settings are in the table in [flisk-template-portal](https://github.com/flisk-sh/flisk-template-portal#settings).

## Status

Early and honest. Read this before trusting the address:

- **`inference.flisk.si` is this portal on Cloudflare, live.** It runs as a Worker (`services/app/web/src/worker.ts`): anyone can sign in with GitHub and create keys, users and hashed keys live in D1, and `flisk-wolf` is served by Workers AI (`@cf/qwen/qwen2.5-coder-32b-instruct` with the rules and examples from `deploy/Modelfile`). Everyone shares a limit of 100 model requests a day, set in `wrangler.toml`, to stay inside the Workers AI free allowance. Nothing runs on a laptop. Deploy by hand: `cd services/app/web && bunx wrangler@4 deploy` ([DEPLOY.md](DEPLOY.md#cloudflare-free)). The code passes its tests in CI.
- **The hosted model is Qwen2.5-Coder 32B with Flisk's rules, not yet scored.** The scored ones: the prompted 7B, and a trained 1.5B that has finished two rounds of training but whose weights are not exported, so it is not served anywhere. Its latest scores: 60 of 62 on the machine-written test, and **17 of 29 on the clean natural-wording test, against 18 for Claude Haiku and Sonnet and 17 for the prompted 7B**. That is level with Claude, not better, and it missed its own target of 22 of 26. The numbers, the misses and the plan: [flisk-model](https://github.com/flisk-sh/flisk-model).
- **`flisk-wolf-chat` (chat.flisk.si, bot.flisk.si) runs on Qwen3 30B.** It has none of the Flisk rules, costs about a tenth of the allowance per call and answers about four times faster; `CHAT_BASE_MODEL` in `services/app/web/wrangler.toml` picks it.
- **`flisk-wolf-chat-lite` is the fallback chat model** (`FALLBACK_MODEL` / `FALLBACK_BASE_MODEL` in `wrangler.toml`, on `mistral-small-3.1-24b-instruct`). It has its own limits, apart from Wolf's in both directions: 300 requests a day per key (`FALLBACK_DAILY_LIMIT`, then a 429 that says the fallback budget is used up until 00:00 UTC), its own neuron budget for all keys (`FALLBACK_DAILY_NEURONS`, default 2000), and its own per-minute limit. It takes `max_tokens`, `temperature` and `reasoning_effort` (ignored, as the base model has no reasoning) and streams with `[DONE]`. Its base model has no price in `RATES`, so it is counted at the dearest rate. Needs the migration `0004_fallback.sql`.
- **Free tier:** free, open sign-in, and keys and usage may be reset.

Next job, answering questions from the Flisk docs in the Ask box on flisk.sh/docs, with P0, P1 and P2 scored by ICE: [ROADMAP.md](ROADMAP.md).

Results and the plan: [flisk-model](https://github.com/flisk-sh/flisk-model) and its [roadmap](https://github.com/flisk-sh/flisk-model/blob/main/ROADMAP.md). Next steps, in order and not tonight: fix the data gaps the misses show, one size check (8-bit 1.5B or the 7B), measure Claude *with* the Flisk schema in its prompt (the number that decides whether a small model has a point), then export the weights and move the real address to a small Linux server (see [DEPLOY.md](DEPLOY.md)).

[MIT](LICENSE)
