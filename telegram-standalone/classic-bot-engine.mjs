/**
 * Classic Bot strategy parity for the standalone Telegram runner.
 *
 * This module deliberately contains no WebSocket, database, timer, or BUY code.
 * It mirrors the website's signal rules so they can be tested without trading.
 */
export const CLASSIC_MARKETS = Object.freeze([
  "R_10", "R_25", "R_50", "R_75", "R_100",
  "1HZ10V", "1HZ15V", "1HZ25V", "1HZ30V", "1HZ50V",
  "1HZ75V", "1HZ90V", "1HZ100V"
]);
export const CLASSIC_ENTRY_DIGITS = Object.freeze([1, 4, 7]);
export const CLASSIC_BASE_CONTRACT = Object.freeze({ contractType: "DIGITOVER", barrier: 2, duration: 2, durationUnit: "t" });
export const CLASSIC_MIN_SIGNAL_SAMPLE = 30;

export function isValidDigit(digit) {
  return Number.isInteger(digit) && digit >= 0 && digit <= 9;
}

export function resolvePipSize(livePipSize, historyPipSize) {
  const live = Number(livePipSize);
  if (livePipSize !== undefined && livePipSize !== null && Number.isInteger(live) && live >= 0 && live <= 10) return live;
  return Number.isInteger(historyPipSize) && historyPipSize >= 0 && historyPipSize <= 10 ? historyPipSize : null;
}

export function recognizeLastDigit(quote, pipSize) {
  const value = Number(quote);
  if (!Number.isFinite(value) || !Number.isInteger(pipSize) || pipSize < 0 || pipSize > 10) return null;
  const digits = value.toFixed(pipSize).replace(".", "").replace(/[^0-9]/g, "");
  return digits ? Number(digits.slice(-1)) : null;
}

export class ClassicBotEntryRotation {
  constructor() { this.reset(); }
  get currentEntryDigit() { return CLASSIC_ENTRY_DIGITS[this.index]; }
  accepts(digit) { return isValidDigit(digit) && digit === this.currentEntryDigit; }
  recordOutcome(won) {
    if (won) {
      this.winsAtEntry += 1;
      if (this.winsAtEntry >= 2) {
        this.winsAtEntry = 0;
        this.index = (this.index + 1) % CLASSIC_ENTRY_DIGITS.length;
      }
    }
    return this.currentEntryDigit;
  }
  reset() { this.index = 0; this.winsAtEntry = 0; }
}

export function selectRecoveryContract(digits) {
  const sample = digits.slice(-80).filter(isValidDigit);
  if (!sample.length) return null;
  const under8Count = sample.filter(digit => digit <= 7).length;
  const over2Count = sample.filter(digit => digit >= 3).length;
  return under8Count >= over2Count ? "DIGITUNDER" : "DIGITOVER";
}

export function recoveryBarrier(contractType) {
  return contractType === "DIGITUNDER" ? 8 : contractType === "DIGITOVER" ? 2 : null;
}

export class ClassicBotMarketScanner {
  constructor(markets = CLASSIC_MARKETS) {
    this.states = new Map(markets.map(symbol => [symbol, { pipSize: null, latestDigit: null, latestEpoch: null, history: [] }]));
  }
  ensure(symbol) {
    if (!this.states.has(symbol)) this.states.set(symbol, { pipSize: null, latestDigit: null, latestEpoch: null, history: [] });
    return this.states.get(symbol);
  }
  seed(symbol, items, pipSize) {
    const state = this.ensure(symbol);
    const valid = items.filter(item => isValidDigit(item.digit) && Number.isSafeInteger(item.epoch) && item.epoch > 0).slice(-1000);
    if (!valid.length) { if (state.pipSize === null) state.pipSize = pipSize; return; }
    const latest = valid[valid.length - 1];
    if (state.latestEpoch !== null && latest.epoch <= state.latestEpoch) return;
    state.pipSize = pipSize;
    state.history = valid.map(item => item.digit);
    state.latestDigit = latest.digit;
    state.latestEpoch = latest.epoch;
  }
  processTick(symbol, quote, livePipSize, epoch) {
    const state = this.ensure(symbol);
    const pip = resolvePipSize(livePipSize, state.pipSize);
    if (pip === null || !Number.isSafeInteger(epoch) || epoch <= 0 || epoch <= (state.latestEpoch ?? 0)) return null;
    const digit = recognizeLastDigit(quote, pip);
    if (digit === null) return null;
    state.pipSize = pip;
    state.latestDigit = digit;
    state.latestEpoch = epoch;
    state.history.push(digit);
    if (state.history.length > 1000) state.history = state.history.slice(-1000);
    return { symbol, digit, epoch, fresh: true, triggerReady: state.history.length >= CLASSIC_MIN_SIGNAL_SAMPLE, sampleSize: state.history.length };
  }
  snapshot(symbol) {
    const s = this.ensure(symbol);
    return { digit: s.latestDigit, epoch: s.latestEpoch, pipSize: s.pipSize };
  }
  recentDigits(symbol, count = 80) { return this.ensure(symbol).history.slice(-Math.max(1, Math.min(1000, Math.floor(count)))); }
}

export function evaluateClassicBotTick(input) {
  const { tick, scanner, rotation, recoveryMode = false, hasOpenContract = false, lastExecutedEpoch = null, nowEpoch = Date.now() / 1000 } = input;
  if (!tick || !CLASSIC_MARKETS.includes(tick.symbol) || !isValidDigit(tick.digit) || !Number.isSafeInteger(tick.epoch)) {
    return { status: "wait", reason: "Invalid or unsupported live tick." };
  }
  if (!Number.isFinite(nowEpoch) || Math.abs(nowEpoch - tick.epoch) > 5) return { status: "wait", reason: "Live tick is stale." };
  if (hasOpenContract) return { status: "wait", reason: "An open contract must settle before another purchase." };
  if (lastExecutedEpoch === tick.epoch) return { status: "wait", reason: "This tick was already used for execution." };
  const latest = scanner.snapshot(tick.symbol);
  if (latest.digit !== tick.digit || latest.epoch !== tick.epoch) return { status: "wait", reason: "Tick is not the latest market observation." };

  let contractType;
  let barrier;
  let rationale;
  if (recoveryMode) {
    contractType = selectRecoveryContract(scanner.recentDigits(tick.symbol, 80));
    if (!contractType) return { status: "wait", reason: "Recovery needs at least one valid recent observation." };
    barrier = recoveryBarrier(contractType);
    rationale = "One immediate post-loss recovery; contract selected from the latest observed 80-digit sample, not a prediction.";
  } else {
    if (scanner.recentDigits(tick.symbol, 100).length < CLASSIC_MIN_SIGNAL_SAMPLE) return { status: "wait", reason: "Waiting for 30 valid observations on this market." };
    if (!tick.triggerReady || !rotation.accepts(tick.digit)) return { status: "wait", reason: "Waiting for the current rotating entry digit (" + rotation.currentEntryDigit + ")." };
    contractType = CLASSIC_BASE_CONTRACT.contractType;
    barrier = CLASSIC_BASE_CONTRACT.barrier;
    rationale = "Website Classic Bot rotating entry digit " + rotation.currentEntryDigit + " confirmed for Over 2.";
  }
  return {
    status: "signal",
    strategyId: "classic-bot",
    symbol: tick.symbol,
    signalDigit: tick.digit,
    signalEpoch: tick.epoch,
    contractType,
    barrier,
    duration: 2,
    durationUnit: "t",
    isRecovery: Boolean(recoveryMode),
    rationale,
    createdAtMs: Date.now()
  };
}

export function validateClassicBotProposal(input) {
  const signal = input.signal;
  const proposal = input.proposal || {};
  const latest = input.latestTick || {};
  const ask = Number(proposal.ask_price);
  const payout = Number(proposal.payout);
  const age = Number(input.responseAgeMs);
  const expectedBarrier = signal?.barrier;
  return Boolean(signal && proposal.id &&
    ["DIGITOVER", "DIGITUNDER"].includes(signal.contractType) &&
    ((signal.contractType === "DIGITOVER" && expectedBarrier === 2) || (signal.contractType === "DIGITUNDER" && expectedBarrier === 8)) &&
    String(proposal.contract_type ?? input.echo?.contract_type ?? "") === signal.contractType &&
    String(proposal.underlying_symbol ?? proposal.symbol ?? input.echo?.underlying_symbol ?? "") === signal.symbol &&
    Number(proposal.barrier ?? input.echo?.barrier) === expectedBarrier &&
    Number(proposal.duration ?? input.echo?.duration) === 2 &&
    String(proposal.duration_unit ?? input.echo?.duration_unit ?? "t") === "t" &&
    latest.digit === signal.signalDigit && latest.epoch === signal.signalEpoch &&
    Number.isFinite(age) && age >= 0 && age <= 1500 &&
    Number.isFinite(ask) && ask >= 0.01 && ask <= Number(input.maxStake) + 0.000001 &&
    Number.isFinite(payout) && payout > ask &&
    (input.balance == null || ask <= Number(input.balance)));
}

export function validateClassicBotBuyConfirmation(input) {
  const signal = input.signal;
  const buy = input.buy || {};
  return Boolean(signal && Number.isSafeInteger(Number(buy.contract_id)) && Number(buy.contract_id) > 0 &&
    Number(buy.barrier ?? signal.barrier) === signal.barrier &&
    String(buy.contract_type ?? signal.contractType) === signal.contractType &&
    input.hasProposal === true);
}
