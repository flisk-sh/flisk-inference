# AI bridge

Use the Claude you are signed in to on your computer from chat.flisk.si, with no API key.

1. Install [Claude Code](https://code.claude.com/docs/en/setup), run `claude` once and sign in.
2. Run `bun bridge/ai-bridge.mjs` from this repository and keep it open.
3. The first time, open the link it prints in Chrome, press **Connect**, and choose **Allow**.
4. In chat, pick a model that says **(my login)**.

Chat shows the login models only to GitHub logins listed in `AI_LOGIN_OWNERS`. That list decides who is offered the rows; it is not access control. What keeps the login safe is the bridge's own token. Why, and how it stays safe: [ADR 0002](../docs/adr/0002-claude-login-runs-on-your-computer.md).

- Plain chat only: no files, web or computers. It uses your Claude plan's limits.
- Your login stays inside Claude. The bridge never reads it.
- Disconnect every browser: `bun bridge/ai-bridge.mjs --rotate`.
