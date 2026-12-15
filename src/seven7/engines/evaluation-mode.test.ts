import {
    createIllustrativeEvaluationMetadata,
    isIllustrativeExecutionBlocked,
    isSeven7BotId,
    SEVEN7_BOT_IDS,
    SEVEN7_EVALUATION_LABEL,
} from './evaluation-mode';

describe('SEVEN 7 illustrative-only evaluation policy', () => {
    it('classifies all eight existing bots as illustrative evaluations, never live signals', () => {
        expect(SEVEN7_BOT_IDS).toHaveLength(8);
        for (const botId of SEVEN7_BOT_IDS) {
            expect(createIllustrativeEvaluationMetadata(botId)).toMatchObject({
                botId,
                label: SEVEN7_EVALUATION_LABEL,
                isLiveSignal: false,
                tradeAuthorization: false,
                executionAllowed: false,
            });
        }
    });

    it('fails closed even if a caller attempts to enable execution', () => {
        expect(isIllustrativeExecutionBlocked()).toBe(true);
    });

    it('does not classify unknown bot identifiers as SEVEN 7 bots', () => {
        expect(isSeven7BotId('not-a-seven7-bot')).toBe(false);
        expect(isSeven7BotId('smart-trader')).toBe(true);
    });
});
