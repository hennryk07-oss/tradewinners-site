# SEVEN 7 member accounts and no-domain email setup

## What this adds
- Email + phone + password registration, email OTP verification, and login sessions.
- Manual $20 membership review. Bot access is not granted by a payment claim; only an admin approval changes membership to active.
- Private server-authorized admin APIs (member details, recorded SEVEN 7 trade records, and payment review).
- Optional SEVEN 7 trade email notifications. Only the registered owner of a linked Deriv account can receive its notifications.
- No Deriv access token or password is stored in the member database.

## Free Gmail sender setup (no custom domain)
1. Sign in to the Gmail account that should send SEVEN 7 emails.
2. Open https://script.google.com and create a new project.
3. Replace the editor contents with `integrations/google-apps-script/seven7-mailer.gs`.
4. Open Project Settings → Script properties. Add `SEVEN7_MAILER_SECRET` with a long random secret (at least 32 random characters). Keep it private.
5. Click Deploy → New deployment → Web app.
6. Set **Execute as: Me** and **Who has access: Anyone**. This is safe only because the script checks the shared secret on every POST. Do not share the secret or script project.
7. Authorize the mail permission when Google prompts you. Copy the deployed URL ending in `/exec`.

## Cloudflare Worker secrets
In Cloudflare Dashboard → Workers & Pages → tradewinners-site → Settings → Variables and Secrets, add these as **secrets** (not plaintext vars):
- `SEVEN7_SESSION_SECRET`: long random secret, at least 32 random characters.
- `SEVEN7_BOOTSTRAP_SECRET`: a different long random secret, at least 32 random characters. This is only for the first admin setup.
- `SEVEN7_EMAIL_WEBHOOK_SECRET`: exactly the same value as Apps Script's `SEVEN7_MAILER_SECRET`.
- `SEVEN7_EMAIL_WEBHOOK_URL`: the deployed Apps Script `/exec` URL.

After adding or changing secrets, redeploy the Worker.

## First administrator
After deployment, send a POST request to `/api/seven7/admin/bootstrap` with JSON `{ "email": "your-admin-email", "password": "a-unique-strong-password" }` and header `Authorization: Bearer YOUR_SEVEN7_BOOTSTRAP_SECRET`. This endpoint can create the first admin only and permanently refuses to bootstrap another admin once one exists. Do not send the bootstrap secret in a public issue or chat. Remove/rotate the bootstrap secret after setup.

## Limits and sender identity
A consumer Gmail account currently has a Google Apps Script quota of 100 email recipients per day. This is suitable for a small pilot, not bulk mailing. Quotas can change. The sender is the Gmail account that owns the script; the display name is SEVEN 7 Trading Notifications, but Gmail may still show the underlying Gmail address. The platform must not imply it is an official Deriv sender.

## Important operational notes
- Registration email delivery is unavailable until all four Worker secrets above are configured and the Apps Script web app is deployed.
- The email notification preference is opt-in.
- Trade notifications are based on recorded SEVEN 7 client events/trade records. They are not a claim of complete account-wide Deriv statements or server-side verification.
- A member's Deriv account is linked only after the member has an active SEVEN 7 session and completes Deriv OAuth. The platform never receives permission to log into or control the member's Deriv account independently.
- WhatsApp contact details and payment instructions are intentionally not hard-coded because the platform owner has not supplied them.
