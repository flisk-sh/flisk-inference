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

## Let a program on your computer use it (off by default)

A local server such as flisk-code can use the same bridge if you name it when you start the bridge:

```
bun bridge/ai-bridge.mjs --allow-origin http://127.0.0.1:3000
```

- The origin must be `http://127.0.0.1:PORT` or `http://localhost:PORT`. https, wildcards and other hosts are refused. Repeat the flag for more than one.
- The program must send `Host: 127.0.0.1:17821`, `Origin: <the origin you named>` and `Authorization: Bearer <token>`. The token stays mandatory.
- The bridge prints where the token is (`~/.flisk-ai-bridge/token`, readable only by you). Give a program access only if you trust it. `--rotate` cuts every program and browser off.
- Without the flag, only inference's page is answered. Why, and what is still an open question with Anthropic: [ADR 0005](../docs/adr/0005-code-uses-the-local-bridge.md).
