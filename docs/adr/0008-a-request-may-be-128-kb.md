# 0008. A request may be 128 KB

Status: Accepted (2026-12-27).

## Context

A request to Wolf could be 64 KB. When a person asks Flisk Chat for something with an interface, such as a dashboard, and has a connector on, the
instructions alone are about 80,000 characters. Wolf refused each of these at once ("body too large", 413). The backups of the chat take even less, so
the person read "the free AI is busy" and trying again could never help.

## Decision

- A request may be 128 KB. The free models of Wolf take far longer prompts than that (131,072 tokens or more is usual, 128 KB is about 32,000).
- A longer one still gets 413. The limits per minute, per day and per person stay as they are, so nobody can use up more calls than before.

## How it is checked

- `services/app/web/tests/portal.test.ts`: a request of 80,000 characters is answered, and one over the limit gets 413.
- In flisk-sh/chat, `test/openui-connectors.test.js` sends the longest instructions, and `WOLF_MAX_CHARS` in `src/model.js` stays below this limit.
  Change both together.
