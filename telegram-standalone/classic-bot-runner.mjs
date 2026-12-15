import {
  CLASSIC_MARKETS,
  ClassicBotEntryRotation,
  ClassicBotMarketScanner,
  evaluateClassicBotTick,
  validateClassicBotProposal,
  validateClassicBotBuyConfirmation,
} from "./classic-bot-engine.mjs";

const ACTIVE = ["running", "stopping", "buy_sent", "contract_open"];
const MAX_TRADES = 10;
const MAX_STAKE = 30;
const MAX_CONSECUTIVE_LOSSES = 2;

function parseMessage(event) {
  try { return JSON.parse(String(event.data)); } catch { return null; }
}

function waitForMessage(ws, predicate, timeoutMs, label, requestId = null) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      ws.removeEventListener("message", onMessage);
      ws.removeEventListener("error", onError);
      ws.removeEventListener("close", onClose);
    };
    const timer = setTimeout(() => { cleanup(); reject(new Error(label + " timed out.")); }, timeoutMs);
    const onMessage = event => {
      const message = parseMessage(event);
      if (!message) return;
      if (message.error && (requestId === null || Number(message.req_id) === requestId)) {
        cleanup();
        reject(new Error(String(message.error.message || "Deriv rejected the request.").slice(0, 160)));
        return;
      }
      if (predicate(message)) { cleanup(); resolve(message); }
    };
    const onError = () => { cleanup(); reject(new Error("Deriv WebSocket connection failed.")); };
    const onClose = () => { cleanup(); reject(new Error("Deriv WebSocket connection closed.")); };
    ws.addEventListener("message", onMessage);
    ws.addEventListener("error", onError, { once: true });
    ws.addEventListener("close", onClose, { once: true });
  });
}

function inferredPipSize(prices) {
  return Math.max(0, ...prices.map(value => {
    const raw = String(value);
    return raw.includes(".") ? raw.split(".")[1].length : 0;
  }));
}

function normalizedProposal(message) {
  const proposal = message.proposal || {};
  const echo = message.echo_req || {};
  const details = proposal.contract_details || {};
  return {
    ...proposal,
    contract_type: proposal.contract_type ?? details.contract_type ?? echo.contract_type,
    underlying_symbol: proposal.underlying_symbol ?? proposal.symbol ?? details.underlying ?? echo.underlying_symbol,
    barrier: proposal.barrier ?? echo.barrier,
    duration: proposal.duration ?? echo.duration,
    duration_unit: proposal.duration_unit ?? echo.duration_unit,
  };
}

export async function runClassicBotSession({ chatId, sessionId, deps }) {
  const {
    readPrefs, readAccount, decrypt, openDerivSocket, updateState, getState,
    reply, refreshPanel, markets = CLASSIC_MARKETS,
  } = deps;
  let ws;
  let buyAttempted = false;
  let contractOpen = false;
  let activeContractId = "";
  let stopped = false;
  let liveBalance = null;
  let socketFailed = false;
  let reqId = 84000;
  let phase = "scanning";
  let pnl = 0;
  let trades = 0;
  let consecutiveLosses = 0;
  let martingaleStep = 0;
  let recoveryMode = false;
  let recoveryMarket = "";
  const baseRotation = new ClassicBotEntryRotation();
  const scanner = new ClassicBotMarketScanner(markets);
  const latestTicks = new Map();
  const available = new Set();
  const supportedMarkets = markets.filter(item => CLASSIC_MARKETS.includes(item));

  const request = async (payload, predicate, timeout = 12000, label = "Deriv request") => {
    const id = ++reqId;
    const wait = waitForMessage(ws, message => Number(message.req_id) === id && predicate(message), timeout, label, id);
    ws.send(JSON.stringify({ ...payload, req_id: id }));
    return wait;
  };

  let activeSignalWaiter = null;
  const waitForSignal = preferredMarket => new Promise(resolve => {
    if (socketFailed) { resolve({ error: true }); return; }
    let done = false;
    const finish = value => {
      if (done) return;
      done = true;
      clearInterval(poll);
      clearTimeout(timer);
      if (activeSignalWaiter?.finish === finish) activeSignalWaiter = null;
      resolve(value);
    };
    const timer = setTimeout(() => finish({ timeout: true }), 5 * 60 * 1000);
    const poll = setInterval(async () => {
      try {
        const state = await getState(chatId);
        if (state.sessionId !== sessionId || state.saved?.strategyId !== "classic-bot" || state.stopRequested || !ACTIVE.includes(state.status)) finish(null);
      } catch { finish(null); }
    }, 1200);
    activeSignalWaiter = { preferredMarket, finish };
  });

  // Keep market observations flowing while a proposal is pending so stale
  // one-tick signals are rejected before BUY, matching the website guard.
  const onMarketTick = event => {
    const message = parseMessage(event);
    if (!message || message.msg_type !== "tick" || !message.tick) return;
    const tick = message.tick;
    const symbol = String(tick.symbol || "");
    if (!supportedMarkets.includes(symbol)) return;
    const epoch = Number(tick.epoch);
    if (!Number.isSafeInteger(epoch) || Math.abs(Date.now() / 1000 - epoch) > 5) return;
    const processed = scanner.processTick(symbol, Number(tick.quote), tick.pip_size, epoch);
    if (!processed) return;
    const current = { ...processed, symbol };
    latestTicks.set(symbol, current);
    const waiter = activeSignalWaiter;
    if (!waiter || phase !== "scanning" || symbol !== waiter.preferredMarket || !available.has(symbol)) return;
    if (recoveryMode && symbol !== recoveryMarket) return;
    const decision = evaluateClassicBotTick({
      tick: current, scanner, rotation: baseRotation,
      recoveryMode, nowEpoch: Date.now() / 1000,
    });
    if (decision.status !== "signal") return;
    phase = "proposal";
    waiter.finish(decision);
  };
  const onSocketFailure = () => {
    socketFailed = true;
    if (activeSignalWaiter) activeSignalWaiter.finish({ error: true });
  };

  const finishSession = async (status, reason) => {
    stopped = true;
    await updateState(chatId, sessionId, {
      classic_status: status,
      classic_reason: reason,
      classic_pnl: Number(pnl.toFixed(2)),
      classic_trades: trades,
      classic_stop_requested: 1,
      classic_contract_id: "",
    }, ACTIVE);
    const heading = status === "completed" ? "SESSION COMPLETED" : status === "stopped" ? "SESSION STOPPED" : "SESSION INTERRUPTED";
    await reply(chatId, "🎯 CLASSIC BOT · " + heading + "\n━━━━━━━━━━━━━━━━\nReason: " + reason +
      "\nSettled trades: " + trades + "/" + MAX_TRADES +
      "\nSession P/L: " + (pnl >= 0 ? "+" : "") + pnl.toFixed(2) + " USD\n\nNo further purchases will be submitted.");
    await refreshPanel(chatId);
  };

  try {
    const saved = await readPrefs(chatId);
    if (saved.strategyId !== "classic-bot") throw new Error("Classic Bot is no longer selected.");
    const stake = Number(saved.settings.stake ?? 0.35);
    const preferredMarket = markets.includes(saved.settings.market) ? saved.settings.market : "R_100";
    const targetProfit = Number(saved.settings.classic_target_profit ?? 5);
    const recoveryEnabled = saved.settings.classic_recovery !== false;
    const martingaleEnabled = saved.settings.classic_martingale === true;
    if (!Number.isFinite(stake) || stake < 0.35 || stake > MAX_STAKE) throw new Error("Classic Bot DEMO stake must be between $0.35 and $30.00.");
    if (!Number.isFinite(targetProfit) || targetProfit <= 0 || targetProfit > 1000) throw new Error("Classic Bot take-profit target is invalid.");
    const account = await readAccount(chatId);
    if (!account || account.account_type !== "demo" || account.currency !== "USD" || !Number.isFinite(Date.parse(account.expires_at)) || Date.parse(account.expires_at) <= Date.now()) {
      throw new Error("Link a valid USD DEMO Deriv account with /account. Classic Bot Telegram execution is DEMO-only.");
    }
    const accessToken = decrypt(account.token_ciphertext, account.token_iv);
    if (typeof accessToken !== "string" || accessToken.length < 8 || accessToken.length > 4096 || /\s/.test(accessToken)) {
      throw new Error("Saved Deriv authorization is invalid.");
    }
    const state = await getState(chatId);
    if (state.sessionId !== sessionId || state.saved?.strategyId !== "classic-bot" || state.status !== "running" || state.stopRequested) throw new Error("Classic Bot session was stopped before connecting.");

    ws = await openDerivSocket(accessToken, account.account_id);
    const balanceMessage = await request({ balance: 1 }, message => message.msg_type === "balance", 12000, "live Deriv balance");
    liveBalance = Number(balanceMessage.balance?.balance);
    if (!Number.isFinite(liveBalance) || liveBalance < 0) throw new Error("Deriv did not return a valid live USD balance. No purchase was sent.");
    await reply(chatId, "🟢 CLASSIC BOT · DEMO SESSION STARTED\n━━━━━━━━━━━━━━━━\nAccount: " + account.account_id + " (DEMO, USD)" +
      "\nPreferred market: " + preferredMarket + "\nBase stake: $" + stake.toFixed(2) +
      "\nEntry: rotating digits 1 → 4 → 7 · Digit Over 2 · 2 ticks" +
      "\nRecovery: " + (recoveryEnabled ? "one immediate Under 8 / Over 2 recovery" : "OFF") +
      "\nMartingale: " + (martingaleEnabled ? "ON · 1.5× after a loss" : "OFF") +
      "\nTarget profit: +$" + targetProfit.toFixed(2) +
      "\nMaximum settled trades: " + MAX_TRADES +
      "\n\nMonitoring live Deriv ticks across supported indices. One contract at a time. This session will not resume after a service restart.");

    // Match the website's independent per-market history and contract-availability scan.
    const historyJobs = supportedMarkets.map(async symbol => {
      const id = ++reqId;
      const wait = waitForMessage(ws, message => Number(message.req_id) === id && message.msg_type === "history", 12000, symbol + " history", id);
      ws.send(JSON.stringify({ ticks_history: symbol, count: 500, end: "latest", style: "ticks", req_id: id }));
      const message = await wait;
      const prices = Array.isArray(message.history?.prices) ? message.history.prices : [];
      const times = Array.isArray(message.history?.times) ? message.history.times : [];
      const pip = Number.isInteger(Number(message.history?.pip_size ?? message.pip_size))
        ? Number(message.history?.pip_size ?? message.pip_size)
        : inferredPipSize(prices);
      const items = prices.map((quote, index) => {
        const value = Number(quote);
        const digits = Number.isFinite(value) ? value.toFixed(pip).replace(".", "").replace(/[^0-9]/g, "") : "";
        return { digit: digits ? Number(digits.slice(-1)) : null, epoch: Number(times[index]) };
      }).filter(item => Number.isInteger(item.digit) && item.digit >= 0 && item.digit <= 9 && Number.isSafeInteger(item.epoch) && item.epoch > 0);
      if (items.length) scanner.seed(symbol, items, pip);
    });
    const contractJobs = supportedMarkets.map(async symbol => {
      const id = ++reqId;
      const wait = waitForMessage(ws, message => Number(message.req_id) === id && message.msg_type === "contracts_for", 12000, symbol + " contract check", id);
      ws.send(JSON.stringify({ contracts_for: symbol, req_id: id }));
      const message = await wait;
      const types = (message.contracts_for?.available || []).map(item => String(item.contract_type || ""));
      if (types.includes("DIGITOVER") && types.includes("DIGITUNDER")) available.add(symbol);
    });
    await Promise.allSettled([...historyJobs, ...contractJobs]);
    if (!available.has(preferredMarket)) throw new Error("Deriv does not currently offer both Digit Over and Digit Under contracts on your selected market " + preferredMarket + ". No purchase was sent.");

    for (const symbol of supportedMarkets) {
      ws.send(JSON.stringify({ ticks: symbol, subscribe: 1, req_id: ++reqId }));
    }
    ws.addEventListener("message", onMarketTick);
    ws.addEventListener("error", onSocketFailure);
    ws.addEventListener("close", onSocketFailure);

    while (trades < MAX_TRADES && !stopped) {
      const current = await getState(chatId);
      if (current.sessionId !== sessionId || current.saved?.strategyId !== "classic-bot" || current.stopRequested || !ACTIVE.includes(current.status)) {
        await finishSession("stopped", "Stop requested. No new purchase will be started.");
        return;
      }
      if (pnl >= targetProfit) {
        await finishSession("completed", "Take-profit target of +$" + targetProfit.toFixed(2) + " reached.");
        return;
      }
      if (consecutiveLosses >= MAX_CONSECUTIVE_LOSSES || pnl <= -(stake * 3)) {
        await finishSession("completed", "Classic Bot risk protection stopped the session.");
        return;
      }
      const signal = await waitForSignal(preferredMarket);
      if (signal?.error) throw new Error("Deriv connection ended while waiting for a fresh Classic Bot signal.");
      if (!signal || signal.timeout) {
        await finishSession("stopped", signal?.timeout
          ? "No qualifying live entry arrived on " + preferredMarket + " within five minutes. Session paused; no purchase was forced."
          : "Stop requested while waiting for the next fresh entry signal.");
        return;
      }
      const latest = latestTicks.get(signal.symbol);
      if (!latest || latest.epoch !== signal.signalEpoch || latest.digit !== signal.signalDigit) {
        phase = "scanning";
        continue;
      }
      const beforeProposal = await getState(chatId);
      if (beforeProposal.sessionId !== sessionId || beforeProposal.saved?.strategyId !== "classic-bot" || beforeProposal.stopRequested || beforeProposal.status !== "running") {
        await finishSession("stopped", "Stop requested before proposal validation.");
        return;
      }
      const tradeStake = Number((stake * (martingaleEnabled ? Math.pow(1.5, martingaleStep) : 1)).toFixed(2));
      if (!Number.isFinite(tradeStake) || tradeStake < 0.35 || tradeStake > MAX_STAKE || tradeStake > liveBalance) {
        await finishSession("completed", "The next stake exceeds the $30.00 DEMO safety cap.");
        return;
      }
      const proposalStarted = Date.now();
      const proposalId = ++reqId;
      const proposalWait = waitForMessage(ws, message => Number(message.req_id) === proposalId && message.msg_type === "proposal", 5000, "Classic Bot proposal", proposalId);
      ws.send(JSON.stringify({
        proposal: 1, amount: tradeStake, basis: "stake",
        contract_type: signal.contractType, barrier: String(signal.barrier),
        currency: "USD", duration: 2, duration_unit: "t",
        underlying_symbol: signal.symbol, req_id: proposalId,
      }));
      let proposalMessage;
      try { proposalMessage = await proposalWait; }
      catch (error) {
        phase = "scanning";
        if (signal.isRecovery) throw new Error("Immediate recovery proposal was rejected or timed out. Recovery stopped safely: " + (error instanceof Error ? error.message : "quote unavailable"));
        await reply(chatId, "ℹ️ Classic Bot quote was unavailable or late. No BUY was sent; continuing to wait for the next fresh entry digit.");
        continue;
      }
      const proposal = normalizedProposal(proposalMessage);
      const ask = Number(proposal.ask_price);
      const payout = Number(proposal.payout);
      const age = Date.now() - proposalStarted;
      const latestAtProposal = latestTicks.get(signal.symbol);
      const valid = validateClassicBotProposal({
        signal, proposal, echo: proposalMessage.echo_req || {},
        latestTick: latestAtProposal || {}, responseAgeMs: age,
        maxStake: tradeStake, balance: liveBalance,
      }) && Date.now() - signal.createdAtMs <= 1800;
      if (!valid || phase !== "proposal") {
        phase = "scanning";
        if (signal.isRecovery) throw new Error("Immediate recovery proposal failed the website timing or quote guard. Recovery stopped safely.");
        continue;
      }
      const beforeBuy = await getState(chatId);
      if (beforeBuy.sessionId !== sessionId || beforeBuy.saved?.strategyId !== "classic-bot" || beforeBuy.stopRequested || beforeBuy.status !== "running") {
        await finishSession("stopped", "Stop requested before the BUY request.");
        return;
      }
      const marked = await updateState(chatId, sessionId, {
        classic_status: "buy_sent",
        classic_last_signal_market: signal.symbol,
        classic_last_signal_epoch: signal.signalEpoch,
        classic_last_contract_type: signal.contractType,
        classic_last_barrier: signal.barrier,
        classic_last_stake: tradeStake,
      }, ["running"]);
      if (!marked) throw new Error("Classic Bot session lock changed before BUY. No purchase was sent.");
      const finalTick = latestTicks.get(signal.symbol);
      if (!finalTick || finalTick.epoch !== signal.signalEpoch || finalTick.digit !== signal.signalDigit ||
          Date.now() - signal.createdAtMs > 1800) {
        await updateState(chatId, sessionId, { classic_status: "running" }, ["buy_sent"]);
        phase = "scanning";
        continue;
      }
      const finalGate = await getState(chatId);
      if (finalGate.sessionId !== sessionId || finalGate.saved?.strategyId !== "classic-bot" || finalGate.stopRequested || finalGate.status !== "buy_sent") {
        await finishSession("stopped", "Stop requested immediately before the BUY request.");
        return;
      }
      const immediateTick = latestTicks.get(signal.symbol);
      if (!immediateTick || immediateTick.epoch !== signal.signalEpoch || immediateTick.digit !== signal.signalDigit ||
          Date.now() - signal.createdAtMs > 1800) {
        await updateState(chatId, sessionId, { classic_status: "running" }, ["buy_sent"]);
        phase = "scanning";
        continue;
      }
      buyAttempted = true;
      phase = "buy";
      const buyReqId = ++reqId;
      const buyWait = waitForMessage(ws, message => Number(message.req_id) === buyReqId && message.msg_type === "buy", 12000, "Classic Bot BUY acknowledgement", buyReqId);
      ws.send(JSON.stringify({ buy: proposal.id, price: ask, req_id: buyReqId }));
      const buyMessage = await buyWait;
      const buy = buyMessage.buy || {};
      if (!validateClassicBotBuyConfirmation({ signal, buy, hasProposal: true })) {
        throw new Error("Deriv BUY confirmation did not match the proposal. Check the DEMO account history before restarting.");
      }
      activeContractId = String(buy.contract_id);
      contractOpen = true;
      buyAttempted = false;
      await updateState(chatId, sessionId, {
        classic_status: "contract_open",
        classic_contract_id: activeContractId,
      }, ["buy_sent"]);
      await reply(chatId, "✅ CLASSIC BOT DEMO CONTRACT PURCHASED\nContract: " + activeContractId +
        "\nMarket: " + signal.symbol + "\nContract: " + (signal.contractType === "DIGITUNDER" ? "Digit Under 8" : "Digit Over 2") +
        "\nStake: $" + Number(buy.buy_price ?? ask).toFixed(2) + " USD\nTracking settlement before another purchase.");

      const settleWait = waitForMessage(ws, message =>
        message.msg_type === "proposal_open_contract" &&
        String(message.proposal_open_contract?.contract_id || "") === activeContractId &&
        (message.proposal_open_contract?.is_sold === true || Number(message.proposal_open_contract?.is_sold) === 1),
      60000, "Classic Bot contract settlement");
      ws.send(JSON.stringify({ proposal_open_contract: 1, contract_id: Number(activeContractId), subscribe: 1, req_id: ++reqId }));
      const settlementMessage = await settleWait;
      const settled = settlementMessage.proposal_open_contract || {};
      const profit = Number(settled.profit);
      if (!Number.isFinite(profit)) throw new Error("Deriv settlement did not include a valid profit value.");
      const won = String(settled.status || "").toLowerCase() === "won" || profit > 0;
      const lost = String(settled.status || "").toLowerCase() === "lost" || profit < 0;
      const result = won ? "WON" : lost ? "LOST" : profit >= 0 ? "WON" : "LOST";
      const confirmedWin = result === "WON";
      const confirmedLoss = result === "LOST";
      pnl = Number((pnl + profit).toFixed(2));
      trades += 1;
      baseRotation.recordOutcome(confirmedWin);
      consecutiveLosses = confirmedLoss ? consecutiveLosses + 1 : 0;
      if (confirmedWin) martingaleStep = 0;
      else if (martingaleEnabled) martingaleStep = Math.min(martingaleStep + 1, 8);
      const wasRecovery = signal.isRecovery;
      contractOpen = false;
      activeContractId = "";
      await updateState(chatId, sessionId, {
        classic_status: "running",
        classic_contract_id: "",
        classic_pnl: pnl,
        classic_trades: trades,
        classic_last_result: result,
        classic_last_profit: profit,
        classic_entry_digit: baseRotation.currentEntryDigit,
      }, ["contract_open"]);
      await reply(chatId, (won ? "🏆 WIN" : lost ? "🔴 LOSS" : "⚪ SETTLED") + " · CLASSIC BOT DEMO\n━━━━━━━━━━━━━━━━\nMarket: " + signal.symbol +
        "\nContract: " + (signal.contractType === "DIGITUNDER" ? "Under 8" : "Over 2") +
        "\nTrade P/L: " + (profit >= 0 ? "+" : "") + profit.toFixed(2) +
        " USD\nSession P/L: " + (pnl >= 0 ? "+" : "") + pnl.toFixed(2) +
        " USD\nSettled trades: " + trades + "/" + MAX_TRADES);
      const balanceRefresh = await request({ balance: 1 }, message => message.msg_type === "balance", 12000, "updated Deriv balance");
      const refreshedBalance = Number(balanceRefresh.balance?.balance);
      if (!Number.isFinite(refreshedBalance) || refreshedBalance < 0) throw new Error("Could not reconcile the updated Deriv balance after settlement.");
      liveBalance = refreshedBalance;
      await refreshPanel(chatId);

      if (pnl >= targetProfit) {
        await finishSession("completed", "Take-profit target of +$" + targetProfit.toFixed(2) + " reached.");
        return;
      }
      if (trades >= MAX_TRADES || consecutiveLosses >= MAX_CONSECUTIVE_LOSSES || pnl <= -(stake * 3)) {
        await finishSession("completed", "Classic Bot session limit or risk protection reached.");
        return;
      }
      if (confirmedLoss && wasRecovery) {
        await finishSession("completed", "The single immediate recovery trade also lost. Automatic recovery stopped.");
        return;
      }
      recoveryMode = confirmedLoss && recoveryEnabled && !wasRecovery;
      recoveryMarket = recoveryMode ? signal.symbol : "";
      phase = "scanning";
      if (recoveryMode) {
        await reply(chatId, "🛡️ One immediate recovery armed on " + recoveryMarket +
          ". The next fresh tick will select Under 8 or Over 2 from the latest observed digit sample.");
      }
      const afterSettle = await getState(chatId);
      if (afterSettle.sessionId !== sessionId || afterSettle.saved?.strategyId !== "classic-bot" || afterSettle.stopRequested) {
        await finishSession("stopped", "Stop requested. The confirmed contract settled before stopping.");
        return;
      }
    }
    if (!stopped) await finishSession("completed", "Maximum of " + MAX_TRADES + " settled trades reached.");
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Classic Bot session failed safely.";
    if (buyAttempted || contractOpen) {
      await updateState(chatId, sessionId, {
        classic_status: "buy_outcome_unknown",
        classic_reason: detail,
        classic_stop_requested: 1,
        classic_contract_id: activeContractId,
      }, ACTIVE).catch(() => {});
      await reply(chatId, "⚠️ CLASSIC BOT BUY / CONTRACT NEEDS MANUAL CHECK\n" + detail +
        (activeContractId ? "\nContract: " + activeContractId : "") +
        "\nNo further purchases will be made. Check the DEMO account's open contracts and history before restarting.");
      await refreshPanel(chatId).catch(() => {});
    } else {
      await finishSession("interrupted", detail + " No further purchases will be made.").catch(() => {});
      await reply(chatId, "⚠️ CLASSIC BOT SESSION STOPPED SAFELY\n" + detail + "\nNo additional BUY requests will be sent.");
    }
  } finally {
    try { ws?.removeEventListener("message", onMarketTick); } catch {}
    try { ws?.removeEventListener("error", onSocketFailure); } catch {}
    try { ws?.removeEventListener("close", onSocketFailure); } catch {}
    try { ws?.close(); } catch {}
  }
}
