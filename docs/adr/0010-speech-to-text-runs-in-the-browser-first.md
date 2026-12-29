---
status: accepted
date: 2026-12-29
---
# 0010. Speech to text runs in the browser first

The owner approved the map of voice (what works, what is missing), "tinyasr first" and this record on 2026-12-29. This record says how, and which repositories change.

## In short

- **You talk, the words appear in the box.** The same small mic works in Chat, Code, Search, Maps, Trends and the other search boxes.
- **The speech model runs in the visitor's browser** ([tinyasr](https://github.com/dkaraush/tinyasr)). Whisper on this service is the backup.
- **Inference owns all of it:** the model files, the page that listens, and the backup. Connectors keeps only reading aloud.

```
 a Flisk page (Search, Code, ...)       inference.flisk.si
+--------------------------------+     +----------------------------+
| [ search box           ] (mic) |     | /voice/frame               |
|                           |    |     |   microphone               |
|   +-----------------------v--+ |     |   tinyasr (in the browser) |
|   | small frame, only when   |<------|   language packs, about    |
|   | the mic is pressed       | |     |   30 to 40 MB each         |
|   +-----------+--------------+ |     |                            |
|               | words          |     | /v1/guest/transcribe       |
|               v                |     |   Whisper, the backup      |
| [ best pizza in Ljubljana    ] |     +----------------------------+
+--------------------------------+
```

## Context

Voice on 2026-12-29:

| Place | Talk, get text | Long talk | Reads aloud |
| --- | --- | --- | --- |
| Chat | yes, signed in, its own Whisper call | yes | yes |
| Code | no: the button is there, switched off ("Voice input coming soon") | no | yes |
| Control (Mac) and Browser (Mac) | yes, through this service | no | Control: yes |
| Search, Maps, Trends | no | no | Maps: directions |
| Translate, Videos, Library, Ranker, Jobs, Learn, Helpdock | no | no | no |

**Why not Whisper for everybody.** A minute of sound costs 46.63 neurons. This service's share of the free allowance is 1,900 a day ([ADR-0012 of the organisation](https://github.com/flisk-sh/.github/blob/main/docs/adr/0012-each-service-has-a-share-of-the-free-ai.md)), so about 40 minutes of speech a day for all visitors together, and only if nobody uses a chat model.

**What tinyasr is.** An Apache-2.0 speech library with models for 75 languages, Ukrainian and Slovenian among them. It has a WebAssembly build, writes while the person talks, and adds punctuation.

**What we tried on 2026-12-29**, in Chromium on a Linux machine, with one clear 11-second English recording:

- As a file, every word was right. Loading the model and writing the text took about 1 second. All downloads together were 43.6 MB.
- As a live microphone, inside a frame from another origin, under a parent page with `default-src 'none'` and only `frame-src` open: every word was right.
- The parent page has to name the frame's origin in `Permissions-Policy`. With `microphone=()` or `microphone=(self)` the browser refused the microphone.

We did not try: phones, Safari, Firefox, other languages, noise, slow networks, or the accuracy next to Whisper.

## Decision

1. **One page here listens: `/voice/frame`.** A Flisk page opens it in a small frame when the mic is pressed. The frame sends back words with `postMessage`, never sound.
   - A page needs only `frame-src https://inference.flisk.si`, `allow="microphone"` on the frame, and `microphone=(self "https://inference.flisk.si")`. It does not have to allow WebAssembly or our scripts.
   - The frame keeps the model in its own storage, so a person downloads it once for all `*.flisk.si` sites.
   - Only Flisk's own pages may frame it (`frame-ancestors`), and Code on `http://127.0.0.1:*`. Both sides check the origin of every message.
2. **The mic itself is one shared file**, `templates/shared/voice-mic` in GEL ([its ADR 0014 on shared files](https://github.com/flisk-sh/gel/blob/main/docs/adr/0014-shared-files-have-one-source-in-gel.md)). A site copies it and does not write its own.
3. **The words are typed for the person, not sent.** They can correct them, then press Enter.
4. **The language loads by itself, with no question.** (Changed on 2026-12-29 after Kate tried it: nobody says yes to a download before they know the tool.) On `/voice` it starts when the page opens, unless the browser asks to save data. When it starts on Search, Maps and the others is still open. The files are in parts of 4 MiB that load all at once, and are unpacked while they come. In Chromium, with 0.5 seconds of waiting for each file as measured on the live site, ready to write went from 5.4 to 3.8 seconds at 100 Mbit and from 3.9 to 2.4 at 200 Mbit. More workers did not make it faster: the line is the limit. While it loads, and where tinyasr cannot run, the backup answers. The mic says which of the two is listening, because with the backup the sound leaves the device.
5. **The backup is the existing `POST /v1/guest/transcribe`.** It refuses web pages today. It will accept one origin, its own, because the frame lives there. Web visitors get their own daily counter, so they cannot use up what Control and Browser need. Proposed: 900 seconds a day for everybody. This is a guess.
6. **The model files are static files of this site**, fetched from one pinned tinyasr commit before each deploy, checked by SHA-256 and cut into parts, because Cloudflare takes at most 25 MiB for one file. A visitor's browser does not load them from GitHub or Hugging Face. (Changed while building, on 2026-12-29: this said R2. Static files need no new storage and no new rights for the deploy token.) The first 8 packs cover 27 languages.
7. **The language** is the page's language first, and the person can change it. tinyasr's language detection (4 MB more) comes later, if people need it.

## Which repositories change

| Step | Repository | Change |
| --- | --- | --- |
| 1 | flisk-inference | `/voice/frame`, the model files, the backup for its own origin, privacy text, API contract |
| 2 | gel | the shared mic, `templates/shared/voice-mic` |
| 3 | search | the mic in the search box, and in `/embed` |
| 3 | maps | nothing but the permission: its search bar is Search's `/embed` in a frame. That frame gets `allow="microphone"`, and the page names both origins |
| 4 | code | the switched-off mic button starts to work |
| 4 | trends | the mic in the search box; `_headers` blocks the microphone today |
| 5 | chat | "Dictate" uses the shared mic. Its spoken commands stay: they read the text |
| 6 | translate, videos, library, ranker, jobs, learn, helpdock | the mic, one pull request each |

Each step ships alone. Step 3 starts only when step 1 works on a real iPhone and a real Android phone.

## What we do not touch

| Place | Why |
| --- | --- |
| Long talk in Chat (`/api/talk`) | It works, and it is more than speech to text: it answers and builds. Changing its hearing is a decision of its own, once tinyasr has proven itself in the boxes |
| Reading aloud | It is not speech to text. It stays in Connectors and in Chat ([Connectors ADR 0175](https://github.com/flisk-sh/connectors/blob/main/docs/adr/0175-speech-to-text-is-not-a-connector.md)) |
| Control and Browser on the Mac | They hear through this service already. tinyasr has a native library, which could be a later step |
| `/v1/audio/transcribe` and `/v1/audio/transcriptions` | The contract for people with a key stays the same |
| Business, Partners, Account, Login | No box there where talking helps, and Login should not ask for a microphone |

## Alternatives

- **Whisper only.** Nothing to download and it works everywhere. Rejected: about 40 minutes a day for everybody.
- **tinyasr on our Worker.** Rejected: its README names about 120 MB of memory, and a Worker has 128 MB. It would also send the sound to us.
- **The browser's own speech recognition.** Free and small. Rejected: Chat left it out because it is missing in Firefox and broken in Arc, Brave and in-app browsers, and some browsers send the sound to their maker.
- **tinyasr inside every site.** Rejected: each site would have to allow WebAssembly and workers, and each would keep its own copy of the model.
- **A connector.** Rejected: speech recognition is AI, and a connector is a server call, while this runs on the person's device.

## Consequences

- A person's voice stays on their device whenever tinyasr runs, and costs us nothing per use.
- The first use costs the person about 40 MB. On a phone plan that matters, so the mic must say it first.
- We depend on a young project. The pinned copy keeps working if it disappears.
- A new language pack, or a better model, is added once here: [Adding a voice model](../adding-a-voice-model.md).

## Still open

- Speed and memory on older phones. If a phone is too weak, it uses the backup.
- Accuracy next to Whisper, measured on the same recordings in English, Ukrainian and Slovenian before step 3.
- When the download starts on Search, Maps and the others: at page open, every visitor would load 30 to 40 MB, also on mobile data.
