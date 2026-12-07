import { evaluateRobotBotEntry, ROBOT_BOT_STRATEGY } from './engine';

const tick = { digit: 9, epoch: 1_000, quote: 123.49 };
const validProposal = { id: 'proposal-1', askPrice: 1, payout: 1.9, receivedAt: 1_000_500 };

describe('SEVEN 7 Robot Bot Under 8 strategy', () => {
    it('is configured for exact digit 9 and only one-tick DIGITUNDER barrier 8', () => {
        expect(ROBOT_BOT_STRATEGY).toEqual({
            id: 'robot-under-8', triggerDigit: 9, contractType: 'DIGITUNDER',
            barrier: '8', duration: 1, durationUnit: 't',
        });
    });

    it('ignores every trigger digit except 9', () => {
        for (let digit = 0; digit <= 8; digit += 1) {
            expect(evaluateRobotBotEntry({ tick: { ...tick, digit }, now: 1_001_000, stake: 1 }).action).toBe('IGNORE');
        }
    });

    it('requests an Under 8 proposal immediately after a fresh 9', () => {
        expect(evaluateRobotBotEntry({ tick, now: 1_001_000, stake: 1 })).toEqual({
            action: 'REQUEST_PROPOSAL', contractType: 'DIGITUNDER', barrier: '8',
            duration: 1, durationUnit: 't', signalEpoch: 1_000,
        });
    });

    it('buys only with a valid fresh proposal within the stake', () => {
        expect(evaluateRobotBotEntry({ tick, now: 1_001_000, stake: 1, proposal: validProposal })).toEqual({
            action: 'BUY', proposalId: 'proposal-1', stake: 1, contractType: 'DIGITUNDER',
            barrier: '8', duration: 1, durationUnit: 't', signalEpoch: 1_000,
        });
    });

    it('rejects stale ticks, stale quotes, invalid stakes and unsafe execution states', () => {
        expect(evaluateRobotBotEntry({ tick, now: 1_006_000, stake: 1 }).action).toBe('IGNORE');
        expect(evaluateRobotBotEntry({ tick, now: 1_001_000, stake: 0 }).action).toBe('IGNORE');
        expect(evaluateRobotBotEntry({ tick, now: 1_001_000, stake: 1, alreadyBuying: true }).action).toBe('IGNORE');
        expect(evaluateRobotBotEntry({ tick, now: 1_001_000, stake: 1, hasOpenContract: true }).action).toBe('IGNORE');
        expect(evaluateRobotBotEntry({ tick, now: 1_010_000, stake: 1, proposal: validProposal }).action).toBe('IGNORE');
    });

    it('rejects proposals above stake or with invalid payout', () => {
        expect(evaluateRobotBotEntry({ tick, now: 1_001_000, stake: 1, proposal: { ...validProposal, askPrice: 1.01 } }).action).toBe('IGNORE');
        expect(evaluateRobotBotEntry({ tick, now: 1_001_000, stake: 1, proposal: { ...validProposal, payout: 0.5 } }).action).toBe('IGNORE');
    });
});
