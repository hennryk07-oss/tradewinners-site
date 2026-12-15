import test from "node:test";
import assert from "node:assert/strict";
import { runClassicBotSession, CLASSIC_SESSION_LIMITS } from "./classic-bot-runner.mjs";

test("Classic Bot runner enforces bounded DEMO session limits", () => {
  assert.deepEqual(CLASSIC_SESSION_LIMITS, {
    maxTrades: 10,
    targetProfit: 5,
    maxStake: 30,
    maxConsecutiveLosses: 2,
  });
});

test("Classic Bot runner refuses REAL accounts before opening a Deriv socket", async () => {
  let socketOpened = false;
  const stateUpdates = [];
  const messages = [];
  await runClassicBotSession({
    chatId: 123,
    sessionId: "test-session",
    stake: 1,
    selectedMarket: "1HZ25V",
    account: { account_id: "CR123456", account_type: "real", currency: "USD", balance: 100 },
    accessToken: "test-token",
    openDerivSocket: async () => { socketOpened = true; throw new Error("must not open"); },
    d1: async () => ({}),
    reply: async (_chatId, message) => messages.push(message),
    loadState: async () => ({ classic_session_id: "test-session", classic_status: "running", classic_stop_requested: 0 }),
    updateState: async fields => { stateUpdates.push(fields); return true; },
  });
  assert.equal(socketOpened, false);
  assert.equal(stateUpdates.some(fields => fields.classic_status === "interrupted"), true);
  assert.match(messages.join("\n"), /DEMO account/);
});
