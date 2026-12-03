export type OnlyUpDownLeg = { side: 'up' | 'down'; contract_type: 'RUNHIGH' | 'RUNLOW'; market: string; stake: number; duration: number; duration_unit: 't' };

/** Paired execution plan only: no signal prediction, scanning, or directional filtering. */
export function createOnlyUpDownContracts(input: { market: string; stake: number; duration: number }): OnlyUpDownLeg[] {
  const market = String(input.market || '').trim();
  const stake = Number(input.stake);
  const duration = Number(input.duration);
  if (!/^[A-Z0-9_]{2,30}$/.test(market)) throw new Error('A valid volatility market is required.');
  if (!Number.isFinite(stake) || stake <= 0) throw new Error('Stake must be greater than zero.');
  if (!Number.isInteger(duration) || duration < 2 || duration > 7) throw new Error('Only 2–7 tick contracts can be executed.');
  return [
    { side: 'up', contract_type: 'RUNHIGH', market, stake, duration, duration_unit: 't' },
    { side: 'down', contract_type: 'RUNLOW', market, stake, duration, duration_unit: 't' },
  ];
}
