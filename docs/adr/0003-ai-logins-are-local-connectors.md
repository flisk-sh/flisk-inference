---
status: accepted
date: 2026-12-06
---
# 0003. An AI login is a local connector, and its definition lives in connectors

Anything a Flisk app can use is a connector. flisk-sh/connectors ADR 0121 adds a `local` kind, run by the app on the person's side and never by the gateway, and makes Claude on a person's computer the first one.

## Decision

- The definition of a login (provider, runner page, setup line, models) is the `login` block of its connector file in flisk-sh/connectors. This repository keeps a copy in `services/app/web/src/connectors/` and builds the rows from it.
- This repository still owns what runs: the runner page, the pairing secret in the visitor's browser, the bridge program, and who is offered the rows (`AI_LOGIN_OWNERS`).
- To change a definition, change it in connectors, then copy the file here. A test fails when the copy disagrees with the code, and also with the original when a checkout of connectors sits next to this one.

This replaces the part of [ADR 0001](0001-inference-owns-ai-logins.md) that rejected the connectors repository: its reasons are about the gateway running a call, and a local connector is not run by the gateway.

## Consequences

- Good: one place lists every way a Flisk app reaches an AI. A new login is a connector file, a copy and an adapter. Apps do not change.
- Bad: the copy can drift while no checkout of connectors is next to this one, so the comparison with the original does not run in CI.
