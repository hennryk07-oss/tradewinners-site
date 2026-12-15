# SEVEN 7 Background Edge Protection and Guardian

## Edge protections
- Cloudflare Always Use HTTPS is enabled.
- Minimum TLS version is 1.2.
- HSTS is enabled for six months without include-subdomains or preload.
- Cloudflare Managed Free Ruleset is attached to the managed firewall phase.
- Cloudflare custom firewall rule blocks common secret-file and unused CMS scanner paths.
- Cloudflare rate limiting protects owner access, bootstrap and payment API mutations (10 requests per 10 seconds per source IP, 10-second mitigation, subject to current zone-plan limits).
- Worker edge middleware checks cross-origin API mutations, rejects oversized API writes, and applies response security headers.
- A sharded Durable Object limiter adds application-level per-IP limits for API writes, authentication, payment, Telegram and bot actions. Bot action limits are intentionally generous to avoid disrupting normal execution traffic.

## Child monitors
The five-minute Guardian checks:
- Homepage edge and API protection bindings.
- Bot controller binding (not individual strategies or account sessions).
- Deriv token encryption-key presence (not key correctness).
- Cloudflare-bound Python observer and Even/Odd Python service health.
- Separately hosted Python risk/BUY engine health, including whether its authenticated execution endpoint is unlocked. This does not prove Demo execution or persistent-ledger durability.
- Trading D1 availability.
- Telegram token and webhook-secret presence (not delivery).
- Session signing-secret minimum length.
- Cloudflare Worker version metadata.
- Owner alert delivery configuration.

## Owner alerts
When a monitored component changes status, the Guardian can send a short email using the existing SEVEN 7 email webhook. Configure:
- `SEVEN7_EMAIL_WEBHOOK_URL`
- `SEVEN7_EMAIL_WEBHOOK_SECRET`
- `SEVEN7_SECURITY_ALERT_EMAIL`
- `PYTHON_RISK_ENGINE_URL` (HTTPS base URL for the separately hosted risk engine; health probe only)

The email contains component, status, issue code and time only. It does not contain Deriv tokens, account IDs or customer data.

## Owner status endpoint
After owner access is established:
`GET /api/security/guardian`

The response contains sanitized current component status and the latest 50 security events.

## Explicit safety boundaries
- Monitoring and alerts only. No automatic bot stop/restart, account lockout, trade execution, strategy changes or automatic isolation.
- Sarah AI, its signal logic, tick subscription and execution behaviour are not changed.
- Bot execution paths receive a high rate-limit ceiling; live market-data GET paths are not rate-limited by the Worker middleware.
- Cloudflare DDoS protection is provided by the platform. Bot Fight Mode was not enabled because the zone API did not expose a compatible setting.
- This is layered defence, not a promise that bypass is impossible. Keep secrets private, use unique owner credentials, and review security events.


## Edge rate limiting storage

Request counters are stored atomically in the existing `TRADING_DB` D1 database. Client IPs are SHA-256 hashed with the policy group before storage; raw IP addresses are not persisted. Old counters are pruned by the five-minute Guardian schedule. This design does not allocate an additional Durable Object namespace.
