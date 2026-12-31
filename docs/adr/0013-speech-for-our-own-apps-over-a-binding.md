# 0013. Speech to text for our own apps, over a service binding

Date: 2026-12-31. Status: accepted (the owner: "Everything should be through inference.").

```
chat  --binding, entrypoint "Speech"-->  inference  -->  Whisper on Workers AI
```

## Context

Chat wrote speech down with its own Workers AI binding. `POST /v1/audio/transcribe` allows one key owner 20 calls a day, which is far too few for an app that serves many people.

## Decision

Inference has a named entrypoint, `Speech`. Only a Worker of the same account that binds it can reach it, so it needs no key and nothing is set by hand. It runs the same model and gives the same answer as `/v1/audio/transcribe`, counts its own calls (600 a day), and its neurons count in inference's share: 400 neurons a day moved from chat's share (900 there). The same change moves Gardener's 1800 here, because Gardener now asks through the keyless call: 4100 here.

## Consequences

- The app limits each person itself.
- The sound is not stored.
