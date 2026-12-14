export type TelegramStrategyId =
  | 'smart-trader' | 'diamond' | 'hybrid-ai' | 'flash-ai'
  | 'classic-bot' | 'spin-bot' | 'speed-bot' | 'ai-bot';

export type TelegramTick = {
  epoch: number;
  quote: number;
  digit: number;
};

export type TelegramStrategyDecision =
  | { status: 'signal'; strategyId: TelegramStrategyId; contractType: 'DIGITUNDER' | 'DIGITOVER'; barrier: 2 | 7 | 8; duration: 1 | 2; durationUnit: 't'; triggerDigit: number; rationale: string }
  | { status: 'wait'; reason: string }
  | { status: 'manual_only'; reason: string }
  | { status: 'not_implemented'; strategyId: TelegramStrategyId; reason: string };

const STRATEGIES = new Set<TelegramStrategyId>([
  'smart-trader', 'diamond', 'hybrid-ai', 'flash-ai',
  'classic-bot', 'spin-bot', 'speed-bot', 'ai-bot',
]);

/**
 * Pure, fail-closed strategy adapter for the first Telegram runner milestone.
 * It translates only strategy rules that have been explicitly verified in the
 * existing product. It never places orders or infers a strategy for unknown bots.
 */
export function evaluateTelegramStrategy(
  strategyId: string,
  tick: TelegramTick,
  nowEpoch: number,
  options: { hasOpenContract: boolean; lastExecutedEpoch?: number | null },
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
    const classicOptions = options as typeof options & {
      classicEntryDigit?: 1 | 4 | 7;
      classicRecoveryContractType?: 'DIGITUNDER' | 'DIGITOVER' | null;
    };
    if (classicOptions.classicRecoveryContractType) {
      const contractType = classicOptions.classicRecoveryContractType;
      return {
        status: 'signal', strategyId: id, contractType,
        barrier: contractType === 'DIGITUNDER' ? 8 : 2,
        duration: 2, durationUnit: 't', triggerDigit: tick.digit,
        rationale: 'Classic Bot recovery engine selected one post-loss contract from recent observations.',
      };
    }
    const entryDigit = classicOptions.classicEntryDigit;
    if (entryDigit !== undefined && tick.digit === entryDigit && [1, 4, 7].includes(tick.digit)) {
      return { status: 'signal', strategyId: id, contractType: 'DIGITOVER', barrier: 2, duration: 2, durationUnit: 't', triggerDigit: tick.digit, rationale: 'Website Classic Bot rotating entry digit ' + entryDigit + ' confirmed for Over 2.' };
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