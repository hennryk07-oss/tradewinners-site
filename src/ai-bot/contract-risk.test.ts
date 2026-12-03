import { describe, expect, it } from '@jest/globals';
import { evaluateAiBotContractRisk } from './contract-risk';

describe('AI BOT per-contract risk limits', () => {
  it('stops at or below the configured stop-loss boundary', () => {
    expect(evaluateAiBotContractRisk({ net: -5, stopLoss: 5, targetProfit: 8, stopped: false })).toEqual({ stopped: true, reason: 'stop-loss' });
  });

  it('stops at or above the configured target-profit boundary', () => {
    expect(evaluateAiBotContractRisk({ net: 8, stopLoss: 5, targetProfit: 8, stopped: false })).toEqual({ stopped: true, reason: 'target-profit' });
  });

  it('keeps an active contract row running inside its boundaries', () => {
    expect(evaluateAiBotContractRisk({ net: 2, stopLoss: 5, targetProfit: 8, stopped: false })).toEqual({ stopped: false, reason: null });
  });

  it('does not reactivate a row already stopped', () => {
    expect(evaluateAiBotContractRisk({ net: 0, stopLoss: 5, targetProfit: 8, stopped: true })).toEqual({ stopped: true, reason: null });
  });
});
