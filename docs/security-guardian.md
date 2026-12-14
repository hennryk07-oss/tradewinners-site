# SEVEN 7 Security Guardian

The Worker runs a scheduled, read-only health and configuration check every five minutes.

## Monitored components
- Trading D1 database read probe.
- Private Python risk-engine service binding health.
- Even/Odd Python service binding health.
- Presence of Telegram webhook secrets (not Telegram delivery).
- Minimum length of the member-session signing secret.
- Presence of the Deriv token-encryption secret (not cryptographic validity).
- Presence of the bot-controller Durable Object binding (not individual bot sessions).

## Owner status endpoint
After owner access is established, request:

`GET /api/security/guardian`

The endpoint is owner-only and returns component status, sanitized issue codes, consecutive failed checks, and timestamps. It never returns secret values, account tokens, or customer data.

## Safety boundaries
- Read-only monitoring only. No trade, stop, restart, account, bot strategy, Sarah AI, or Deriv execution actions are invoked.
- No component is automatically disabled based on this first monitoring pass.
- A missing or unhealthy dependency is recorded as degraded/offline; the watchdog does not silently restart it.
- The scheduled task needs the D1 migration `0002_security_guardian.sql` applied before it can persist results.
- This is not a substitute for Cloudflare WAF, rate limiting, MFA, backups, or security incident response.
