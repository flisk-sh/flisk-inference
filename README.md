# Flisk Inference

The API, console and landing page behind **[inference.flisk.si](https://inference.flisk.si)**: sign in with GitHub, create API keys, see usage, and call a small model that writes and repairs Flisk `service.json` files through an OpenAI-compatible `/v1` endpoint.

Built on [flisk-template-portal](https://github.com/flisk-sh/flisk-template-portal). The model and how good it is: [flisk-model](https://github.com/flisk-sh/flisk-model).

## What is here

- **Landing page** with live model status, code samples (curl, Python, Node) and an honest results table.
- **Console:** overview with a 30-day chart, API keys (shown once, stored as hashes), per-key usage, docs.
- **API:** `POST /v1/chat/completions` and `GET /v1/models`, one model, 30 requests a minute per key (best-effort: counted in each Worker instance's memory, so the real limit can be higher when requests reach several instances), 1,024 output tokens, no streaming.
- **Vision:** `POST /v1/chat/completions` takes one image and a question and answers in plain text (non-streaming), on Workers AI. The model name is `flisk-wolf-vision`. Its own daily limits, apart from the chat limits:
  - **Request:** the last `user` message has `content` as an array: one `{"type":"text","text":"..."}` part (optional, default "Describe this image.") and exactly one `{"type":"image_url","image_url":{"url":"data:image/png;base64,..."}}` part. PNG, JPEG or WebP only, detected by the data-URL type and the file's magic bytes. At most 3,000,000 decoded bytes. `max_tokens` up to 1,200 (default 600; a larger one is cut to 1,200).
  - **Response:** the usual chat-completions object. `choices[0].message.content` is the text, `model` is the Workers AI model that answered (`@cf/meta/llama-3.2-11b-vision-instruct`, or `@cf/llava-hf/llava-1.5-7b-hf` when the first gives an error or an empty answer).
  - **Errors:** `400 invalid_request_error` (zero or two-plus images, an http(s) link, another type, bad base64, bytes that do not match the type, a text part without text, `stream: true`, invalid JSON); `413` (picture over 3,000,000 bytes, or a body over about 4.2 MB), no model call; `401` no key; `429 rate_limit_error` (the key's daily count, the all-keys daily count, or the per-minute count); `503 api_error` when no model gave an answer. Never a 200 with made-up text.
  - **Config** (`wrangler.toml`): `VISION_MODEL` (default `flisk-wolf-vision`; empty turns vision off), `VISION_BASE_MODELS` (the two models above, in order), `VISION_DAILY_LIMIT` per key a day (default 10), `VISION_DAILY_REQUESTS` for all keys a day (default 50). The defaults are guesses. Counters: migration `0004_vision.sql`. A picture is not counted in the chat limits, and chat is not counted in these.
  - The model inputs (`src/vision.ts`, `visionInput`) are not verified against the live Workers AI binding; a mismatch is fixed there.
- **Safe by default:** GitHub sign-in limited to an allowlist, signed cookies, cross-origin writes refused, rate limits, a body size cap. 25 tests.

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
- **Free tier:** free, open sign-in, and keys and usage may be reset.

Next job, answering questions from the Flisk docs in the Ask box on flisk.sh/docs, with P0, P1 and P2 scored by ICE: [ROADMAP.md](ROADMAP.md).

Results and the plan: [flisk-model](https://github.com/flisk-sh/flisk-model) and its [roadmap](https://github.com/flisk-sh/flisk-model/blob/main/ROADMAP.md). Next steps, in order and not tonight: fix the data gaps the misses show, one size check (8-bit 1.5B or the 7B), measure Claude *with* the Flisk schema in its prompt (the number that decides whether a small model has a point), then export the weights and move the real address to a small Linux server (see [DEPLOY.md](DEPLOY.md)).

[MIT](LICENSE)
