# Profile To Pitch Muse

I have created an n8n workflow, which main purpose is to create highly personalized research-based LinkedIn DMs based on the LinkedIn profile research. It scrapes all the data from the LinkedIn profile URL we provide, analyzes the relevant data, and then writes a research-based, personalized, customized DM for that person. I want to connect this n8n workflow with a personalized, simple, minimalistic front end, which I can share with users.

This is a single n8n workflow. The users may be of different types, more than five to 10 people. Everybody has a different business, their own business details, and their own API keys. Users input their main mandatory business data the first time, along with their API key, which should be an OpenRouter key. A free OpenRouter API key is recommended (don't word this in a way that seems suspicious). Once a user enters their details and API key, those are remembered. From then on, they only need to put the URL into the field, and their business details and API key automatically travel through the webhook to the workflow.

Decisions made:
- Saving details: user accounts (email login), so details follow them across devices. Store the OpenRouter key securely server-side, readable only by its owner. Let users edit their details and key later in a settings page.
- Scraping cost: I cover the scraping on my Apify account. The app should clearly mention that I cover the scraping mechanism, and that if users face any issue they can hit me up at: https://wa.me/+923103011955
- The shared knowledge base stays inside the workflow; nothing needed in the app for it.

n8n webhook contract (workflow already updated):
- POST to the n8n production webhook URL, with header `x-dm-secret` set to a shared secret. Call it from a backend function, never from the browser. Store the webhook URL and the secret as backend secrets (N8N_WEBHOOK_URL, N8N_WEBHOOK_SECRET); I'll enter the values myself through the secure secrets form. Never put their values in chat or code.
- JSON body: senderName, senderCompany, offerSummary, targetAudience, painPoints, desiredCTA, tone, maxChars (number, default 280), openrouterKey, model (default "openrouter/free"), linkedinUrl, context (optional, e.g. "commented on my post about follow-ups").
- Required by the workflow: senderName, senderCompany, offerSummary, openrouterKey, linkedinUrl. tone, desiredCTA, maxChars and model have sensible defaults in the workflow.
- Success response: { ok: true, dm, words, passedChecks, flags[], fit, principlesUsed, prospect: { fullName, firstName }, model }.
- Error response: { ok: false, error, message }, where error is invalid_url, missing_fields..., scrape_failed, ai_error, or empty_ai_response. Show the message to the user.
- Scraping plus AI can take 30–120 seconds, so show a clear waiting state and allow a long timeout.

Build a real working app, not a clickable prototype. Carry out the secret setup securely without returning any values.

This project was built with [Lovable](https://lovable.dev).

**Live app**: https://profile-to-pitch-muse.lovable.app

## Deploying on Hostinger

Live on Hostinger at https://dms.agentixsquad.com. It rebuilds on every push to `main`.

- **Node.js:** 22 or newer.
- **Build command:** `npm run build:node` (the plain `npm run build` is Lovable's Cloudflare build and does not run on Node).
- **Output directory:** `.output` · **Entry file:** `server/index.mjs`

Environment variables to set in Hostinger (server runtime):

- `N8N_WEBHOOK_URL` — single-DM workflow
- `N8N_BATCH_WEBHOOK_URL` — bulk workflow
- `N8N_WEBHOOK_SECRET` — shared by both workflows
- `OPENROUTER_KEY_ENCRYPTION_SECRET`

The Supabase URL and publishable key are public and come from the committed `.env`; they do not need to be set in Hostinger.

`OPENROUTER_KEY_ENCRYPTION_SECRET` must be the same value everywhere the app runs against this database. If it differs, saved OpenRouter keys cannot be read and each user has to re-enter their key in Settings.

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/24585027-a6c9-4ed4-b3db-7a0c0b2f8c8b).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
