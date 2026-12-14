import {
  CLASSIC_MARKETS,
  ClassicBotEntryRotation,
  ClassicBotMarketScanner,
  evaluateClassicBotTick,
  recognizeLastDigit,
  validateClassicBotProposal,
  validateClassicBotBuyConfirmation
} from "./classic-bot-engine.mjs";

const MAX_TRADES = 10;
const PROFIT_TARGET = 5;
const MAX_CONSECUTIVE_LOSSES = 2;
const MAX_SIGNAL_WAIT_MS = 60000;

function inferPipSize(prices) {
  return Math.max(0, ...prices.map(value => {
    const raw = String(value);
    return raw.includes(".") ? raw.split(".")[1].length : 0;
  }));
}

function waitForSignal(ws, market, scanner, rotation, recoveryMode, lastExecutedEpoch, getState, sessionId, nextReqId) {
  return new Promise((resolve, reject) => {
    let finished = false;
    const cleanup = () => {
      clearTimeout(timer);
      clearInterval(poll);
      ws.removeEventListener("message", onMessage);
      ws.removeEventListener("error", onError);
      ws.removeEventListener("close", onClose);
    };
    const finish = value => {
      if (finished) return;
      finished = true;
      cleanup();
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), MAX_SIGNAL_WAIT_MS);
    const poll = setInterval(async () => {
      try {
        const state = await getState();
        if (state.sessionId !== sessionId || state.stopRequested || state.status !== "running") finish(null);
      } catch { finish(null); }
    }, 1000);
    const onMessage = event => {
      let message;
      try { message = JSON.parse(String(event.data)); } catch { return; }
      if (message?.error) {
        cleanup();
        reject(new Error(String(message.error.message || "Deriv rejected the live tick stream.").slice(0, 160)));
        return;
      }
      if (message.msg_type !== "tick" || message.tick?.symbol !== market) return;
      const epoch = Number(message.tick.epoch);
      if (!Number.isSafeInteger(epoch) || Math.abs(Date.now() / 1000 - epoch) > 5) return;
      const processed = scanner.processTick(market, Number(message.tick.quote), message.tick.pip_size, epoch);
      if (!processed) return;
      const decision = evaluateClassicBotTick({
        tick: { ...processed, symbol: market },
        scanner,
        rotation,
        recoveryMode,
        hasOpenContract: false,
        lastExecutedEpoch,
        nowEpoch: Date.now() / 1000
      });
      if (decision.status === "signal") finish({ signal: decision, tick: { symbol: market, digit: processed.digit, epoch: processed.epoch } });
    };
    const onError = () => { cleanup(); reject(new Error("Deriv WebSocket failed while waiting for a Classic Bot signal.")); };
    const onClose = () => { cleanup(); reject(new Error("Deriv WebSocket closed while waiting for a Classic Bot signal.")); };
    ws.addEventListener("message", onMessage);
    ws.addEventListener("error", onError, { once: true });
    ws.addEventListener("close", onClose, { once: true });
    ws.send(JSON.stringify({ ticks: market, subscribe: 1, req_id: nextReqId() }));
  });
}

export async function runClassicBotSession(input) {
  const {
    chatId, sessionId, account, accessToken, stake, market,
    openDerivSocket, waitForDerivMessage, getState, updateState,
    reply, refreshPanel, showTradeResult
  } = input;
  let pnl = 0;
  let trades = 0;
  let consecutiveLosses = 0;
  let recoveryMode = false;
  let lastExecutedEpoch = null;
  let outcomeUnknown = false;
  const rotation = new ClassicBotEntryRotation();
  let requestId = Math.floor(Date.now() % 100000) + 74000;
  const nextReqId = () => ++requestId;

  const finish = async (status, reason) => {
    await updateState({
      classic_session_status: status,
      classic_session_reason: reason,
      classic_session_pnl: Number(pnl.toFixed(2)),
      classic_session_trades: trades,
      classic_session_stop_requested: 1
    });
    const label = status === "completed" ? "SESSION COMPLETED" : status === "interrupted" ? "SESSION INTERRUPTED" : "SESSION STOPPED";
    await reply(chatId, "🎯 CLASSIC BOT · " + label + "\n━━━━━━━━━━━━━━━━\nReason: " + reason +
      "\nSettled trades: " + trades + "/" + MAX_TRADES +
      "\nSession P/L: " + (pnl >= 0 ? "+" : "") + pnl.toFixed(2) + " USD\n\nNo further purchases will be submitted.");
    await refreshPanel(chatId);
  };

  try {
    await reply(chatId, "🟢 CLASSIC BOT · DEMO SESSION STARTED\n━━━━━━━━━━━━━━━━\nAccount: " + account.account_id +
      " (DEMO, " + account.currency + ")\nMarket: " + market + "\nStake: $" + stake.toFixed(2) +
      "\nEntry rotation: 1 → 4 → 7 (two wins per entry)\nBase contract: Digit Over 2 · 2 ticks" +
      "\nRecovery: one immediate Under 8 / Over 2 decision after a loss\nTarget: +$5.00 · Session trades: up to 10" +
      "\n\nOne open contract at a time. Use STOP to prevent new purchases. This session will not resume after a service restart.");

    while (trades < MAX_TRADES) {
      let state = await getState();
      if (state.sessionId !== sessionId || state.stopRequested || state.status !== "running") {
        await finish("stopped", "Stop requested by user.");
        return;
      }
      if (pnl >= PROFIT_TARGET) { await finish("completed", "Profit target of +$5.00 reached."); return; }
      if (pnl <= -(stake * 3)) { await finish("completed", "Session loss limit of -$" + (stake * 3).toFixed(2) + " reached."); return; }
      if (consecutiveLosses >= MAX_CONSECUTIVE_LOSSES) { await finish("completed", "Two consecutive losses reached the session safety limit."); return; }

      let ws;
      let buyAttempted = false;
      let contractId = "";
      try {
        ws = await openDerivSocket(accessToken, account.account_id);
        const balanceReqId = nextReqId();
        const balanceWait = waitForDerivMessage(ws, message => message.msg_type === "balance" && Number(message.req_id) === balanceReqId, 10000);
        ws.send(JSON.stringify({ balance: 1, req_id: balanceReqId }));
        const balanceMessage = await balanceWait;
        const balance = Number(balanceMessage.balance?.balance);
        if (!Number.isFinite(balance) || stake > balance) throw new Error("Selected stake exceeds the available DEMO balance or balance could not be verified.");

        const historyReqId = nextReqId();
        const historyWait = waitForDerivMessage(ws, message => message.msg_type === "history" && Number(message.req_id) === historyReqId, 12000);
        ws.send(JSON.stringify({ ticks_history: market, count: 500, end: "latest", style: "ticks", req_id: historyReqId }));
        const historyMessage = await historyWait;
        const prices = Array.isArray(historyMessage.history?.prices) ? historyMessage.history.prices : [];
        const times = Array.isArray(historyMessage.history?.times) ? historyMessage.history.times : [];
        const inferredPip = inferPipSize(prices);
        const pipSize = Number.isInteger(Number(historyMessage.history?.pip_size ?? historyMessage.pip_size))
          ? Number(historyMessage.history?.pip_size ?? historyMessage.pip_size) : inferredPip;
        const seeded = prices.map((price, index) => ({
          digit: recognizeLastDigit(Number(price), pipSize),
          epoch: Number(times[index])
        })).filter(item => item.digit !== null && Number.isSafeInteger(item.epoch));
        const scanner = new ClassicBotMarketScanner([market]);
        scanner.seed(market, seeded, pipSize);

        const found = await waitForSignal(ws, market, scanner, rotation, recoveryMode, lastExecutedEpoch, getState, sessionId, nextReqId);
        if (!found) {
          state = await getState();
          if (state.sessionId !== sessionId || state.stopRequested || state.status !== "running") {
            await finish("stopped", "Stop requested while waiting for a fresh entry signal.");
            return;
          }
          continue;
        }
        const { signal } = found;
        let latestTick = found.tick;
        const observeTicks = event => {
          let message;
          try { message = JSON.parse(String(event.data)); } catch { return; }
          if (message.msg_type !== "tick" || message.tick?.symbol !== market) return;
          const epoch = Number(message.tick.epoch);
          if (!Number.isSafeInteger(epoch) || Math.abs(Date.now() / 1000 - epoch) > 5) return;
          const processed = scanner.processTick(market, Number(message.tick.quote), message.tick.pip_size, epoch);
          if (processed) latestTick = { symbol: market, digit: processed.digit, epoch: processed.epoch };
        };
        ws.addEventListener("message", observeTicks);

        state = await getState();
        if (state.sessionId !== sessionId || state.stopRequested || state.status !== "running") {
          ws.removeEventListener("message", observeTicks);
          await finish("stopped", "Stop requested before proposal validation.");
          return;
        }

        const proposalReqId = nextReqId();
        const proposalWait = waitForDerivMessage(ws, message => message.msg_type === "proposal" && Number(message.req_id) === proposalReqId, 12000);
        const proposalRequestedAt = Date.now();
        ws.send(JSON.stringify({
          proposal: 1, amount: Math.round(stake * 100) / 100, basis: "stake",
          contract_type: signal.contractType, barrier: String(signal.barrier), currency: account.currency,
          duration: 2, duration_unit: "t", underlying_symbol: market, req_id: proposalReqId
        }));
        const proposalMessage = await proposalWait;
        const proposal = proposalMessage.proposal || {};
        const responseAgeMs = Date.now() - proposalRequestedAt;
        if (!validateClassicBotProposal({
          signal, proposal, echo: proposalMessage.echo_req || {}, latestTick,
          responseAgeMs, maxStake: stake, balance
        })) {
          ws.removeEventListener("message", observeTicks);
          throw new Error("Deriv proposal failed Classic Bot's fresh-tick, exact-contract, payout, or stake checks. No BUY was sent.");
        }

        state = await getState();
        if (state.sessionId !== sessionId || state.stopRequested || state.status !== "running") {
          ws.removeEventListener("message", observeTicks);
          await finish("stopped", "Stop requested before purchase.");
          return;
        }
        const marked = await updateState({
          classic_session_status: "buy_sent",
          classic_session_last_buy_at: new Date().toISOString(),
          classic_session_last_proposal_price: Number(proposal.ask_price)
        }, ["running"]);
        if (!marked) {
          ws.removeEventListener("message", observeTicks);
          throw new Error("Session lock changed before BUY. No purchase was sent.");
        }
        const finalGate = await getState();
        if (finalGate.sessionId !== sessionId || finalGate.stopRequested || finalGate.status !== "buy_sent") {
          ws.removeEventListener("message", observeTicks);
          await finish("stopped", "Stop requested immediately before purchase.");
          return;
        }
        if (latestTick.digit !== signal.signalDigit || latestTick.epoch !== signal.signalEpoch) {
          ws.removeEventListener("message", observeTicks);
          await updateState({ classic_session_status: "running" }, ["buy_sent"]);
          throw new Error("The signal tick changed before BUY. The quote was discarded; no purchase was sent.");
        }
        ws.removeEventListener("message", observeTicks);
        const askPrice = Number(proposal.ask_price);
        const buyReqId = nextReqId();
        const buyWait = waitForDerivMessage(ws, message => message.msg_type === "buy" && Number(message.req_id) === buyReqId, 12000);
        buyAttempted = true;
        lastExecutedEpoch = signal.signalEpoch;
        ws.send(JSON.stringify({ buy: proposal.id, price: askPrice, req_id: buyReqId }));
        const buyMessage = await buyWait;
        if (!validateClassicBotBuyConfirmation({ signal, buy: buyMessage.buy, hasProposal: true })) {
          throw new Error("Deriv BUY response did not confirm the exact Classic Bot contract. Check account history before restarting.");
        }
        contractId = String(buyMessage.buy.contract_id);
        const opened = await updateState({
          classic_session_status: "contract_open",
          classic_session_contract_id: contractId,
          classic_session_contract_type: signal.contractType,
          classic_session_barrier: signal.barrier
        }, ["buy_sent"]);
        if (!opened) throw new Error("Contract was purchased but session state could not be reconciled. Manual review is required.");
        await reply(chatId, "✅ CLASSIC BOT DEMO CONTRACT PURCHASED\nContract: " + contractId +
          "\nMarket: " + market + "\nContract: " + (signal.contractType === "DIGITUNDER" ? "Digit Under 8" : "Digit Over 2") +
          " · 2 ticks\nTracking settlement before another purchase.");

        const settleReqId = nextReqId();
        const settleWait = waitForDerivMessage(ws, message =>
          message.msg_type === "proposal_open_contract" &&
          String(message.proposal_open_contract?.contract_id || "") === contractId &&
          (message.proposal_open_contract?.is_sold === true || Number(message.proposal_open_contract?.is_sold) === 1), 60000);
        ws.send(JSON.stringify({ proposal_open_contract: 1, contract_id: Number(contractId), subscribe: 1, req_id: settleReqId }));
        const settlementMessage = await settleWait;
        const settled = settlementMessage.proposal_open_contract || {};
        if ((settled.contract_type !== undefined && settled.contract_type !== signal.contractType) ||
            ((settled.barrier ?? settled.barrier_value) !== undefined && Number(settled.barrier ?? settled.barrier_value) !== signal.barrier)) {
          throw new Error("Settled contract details did not match the purchased signal. Session locked for manual review.");
        }
        const profit = Number(settled.profit);
        if (!Number.isFinite(profit)) throw new Error("Deriv settlement did not include a valid profit value.");
        const result = profit >= 0 ? "WON" : "LOST";
        pnl = Number((pnl + profit).toFixed(2));
        trades += 1;
        rotation.recordOutcome(result === "WON");
        const wasRecovery = signal.isRecovery;
        if (result === "LOST") {
          consecutiveLosses += 1;
          recoveryMode = !wasRecovery;
        } else {
          consecutiveLosses = 0;
          recoveryMode = false;
        }
        await updateState({
          classic_session_status: "running",
          classic_session_contract_id: "",
          classic_session_contract_type: "",
          classic_session_barrier: "",
          classic_session_pnl: pnl,
          classic_session_trades: trades,
          classic_session_last_result: result,
          classic_session_last_profit: profit
        }, ["contract_open"]);
        await showTradeResult(chatId, profit, pnl, trades);
        await reply(chatId, (result === "WON" ? "🏆 WIN" : "🔴 LOSS") + " · CLASSIC BOT DEMO SETTLED\nContract: " + contractId +
          "\nTrade P/L: " + (profit >= 0 ? "+" : "") + profit.toFixed(2) + " USD\nSession P/L: " +
          (pnl >= 0 ? "+" : "") + pnl.toFixed(2) + " USD\nTrades: " + trades + "/" + MAX_TRADES);

        state = await getState();
        if (state.stopRequested || state.status !== "running") { await finish("stopped", "Stop requested. Current contract settled before stopping."); return; }
        if (pnl >= PROFIT_TARGET) { await finish("completed", "Profit target of +$5.00 reached."); return; }
        if (pnl <= -(stake * 3)) { await finish("completed", "Session loss limit of -$" + (stake * 3).toFixed(2) + " reached."); return; }
        if (consecutiveLosses >= MAX_CONSECUTIVE_LOSSES) { await finish("completed", "Two consecutive losses reached the session safety limit."); return; }
        if (wasRecovery && result === "LOST") { await finish("completed", "The single immediate recovery trade also lost. Automatic recovery stopped."); return; }
      } catch (error) {
        const detail = error instanceof Error ? error.message : "Classic Bot execution failed safely.";
        if (buyAttempted) {
          outcomeUnknown = true;
          await updateState({
            classic_session_status: "buy_outcome_unknown",
            classic_session_reason: detail,
            classic_session_stop_requested: 1,
            classic_session_contract_id: contractId
          }).catch(() => {});
          await reply(chatId, "⚠️ CLASSIC BOT BUY OUTCOME NEEDS CHECKING\n" + detail +
            (contractId ? "\nContract: " + contractId : "") +
            "\nNo further purchases will be made. Check the selected DEMO account's open contracts and history before restarting.");
          return;
        }
        throw error;
      } finally {
        try { ws?.close(); } catch {}
      }
    }
    await finish("completed", "Maximum of 10 settled trades reached.");
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Classic Bot session stopped safely.";
    if (!outcomeUnknown) await finish("interrupted", detail + " No further purchases will be made.").catch(() => {});
    await reply(chatId, "⚠️ CLASSIC BOT SESSION STOPPED SAFELY\n" + detail + "\nNo additional BUY requests will be sent.");
  }
}
