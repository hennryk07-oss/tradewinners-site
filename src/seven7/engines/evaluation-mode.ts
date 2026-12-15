/**
 * SEVEN 7 strategy engines run in illustrative evaluation mode.
 *
 * These outputs describe what a strategy would evaluate from observed data.
 * They are not user-facing live signals, trade recommendations, or permission
 * to request/buy a Deriv contract. This policy is intentionally engine-level.
 */
export const SEVEN7_EVALUATION_MODE = 'ILLUSTRATIVE_ONLY' as const;
export const SEVEN7_EVALUATION_LABEL = 'ILLUSTRATIVE STRATEGY EVALUATION — NOT A LIVE SIGNAL' as const;
export const SEVEN7_EVALUATION_NOTICE =
    'Illustrative strategy evaluation only. This is not a live trading signal, recommendation, or trade authorization. No order may be submitted.';

export const SEVEN7_BOT_IDS = [
    'smart-trader',
    'diamond',
    'hybrid-ai',
    'flash-ai',
    'classic',
    'spin',
    'speed',
    'ai-bot',
] as const;

export type Seven7BotId = typeof SEVEN7_BOT_IDS[number];

export type IllustrativeEvaluationMetadata = {
    mode: typeof SEVEN7_EVALUATION_MODE;
    label: typeof SEVEN7_EVALUATION_LABEL;
    botId: Seven7BotId;
    isLiveSignal: false;
    tradeAuthorization: false;
    executionAllowed: false;
    notice: typeof SEVEN7_EVALUATION_NOTICE;
};

export function createIllustrativeEvaluationMetadata(botId: Seven7BotId): IllustrativeEvaluationMetadata {
    return {
        mode: SEVEN7_EVALUATION_MODE,
        label: SEVEN7_EVALUATION_LABEL,
        botId,
        isLiveSignal: false,
        tradeAuthorization: false,
        executionAllowed: false,
        notice: SEVEN7_EVALUATION_NOTICE,
    };
}

/** A hard fail-closed policy check; callers cannot override it with UI state. */
export function isIllustrativeExecutionBlocked(): true {
    return true;
}

/** Reject unknown identifiers instead of silently classifying them as a SEVEN 7 bot. */
export function isSeven7BotId(value: string): value is Seven7BotId {
    return (SEVEN7_BOT_IDS as readonly string[]).includes(value);
}
