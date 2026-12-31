# Privacy

What inference.flisk.si keeps, where it keeps it, and who it talks to. This page is written from the code in `services/app/web` of this repository. Where the code cannot tell, it says so under "What this page cannot tell you".

You can read the home page without signing in. A free AI model call without a key (`/v1/guest/messages`, used by Flisk Control and Flisk Browser) needs no account.

## In your browser

| Key | Where | What it holds |
| --- | --- | --- |
| `fi-theme` | `localStorage` | `light` or `dark`, the look you chose. It is not sent to us |
| `flisk_ai_bridge` | `localStorage` | Only if you use an AI login (a program on your own computer, asked from chat.flisk.si): the token that program gave this browser. It is not sent to us, only to the program on `127.0.0.1` |

## Cookies

| Cookie | What it holds | How long |
| --- | --- | --- |
| `__Host-flisk_inference` | Your GitHub name and number, an end date and a signature. Scripts cannot read it. It keeps you signed in | 7 days |
| `__Host-flisk_inference_state` | A random value that protects the sign-in | 10 minutes |
| `fi_connect` | Only while you connect OpenRouter: signed random values and your GitHub number, so that nobody else can finish your sign-in there. Scripts cannot read it | 10 minutes |
| `fi_oauth` | A signed value for a sign-in made directly with GitHub, which the hosted site does not use while it signs in through login.flisk.si | 10 minutes |

Signing out removes `__Host-flisk_inference`. The Flisk bar at the top of the page sets its own cookies for all flisk.si sites; its code is not in this repository, so this page cannot list them.

## What we keep in the database

Inference keeps this in a Cloudflare D1 database (tables in `services/app/web/migrations`):

| Table | What it holds |
| --- | --- |
| `users` | Your GitHub number, GitHub name, display name, a link to your GitHub picture, and the day you first signed in |
| `keys` | For each API key: the name you gave it, a hash of the key, its first characters and last four, dates, and counts of requests and tokens. The key itself is shown once and not kept |
| `key_days`, `day_totals`, `fallback_days`, `vision_days`, `vision_totals`, `choice_days`, `stt_days`, `person_days`, `image_draws` | Counts of calls per day (for a key, for an account, or for everybody) that enforce the daily limits. Most are deleted after 7 days |
| `provider_keys` | If you save a key for your own provider (OpenAI, Claude, OpenRouter, MartLLM, OpenCode Zen or Amazon Bedrock, or a Fireworks key that Flisk Code hands over): the provider, the model and the key's last four characters. The key itself is in `ai_accounts`; one saved before 2026-12-31 is here, encrypted, until you next open your AI accounts. You can delete it in the console |
| `ai_accounts` | The AI accounts you connect (OpenRouter, OpenCode Go, MartLLM) or add with a key: the provider, the login or key encrypted with a secret held by the Worker, and a date. You can disconnect each one in the console or in Flisk Code |
| `guest_days` | For calls without a key: a keyed hash of your IP address that changes every day, and a count. The address itself is not stored. Deleted after 7 days |
| `ai_share` | One number a day for everybody: how much of its free Workers AI share Inference used. Nothing about a person. Deleted after 7 days |
| `inference_once` | Used service tokens, and for one hour the GitHub numbers of people whose data was deleted |
| `kv` | An old copy of the data above, from before the tables. Nothing reads it |

The code stores no prompt, answer, picture or recording in these tables.

## What goes to a server

- **Signing in.** login.flisk.si signs you in with GitHub and tells Inference your GitHub name and number. Inference does not talk to GitHub for you.
- **Flisk Platform.** When you open or use the keys screen on platform.flisk.si, it asks Inference, in your name, for the names of your keys and your usage, or to make or revoke a key. A new key passes through it once and is not kept there.
- **Flisk Connectors.** When you sign in to an app on your computer, such as Flisk Code, and tick "Flisk AI", it asks Inference, in your name, to make a key for that app. The key passes through it once and is not kept there. It asks Inference to revoke the key when you disconnect the app.
- **Your prompts.** A chat, picture, speech or vision call goes to the model that answers it. By default that is Cloudflare Workers AI. When the free allowance is used up, the same call can go to free models on OpenRouter (openrouter.ai), and, only if the site's owner has set the matching secret, to OpenAI, to an OmniRoute gateway, or (speech for guests) to Groq. Chat sends the sound of its microphone here too. If you saved your own provider, your calls go to that provider with your key instead. MartLLM does not run models itself: independent sellers serve each request and may be able to read it. Calls that an app such as Flisk Code sends to an AI account you connected pass through Inference to that provider, and Inference does not keep them. Flisk Chat's calls made with your own key, and its calls to free OpenRouter models, pass through the same way: Inference does not keep the call or the key. Those services have their own privacy terms. Do not put secrets in a prompt.
- **Your voice on Flisk's pages.** When you press a microphone on a Flisk site, a small page of Inference listens. Your browser downloads the language by itself (about 30 to 40 MB, once). From then on it turns the sound into words and the sound stays on your device. Before that, or where your browser cannot do it, the sound goes to Inference and to Cloudflare Workers AI (or Groq, see above), and Inference does not keep it. The site around the microphone gets only the words. The downloaded language stays in your browser until you clear this site's data.
- **Flisk Usage.** After an answer, Inference tells usage.flisk.si your GitHub number, the model or provider that answered and how many tokens it used, so that you can see it in Flisk Platform. For an answer that you get in Flisk Chat, Chat tells Inference your GitHub number for this, and Inference does not keep it. It never sends the prompt, the answer or a key. [What Flisk Usage keeps](https://github.com/flisk-sh/usage/blob/main/PRIVACY.md), for 13 months. You can download and delete it on [account.flisk.si/your-data](https://account.flisk.si/your-data).
- **Problems.** When a model call fails, is refused for a daily limit or is slow, Inference sends the route, a short reason, the status, the time and the model name to traces.flisk.si. The code does not send the prompt, the answer or a key.
- **Your IP address.** Cloudflare sees it on every request, as it does for any site it serves. The code uses it only to make the daily hash for guest calls above.

- **OpenRouter and OpenCode.** When you connect one, your browser goes there to sign in, and Inference gets a login or key from it. OpenCode is told when you disconnect. OpenRouter has no such call: delete the key at [openrouter.ai/settings/keys](https://openrouter.ai/settings/keys).

## Other services a page loads

- flisk.si: the Flisk bar (`bar.js`), the Flisk footer (`footer.js`) and the stylesheet of the typeface Flisk Sans.
- raw.githubusercontent.com: the Flisk Sans font files. GitHub sees your IP address.
- flisk.sh: Flisk Analytics counts page views, link clicks and how far a page is scrolled. Open any page with `#flisk-ignore` at the end of its address to stop being counted. What it stores in your browser is set by its own script, which is not in this repository.
- avatars.githubusercontent.com: your GitHub picture, shown in the console after you sign in. GitHub sees your IP address.

The typeface, Flisk Sans, loads from GitHub (raw.githubusercontent.com, with its stylesheet from flisk.si), so GitHub receives your IP address. The code font, JetBrains Mono, loads from GitHub in the same way. The code highlighter, and the pixel font (Handjet), 3D library and logos of the home page, are served from this site. No page asks Google Fonts or cdnjs for anything.

## What this page cannot tell you

- Which optional secrets are set on the live site (OpenAI, OmniRoute, OpenRouter, Groq, the traces key). Their code is in this repository; whether each is on is not.
- What Cloudflare itself keeps, such as request logs, and what Workers AI, OpenRouter, OpenAI, Groq and your own provider keep of a prompt.
- What the Flisk bar and Flisk Analytics scripts store, and what login.flisk.si keeps. Their code lives in other repositories that were not read for this page.
- What the live database holds today.

## Contact

To download or delete what Inference keeps about you, use [account.flisk.si/your-data](https://account.flisk.si/your-data).

Questions, or a request to remove your data: open an issue at https://github.com/flisk-sh/flisk-inference/issues. Issues are public, so leave private details out.
