import { getSpeedBotRiskBlock } from './speed-bot-execution-engine';

const base = {
    completedTrades: 0,
    maxTrades: 10,
    sessionProfit: 0,
    targetProfit: 5,
    stopLoss: 20,
    stake: 5,
    balance: 100,
};

describe('shared sequential trade risk guard', () => {
    it('allows a new trade after one loss when it remains within the stop-loss budget', () => {
        expect(getSpeedBotRiskBlock({ ...base, completedTrades: 1, sessionProfit: -5, stake: 7.5 })).toBeNull();
    });

    it('blocks the next stake when the possible loss would exceed the remaining stop-loss budget', () => {
        expect(getSpeedBotRiskBlock({ ...base, completedTrades: 2, sessionProfit: -12.5, stake: 11.25 }))
            .toMatch(/exceed the remaining stop-loss allowance/i);
    });

    it('blocks trading once the configured stop-loss has already been reached', () => {
        expect(getSpeedBotRiskBlock({ ...base, sessionProfit: -20 })).toMatch(/stop loss reached/i);
    });

    it('does not block recovery solely because the previous trade lost', () => {
        expect(getSpeedBotRiskBlock({ ...base, completedTrades: 1, sessionProfit: -5, stake: 5 })).toBeNull();
    });

    it('still enforces the maximum trade count and target profit', () => {
        expect(getSpeedBotRiskBlock({ ...base, completedTrades: 10 })).toMatch(/maximum sequential strikes reached/i);
        expect(getSpeedBotRiskBlock({ ...base, sessionProfit: 5 })).toMatch(/target profit reached/i);
    });
});
