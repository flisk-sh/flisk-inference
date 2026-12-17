---
status: accepted
---

# A coding agent on this computer runs in the app, not through the bridge

Flisk Code now runs the person's own unmodified `claude` itself, with every tool call held for approval (flisk-sh/code ADR-125, flisk-sh/connectors ADR 0122). The login is still the `claude-local` connector.

The bridge stays chat only, for web pages that cannot start a program. It gets no tools: anyone holding its token could then run code on the computer.

This supersedes [Code uses the local bridge](0005-code-uses-the-local-bridge.md). The bridge's `--allow-origin` option stays for now and can be removed once nothing uses it.

The terms question in [ADR 0002](0002-claude-login-runs-on-your-computer.md) is still open, so this stays off by default and for the owner only.
