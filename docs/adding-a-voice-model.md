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

This part describes [ADR 0010](adr/0010-speech-to-text-runs-in-the-browser-first.md), which is **not built yet**. The pull request that builds `/voice/frame` replaces this part with the real file names.

1. Pin one commit of the project. Write its licence next to the files.
2. Copy the model files to our own storage and check their SHA-256. A visitor's browser never loads them from another company.
3. Load them only after the mic is pressed, and say the size first.
4. Keep the messages between the frame and the page the same, so no site has to change.
5. Try it with a real voice on an iPhone, an Android phone, and Chrome, Safari and Firefox on a computer.
6. Compare it with Whisper on the same recordings, in English, Ukrainian and Slovenian at least. Write the numbers in the pull request.

## Do not

- Do not call Workers AI for speech from another repository. It uses the same free allowance, and nobody sees the sum. Chat's long talk still does, and ADR 0010 says why.
- Do not keep or log the sound.
- Do not raise a daily limit without looking at the [shares of all services](https://github.com/flisk-sh/.github/blob/main/docs/adr/0012-each-service-has-a-share-of-the-free-ai.md).
