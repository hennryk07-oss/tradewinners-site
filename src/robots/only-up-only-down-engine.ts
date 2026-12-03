export type OverUnderLeg = { side: 'over' | 'under'; contract_type: 'DIGITOVER' | 'DIGITUNDER'; barrier: 1 | 8; market: string; stake: number; duration: number; duration_unit: 't' };

/** Paired Digit Over 1 + Digit Under 8 plan. No prediction or market scanning. */
export function createOverUnderContracts(input: { market: string; overStake: number; underStake: number; duration: number }): OverUnderLeg[] {
  const market = String(input.market || '').trim();
  const overStake = Number(input.overStake);
  const underStake = Number(input.underStake);
  const duration = Number(input.duration);
  if (!/^[A-Z0-9_]{2,30}$/.test(market)) throw new Error('A valid volatility market is required.');
  if (!Number.isFinite(overStake) || overStake <= 0 || !Number.isFinite(underStake) || underStake <= 0) {
    throw new Error('Both contract stakes must be greater than zero.');
  }
  if (!Number.isInteger(duration) || duration < 1 || duration > 7) throw new Error('Only 1–7 tick contracts can be executed.');
  return [
    { side: 'over', contract_type: 'DIGITOVER', barrier: 1, market, stake: overStake, duration, duration_unit: 't' },
    { side: 'under', contract_type: 'DIGITUNDER', barrier: 8, market, stake: underStake, duration, duration_unit: 't' },
  ];
}
