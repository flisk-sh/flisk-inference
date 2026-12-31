# Flisk Inference

The API, console and home page behind **[inference.flisk.si](https://inference.flisk.si)**: sign in with GitHub, create API keys, see usage, and call a small model that writes and repairs Flisk `service.json` files through an OpenAI-compatible `/v1` endpoint.

Built on [flisk-template-portal](https://github.com/flisk-sh/flisk-template-portal). The model and how good it is: [flisk-model](https://github.com/flisk-sh/flisk-model).

See the [API contracts](docs/api-contracts.md) for request examples, response shapes and error codes for choices, speech to text, image generation, vision and fallback chat.

## What is here

- **Home page** (`public/home.html`, `public/home/`): every kind of model behind one key, the free limits, how a busy model is skipped, and a call for each kind. English at `/`, Chinese at `/zh/` (`src/home-zh.ts`). Why it looks like this: [ADR 0009](docs/adr/0009-the-home-page-shows-every-kind-of-model.md).
- **Console:** overview with a 30-day chart, API keys (shown once, stored as hashes), per-key usage, docs, and the use cases with real runs and an honest results table.
- **API:** `POST /v1/chat/completions` and `GET /v1/models`, one model, 30 requests a minute per key (best-effort: counted in each Worker instance's memory, so the real limit can be higher when requests reach several instances), 1,024 output tokens, streaming (SSE) supported.
- **Vision:** `POST /v1/chat/completions` takes one image and a question and answers in plain text (non-streaming), on Workers AI. The model name is `flisk-wolf-vision`. Its own daily limits, apart from the chat limits:
  - **Request:** the last `user` message has `content` as an array: one `{"type":"text","text":"..."}` part (optional, default "Describe this image.") and exactly one `{"type":"image_url","image_url":{"url":"data:image/png;base64,..."}}` part. PNG, JPEG or WebP only, detected by the data-URL type and the file's magic bytes. At most 3,000,000 decoded bytes. `max_tokens` up to 1,200 (default 600; a larger one is cut to 1,200).
  - **Response:** the usual chat-completions object. `choices[0].message.content` is the text, `model` is the Workers AI model that answered (`@cf/meta/llama-3.2-11b-vision-instruct`, or `@cf/google/gemma-4-26b-a4b-it` when the first gives an error or an empty answer).
  - **Errors:** `400 invalid_request_error` (zero or two-plus images, an http(s) link, another type, bad base64, bytes that do not match the type, a text part without text, `stream: true`, invalid JSON); `413` (picture over 3,000,000 bytes, or a body over about 4.2 MB), no model call; `401` no key; `429 rate_limit_error` (the key's daily count, the all-keys daily count, or the per-minute count); `503 api_error` when no model gave an answer. Never a 200 with made-up text.
  - **Config** (`wrangler.toml`): `VISION_MODEL` (default `flisk-wolf-vision`; empty turns vision off), `VISION_BASE_MODELS` (the two models above, in order), `VISION_DAILY_LIMIT` per key a day (default 10), `VISION_DAILY_REQUESTS` for all keys a day (default 50). The defaults are guesses. Counters: migration `0008_vision.sql`. A picture is not counted in the chat limits, and chat is not counted in these.
  - The model inputs (`src/vision.ts`, `visionInput`) are not verified against the live Workers AI binding; a mismatch is fixed there.
- **Images:** `POST /v1/images/generate` (FLUX.1 schnell), with its own daily caps: see [Image generation](#image-generation).
- **One ceiling for all of Workers AI:** `AI_SHARE_NEURONS` (1,900 a day) is this service's part of the account's 10,000 free neurons ([ADR-0012](https://github.com/flisk-sh/.github/blob/main/docs/adr/0012-each-service-has-a-share-of-the-free-ai.md)). Every call counts, whatever its own limit is (`src/ai-share.ts`, migration 0011). Past it, chat runs on the free backup below.
- **A person's own AI accounts:** they sign in once at OpenRouter, OpenCode Go or MartLLM (`/connect/<provider>`), and every Flisk app can send calls there with the person's Flisk key: `GET /v1/ai-accounts`, then `/providers/<provider>/v1/…` in OpenAI's format ([ADR 0011](docs/adr/0011-one-list-of-ai-accounts.md)). Off until the secret `AI_ACCOUNTS_KEY` is set.
- **Free chat requests for one person:** 20 a UTC day (`PERSON_DAILY_LIMIT`), over all keys of the account ([ADR 0006](docs/adr/0006-own-account-first-and-a-little-free-model.md)). It covers `flisk-wolf`, `flisk-wolf-chat` and `flisk-wolf-large`. A call on the person's own provider account, or one that got no answer, does not count.
  - `OUR_ACCOUNTS` lists the accounts that hold the keys of Flisk's own apps. They are counted and never refused.
  - `PERSON_LIMIT_REFUSES` is `"1"`: request 21 of a day answers `429` with the code `person_limit_reached`. With `"0"` the limit only counts. `GET /api/person-limit` shows the numbers of today and yesterday for both sides, with no names. Look there after an app gets a new key: its requests must count under `ours`.
- **Free backup for chat:** when the account's Workers AI allowance (10,000 neurons a day, shared with other Flisk apps), `DAILY_LIMIT` or `DAILY_NEURONS` is used up, `/v1/chat/completions` runs on the free OpenRouter models in `AGENT_FALLBACK_MODEL`, tried in order (`src/backup.ts`).
  - Needs the secret `OPENROUTER_API_KEY`. `BACKUP_DAILY_LIMIT` is the extra requests a day for all keys (default 100). A paid overflow (OmniRoute or OpenAI) wins when it is set.
  - The answer keeps the public model name, but another model wrote it, and the prompt goes to OpenRouter and the provider of that model.
  - `/api/status` is `ok` past the allowance only while OpenRouter accepts the key and the last real backup call was answered.
- **Safe by default:** GitHub sign-in limited to an allowlist, a signed session cookie, cross-origin writes refused, rate limits, a body size cap. 25 tests.

## Image generation

`POST /v1/images/generate` draws one image with FLUX.1 schnell (Workers AI, `IMAGE_BASE_MODEL`). Bearer API key, like chat. Code: `services/app/web/src/images.ts`.

- **Request:** JSON `{"prompt": "...", "steps": 4, "login": "alice"}`. `prompt` is required, 1 to 2000 characters after trimming. `steps` defaults to 4 and is clamped to 1 to 8. `login` (or the header `x-flisk-login`) is required: 1 to 64 letters, digits, `_`, `.` or `-`; the body wins when both are sent. Logins are compared without case.
- **Response:** `200` with `{"image": "<base64 JPEG>"}`. The image is checked to be a JPEG (`FF D8 FF`) of at least 1,000 characters before it is returned; anything else is `503`.
- **Errors:** `{"error": {"code": "...", "message": "..."}}`. `400` invalid_json, invalid_prompt, invalid_login; `401` invalid_api_key; `405`; `413` body_too_large; `429` login_limit_reached or daily_limit_reached (with `retry-after`); `503` model_failed or bad_model_result; `504` timeout (the model gets 25 seconds).
- **Caps, per UTC day, reset at 00:00 UTC:** `IMAGE_PER_LOGIN_DAILY_LIMIT` (default 6) per login and `IMAGE_DAILY_LIMIT` (default 40) for everybody. A refused request costs nothing and the model is not called. A slot is taken before the model is called, so a draw that then fails (error, timeout, bad result) still uses it. These caps are separate from the chat limits in both directions. Counters live in D1 table `image_draws` (`migrations/0007_image_draws.sql`, apply it before deploying).
- **Not logged:** prompts are never written to logs or traces.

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
- **Config** (`services/app/web/wrangler.toml`): `CHOICES_BASE_MODEL` (default `@cf/ibm-granite/granite-4.0-h-micro`) and `CHOICES_DAILY_LIMIT` (default 100 calls a day, all keys). It has its own budget: its calls do not count in the chat totals or neurons, and chat does not use its cap. Its calls still draw on the account's free neuron allowance. Apply migration `0005_choice_days.sql` before deploying.
- Tests use a mocked model: they prove the plumbing, not that a real model answers well (`tests/choices.test.ts`).

## Examples

- **[`examples/ci/suggest-fixes.sh`](examples/ci/suggest-fixes.sh):** runs `flisk config verify --json` and, for each rejected `service.json`, asks the model for the smallest fix and writes it next to the file as `service.json.suggested` with a diff. Needs `FLISK_INFERENCE_KEY`, `curl` and `jq`. Post the suggestion for review; do not merge it unread.
- **See it work** on the console's [Use cases](https://inference.flisk.si/use-cases) page shows five real runs (write, a one-shot job, repair, asking the docs, and this CI script), each checked with `flisk config verify`.

## Speech to text

`POST /v1/audio/transcribe` (services/app/web/src/stt.ts): Whisper (`@cf/openai/whisper-large-v3-turbo`, set by `STT_BASE_MODEL`) on Workers AI, with the same Bearer key. `POST /v1/audio/transcriptions` is the same route under OpenAI's name and also takes multipart `file`.

- **Request:** `{"audio": "<base64 audio>"}`, at most 1,400,000 base64 characters (about 1 MB of sound). Multipart: a `file` part, the same size limit.
- **200:** `{"text": "...", "transcription_info": {"language": "en" | null}, "segments": [{"start", "end", "text", "no_speech_prob", "avg_logprob"}]}`. A field the model did not return is `null`, and `segments` is `[]` when there are none. A silent clip is a 200 with `text` `""`.
- **Errors:** `{"error": {"code", "message"}}`. `400 invalid_request` (missing, non-string, empty or non-base64 audio, or a body that is not JSON); `401 invalid_api_key`; `413 payload_too_large` (checked before the model runs); `429 rate_limited` (30 a minute per key), `daily_limit` (all keys, `STT_DAILY_LIMIT`) or `login_daily_limit` (one GitHub account, `STT_PER_LOGIN_DAILY_LIMIT`); `502 model_error` or `model_invalid_result`; `503 model_unavailable` when Workers AI's free allowance is used up (4006).
- **Budget:** its own counters (`stt_days`, migration 0004). It never touches the chat limits, the neuron budget or the day totals. A call that reaches the model counts, even if it fails. There is no de-duplication: identical requests each run and each count.
- **Tests** (`services/app/web/tests/stt.test.ts`) use a mocked model and prove the plumbing only. They do not show how Whisper transcribes real speech; that needs a live check the tests do not make.

### The mic on Flisk's web pages

`/voice/frame` turns speech into text in the visitor's browser with [tinyasr](https://github.com/dkaraush/tinyasr), and uses `POST /v1/guest/transcribe` as its backup ([ADR 0010](docs/adr/0010-speech-to-text-runs-in-the-browser-first.md)). Try it at [inference.flisk.si/voice](https://inference.flisk.si/voice). The language packs are not in git: `node services/app/web/scripts/voice-files.mjs` fetches them.

## Run it

```bash
cd services/app/web && bun install
FLISK_DEV_LOGIN=1 UPSTREAM_URL=http://127.0.0.1:11434 ALLOWED_MODELS=flisk-wolf bun run dev
```

**How people sign in.** The hosted portal (inference.flisk.si) sets `LOGIN_PUBLIC_KEY` and signs people in through login.flisk.si, which uses GitHub; your name and GitHub's number for you are all it learns, and the picture is GitHub's own address for that number. A copy you run yourself leaves `LOGIN_PUBLIC_KEY` unset and signs in directly with your own GitHub OAuth app (`GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`), or with `FLISK_DEV_LOGIN=1` on your own computer. Both ways end in the same session cookie, `__Host-flisk_inference` (`flisk_inference` on plain http, 7 days), signed with `SESSION_SECRET`. A short `__Host-flisk_inference_state` cookie guards a sign-in through login.flisk.si, and a short `fi_oauth` cookie guards one with your own GitHub app. See [DEPLOY.md](DEPLOY.md#how-people-sign-in).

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
