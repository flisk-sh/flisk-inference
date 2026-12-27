# 0008. A request may be 128 KB

Status: Accepted (2026-12-27).

## Context

A request to Wolf could be 64 KB. When a person asks Flisk Chat for something with an interface, such as a dashboard, and has a connector on, the
instructions alone are about 80,000 characters. Wolf refused each of these at once ("body too large", 413). The backups of the chat take even less, so
the person read "the free AI is busy" and trying again could never help.

## Decision

- A request may be 128 KB. That is about 32,000 tokens. Chat's model, Qwen3.8 27B, [takes 262,144](https://developers.cloudflare.com/workers-ai/models/qwen3.8-27b/).
- A longer one still gets 413. The limits per minute, per day and per person stay as they are, so nobody gets more calls than before. A long question uses more of the
  daily neuron budget; when that is used up, the free models of OpenRouter answer, as before.

## How it is checked

- `services/app/web/tests/portal.test.ts`: a request of 80,000 characters is answered, and one over the limit gets 413.
- In flisk-sh/chat, `test/openui-connectors.test.js` sends the longest instructions, and `WOLF_MAX_CHARS` in `src/model.js` stays below this limit.
  Change both together.
