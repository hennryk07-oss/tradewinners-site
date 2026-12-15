import test from "node:test";
import assert from "node:assert/strict";
import { normalizeClosedContract, reconcileDemoSettlements } from "./deriv-settlement-reconciler.mjs";

test("normalizes a broker profit-table win using sell price minus buy price", () => {
  const row = normalizeClosedContract({
    contract_id: 11542203588,
    contract_type: "DIGITOVER",
    underlying_symbol: "R_100",
    buy_price: 1,
    sell_price: 1.95,
    payout: 1.95,
    purchase_time: 1760000000,
    sell_time: 1760000005
  }, "USD");
  assert.equal(row.status, "won");
  assert.equal(row.profit, 0.95);
  assert.equal(row.currency, "USD");
  assert.equal(row.contractId, "11542203588");
});

test("normalizes a losing broker contract as a negative realized result", () => {
  const row = normalizeClosedContract({
    contract_id: 11542203589,
    contract_type: "DIGITOVER",
    underlying_symbol: "R_100",
    buy_price: 1,
    sell_price: 0,
    payout: 0,
    purchase_time: 1760000000,
    sell_time: 1760000005
  }, "USD");
  assert.equal(row.status, "lost");
  assert.equal(row.profit, -1);
});

test("rejects incomplete broker rows instead of guessing settlement data", () => {
  assert.equal(normalizeClosedContract({
    contract_id: 11542203590,
    buy_price: 1,
    payout: 0,
    sell_price: 0,
    purchase_time: 1760000000
  }, "USD"), null);
});

test("refuses real-account reconciliation before opening a connection", async () => {
  await assert.rejects(
    reconcileDemoSettlements({ accountId: "CR123", accountType: "real", accessToken: "token", d1() {} }),
    /Demo accounts/
  );
});
