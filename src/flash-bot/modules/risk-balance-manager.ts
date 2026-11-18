export type BulkRiskConfig = { stake: number; count: number; balance: number; minimumStake?: number; maximumCount?: number };
export type RiskDecision = { allowed: boolean; required: number; reason?: string };

/** Enforces the existing 0.35 minimum and all-or-nothing batch affordability. */
export function validateBulkRisk(config: BulkRiskConfig): RiskDecision {
  const minimum = config.minimumStake ?? 0.35;
  const maxCount = config.maximumCount ?? 10;
  if (!Number.isFinite(config.stake) || config.stake < minimum) return { allowed: false, required: 0, reason: 'Stake must be at least ' + minimum.toFixed(2) + '.' };
  if (!Number.isInteger(config.count) || config.count < 1 || config.count > maxCount) return { allowed: false, required: 0, reason: 'Bulk purchase count is outside the permitted range.' };
  const required = config.stake * config.count;
  if (!Number.isFinite(config.balance) || config.balance < required) return { allowed: false, required, reason: 'Insufficient balance for the complete batch. Partial batches are disabled.' };
  return { allowed: true, required };
}
