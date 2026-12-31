---
status: accepted
date: 2026-12-31
---
# 0018. MartLLM connects with one approval, and every app reaches it here

The owner asked for this on 2026-12-31. It replaces point 4 of [0012](0012-martllm-is-a-provider-a-person-can-choose.md): MartLLM does have a sign-in for other apps.

```
 Connect ──> /connect/martllm ──> the person approves on martllm.com
                  └─ Inference collects the key when the list of accounts is read, and keeps it sealed (ai_accounts)
 app ── Flisk key ──> /providers/martllm/v1 ──> MartLLM
 Flisk Chat ── the person's own key ──> Relay (0017) ──> MartLLM
```

## Decision

1. MartLLM is a provider with a sign-in: its [browser approval](https://martllm.com/SKILL.md), run like OpenCode's device flow. A pasted key still works.
2. Its chat address is the fourth one the relay of [0017](0017-own-keys-and-free-openrouter-calls-pass-through.md) passes on.
3. AI goes to Inference. Connectors gets no MartLLM connector.
4. Apps use the connected account with the person's Flisk key ([0011](0011-one-list-of-ai-accounts.md)). A key that answers other people still cannot.

## Left open

- Flisk Chat answers with one shared key, so it asks for the MartLLM key itself. Letting Chat use a signed-in person's account would let it spend their money, and needs its own decision.
- Flisk Code and Flisk Control list their providers in their own code and need a release each.
- Pictures, video and music need new routes here.
- Disconnecting forgets the key. It is ended at https://martllm.com/dashboard/keys.
