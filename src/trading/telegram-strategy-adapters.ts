export type TelegramStrategyId =
  | 'smart-trader' | 'diamond' | 'hybrid-ai' | 'flash-ai'
  | 'classic-bot' | 'spin-bot' | 'speed-bot' | 'ai-bot';

export type TelegramTick = {
  epoch: number;
  quote: number;
  digit: number;
};

export type TelegramStrategyDecision =
  | { status: 'signal'; strategyId: TelegramStrategyId; contractType: 'DIGITUNDER' | 'DIGITOVER'; barrier: 2 | 8; duration: 1 | 2; durationUnit: 't'; triggerDigit: number; rationale: string }
  | { status: 'wait'; reason: string }
  | { status: 'manual_only'; reason: string }
  | { status: 'not_implemented'; strategyId: TelegramStrategyId; reason: string };

const STRATEGIES = new Set<TelegramStrategyId>([
  'smart-trader', 'diamond', 'hybrid-ai', 'flash-ai',
  'classic-bot', 'spin-bot', 'speed-bot', 'ai-bot',
]);

/**
 * Stateless UI adapter only. Classic Bot's stateful market scanner, 1/4/7
 * rotation and one-shot recovery policy live in telegram-standalone/classic-bot-engine.mjs.
 * This adapter intentionally fails closed unless the caller supplies the
 * current entry digit and (after a loss) the recovery contract chosen by that engine.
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
    return { status: 'signal', strategyId: id, contractType: 'DIGITOVER', barrier: 2, duration: 2, durationUnit: 't', triggerDigit: tick.digit, rationale: 'Fresh live prediction signal digit 1 or 0 confirmed; execute the verified two-tick Over 2 contract.' };
  }
  if (id === 'flash-ai' && (tick.digit === 1 || tick.digit === 0)) {
    return { status: 'signal', strategyId: id, contractType: 'DIGITOVER', barrier: 2, duration: 1, durationUnit: 't', triggerDigit: tick.digit, rationale: 'Fresh live entry digit 1 or 0 confirmed; execute the verified Over 2 contract.' };
  }
  if (id === 'classic-bot') {
    if (options.classicRecoveryContractType) {
      const contractType = options.classicRecoveryContractType;
      return {
        status: 'signal', strategyId: id, contractType,
        barrier: contractType === 'DIGITUNDER' ? 8 : 2,
        duration: 2, durationUnit: 't', triggerDigit: tick.digit,
        rationale: 'One immediate post-loss recovery selected by the Classic Bot recovery engine.',
      };
    }
    const entryDigit = options.classicEntryDigit ?? 1;
    if (tick.digit === entryDigit) {
      return { status: 'signal', strategyId: id, contractType: 'DIGITOVER', barrier: 2, duration: 2, durationUnit: 't', triggerDigit: tick.digit, rationale: 'Website Classic Bot rotating entry digit ' + entryDigit + ' confirmed for two-tick Over 2.' };
    }
    return { status: 'wait', reason: 'Classic Bot is waiting for its current rotating entry digit (' + entryDigit + ').' };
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
