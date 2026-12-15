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
- Admin-submitted channel images are downloaded with a bounded retry, checked for supported still-image formats and dimensions, orientation-corrected, resized to at most 1600×1600 and normalized to JPEG before AI safety review. Images that fail decoding, validation or AI review are not published. Telegram delivery uses the normalized image; it preserves visible content but may change compression and orientation.


## Public trading-results channel

The optional results publisher runs inside this existing Render service. It creates a branded PNG banner from each eligible settlement and posts it to the configured Telegram channel. It does not use an external image-generation API; banners are deterministic graphics rendered from settlement fields.

Configure these Render environment variables only after creating the channel and adding @SEVEN7_OfficialBot as an administrator with permission to post photos:

- `TELEGRAM_RESULTS_ENABLED=true`
- `TELEGRAM_RESULTS_CHANNEL_ID`: the channel numeric ID (normally starts with `-100`) or its public `@username`
- `TELEGRAM_RESULTS_ACCOUNT_IDS`: comma-separated Deriv account IDs whose account holders have explicitly consented to public result sharing. The publisher ignores all other accounts. Do not add customer accounts without documented consent.
- `TELEGRAM_RESULTS_POLL_MS`: optional polling interval; defaults to 30000 ms.

The publisher intentionally accepts only `trade_executions.source='deriv-broker-reconciled'`. The current website journal writes `source='deriv-client-event'` and documents that those browser-reported rows are not independently verified against a complete Deriv statement. Those rows are never published. A broker-reconciliation writer must populate the trusted source before any post can be made. The publisher also starts its history window at first initialization, so it does not backfill old trades.

No account ID, chat ID, member name, email, token, or other personal identifier is included in a channel post. Only explicitly opted-in Demo accounts with an active authenticated Deriv link are eligible. The D1 outbox deduplicates each account/contract pair and retries failed deliveries with backoff. Telegram does not provide an idempotency key for photo sends, so a network timeout after Telegram accepts a photo can still result in a rare duplicate retry.


## Manual Demo settlement synchronization

The Render bot supports `/reconcile_demo` after a user has linked and selected a Deriv Options Demo account. It requests the authenticated account's Deriv `profit_table` over the account-scoped Options WebSocket, paginates up to 1,000 closed contracts, validates that every row includes a contract ID, buy price, payout, profit, currency, market, purchase time and settlement time, then upserts the verified rows into D1 with `source='deriv-broker-reconciled'`.

The sync is intentionally user-triggered and Demo-only in this release. It does not place or close trades. If a page is incomplete, a record lacks required broker fields, or pagination exceeds the safety limit, the run fails closed before writing the snapshot. The D1 unique key on (account_id, contract_id) makes repeated syncs idempotent. The channel publisher remains independently disabled; consent alone never turns it on. Verify the exact Deriv response fields against a real Demo account before enabling any scheduled sync or channel publishing.


## Daily education and promotion content

The optional daily content publisher generates a SEVEN 7-branded 1200×675 PNG card and caption from a curated seven-day rotation of Deriv digit-market education, platform information and risk-management lessons. It targets 09:00 Africa/Nairobi by default and stores a date-keyed delivery record in D1 to avoid repeat daily posts.

Configure these Render environment variables after the feature is merged and the channel permissions are verified:

- `TELEGRAM_CONTENT_ENABLED=true`
- `TELEGRAM_CONTENT_CHANNEL_ID=@Seven7_OfficialResults` (or the channel's numeric ID)
- `TELEGRAM_CONTENT_HOUR=9` (optional; 0–23, Africa/Nairobi)

The bot must be an administrator of the target channel with permission to post photos. The existing Telegram token and Cloudflare D1 credentials are reused.

Channel administrators can use these commands in a private chat with the bot:

- `/content_preview` sends a preview image to the administrator only.
- `/content_publish` publishes today's post immediately; a D1 date key prevents a second post for the same day.
- `/content_status` reports today's delivery status.

This first content release uses curated, deterministic copy and Sharp-rendered graphics; it does not call an AI image or text API. It deliberately does not invent live signals or predictions. Automated signal announcements require a separately validated live signal source. The daily timer runs inside the Render web service, so a free instance that spins down cannot guarantee exact-time delivery; use an always-on instance or a durable external scheduler for reliable daily timing. This publisher is separate from the broker-verified results publisher, which remains independently controlled by `TELEGRAM_RESULTS_ENABLED`.
