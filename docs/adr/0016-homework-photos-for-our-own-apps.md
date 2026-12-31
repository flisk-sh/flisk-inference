# 0016. Photos of homework for our own apps

Date: 2026-12-31. Status: accepted (the owner: "Everything should be through inference.").

```
chat  --binding "Homework"-->  inference  -->  a free OpenRouter model
                                   `------->  Gemma 4 on Workers AI
```

## Decision

Like [0013](0013-speech-for-our-own-apps-over-a-binding.md): a named entrypoint only our own Workers can bind. The app names one of the models on inference's list and keeps its order, waits and limits. The OpenRouter key is inference's; it comes from the same OpenRouter account as chat's (flisk-sh/secrets), so the free daily number does not change. The Workers AI model keeps to the first half of this service's share. 100 neurons move from chat's share (500) to this one (4500).
