import test from "node:test";
import assert from "node:assert/strict";
import {
  CLASSIC_MARKETS,
  CLASSIC_BASE_CONTRACT,
  CLASSIC_ENTRY_DIGITS,
  ClassicBotEntryRotation,
  ClassicBotMarketScanner,
  evaluateClassicBotTick,
  selectRecoveryContract,
  validateClassicBotProposal,
  validateClassicBotBuyConfirmation
} from "./classic-bot-engine.mjs";
import { runClassicBotSession } from "./classic-bot-runner.mjs";

test("Classic Bot base strategy rotates 1, 4, 7 after each pair of wins", () => {
  const rotation = new ClassicBotEntryRotation();
  assert.deepEqual(CLASSIC_ENTRY_DIGITS, [1, 4, 7]);
  assert.equal(rotation.currentEntryDigit, 1);
  rotation.recordOutcome(true);
  assert.equal(rotation.currentEntryDigit, 1);
  rotation.recordOutcome(true);
  assert.equal(rotation.currentEntryDigit, 4);
  rotation.recordOutcome(false);
  assert.equal(rotation.currentEntryDigit, 4);
  rotation.recordOutcome(true);
  rotation.recordOutcome(true);
  assert.equal(rotation.currentEntryDigit, 7);
});

test("base entry requires 30 observations and the current rotating digit", () => {
  const scanner = new ClassicBotMarketScanner(["R_100"]);
  scanner.seed("R_100", Array.from({length: 29}, (_, i) => ({digit: i % 10, epoch: 1000 + i})), 2);
  let tick = scanner.processTick("R_100", 123.41, 2, 1030);
  assert.equal(tick.triggerReady, true);
  const rotation = new ClassicBotEntryRotation();
  assert.equal(evaluateClassicBotTick({tick:{...tick,symbol:"R_100"},scanner,rotation,nowEpoch:1030}).status, "signal");
  assert.equal(evaluateClassicBotTick({tick:{...tick,digit:4,symbol:"R_100"},scanner,rotation,nowEpoch:1030}).status, "wait");
});

test("duplicate, stale, and open-contract ticks fail closed", () => {
  const scanner = new ClassicBotMarketScanner(["R_100"]);
  scanner.seed("R_100", Array.from({length: 30}, (_, i) => ({digit: i % 10, epoch: 2000 + i})), 2);
  const tick = scanner.processTick("R_100", 123.41, 2, 2030);
  const rotation = new ClassicBotEntryRotation();
  assert.equal(evaluateClassicBotTick({tick:{...tick,symbol:"R_100"},scanner,rotation,nowEpoch:2030,hasOpenContract:true}).status, "wait");
  assert.equal(evaluateClassicBotTick({tick:{...tick,symbol:"R_100"},scanner,rotation,nowEpoch:2040}).status, "wait");
  assert.equal(evaluateClassicBotTick({tick:{...tick,symbol:"R_100"},scanner,rotation,nowEpoch:2030,lastExecutedEpoch:2030}).status, "wait");
});

test("recovery chooses Under 8 on ties and Over 2 only when its count is greater", () => {
  assert.equal(selectRecoveryContract([0,1,2,3]), "DIGITUNDER");
  assert.equal(selectRecoveryContract([8,9,8,9,9]), "DIGITOVER");
  assert.equal(selectRecoveryContract([]), null);
});

test("recovery signal can use any fresh digit and retains two-tick duration", () => {
  const scanner = new ClassicBotMarketScanner(["R_100"]);
  scanner.seed("R_100", [{digit:0,epoch:3000},{digit:1,epoch:3001},{digit:2,epoch:3002}], 2);
  const tick = scanner.processTick("R_100", 123.45, 2, 3003);
  const rotation = new ClassicBotEntryRotation();
  const signal = evaluateClassicBotTick({tick:{...tick,symbol:"R_100"},scanner,rotation,recoveryMode:true,nowEpoch:3003});
  assert.equal(signal.status, "signal");
  assert.equal(signal.contractType, "DIGITUNDER");
  assert.equal(signal.barrier, 8);
  assert.equal(signal.duration, 2);
});

test("proposal validator rejects mismatched contract, stale quote, and excessive ask", () => {
  const signal = {symbol:"R_100",signalDigit:1,signalEpoch:4000,contractType:"DIGITOVER",barrier:2};
  const base = {signal,latestTick:{digit:1,epoch:4000},responseAgeMs:100,maxStake:1,balance:10,echo:{contract_type:"DIGITOVER",underlying_symbol:"R_100",barrier:"2",duration:2,duration_unit:"t"}};
  assert.equal(validateClassicBotProposal({...base,proposal:{id:"p1",ask_price:1,payout:1.8}}),true);
  assert.equal(validateClassicBotProposal({...base,proposal:{id:"p2",ask_price:1.01,payout:1.8}}),false);
  assert.equal(validateClassicBotProposal({...base,responseAgeMs:1501,proposal:{id:"p3",ask_price:1,payout:1.8}}),false);
  assert.equal(validateClassicBotProposal({...base,proposal:{id:"p4",ask_price:1,payout:1.8,contract_type:"DIGITUNDER"}}),false);
});

test("buy confirmation requires the exact contract and barrier", () => {
  const signal = {contractType:"DIGITUNDER",barrier:8};
  assert.equal(validateClassicBotBuyConfirmation({signal,buy:{contract_id:12345,contract_type:"DIGITUNDER",barrier:8},hasProposal:true}),true);
  assert.equal(validateClassicBotBuyConfirmation({signal,buy:{contract_id:12345,contract_type:"DIGITOVER",barrier:2},hasProposal:true}),false);
  assert.equal(validateClassicBotBuyConfirmation({signal,buy:{contract_id:12345,contract_type:"DIGITUNDER",barrier:8},hasProposal:false}),false);
  assert.equal(CLASSIC_BASE_CONTRACT.duration,2);
});

test("Classic Telegram runner rejects REAL accounts before opening Deriv or sending BUY", async () => {
  let socketOpens = 0;
  const replies = [];
  const updates = [];
  await runClassicBotSession({
    chatId: 77,
    sessionId: "classic-session-test",
    deps: {
      readPrefs: async () => ({ strategyId: "classic-bot", settings: { stake: 1, market: "1HZ25V" } }),
      readAccount: async () => ({
        account_id: "VRTC123456", account_type: "real", currency: "USD",
        expires_at: new Date(Date.now() + 60000).toISOString(),
        token_ciphertext: "ciphertext", token_iv: "iv"
      }),
      decrypt: () => "test-token-never-used",
      openDerivSocket: async () => { socketOpens += 1; throw new Error("must not open"); },
      updateState: async (_chatId, _sessionId, fields) => { updates.push(fields); return true; },
      getState: async () => ({ sessionId: "classic-session-test", status: "running", stopRequested: false }),
      reply: async (_chatId, message) => { replies.push(message); },
      refreshPanel: async () => {},
      markets: CLASSIC_MARKETS
    }
  });
  assert.equal(socketOpens, 0);
  assert.ok(updates.some(fields => fields.classic_status === "interrupted"));
  assert.ok(replies.some(message => message.includes("DEMO-only")));
});
