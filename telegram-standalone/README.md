# SEVEN 7 standalone Telegram service

This service runs independently of the main Cloudflare Worker. It receives Telegram updates at `/telegram/webhook`, exposes a health check at `/health`, and handles the existing menu, bot selection, account linking, stake and market preferences.

## Render service

- Runtime: Node
- Service type: Web Service (Telegram webhooks and the Deriv OAuth callback require inbound HTTPS)
- Root directory: repository root
- Build command: `npm --prefix telegram-standalone install --omit=dev`
- Start command: `npm --prefix telegram-standalone start`
- Region: Frankfurt (closer to Kenya than the other listed Render regions)
- Health check path: `/health`

## Required environment variables

Set these in the Render dashboard. Never commit secrets or send them in chat.

- `TELEGRAM_BOT_TOKEN`: existing token for @SEVEN7_OfficialBot
- `TELEGRAM_WEBHOOK_SECRET`: existing Telegram webhook secret (at least 32 characters)
- `CLOUDFLARE_ACCOUNT_ID`: Cloudflare account ID
- `CLOUDFLARE_D1_DATABASE_ID`: existing SEVEN 7 D1 database ID
- `CLOUDFLARE_API_TOKEN`: scoped Cloudflare API token with D1 read/write access for this database
- `SEVEN7_DERIV_TOKEN_ENCRYPTION_KEY`: existing encryption secret used by the current Telegram Deriv linking flow (at least 32 characters)
- `DERIV_APP_ID`: existing Deriv OAuth application ID; defaults to the current SEVEN 7 app ID

Render supplies `RENDER_EXTERNAL_URL` automatically. The service uses it to register the Telegram webhook and construct the Deriv OAuth callback URL.

## Important migration step

After the service is live and `/health` returns 200, update the Deriv OAuth application's allowed redirect URL to:

`https://<render-service-host>/callback`

Then redeploy/restart the service so its webhook is registered at:

`https://<render-service-host>/telegram/webhook`

Do not delete or rotate the existing bot token or encryption key. Keep the old Cloudflare webhook route available until the Render webhook and OAuth callback have both been tested.

## Safety

- Bot selection and settings only save preferences; they do not place trades.
- Automated execution, preflight and controller commands are deliberately not enabled in this first standalone release.
- The service returns a generic acknowledgement on webhook processing errors so Telegram does not repeatedly redeliver the same update. Inspect Render logs for diagnostics; never log tokens or OAuth codes.
