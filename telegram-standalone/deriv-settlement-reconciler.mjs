/**
 * Read-only Deriv profit-table reconciliation into the trusted D1 ledger.
 * This module never sends buy/sell requests and is deliberately DEMO-only.
 */
const PAGE_SIZE = 100;
const MAX_PAGES = 10;
const REQUEST_ID_BASE = 830000;

function epochIso(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  const ms = n < 1e12 ? n * 1000 : n;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function finiteMoney(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

export function normalizeClosedContract(row, accountCurrency) {
  if (!row || typeof row !== "object") return null;
  const contractId = String(row.contract_id ?? "");
  const stake = finiteMoney(row.buy_price);
  const payout = finiteMoney(row.payout);
  const sellPrice = finiteMoney(row.sell_price);
  const profit = sellPrice === null ? null : Math.round((sellPrice - (stake ?? 0)) * 100) / 100;
  const currency = String(row.currency ?? accountCurrency ?? "");
  const contractType = String(row.contract_type ?? "");
  const symbol = String(row.underlying_symbol ?? row.symbol ?? row.underlying ?? "");
  const openedAt = epochIso(row.purchase_time);
  const settledAt = epochIso(row.sell_time);
  if (!/^\d{5,24}$/.test(contractId) || stake === null || stake <= 0 ||
      payout === null || sellPrice === null || profit === null || !/^[A-Z]{3,8}$/.test(currency) ||
      !/^[A-Z0-9_]{2,32}$/.test(symbol) || !contractType ||
      !openedAt || !settledAt || Date.parse(settledAt) < Date.parse(openedAt)) return null;
  const status = profit > 0 ? "won" : profit < 0 ? "lost" : "sold";
  return { contractId, stake, payout, profit, currency, contractType, symbol, openedAt, settledAt, status };
}

async function requestProfitPage(ws, offset, page, waitForDerivMessage) {
  const reqId = REQUEST_ID_BASE + page;
  const pending = waitForDerivMessage(ws,
    message => message.msg_type === "profit_table" && Number(message.req_id) === reqId,
    15000);
  ws.send(JSON.stringify({
    profit_table: 1, description: 1, sort: "ASC",
    limit: PAGE_SIZE, offset, req_id: reqId
  }));
  const response = await pending;
  const table = response.profit_table;
  if (!table || !Array.isArray(table.transactions)) {
    throw new Error("Deriv returned an incomplete profit-table page.");
  }
  return table.transactions;
}

/**
 * Pull at most 1,000 closed contracts from the authenticated DEMO Options
 * account and upsert only records with complete broker settlement fields.
 */
export async function reconcileDemoSettlements({
  accountId, accountType, currency, accessToken, d1, openDerivSocket, waitForDerivMessage
}) {
  if (accountType !== "demo") throw new Error("Settlement reconciliation is restricted to Demo accounts.");
  if (!accountId || !accessToken || typeof d1 !== "function") throw new Error("Missing authenticated account context.");
  let ws;
  try {
    ws = await openDerivSocket(accessToken, accountId);
    const records = [];
    let complete = false;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const rows = await requestProfitPage(ws, page * PAGE_SIZE, page, waitForDerivMessage);
      records.push(...rows);
      if (rows.length < PAGE_SIZE) { complete = true; break; }
    }
    if (!complete) throw new Error("Deriv history exceeds the safe reconciliation page limit; no partial snapshot was written.");
    const normalized = records.map(row => normalizeClosedContract(row, currency));
    if (normalized.some(row => row === null)) {
      throw new Error("Deriv returned one or more rows without complete contract, stake, currency, symbol, or settlement fields; no snapshot was written.");
    }
    await d1(
      "INSERT INTO trading_accounts (account_id,account_type,currency) VALUES (?,?,?) ON CONFLICT(account_id) DO UPDATE SET account_type=excluded.account_type,currency=excluded.currency,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')",
      [accountId, "demo", currency]
    );
    let written = 0;
    for (const trade of normalized) {
      const result = await d1(
        `INSERT INTO trade_executions
          (id,account_id,contract_id,contract_type,symbol,stake,payout,profit,currency,status,opened_at,settled_at,source,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'deriv-broker-reconciled',strftime('%Y-%m-%dT%H:%M:%fZ','now'))
         ON CONFLICT(account_id,contract_id) DO UPDATE SET
          contract_type=excluded.contract_type,symbol=excluded.symbol,stake=excluded.stake,
          payout=excluded.payout,profit=excluded.profit,currency=excluded.currency,
          status=excluded.status,opened_at=excluded.opened_at,settled_at=excluded.settled_at,
          source='deriv-broker-reconciled',updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
         WHERE trade_executions.source IN ('deriv-client-event','deriv-broker-reconciled')`,
        [`deriv:${accountId}:${trade.contractId}`,accountId,trade.contractId,trade.contractType,trade.symbol,
          trade.stake,trade.payout,trade.profit,trade.currency,trade.status,trade.openedAt,trade.settledAt]
      );
      written += Number(result.meta?.changes || 0);
    }
    return { received: normalized.length, written, complete: true };
  } finally {
    try { ws?.close(); } catch {}
  }
}
