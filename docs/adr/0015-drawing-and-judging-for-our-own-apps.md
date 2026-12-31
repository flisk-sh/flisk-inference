# 0015. Drawing a photo and judging a short text for our own apps

Date: 2026-12-31. Status: accepted (the owner: "Everything should be through inference.").

```
chat  --binding "Draw"-->   inference  -->  FLUX
chat  --binding "Judge"-->  inference  -->  the Jev classifier
```

## Decision

Like [0013](0013-speech-for-our-own-apps-over-a-binding.md): named entrypoints only our own Workers can bind, with no key, and inference picks the model (the same ones chat used). 100 pictures and 2,000 judgements a day. 100 neurons move from chat's share (600) to this one (4400).
