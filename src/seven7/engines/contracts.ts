export type AccountMode = 'demo' | 'real';
export type EngineStatus = 'ready' | 'standby' | 'rejected' | 'error';
export type Tick = { symbol: string; quote: string; epoch: number; sequence: number; digit: number; receivedAtMs: number };
export type DigitFeatures = { symbol: string; count: number; lastDigit: number; frequencies: number[]; observedAt: number; valid: boolean };
export type PredictiveEvidence = { sampleSize: number; outOfSample: boolean; estimatedWinProbability: number; lowerConfidenceBound: number; evaluatedAt: number; expiresAt: number; methodology: string };
export type ContractQuote = { proposalId: string; contractType: 'DIGITOVER'; barrier: 3; askPrice: number; payout: number; currency: string; validUntil: number; symbol: string; durationTicks: number };
export type TradeIntent = { idempotencyKey: string; strategyId: 'smart-trader-over3'; accountMode: 'demo'; accountId: string; symbol: string; contractType: 'DIGITOVER'; barrier: 3; durationTicks: number; stake: number; proposalId: string; createdAt: number; expiresAt: number; evidence: PredictiveEvidence };
export type EngineResult<T> = { status: EngineStatus; value?: T; reason: string; evaluatedAt: number };
export const nowMs = (): number => Date.now();
