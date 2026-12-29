# Adding a voice model

Speech to text belongs here, in Inference. Reading text aloud belongs in [Connectors](https://github.com/flisk-sh/connectors/blob/main/docs/adding-a-connector.md). For chat models see [Adding a model](adding-a-model.md).

```
does it turn speech into text?
  no  -> it reads aloud -> Connectors (voice)
  yes -> where does it run?
           on Cloudflare or another server -> part 1
           in the person's browser         -> part 2
```

## Before you start

Write down, with the page where you read each one and the date:

- the licence of the code **and** of the model files;
- the languages, and the size of what a person downloads;
- the price, or the neurons for a minute of sound;
- whether the sound leaves the person's device, and to whom.

Then try it on a real recording. Tests with a mocked model prove the plumbing only.

## 1. A model on a server

Today: Whisper (`@cf/openai/whisper-large-v3-turbo`), behind two routes. All paths are under `services/app/web`.

| Route | For | Code |
| --- | --- | --- |
| `POST /v1/audio/transcribe`, `/v1/audio/transcriptions` | people with a key | `src/stt.ts` |
| `POST /v1/guest/transcribe` | Flisk's own apps, no key | `src/guest-speech.ts` |

**Another Workers AI model:**

1. Set `STT_BASE_MODEL` in `wrangler.toml`. Both routes use it.
2. Check that the model takes `{ audio: <base64> }` and answers `{ text, segments, transcription_info }`. If it does not, translate in `src/stt.ts` and `src/guest-speech.ts`. The [API contract](api-contracts.md) must not change.
3. Correct the price in `src/ai-share.ts` (`WHISPER_SECOND`). It counts every recording with an `audio` field, whatever the model.
4. Look at the settings in `HOW` (`src/guest-speech.ts`). The voice filter and the hint are for Whisper.

**Another company's server:** follow `groqSpeech` in `src/guest-speech.ts`. It runs only when its secret is set, and Workers AI answers when it fails. The sound then goes to that company, so change `PRIVACY.md` here and the privacy texts of Control and Browser before you set the secret.

**In both cases:**

5. Change the tests: `tests/stt.test.ts`, `tests/guest-speech.test.ts`, `tests/ai-share.test.ts`.
6. Change the model's name in `public/home/data.js` (the kind `listen`) and in the README ("Speech to text").
7. Run `bun test` in `services/app/web`.
8. After the deploy, send one real recording and read the answer.

## 2. A model in the browser

Today: tinyasr ([ADR 0010](adr/0010-speech-to-text-runs-in-the-browser-first.md)). A Flisk page puts `/voice/frame` in a frame and gets words back.

| File (under `services/app/web`) | What it does |
| --- | --- |
| `src/voice-files.json` | the pinned commit, every file with its size and SHA-256, and the pack for each language |
| `scripts/voice-files.mjs` | fetches those files before a deploy; they are not in git |
| `public/voice/static/engine.js` | runs the model. The only file that knows tinyasr |
| `public/voice/static/frame.js` | the microphone, the messages, and the backup |
| `src/voice-frame.ts` | the page, who may frame it, and the list of messages |

**Another language of tinyasr:** add its file to `files` and its languages to `languages` in `src/voice-files.json`, and its name to `NAMES` in `src/voice-frame.ts`.

**A newer tinyasr:** change `commit`, `path` (browsers keep the old address for a year), and the size and SHA-256 of every file.

**Another model:** write its licence next to its files, and change `engine.js` only. It takes `load`, `start`, `audio` and `finish`, and answers `loading`, `loaded`, `words` and `failed`. Then no site has to change.

In every case:

1. Files load without a question, but the page around the frame says when (`load` or `start`). They come from our site, never from another company.
2. Run `bun test`, then `scripts/voice-check.mjs` with a real recording. It says how at the top.
3. Try it with a real voice at `/voice` on an iPhone and an Android phone, and in Safari and Firefox on a computer.
4. Compare it with Whisper on the same recordings, in English, Ukrainian and Slovenian at least. Write the numbers in the pull request.

## Do not

- Do not call Workers AI for speech from another repository. It uses the same free allowance, and nobody sees the sum. Chat's long talk still does, and ADR 0010 says why.
- Do not keep or log the sound.
- Do not raise a daily limit without looking at the [shares of all services](https://github.com/flisk-sh/.github/blob/main/docs/adr/0012-each-service-has-a-share-of-the-free-ai.md).
