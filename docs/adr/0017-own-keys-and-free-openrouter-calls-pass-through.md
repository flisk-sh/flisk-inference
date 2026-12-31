# 0017. Calls with a key the app holds pass through

Date: 2026-12-31. Status: accepted (the owner: "Everything should be through inference.").

```
chat  --binding "Relay" (its key, the provider's address)-->  inference  -->  Claude, OpenAI or OpenRouter
  `------ only when inference cannot answer ------------------------------->  the same provider
```

## Context

Chat still called providers itself with a person's own key, and OpenRouter's free models with its own key.

## Decision

A named entrypoint only our own Workers can bind. The app sends the call with the key and names the address in `x-flisk-target`; three chat addresses are allowed, so a key can't be sent anywhere else, and redirects are not followed. Inference keeps and logs nothing, and the provider's answer passes back untouched. The app keeps its own limits, so no share moves: nothing here runs on Workers AI. The app's direct call stays as the backup.

The key stays the app's: using inference's OpenRouter key for chat's free models would have changed whose daily free number they spend.
