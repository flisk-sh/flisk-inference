# Deploying without a laptop

## Cloudflare (free)

This is what serves `inference.flisk.si`. The portal runs as a Worker, users and keys are in D1, and the model is Workers AI, so there is no server to run and nothing on a laptop. Config: [`services/app/web/wrangler.toml`](services/app/web/wrangler.toml).

```bash
cd services/app/web
bunx wrangler@4 d1 create flisk-inference            # once; put the id in wrangler.toml
bunx wrangler@4 d1 migrations apply flisk-inference --remote
bunx wrangler@4 secret put SESSION_SECRET            # any long random string (openssl rand -hex 32)
bunx wrangler@4 secret put AI_ACCOUNTS_KEY           # optional, the same kind of string: people can connect their own AI accounts. Never change it: it opens the saved logins
bunx wrangler@4 deploy
```

Sign-in on `inference.flisk.si` goes through login.flisk.si: `LOGIN_PUBLIC_KEY` is set in `wrangler.toml` `[vars]`, so no GitHub OAuth app and no `GITHUB_CLIENT_*` secrets are needed. This works only for a site on `*.flisk.si`; for a Worker on another domain leave `LOGIN_PUBLIC_KEY` out and put the two `GITHUB_CLIENT_*` secrets (`bunx wrangler@4 secret put GITHUB_CLIENT_ID`, callback `https://<domain>/auth/callback`) back. See [How people sign in](#how-people-sign-in).

`DAILY_LIMIT` caps model requests per day across all keys (429 after it), so the beta stays inside the Workers AI free allowance. Set `ALLOWED_LOGINS` as a var to limit sign-in to a list of GitHub logins.

## How people sign in

| Where it runs | Setting | Sign-in |
|---|---|---|
| inference.flisk.si (or any site on `*.flisk.si`) | `LOGIN_PUBLIC_KEY` set (the public half of login.flisk.si's key, `https://login.flisk.si/key`) | through login.flisk.si, which uses GitHub. `GITHUB_CLIENT_*` are not used. |
| Your own server or domain | `LOGIN_PUBLIC_KEY` not set | directly with your own GitHub OAuth app (`GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, callback `https://<domain>/auth/callback`) |
| Your own computer | `FLISK_DEV_LOGIN=1` | as the `gh` user of that computer; refused when `NODE_ENV=production` |

login.flisk.si only sends people back to Flisk sites, so a copy on another domain cannot use it: leave `LOGIN_PUBLIC_KEY` unset there. Both ways end in the same session: the cookie `__Host-flisk_inference` (`flisk_inference` over plain http), 7 days, signed with `SESSION_SECRET` (a secret of the site; on your own server it is made once and kept in the data folder). `ALLOWED_LOGINS` and `AI_LOGIN_OWNERS` decide the same in both ways. People who signed in before the change sign in once more.

## Your own server (Ollama)

The rest of this page runs the portal and your own model server in containers instead.

The service is two processes: the **portal** (this repo: sign-in, API keys, usage, the `/v1` endpoint) and a **model server** (Ollama) that the portal forwards to. Both run in containers.

## What you need

| Need | Why |
|---|---|
| A Linux server with Docker | runs both containers |
| A domain pointing at it (`inference.flisk.si`) with HTTPS | cookies and GitHub sign-in need it |
| A GitHub OAuth app | sign-in (callback `https://<your domain>/auth/callback`) |

## Steps

```bash
git clone https://github.com/flisk-sh/flisk-inference && cd flisk-inference
cp deploy/.env.example deploy/.env      # fill in the GitHub client id and secret
docker compose -f deploy/docker-compose.yml up -d
docker compose -f deploy/docker-compose.yml exec ollama sh -c "ollama pull qwen2.5-coder:7b && ollama create flisk-wolf -f /deploy/Modelfile"
curl -s localhost:4000/api/status       # {"ok":true,...}
```

Then put HTTPS in front of port 4000 (Caddy, or a Cloudflare tunnel) and point the domain at it. State (users, hashed keys, usage) lives in the `portal-data` volume: back it up.

## Do not use a CI runner for the real address

A GitHub Actions runner can serve a temporary demo (the [live-preview](https://github.com/flisk-sh/live-preview) repo has a workflow for it; this repo has none), but it is the wrong place for a fixed address: the link or tunnel dies with the job, and the runner has no persistent disk, so every user and API key is lost on each run. Two overlapping runs are not a clean handover either. Use a small Linux server with a persistent volume, as below.

## Which server

- **CPU only (cheapest, a small VPS):** fine for the **1.5B trained model** (short prompt, short answers, a few seconds per reply). The 7B model with the long prompt takes tens of seconds per reply on CPU and is not pleasant.
- **A GPU server:** needed for the 7B model to feel fast. Rented GPU boxes are billed by the hour, so a service that is mostly idle costs more than a small CPU box.
- **Not suitable:** free tiers without persistent disk (users and keys reset on every deploy).

Prices change, so check current rates before choosing. The trained 1.5B model is what makes a cheap CPU server realistic: it needs no 1,100-token prompt on every call.

## Moving the model

Today the model runs as `flisk-wolf`, built from `qwen2.5-coder:7b` with the rules in `deploy/Modelfile`. When the trained 1.5B weights are exported (GGUF), replace the `ollama create` line with `FROM ./wolf-1.5b.gguf` and update `ALLOWED_MODELS` if you rename it.
