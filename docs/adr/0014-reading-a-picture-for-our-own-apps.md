# 0014. Reading a picture for our own apps

Date: 2026-12-31. Status: accepted (the owner: "Everything should be through inference.").

```
chat  --binding, entrypoint "See"-->  inference  -->  a vision model on Workers AI
```

## Decision

Like speech ([0013](0013-speech-for-our-own-apps-over-a-binding.md)): a named entrypoint only our own Workers can bind, with no key. The app sends what to look for and the picture; inference picks the model, the same two chat used. 200 calls a day. 200 neurons move from chat's share (700) to this one (4300).
