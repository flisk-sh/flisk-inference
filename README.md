# Flisk Inference

The API, console and landing page behind **[inference.flisk.si](https://inference.flisk.si)**: sign in with GitHub, create API keys, see usage, and call a small model that writes and repairs Flisk `service.json` files through an OpenAI-compatible `/v1` endpoint.

Built on [flisk-template-portal](https://github.com/flisk-sh/flisk-template-portal). The model and how good it is: [flisk-model](https://github.com/flisk-sh/flisk-model).

## What is here

- **Landing page** with live model status, code samples (curl, Python, Node) and an honest results table.
- **Console:** overview with a 30-day chart, API keys (shown once, stored as hashes), per-key usage, docs.
- **API:** `POST /v1/chat/completions` and `GET /v1/models`, one model, 30 requests a minute per key (best-effort: counted in each Worker instance's memory, so the real limit can be higher when requests reach several instances), 1,024 output tokens, no streaming.
- **Images:** `POST /v1/images/generate` (FLUX.1 schnell), with its own daily caps: see [Image generation](#image-generation).
- **Safe by default:** GitHub sign-in limited to an allowlist, signed cookies, cross-origin writes refused, rate limits, a body size cap. 25 tests.

## Image generation

`POST /v1/images/generate` draws one image with FLUX.1 schnell (Workers AI, `IMAGE_BASE_MODEL`). Bearer API key, like chat. Code: `services/app/web/src/images.ts`.

- **Request:** JSON `{"prompt": "...", "steps": 4, "login": "alice"}`. `prompt` is required, 1 to 2000 characters after trimming. `steps` defaults to 4 and is clamped to 1 to 8. `login` (or the header `x-flisk-login`) is required: 1 to 64 letters, digits, `_`, `.` or `-`; the body wins when both are sent. Logins are compared without case.
- **Response:** `200` with `{"image": "<base64 JPEG>"}`. The image is checked to be a JPEG (`FF D8 FF`) of at least 1,000 characters before it is returned; anything else is `503`.
- **Errors:** `{"error": {"code": "...", "message": "..."}}`. `400` invalid_json, invalid_prompt, invalid_login; `401` invalid_api_key; `405`; `413` body_too_large; `429` login_limit_reached or daily_limit_reached (with `retry-after`); `503` model_failed or bad_model_result; `504` timeout (the model gets 25 seconds).
- **Caps, per UTC day, reset at 00:00 UTC:** `IMAGE_PER_LOGIN_DAILY_LIMIT` (default 6) per login and `IMAGE_DAILY_LIMIT` (default 40) for everybody. A refused request costs nothing and the model is not called. A slot is taken before the model is called, so a draw that then fails (error, timeout, bad result) still uses it. These caps are separate from the chat limits in both directions. Counters live in D1 table `image_draws` (`migrations/0004_image_draws.sql`, apply it before deploying).
- **Not logged:** prompts are never written to logs or traces.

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
