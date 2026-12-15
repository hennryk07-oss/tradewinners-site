export type TelegramStrategyId =
  | 'smart-trader' | 'diamond' | 'hybrid-ai' | 'flash-ai'
  | 'classic-bot' | 'spin-bot' | 'speed-bot' | 'ai-bot';

export type TelegramTick = {
  epoch: number;
  quote: number;
  digit: number;
};

export const STRATEGY_EVALUATION_DISCLAIMER = 'Illustrative strategy evaluation — not a live signal. It is educational analysis only, not a prediction, trade instruction, or authorization to place an order.';

export type TelegramStrategyDecision =
  | { status: 'illustrative_evaluation'; strategyId: TelegramStrategyId; contractType: 'DIGITUNDER' | 'DIGITOVER'; barrier: 2 | 7 | 8; duration: 1 | 2; durationUnit: 't'; triggerDigit: number; rationale: string }
  | { status: 'wait'; reason: string }
  | { status: 'manual_only'; reason: string }
  | { status: 'not_implemented'; strategyId: TelegramStrategyId; reason: string };

const STRATEGIES = new Set<TelegramStrategyId>([
  'smart-trader', 'diamond', 'hybrid-ai', 'flash-ai',
  'classic-bot', 'spin-bot', 'speed-bot', 'ai-bot',
]);

/**
 * Pure, fail-closed illustrative evaluator. A qualifying result is a historical
 * rule match for educational inspection only; it is not a live signal and cannot
 * authorize or submit an order. Unknown bot engines remain fail-closed.
 */
export function evaluateTelegramStrategy(
  strategyId: string,
  tick: TelegramTick,
  nowEpoch: number,
  options: {
    hasOpenContract: boolean;
    lastExecutedEpoch?: number | null;
    classicEntryDigit?: 1 | 4 | 7;
    classicRecoveryContractType?: 'DIGITUNDER' | 'DIGITOVER' | null;
  },
): TelegramStrategyDecision {
  if (!STRATEGIES.has(strategyId as TelegramStrategyId)) {
    return { status: 'wait', reason: 'Unknown strategy; no order is permitted.' };
  }
  const id = strategyId as TelegramStrategyId;
  if (!Number.isInteger(tick.epoch) || !Number.isFinite(tick.quote) ||
      !Number.isInteger(tick.digit) || tick.digit < 0 || tick.digit > 9) {
    return { status: 'wait', reason: 'Invalid live tick; waiting for valid market data.' };
  }
  if (!Number.isFinite(nowEpoch) || nowEpoch - tick.epoch < -2 || nowEpoch - tick.epoch > 3) {
    return { status: 'wait', reason: 'Live tick is stale or has an invalid timestamp.' };
  }
  if (options.hasOpenContract) {
    return { status: 'wait', reason: 'An open contract already exists; reconcile it before another trade.' };
  }
  if (options.lastExecutedEpoch != null && tick.epoch <= options.lastExecutedEpoch) {
    return { status: 'wait', reason: 'This tick was already evaluated for execution.' };
  }

  if (id === 'spin-bot') {
    return { status: 'manual_only', reason: 'Spin Bot requires an explicit prediction and manual spin action.' };
  }
  if (id === 'hybrid-ai' && (tick.digit === 1 || tick.digit === 0)) {
    return { status: 'illustrative_evaluation', strategyId: id, contractType: 'DIGITOVER', barrier: 2, duration: 2, durationUnit: 't', triggerDigit: tick.digit, rationale: 'Illustrative rule match for a historical/live-data observation: digit 1 or 0; this is not an entry signal or execution instruction.' };
  }
  if (id === 'flash-ai' && (tick.digit === 1 || tick.digit === 0)) {
    return { status: 'illustrative_evaluation', strategyId: id, contractType: 'DIGITOVER', barrier: 2, duration: 1, durationUnit: 't', triggerDigit: tick.digit, rationale: 'Illustrative rule match for an observed digit 1 or 0; this is not an entry signal or execution instruction.' };
  }
  if (id === 'classic-bot') {
    if (options.classicRecoveryContractType) {
      const contractType = options.classicRecoveryContractType;
      return {
        status: 'illustrative_evaluation', strategyId: id, contractType,
        barrier: contractType === 'DIGITUNDER' ? 8 : 2,
        duration: 2, durationUnit: 't', triggerDigit: tick.digit,
        rationale: 'Illustrative description of the configured recovery rule; no recovery trade is recommended or authorized.',
      };
    }
    const entryDigit = options.classicEntryDigit;
    if (entryDigit !== undefined && tick.digit === entryDigit && [1, 4, 7].includes(tick.digit)) {
      return { status: 'illustrative_evaluation', strategyId: id, contractType: 'DIGITOVER', barrier: 2, duration: 2, durationUnit: 't', triggerDigit: tick.digit, rationale: 'Illustrative match to the configured rotating entry digit ' + entryDigit + '; not a live entry signal.' };
    }
    return { status: 'wait', reason: 'Classic Bot is waiting for the current rotating entry digit and its live 30-tick warm-up.' };
  }
  if (id === 'hybrid-ai' || id === 'flash-ai') {
    return { status: 'wait', reason: "The latest live digit does not match this bot's confirmed entry rule." };
  }
  return {
    status: 'not_implemented',
    strategyId: id,
    reason: 'This bot requires its existing strategy engine to be ported and verified before automated execution is allowed.',
  };
}
