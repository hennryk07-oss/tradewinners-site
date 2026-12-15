import sharp from "sharp";

const TOKEN = process.env.TELEGRAM_BOT_TOKEN || "";
const CHANNEL_ID = process.env.TELEGRAM_RESULTS_CHANNEL_ID || "";
const ACCOUNT_URL = process.env.CLOUDFLARE_ACCOUNT_ID || "";
const DATABASE_ID = process.env.CLOUDFLARE_D1_DATABASE_ID || "574a0904-25a1-48ee-bacc-47bca41b2964";
const API_TOKEN = process.env.CLOUDFLARE_API_TOKEN || "";
const D1_URL = ACCOUNT_URL && DATABASE_ID
  ? `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_URL}/d1/database/${DATABASE_ID}/query`
  : "";
const ENABLED = process.env.TELEGRAM_RESULTS_ENABLED === "true";
const POLL_MS = Math.max(15000, Math.min(120000, Number(process.env.TELEGRAM_RESULTS_POLL_MS) || 30000));
const STRATEGIES = {
  "smart-trader": "Smart Trader", "smart-trader-diamond": "Diamond",
  "hybrid-ai": "Hybrid AI", "flash-ai": "Flash AI", "classic-bot": "Classic Bot",
  "spin-bot": "Spin Bot", "speed-bot": "Speed Bot", "ai-bot": "AI Bot",
  "sniper-digit-match": "Sniper", "over3-trigger-robot": "Over 3 Trigger"
};
let busy = false;

async function d1(sql, params = []) {
  const response = await fetch(D1_URL, {
    method: "POST",
    headers: { authorization: `Bearer ${API_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ sql, params: params.map(value => value == null ? "" : String(value)) }),
    signal: AbortSignal.timeout(12000)
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success !== true) throw new Error("Results publisher D1 request failed");
  return payload.result?.[0] || { results: [] };
}

function xml(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;"
  })[character]);
}

function makeBanner(trade) {
  const win = trade.status === "won" || (trade.status === "sold" && Number(trade.profit) > 0);
  const resultLabel = trade.status === "sold" ? "CLOSED TRADE" : win ? "WINNING TRADE" : "LOSING TRADE";
  const amount = Number(trade.profit);
  const signed = amount > 0 ? "+" : "";
  const money = `${signed}${amount.toFixed(2)} ${xml(trade.currency)}`;
  const bot = STRATEGIES[trade.strategy_id] || "SEVEN 7 BOT";
  const market = /^[A-Z0-9_]{2,32}$/.test(trade.symbol) ? trade.symbol : "Market";
  const stake = Number(trade.stake).toFixed(2);
  const date = new Date(trade.settled_at).toISOString().replace("T", " ").slice(0, 16) + " UTC";
  const accent = win ? "#37e6a2" : "#ff6b75";
  const svg = `<svg width="1200" height="675" viewBox="0 0 1200 675" xmlns="http://www.w3.org/2000/svg">
    <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#080d18"/><stop offset="1" stop-color="#18253b"/></linearGradient>
    <radialGradient id="glow"><stop stop-color="${accent}" stop-opacity=".22"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></radialGradient></defs>
    <rect width="1200" height="675" rx="34" fill="url(#bg)"/><circle cx="1020" cy="120" r="390" fill="url(#glow)"/>
    <path d="M0 540 L1200 260" stroke="#ffffff" stroke-opacity=".06" stroke-width="2"/>
    <text x="78" y="94" fill="#ffffff" font-family="Arial,sans-serif" font-size="32" font-weight="700" letter-spacing="5">SEVEN 7</text>
    <text x="78" y="158" fill="${accent}" font-family="Arial,sans-serif" font-size="28" font-weight="700" letter-spacing="3">${resultLabel}</text>
    <text x="78" y="300" fill="#ffffff" font-family="Arial,sans-serif" font-size="100" font-weight="700">${xml(money)}</text>
    <text x="80" y="390" fill="#d9e2f2" font-family="Arial,sans-serif" font-size="36">${xml(bot)}  ·  ${xml(market)}</text>
    <text x="80" y="455" fill="#9eacc2" font-family="Arial,sans-serif" font-size="27">Stake: ${xml(stake)} ${xml(trade.currency)}</text>
    <text x="80" y="510" fill="#9eacc2" font-family="Arial,sans-serif" font-size="23">${xml(date)}</text>
    <text x="80" y="615" fill="#d9e2f2" font-family="Arial,sans-serif" font-size="24" letter-spacing="2">seven7platform.site</text>
    <text x="1120" y="615" fill="#9eacc2" text-anchor="end" font-family="Arial,sans-serif" font-size="19">SETTLEMENT RECORD</text>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function publish(trade) {
  const win = trade.status === "won" || (trade.status === "sold" && Number(trade.profit) > 0);
  const result = trade.status === "sold" ? "CLOSED" : win ? "WIN" : "LOSS";
  const caption = [
    `<b>${win ? "🟢" : "🔴"} SEVEN 7 · ${result}</b>`,
    `Bot: <b>${xml(STRATEGIES[trade.strategy_id] || "SEVEN 7 BOT")}</b>`,
    `Market: <b>${xml(trade.symbol)}</b>`,
    `Stake: <b>${Number(trade.stake).toFixed(2)} ${xml(trade.currency)}</b>`,
    `P/L: <b>${Number(trade.profit) > 0 ? "+" : ""}${Number(trade.profit).toFixed(2)} ${xml(trade.currency)}</b>`,
    `Account mode: <b>${xml(trade.account_type).toUpperCase()}</b>`,
    "",
    "<i>Settled broker-reconciled result. Trading involves risk; past results do not guarantee future performance.</i>",
    "seven7platform.site"
  ].join("\n");
  const image = await makeBanner(trade);
  const form = new FormData();
  form.set("chat_id", CHANNEL_ID);
  form.set("caption", caption);
  form.set("parse_mode", "HTML");
  form.set("photo", new Blob([image], { type: "image/png" }), "seven7-result.png");
  const response = await fetch(`https://api.telegram.org/bot${TOKEN}/sendPhoto`, {
    method: "POST", body: form, signal: AbortSignal.timeout(20000)
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.ok !== true) throw new Error("Telegram results channel rejected the post");
}

async function pollResults() {
  if (busy || !ENABLED || !TOKEN || !CHANNEL_ID || !D1_URL || !API_TOKEN) return;
  busy = true;
  try {
    await d1(`CREATE TABLE IF NOT EXISTS telegram_results_channel_consents (
      chat_id TEXT NOT NULL,
      account_id TEXT NOT NULL,
      account_type TEXT NOT NULL CHECK (account_type IN ('demo','real')),
      consented_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      revoked_at TEXT,
      PRIMARY KEY (chat_id, account_id)
    )`);
    await d1(`CREATE TABLE IF NOT EXISTS seven7_results_channel_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      initialized_at TEXT NOT NULL
    )`);
    await d1(`INSERT OR IGNORE INTO seven7_results_channel_state (id, initialized_at)
      VALUES (1, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`);
    await d1(`CREATE TABLE IF NOT EXISTS seven7_results_channel_outbox (
      event_key TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      contract_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      delivery_status TEXT NOT NULL DEFAULT 'pending' CHECK (delivery_status IN ('pending','sent')),
      attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      sent_at TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    )`);
    const state = await d1("SELECT initialized_at FROM seven7_results_channel_state WHERE id = 1");
    const since = state.results?.[0]?.initialized_at;
    if (!since) return;
    const rows = await d1(`SELECT DISTINCT t.account_id,t.contract_id,t.contract_type,t.symbol,t.stake,t.profit,t.currency,
      t.status,t.settled_at,a.account_type
      FROM trade_executions t
      INNER JOIN trading_accounts a ON a.account_id=t.account_id
      INNER JOIN telegram_results_channel_consents c ON c.account_id=t.account_id
        AND c.account_type='demo' AND c.revoked_at IS NULL
      INNER JOIN telegram_deriv_links l ON l.chat_id=c.chat_id AND l.account_id=c.account_id
        AND l.account_type='demo' AND l.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE t.source='deriv-broker-reconciled' AND a.account_type='demo'
      AND t.status IN ('won','lost','sold') AND t.profit IS NOT NULL AND t.settled_at IS NOT NULL
      AND t.settled_at >= ?
      ORDER BY t.settled_at ASC LIMIT 100`, [since]);
    for (const row of rows.results || []) {
      const key = `${row.account_id}:${row.contract_id}`;
      await d1(`INSERT OR IGNORE INTO seven7_results_channel_outbox
        (event_key,account_id,contract_id,payload_json) VALUES (?,?,?,?)`,
        [key, row.account_id, row.contract_id, JSON.stringify(row)]);
    }
    const pending = await d1(`SELECT event_key,payload_json,attempts FROM seven7_results_channel_outbox
      WHERE delivery_status='pending' AND next_attempt_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now')
      ORDER BY created_at ASC LIMIT 10`);
    for (const item of pending.results || []) {
      try {
        const trade = JSON.parse(item.payload_json);
        await publish(trade);
        await d1(`UPDATE seven7_results_channel_outbox SET delivery_status='sent',
          sent_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE event_key=?`, [item.event_key]);
      } catch {
        const attempts = Number(item.attempts || 0) + 1;
        const delaySeconds = Math.min(3600, 30 * (2 ** Math.min(attempts, 7)));
        await d1(`UPDATE seven7_results_channel_outbox SET attempts=?,
          next_attempt_at=strftime('%Y-%m-%dT%H:%M:%fZ', datetime('now', ? || ' seconds')) WHERE event_key=?`,
          [attempts, String(delaySeconds), item.event_key]).catch(() => {});
      }
    }
  } catch (error) {
    console.error("SEVEN 7 results-channel poll failed", error instanceof Error ? error.message : "unknown error");
  } finally {
    busy = false;
  }
}

if (ENABLED && TOKEN && CHANNEL_ID && D1_URL && API_TOKEN) {
  setTimeout(() => { void pollResults(); }, 5000).unref?.();
  setInterval(() => { void pollResults(); }, POLL_MS).unref?.();
  console.log("SEVEN 7 results-channel publisher enabled (broker-reconciled events and account allowlist only)");
} else {
  console.log("SEVEN 7 results-channel publisher disabled; configure channel and enable flag; users opt in through /results_on");
}
