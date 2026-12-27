---
status: accepted
date: 2026-12-27
---
# 0007. A free backup answers in time, or says that it is busy

## Context

When our part of the free Workers AI allowance is used up, `/v1/chat/completions` asks free models on OpenRouter (`src/backup.ts`). In December 2026 that went wrong in four ways, seen in [Flisk Traces](https://traces.flisk.si):

| What was seen | Why |
| --- | --- |
| 500 "server error" | OpenRouter sends the first bytes at once and the answer later. The time limit then ended the reading, outside the part that catches errors. The next models were not asked |
| An empty answer | A thinking model's notes count as answer tokens. It used them all and wrote no word |
| Calls of up to 80 s | Two lists of models, 40 s each |
| "at async worker.js:991" and nothing else | We printed the whole error. Cloudflare keeps it as lines, and Traces kept a line of the stack |

The first cause was found by reading the code. A test shows it; the old logs do not say it.

## Decision

1. **Reading the answer is part of the call.** A broken-off answer counts as "this one failed", and the next list is asked.
2. **A free backup is asked not to think** (`reasoning.effort: "none"`). A model that refuses this is asked once more, to think little, with 1,000 tokens on top.
3. **25 s for one list, 45 s for all.** Chat waits 60 s for us and then has backups of its own.
4. **Busy is a limit, not a fault.** The 503 carries `x-flisk-busy`, and Traces gets it as `capped`. Every other 5xx stays an error, and so does a refused key or an empty account.
5. **A failure is logged as one line**, with the path and the cause first.

## Considered options

- **More tokens in place of no thinking.** Rejected as the main way: it makes the wait longer, and a model may use up any number.
- **Wait longer.** Rejected: the caller has given up by then.
- **More free providers.** Not decided here. Each needs an account and terms, so the owner chooses.

## Consequences

- An answer without thinking can be weaker on a hard question. These calls got no answer at all before.
- Free models will still be busy at times. The caller hears it within 45 s.

## What keeps it so

`tests/backup.test.ts` (broken-off answer, thinking, the time limit), `tests/trace.test.ts` (busy is a limit) and `tests/portal.test.ts` (the log line).
