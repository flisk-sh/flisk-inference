# API contracts

Send `Authorization: Bearer <FLISK_API_KEY>` with each request. Use
`Content-Type: application/json` unless you are uploading an audio file.
Examples below show the Worker routes and the configured defaults in
[wrangler.toml](../services/app/web/wrangler.toml). A program can read the same at
[/openapi.json](https://inference.flisk.si/openapi.json) (`services/app/web/src/openapi.ts`).

**Live Workers AI verification is pending.** Local contract tests exercise
these requests with mocked model responses. The live binding, model inputs,
and model output quality are tracked in [#151](https://github.com/flisk-sh/flisk-inference/issues/151).

## Chat completions

`POST /v1/chat/completions` with `flisk-wolf` or `flisk-wolf-chat` accepts OpenAI-format `messages` and optional `stream: true`. Non-streaming requests return `200` JSON; streaming requests return `200` with `content-type: text/event-stream`, `chat.completion.chunk` JSON events, and `data: [DONE]`.

<!-- contract: chat-stream-request -->
```json
{
  "model": "flisk-wolf",
  "stream": true,
  "messages": [{ "role": "user", "content": "hi" }]
}
```

| Status | Error body or type |
| --- | --- |
| 400 | `error.type: invalid_request_error` for unknown model or empty messages |
| 401 | `error.code: unauthorized` and `error.type: invalid_request_error` |
| 429 | `error.type: rate_limit_error` for per-minute or daily limits |
| 502 | `error.type: upstream_error` when the upstream call fails |

## Structured choices

`POST /v1/choices` takes a nonempty `state` of up to 1,000 characters
and a nonempty `questions` object of up to 3,000 serialized JSON characters.
Each question has `instructions` and a `criteria` object mapping candidate
keys to descriptions. Omit `model` or use `flisk-choices`.

<!-- contract: choices-request -->
```json
{
  "state": "Draw a bicycle.",
  "questions": {
    "kind": {
      "instructions": "Does this ask for a picture?",
      "criteria": { "image": "A picture", "text": "Words only" }
    }
  },
  "model": "flisk-choices"
}
```

A 200 contains the accepted answers. A result is omitted when it names an
unknown criterion or lacks a numeric confidence between 0 and 1.

<!-- contract: choices-response -->
```json
{"answers":{"kind":{"choice":"image","confidence":0.9}}}
```

| Status | Error body or code |
| --- | --- |
| 400 | `error.code: invalid_request` for invalid JSON, fields or size |
| 401 | `error.code: unauthorized` and `error.type: invalid_request_error` |
| 429 | `error.code: rate_limited` for the per-key minute limit or `budget_exhausted` for a daily model budget |
| 502 | `error.code: unparseable` or `upstream_error` |
| 504 | `error.code: timeout` |

Example 429 for the shared 100 choices per UTC day.

<!-- contract: choices-budget -->
```json
{"error":{"code":"budget_exhausted","message":"the choices daily limit of 100 calls is used up; it resets at 00:00 UTC"}}
```

## Speech to text

`POST /v1/audio/transcribe` and `POST /v1/audio/transcriptions` accept
the same JSON body. Both also accept `multipart/form-data` with a `file`
part. Send plain base64 with no data-URL prefix or line breaks. The
base64 limit is 1,400,000 characters, about 1 MB of decoded audio.

<!-- contract: stt-request -->
```json
{"audio":"<base64 audio>"}
```

A 200 can contain an empty `text` for silence. Missing segment fields
and language are `null`, and missing segments are `[]`.

<!-- contract: stt-response -->
```json
{
  "text": "Hello.",
  "transcription_info": { "language": "en" },
  "segments": [
    {"start":0,"end":1,"text":"Hello.","no_speech_prob":0.01,"avg_logprob":-0.2}
  ]
}
```

| Status | Error body or code |
| --- | --- |
| 400 | `error.code: invalid_request` for a bad body or missing/invalid audio |
| 401 | `error.code: invalid_api_key` |
| 405 | `error.code: method_not_allowed` for GET; the outer API rejects other methods with `error.message` |
| 413 | `error.code: payload_too_large` |
| 429 | `error.code: rate_limited`, `daily_limit` for all keys or `login_daily_limit` for one account |
| 502 | `error.code: model_error` or `model_invalid_result` |
| 503 | `error.code: model_unavailable` when the free model allowance is exhausted |

Example 429 for the shared 200 transcriptions per UTC day. An account
also has a daily limit of 20.

<!-- contract: stt-budget -->
```json
{"error":{"code":"daily_limit","message":"the shared daily limit of 200 transcriptions is used up; it resets at 00:00 UTC"}}
```

## Image generation

`POST /v1/images/generate` takes a prompt of 1 to 2,000 trimmed
characters and a login of 1 to 64 letters, digits, underscores, dots
or hyphens. Send the login in the body or `x-flisk-login`. The body
takes precedence. The optional `steps` defaults to 4 and is rounded
to an integer in the range 1–8.

<!-- contract: images-request -->
```json
{"prompt":"A red bicycle on a white background","steps":4,"login":"alice"}
```

A 200 includes one base64-encoded JPEG without a data-URL prefix.

<!-- contract: images-response -->
```json
{"image":"<base64 JPEG>"}
```

| Status | Error body or code |
| --- | --- |
| 400 | `error.code: invalid_json`, `invalid_prompt` or `invalid_login` |
| 401 | `error.code: invalid_api_key` |
| 405 | `error.code: method_not_allowed` |
| 413 | `error.code: body_too_large` |
| 429 | `error.code: login_limit_reached` or `daily_limit_reached`; `Retry-After` is in seconds |
| 503 | `error.code: model_failed` or `bad_model_result` |
| 504 | `error.code: timeout` |

Example 429 for the shared 40 draws per UTC day. A case-insensitive
login also has a daily limit of 6. A draw that reached the model
uses its slot even if it fails.

<!-- contract: images-budget -->
```json
{"error":{"code":"daily_limit_reached","message":"the 40 image draws for today are used up; they reset at 00:00 UTC"}}
```

## Vision on chat completions

`POST /v1/chat/completions` with model `flisk-wolf-vision` uses the
last user message. Include exactly one `image_url` part containing a
base64 PNG, JPEG or WebP data URL and one optional text part. The
default prompt is `Describe this image.` The decoded image limit is
3,000,000 bytes. `max_tokens` defaults to 600 and caps at 1,200.

<!-- contract: vision-request -->
```json
{
  "model": "flisk-wolf-vision",
  "messages": [
    {
      "role": "user",
      "content": [
        {"type":"text","text":"What do you see?"},
        {"type":"image_url","image_url":{"url":"data:image/png;base64,<base64 PNG>"}}
      ]
    }
  ],
  "stream": false
}
```

A 200 is a non-streamed chat completion. Its `model` is the base
model that answered, which can differ from the requested alias.

<!-- contract: vision-response -->
```json
{
  "id": "chatcmpl-00000000-0000-4000-8000-000000000000",
  "object": "chat.completion",
  "created": 1796515200,
  "model": "@cf/meta/llama-3.2-11b-vision-instruct",
  "choices": [{"index":0,"message":{"role":"assistant","content":"A red square."},"finish_reason":"stop"}],
  "usage": {"prompt_tokens":12,"completion_tokens":4,"total_tokens":16}
}
```

| Status | Error body or type |
| --- | --- |
| 400 | `error.type: invalid_request_error` for invalid input or streaming |
| 401 | `error.code: unauthorized` and `error.type: invalid_request_error` |
| 413 | `error.type: invalid_request_error` for an oversized body or image |
| 429 | `error.type: rate_limit_error` for the per-minute, per-key daily or shared daily limit |
| 503 | `error.type: api_error` when neither configured model answered |

Example 429 after 10 image questions by the same key in a UTC day.
The default shared limit is 50 image questions per day.

<!-- contract: vision-budget -->
```json
{"error":{"message":"this key's daily limit of 10 image requests is used up; it resets at 00:00 UTC","type":"rate_limit_error"}}
```

## Fallback chat completions

`POST /v1/chat/completions` with model `flisk-wolf-chat-lite` sends
the chat to a separately metered model. Send text messages, and
optionally `max_tokens` up to 1,024 or `stream: true`. The Worker
sets the temperature to 0. The fallback base model does not use
`reasoning_effort`.

<!-- contract: fallback-request -->
```json
{
  "model": "flisk-wolf-chat-lite",
  "messages": [{"role":"user","content":"Say hello."}],
  "max_tokens": 64
}
```

A non-streaming 200 contains an ordinary chat completion. A streaming
200 uses `text/event-stream` with `chat.completion.chunk` JSON events
and finishes with `data: [DONE]`.

<!-- contract: fallback-response -->
```json
{
  "id": "chatcmpl-00000000-0000-4000-8000-000000000000",
  "object": "chat.completion",
  "created": 1796515200,
  "model": "flisk-wolf-chat-lite",
  "choices": [{"index":0,"message":{"role":"assistant","content":"Hello."},"finish_reason":"stop"}],
  "usage": {"prompt_tokens":3,"completion_tokens":1,"total_tokens":4}
}
```

| Status | Error body or type |
| --- | --- |
| 400 | `{"error":"invalid JSON"}` for malformed JSON, or `error.type: invalid_request_error` for no text messages |
| 401 | `error.code: unauthorized` and `error.type: invalid_request_error` |
| 413 | `{"error":"body too large"}` |
| 429 | `error.message` identifies the per-minute limit, the key's daily count or the shared fallback budget. A provider allocation error can also return `error.type: rate_limit_error`. |
| 502 | `error.type: api_error` on a model failure |

Example 429 when the shared fallback neuron budget is exhausted.
The default per-key request cap is 300 per UTC day. The separate
account-wide fallback budget defaults to 2,000 neurons per UTC day.

<!-- contract: fallback-budget -->
```json
{"error":{"message":"the flisk-wolf-chat-lite daily budget is used up; it resets at 00:00 UTC"}}
```

## Guest messages (no key)

`POST /v1/guest/messages` takes the same body as `POST /v1/messages` (Anthropic Messages) and needs no key. It is for Flisk apps that
must work when first opened, such as Flisk Control and Flisk Browser. A web page cannot use it: a request with an `Origin` header is refused.

- Text only, 32 KB and 10 messages at most. Answers stop at 700 tokens. `stream` is ignored; the answer is always JSON.
- `model` is ignored too: every guest gets the same free AI, and the answer's `model` is always its public name, `flisk-wolf-agent`. The
  model behind that name can change, for example when a backup answers.
  To choose a model, use a key with `POST /v1/chat/completions`.
- Limits per UTC day: `GUEST_DAILY_LIMIT` for one visitor (40) and `GUEST_DAILY_REQUESTS` for everybody (400; `"0"` turns the route off).
- `GUEST_DAILY_NEURONS` (2000) is its part of the Workers AI allowance. Past it, only the free OpenRouter models answer.
- A visitor is counted by a keyed hash of the address that changes every day. The address itself is not stored.

| Status | `error.message` |
| --- | --- |
| 400 | invalid JSON, no messages, too many messages, or a picture |
| 403 | the request came from a web page |
| 413 | `body too large` |
| 429 | the per-minute limit, the visitor's daily limit, or everybody's daily limit |
| 503 | `the free AI is busy; try again in a minute` |

## Guest speech (no key)

`POST /v1/guest/transcribe` turns speech into text with no key, for the same apps. The body is the sound itself: WAV, 16 kHz, mono,
16 bit, at most 15 seconds. The answer is `{"text": "Scroll down.", "language": "en"}`; `text` is empty when nobody spoke.
`?language=en` (two letters) skips guessing the language.

- The sound is not stored or logged. A request with an `Origin` header is refused, except from this site's own voice page (below).
- Counted in seconds of sound per UTC day, rounded up for each request: `GUEST_SPEECH_DAILY_SECONDS` for one visitor (2400) and
  `GUEST_SPEECH_TOTAL_SECONDS` for everybody (3600; `"0"` turns the route off). Visitors of the voice page share
  `WEB_SPEECH_TOTAL_SECONDS` (900) instead of the 3600. A second costs about 0.8 neurons.
- When the model is slow or fails, it is asked again, up to three times in all. That counts for everybody, not for the visitor.
- With the optional secret `GROQ_API_KEY`, the sound goes to Whisper on Groq first, and to Workers AI when Groq is busy or slow.

| Status | `error.code` |
| --- | --- |
| 400 | `invalid_request`: another sound format, or a wrong `language` |
| 403 | `not_for_web_pages` |
| 413 | `payload_too_large` |
| 429 | `rate_limited` (60 a minute), `visitor_daily_limit` or `daily_limit` |
| 502 | `model_error` or `model_invalid_result` |

## Voice frame (for Flisk's web pages)

`https://inference.flisk.si/voice/frame` is a page to put in an `<iframe>`. It listens and answers with words by `postMessage`, never with
sound. Only `*.flisk.si` and `localhost` may frame it. All messages, and the headers the page around it needs, are at the top of
`services/app/web/src/voice-frame.ts`. Try it at [inference.flisk.si/voice](https://inference.flisk.si/voice).
