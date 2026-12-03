export type AiBotContractRisk = {
  net: number;
  stopLoss: number;
  targetProfit: number;
  stopped: boolean;
};

/** Evaluates an individual selected contract row's session boundary. */
export function evaluateAiBotContractRisk(input: AiBotContractRisk): {
  stopped: boolean;
  reason: 'stop-loss' | 'target-profit' | null;
} {
  if (input.stopped) return { stopped: true, reason: null };
  if (Number.isFinite(input.stopLoss) && input.stopLoss > 0 && input.net <= -input.stopLoss) {
    return { stopped: true, reason: 'stop-loss' };
  }
  if (Number.isFinite(input.targetProfit) && input.targetProfit > 0 && input.net >= input.targetProfit) {
    return { stopped: true, reason: 'target-profit' };
  }
  return { stopped: false, reason: null };
}
