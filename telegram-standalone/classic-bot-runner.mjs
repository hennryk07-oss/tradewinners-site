import {
  CLASSIC_MARKETS,
  ClassicBotEntryRotation,
  ClassicBotMarketScanner,
  evaluateClassicBotTick,
  validateClassicBotProposal,
  validateClassicBotBuyConfirmation,
  resolvePipSize,
  recognizeLastDigit,
} from "./classic-bot-engine.mjs";

const MAX_TRADES = 10;
const TARGET_PROFIT = 5;
const MAX_STAKE = 30;
const MAX_CONSECUTIVE_LOSSES = 2;

function waitForMessage(ws, predicate, timeoutMs) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      ws.removeEventListener("message", onMessage);
      ws.removeEventListener("error", onError);
      ws.removeEventListener("close", onClose);
    };
    const timer = setTimeout(() => { cleanup(); reject(new Error("Deriv request timed out.")); }, timeoutMs);
    const onMessage = event => {
      let message;
      try { message = JSON.parse(String(event.data)); } catch { return; }
      if (predicate(message) && message?.error) {
        cleanup();
        reject(new Error(String(message.error.message || "Deriv rejected the request.").slice(0, 160)));
      } else if (!message?.error && predicate(message)) {
        cleanup();
        resolve(message);
      }
    };
    const onError = () => { cleanup(); reject(new Error("Deriv WebSocket connection failed.")); };
    const onClose = () => { cleanup(); reject(new Error("Deriv WebSocket connection closed.")); };
    ws.addEventListener("message", onMessage);
    ws.addEventListener("error", onError, { once: true });
    ws.addEventListener("close", onClose, { once: true });
  });
}

function createTickStream(ws, scanner) {
  const queue = [];
  const waiters = [];
  const onMessage = event => {
    let message;
    try { message = JSON.parse(String(event.data)); } catch { return; }
    if (message?.msg_type !== "tick" || !message.tick?.symbol) return;
    const symbol = String(message.tick.symbol);
    if (!CLASSIC_MARKETS.includes(symbol)) return;
    const epoch = Number(message.tick.epoch);
    if (!Number.isSafeInteger(epoch) || Math.abs(Date.now() / 1000 - epoch) > 5) return;
    const processed = scanner.processTick(symbol, Number(message.tick.quote), message.tick.pip_size, epoch);
    if (!processed) return;
    const item = { symbol, digit: processed.digit, epoch, triggerReady: processed.triggerReady };
    const waiter = waiters.shift();
    if (waiter) waiter(item);
    else {
      queue.push(item);
      if (queue.length > 200) queue.shift();
    }
  };
  ws.addEventListener("message", onMessage);
  return {
    next(timeoutMs = 20000) {
      if (queue.length) return Promise.resolve(queue.shift());
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const index = waiters.indexOf(onTick);
          if (index >= 0) waiters.splice(index, 1);
          reject(new Error("No fresh Deriv ticks arrived within 20 seconds."));
        }, timeoutMs);
        const onTick = item => { clearTimeout(timer); resolve(item); };
        waiters.push(onTick);
      });
    },
    close() {
      ws.removeEventListener("message", onMessage);
      waiters.splice(0);
      queue.splice(0);
    },
  };
}

function inferPipSize(prices) {
  return Math.max(0, ...prices.map(value => {
    const raw = String(value);
    return raw.includes(".") ? raw.split(".")[1].length : 0;
  }));
}

export async function runClassicBotSession({
  chatId, sessionId, stake, selectedMarket, account, accessToken,
  openDerivSocket, d1, reply, loadState, updateState, isStopRequested,
}) {
  let ws;
  let tickStream;
  let buyAttempted = false;
  let contractId = "";
  let pnl = 0;
  let settledTrades = 0;
  let consecutiveLosses = 0;
  let recoveryMode = false;
  let recoveryMarket = "";
  const rotation = new ClassicBotEntryRotation();
  const scanner = new ClassicBotMarketScanner(CLASSIC_MARKETS);
  const lastExecutedEpoch = new Map();
  const notify = async message => { try { await reply(chatId, message); } catch {} };
  let balance = account.balance === null || account.balance === undefined || account.balance === "" ? null : Number(account.balance);
  if (balance !== null && !Number.isFinite(balance)) balance = null;

  const finish = async (status, reason) => {
    await updateState({
      classic_status: status,
      classic_reason: reason,
      classic_pnl: Number(pnl.toFixed(2)),
      classic_trades: settledTrades,
      classic_stop_requested: 1,
      classic_contract_id: "",
    }, ["running", "stopping", "contract_open", "buy_sent"]);
    const label = status === "completed" ? "SESSION COMPLETED" : status === "stopped" ? "SESSION STOPPED" : "SESSION INTERRUPTED";
    await notify(
      "🎯 CLASSIC BOT · " + label + "\n━━━━━━━━━━━━━━━━\nReason: " + reason +
      "\nSettled trades: " + settledTrades + "/" + MAX_TRADES +
      "\nSession P/L: " + (pnl >= 0 ? "+" : "") + pnl.toFixed(2) + " USD\n\nNo further purchases will be sent.");
  };

  try {
    if (!Number.isFinite(stake) || stake < 0.35 || stake > MAX_STAKE) throw new Error("Classic Bot stake must be between $0.35 and $30.00.");
    if (!CLASSIC_MARKETS.includes(selectedMarket)) throw new Error("Selected market is not supported.");
    if (account.account_type !== "demo" || account.currency !== "USD") throw new Error("Classic Bot Telegram execution is restricted to a linked USD DEMO account.");
    ws = await openDerivSocket(accessToken, account.account_id);

    let reqId = 84000;
    const request = async (payload, msgType, timeout = 12000) => {
      const id = ++reqId;
      const response = waitForMessage(ws, message => Number(message.req_id) === id && (message.msg_type === msgType || Boolean(message.error)), timeout);
      ws.send(JSON.stringify({ ...payload, req_id: id }));
      return response;
    };

    const balancePromise = request({ balance: 1 }, "balance", 10000).catch(() => null);
    const marketSetup = await Promise.all(CLASSIC_MARKETS.map(async symbol => {
      const [contractsResult, historyResult] = await Promise.allSettled([
        request({ contracts_for: symbol }, "contracts_for"),
        request({ ticks_history: symbol, count: 500, end: "latest", style: "ticks" }, "history"),
      ]);
      const contracts = contractsResult.status === "fulfilled" ? contractsResult.value.contracts_for?.available || [] : [];
      const types = contracts.map(item => String(item.contract_type || ""));
      const available = types.includes("DIGITOVER") && types.includes("DIGITUNDER");
      const history = historyResult.status === "fulfilled" ? historyResult.value.history : null;
      if (history && Array.isArray(history.prices) && Array.isArray(history.times)) {
        const inferred = inferPipSize(history.prices);
        const pip = resolvePipSize(historyResult.value.pip_size ?? history.pip_size, inferred) ?? inferred;
        const seeded = history.prices.map((price, index) => ({
          digit: recognizeLastDigit(Number(price), pip),
          epoch: Number(history.times[index]),
        })).filter(item => item.digit !== null && Number.isSafeInteger(item.epoch) && item.epoch > 0);
        if (seeded.length) scanner.seed(symbol, seeded, pip);
      }
      return { symbol, available };
    }));

    const availableMarkets = new Set(marketSetup.filter(item => item.available).map(item => item.symbol));
    if (!availableMarkets.size) throw new Error("Deriv did not confirm Digit Over and Digit Under contract availability on any supported market.");
    const balanceMessage = await balancePromise;
    if (balanceMessage) {
      const currentBalance = Number(balanceMessage.balance?.balance);
      if (Number.isFinite(currentBalance)) balance = currentBalance;
      if (balanceMessage.balance?.currency && balanceMessage.balance.currency !== "USD") throw new Error("Linked DEMO account currency is not USD.");
    }
    if (balance !== null && stake > balance) throw new Error("Selected stake is greater than the available DEMO balance.");

    tickStream = createTickStream(ws, scanner);
    for (const symbol of CLASSIC_MARKETS) {
      if (availableMarkets.has(symbol)) ws.send(JSON.stringify({ ticks: symbol, subscribe: 1, req_id: ++reqId }));
    }
    await notify(
      "🟢 CLASSIC BOT · DEMO SESSION STARTED\n━━━━━━━━━━━━━━━━\nAccount: " + account.account_id +
      " (DEMO, USD)\nSelected market: " + selectedMarket +
      "\nScanner: all " + availableMarkets.size + " supported markets\nStake: $" + stake.toFixed(2) +
      "\nStrategy: rotating entry digits 1 → 4 → 7 · Digit Over 2 · 2 ticks" +
      "\nRecovery: one immediate attempt after a loss (Under 8 / Over 2)" +
      "\nTarget: +$5.00 · max loss: 3 × base stake · max trades: 10" +
      "\nMartingale: OFF\n\nUse STOP in the panel to stop new purchases. Any confirmed contract will be tracked to settlement.");

    while (settledTrades < MAX_TRADES) {
      const state = await loadState();
      if (!state || state.classic_session_id !== sessionId || state.classic_stop_requested || !["running", "stopping"].includes(state.classic_status)) {
        await finish("stopped", "Stop requested. No new purchase will be submitted.");
        return;
      }
      if (pnl >= TARGET_PROFIT) { await finish("completed", "Profit target of +$5.00 reached."); return; }
      if (pnl <= -(stake * 3)) { await finish("completed", "Maximum session loss of -" + (stake * 3).toFixed(2) + " USD reached."); return; }
      if (consecutiveLosses >= MAX_CONSECUTIVE_LOSSES) { await finish("completed", "Two consecutive losses reached the session risk limit."); return; }

      const tick = await tickStream.next();
      const latestState = await loadState();
      if (!latestState || latestState.classic_session_id !== sessionId || latestState.classic_stop_requested || latestState.classic_status !== "running") {
        await finish("stopped", "Stop requested before the next purchase.");
        return;
      }
      if (!availableMarkets.has(tick.symbol)) continue;
      if (recoveryMode && tick.symbol !== recoveryMarket) continue;
      const signalResult = evaluateClassicBotTick({
        tick, scanner, rotation, recoveryMode,
        hasOpenContract: false,
        lastExecutedEpoch: lastExecutedEpoch.get(tick.symbol) ?? null,
        nowEpoch: Date.now() / 1000,
      });
      if (signalResult.status !== "signal") continue;

      const signal = signalResult;
      const signalCreatedAt = Date.now();
      const proposalPromise = request({
        proposal: 1, amount: stake, basis: "stake",
        contract_type: signal.contractType, barrier: String(signal.barrier),
        currency: "USD", duration: 2, duration_unit: "t",
        underlying_symbol: signal.symbol,
      }, "proposal", 5000);
      const proposalMessage = await proposalPromise;
      const proposal = proposalMessage.proposal || {};
      const echo = proposalMessage.echo_req || {};
      const responseAgeMs = Date.now() - signalCreatedAt;
      const latestTick = scanner.snapshot(signal.symbol);
      const proposalValid = validateClassicBotProposal({
        signal, proposal, echo, latestTick, responseAgeMs,
        maxStake: stake, balance,
      });
      if (!proposalValid || Date.now() - signalCreatedAt > 1800) {
        await notify( "ℹ️ CLASSIC BOT · ENTRY SKIPPED\nThe live tick or proposal became stale or did not match the exact Over 2 / Under 8 contract. No BUY was sent.");
        continue;
      }
      const beforeBuy = await loadState();
      if (!beforeBuy || beforeBuy.classic_session_id !== sessionId || beforeBuy.classic_stop_requested || beforeBuy.classic_status !== "running") {
        await finish("stopped", "Stop requested before purchase.");
        return;
      }
      const askPrice = Number(proposal.ask_price);
      const marked = await updateState({
        classic_status: "buy_sent",
        classic_last_buy_at: new Date().toISOString(),
        classic_last_proposal_price: askPrice,
      }, ["running"]);
      if (!marked) throw new Error("Classic Bot session lock changed before BUY. No purchase was sent.");

      const finalBuyGate = await loadState();
      if (!finalBuyGate || finalBuyGate.classic_session_id !== sessionId ||
          finalBuyGate.classic_stop_requested || finalBuyGate.classic_status !== "buy_sent") {
        await updateState({ classic_status: "stopped", classic_reason: "Stop requested before the Deriv BUY request.", classic_stop_requested: 1 }, ["buy_sent"]);
        await notify( "🛑 CLASSIC BOT STOPPED BEFORE PURCHASE. No BUY request was sent.");
        return;
      }
      const buyReqId = ++reqId;
      const buyWait = waitForMessage(ws, message => Number(message.req_id) === buyReqId && (message.msg_type === "buy" || Boolean(message.error)), 12000);
      buyAttempted = true;
      ws.send(JSON.stringify({ buy: proposal.id, price: askPrice, req_id: buyReqId }));
      let buyMessage;
      try { buyMessage = await buyWait; }
      catch (error) {
        await updateState({ classic_status: "buy_outcome_unknown", classic_reason: String(error.message || error), classic_stop_requested: 1 }, ["buy_sent"]);
        await notify( "⚠️ CLASSIC BOT · BUY NEEDS MANUAL CHECK\nDeriv did not confirm the purchase response. No retry will be attempted. Check your DEMO account's open contracts and history before restarting.");
        return;
      }
      const buy = buyMessage.buy || {};
      const id = String(buy.contract_id || "");
      const confirmationValid = validateClassicBotBuyConfirmation({ signal, buy, hasProposal: true });
      if (!confirmationValid || !/^\d{1,24}$/.test(id)) {
        await updateState({ classic_status: "buy_outcome_unknown", classic_reason: "BUY confirmation did not match the approved signal.", classic_stop_requested: 1 }, ["buy_sent"]);
        await notify( "⚠️ CLASSIC BOT · BUY CONFIRMATION NEEDS REVIEW\nDeriv returned a purchase response that did not match the approved contract. No further purchases will be sent. Check Deriv history.");
        return;
      }
      contractId = id;
      buyAttempted = false;
      const contractStateSaved = await updateState({ classic_status: "contract_open", classic_contract_id: id }, ["buy_sent"]);
      if (!contractStateSaved) {
        await notify("⚠️ The DEMO purchase is confirmed, but its session record could not be updated. Classic Bot will monitor this contract only and will not start another purchase.");
      }
      await notify("✅ CLASSIC BOT · DEMO CONTRACT PURCHASED\nContract: " + id +
        "\nMarket: " + signal.symbol + "\nContract: " + signal.contractType + " · barrier " + signal.barrier +
        "\nStake: $" + Number(buy.buy_price ?? askPrice).toFixed(2) + " USD\nTracking settlement; no second purchase will be made while this contract is open.");

      const settleReqId = ++reqId;
      const settleWait = waitForMessage(ws, message =>
        (message.error && Number(message.req_id) === settleReqId) ||
        (message.msg_type === "proposal_open_contract" &&
        String(message.proposal_open_contract?.contract_id || "") === id &&
        (message.proposal_open_contract?.is_sold === true || Number(message.proposal_open_contract?.is_sold) === 1)), 60000);
      ws.send(JSON.stringify({ proposal_open_contract: 1, contract_id: Number(id), subscribe: 1, req_id: settleReqId }));
      let settlementMessage;
      try { settlementMessage = await settleWait; }
      catch (error) {
        await updateState({ classic_status: "buy_outcome_unknown", classic_reason: "Contract settlement could not be confirmed: " + String(error.message || error), classic_contract_id: id, classic_stop_requested: 1 }, ["contract_open", "stopping"]);
        await notify( "⚠️ CLASSIC BOT · SETTLEMENT NEEDS MANUAL CHECK\nContract " + id + " was purchased, but settlement was not confirmed. No further purchases will be made. Check Deriv contract history.");
        return;
      }
      const settled = settlementMessage.proposal_open_contract || {};
      const reportedType = String(settled.contract_type || signal.contractType);
      const reportedBarrier = Number(settled.barrier ?? settled.barrier_value ?? signal.barrier);
      const profit = Number(settled.profit);
      if (reportedType !== signal.contractType || reportedBarrier !== signal.barrier || !Number.isFinite(profit)) {
        await updateState({ classic_status: "buy_outcome_unknown", classic_reason: "Settlement details did not match the purchased contract.", classic_contract_id: id, classic_stop_requested: 1 }, ["contract_open", "stopping"]);
        await notify( "⚠️ CLASSIC BOT · SETTLEMENT MISMATCH\nContract " + id + " needs manual review. No further purchases will be made.");
        return;
      }

      pnl = Number((pnl + profit).toFixed(2));
      settledTrades += 1;
      const won = String(settled.status || "").toLowerCase() === "won" || profit > 0;
      const lost = String(settled.status || "").toLowerCase() === "lost" || profit < 0;
      const result = won ? "WIN" : lost ? "LOSS" : profit >= 0 ? "WIN" : "LOSS";
      rotation.recordOutcome(result === "WIN");
      if (result === "LOSS") {
        consecutiveLosses += 1;
        if (recoveryMode) {
          await updateState({ classic_status: "completed", classic_pnl: pnl, classic_trades: settledTrades, classic_contract_id: "", classic_reason: "The single recovery contract also lost.", classic_stop_requested: 1 }, ["contract_open", "stopping"]);
          await notify( "🔴 CLASSIC BOT · RECOVERY LOSS\nTrade P/L: " + profit.toFixed(2) + " USD\nSession P/L: " + pnl.toFixed(2) + " USD\nAutomatic recovery stopped. Review the session before restarting.");
          return;
        }
        recoveryMode = true;
        recoveryMarket = signal.symbol;
      } else {
        consecutiveLosses = 0;
        recoveryMode = false;
        recoveryMarket = "";
      }
      lastExecutedEpoch.set(signal.symbol, signal.signalEpoch);
      const settlementStateSaved = await updateState({
        classic_status: "running", classic_contract_id: "",
        classic_pnl: pnl, classic_trades: settledTrades,
        classic_last_result: result, classic_last_profit: profit,
      }, ["contract_open", "stopping"]);
      if (!contractStateSaved || !settlementStateSaved) {
        await notify("⚠️ Settlement was confirmed, but the session record could not be safely updated. Classic Bot is stopping without another purchase. Check Deriv history and /tradingstatus before restarting.");
        return;
      }
      await notify((result === "WIN" ? "🏆 CLASSIC BOT · WIN" : "🔴 CLASSIC BOT · LOSS") +
        " · DEMO SETTLED\nContract: " + id +
        "\nTrade P/L: " + (profit >= 0 ? "+" : "") + profit.toFixed(2) + " USD" +
        "\nSession P/L: " + (pnl >= 0 ? "+" : "") + pnl.toFixed(2) + " USD" +
        "\nSettled trades: " + settledTrades + "/" + MAX_TRADES);

      const afterSettlement = await loadState();
      if (afterSettlement?.classic_stop_requested || afterSettlement?.classic_status === "stopping") {
        await finish("stopped", "Stop requested. The open contract settled before stopping.");
        return;
      }
      if (pnl >= TARGET_PROFIT) { await finish("completed", "Profit target of +$5.00 reached."); return; }
      if (pnl <= -(stake * 3)) { await finish("completed", "Maximum session loss reached."); return; }
      if (consecutiveLosses >= MAX_CONSECUTIVE_LOSSES) { await finish("completed", "Two consecutive losses reached the session risk limit."); return; }
      if (settledTrades >= MAX_TRADES) { await finish("completed", "Maximum of 10 settled trades reached."); return; }
      if (recoveryMode) await notify( "⚡ CLASSIC BOT · IMMEDIATE RECOVERY ARMED\nMarket: " + recoveryMarket + "\nThe next fresh tick on this market will select Under 8 or Over 2 from the latest 80 observations. Only one recovery purchase is allowed.");
    }
    await finish("completed", "Maximum of 10 settled trades reached.");
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Classic Bot session failed safely.";
    if (buyAttempted) {
      await updateState({ classic_status: "buy_outcome_unknown", classic_reason: detail, classic_stop_requested: 1 }, ["buy_sent"]);
      await notify( "⚠️ CLASSIC BOT · BUY OUTCOME UNKNOWN\n" + detail + "\nNo retry or further purchase will be made. Check Deriv account history before restarting.");
    } else if (contractId) {
      await updateState({ classic_status: "buy_outcome_unknown", classic_reason: detail, classic_contract_id: contractId, classic_stop_requested: 1 }, ["contract_open", "stopping"]);
      await notify( "⚠️ CLASSIC BOT · CONTRACT NEEDS REVIEW\n" + detail + "\nContract: " + contractId + "\nNo further purchases will be made.");
    } else {
      await finish("interrupted", detail).catch(() => {});
      await notify( "⚠️ CLASSIC BOT SESSION STOPPED SAFELY\n" + detail + "\nNo BUY request was sent.");
    }
  } finally {
    tickStream?.close();
    try { ws?.close(); } catch {}
  }
}

export const CLASSIC_SESSION_LIMITS = Object.freeze({
  maxTrades: MAX_TRADES,
  targetProfit: TARGET_PROFIT,
  maxStake: MAX_STAKE,
  maxConsecutiveLosses: MAX_CONSECUTIVE_LOSSES,
});
