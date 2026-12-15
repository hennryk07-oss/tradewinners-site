/**
 * SEVEN 7 layered consensus foundation.
 *
 * This module is a deterministic authorization coordinator, not a predictor,
 * market-data fetcher, Deriv order client, or profitability guarantee.
 * Each bot should own an isolated instance and pass evidence tied to the same
 * symbol/tick/strategy snapshot. Shared tick transport remains upstream.
 */

export const SEVEN7_VOLATILITY_INDICES = [
  'R_10', 'R_25', 'R_50', 'R_75', 'R_100',
  '1HZ10V', '1HZ15V', '1HZ25V', '1HZ30V',
  '1HZ50V', '1HZ75V', '1HZ90V', '1HZ100V',
] as const;

export type Seven7LayerCategory =
  | 'data'
  | 'digit_intelligence'
  | 'volatility'
  | 'strategy'
  | 'risk'
  | 'execution'
  | 'settlement'
  | 'diagnostics';

export type LayerDecision = {
  layerId: string;
  category: Seven7LayerCategory;
  snapshotId: string;
  approved: boolean;
  hardVeto?: boolean;
  reason: string;
  observedAtMs: number;
};

export type CandidateEvaluation = {
  digit: number;
  contractType: string;
  barrier: string;
  score: number;
  evidence: LayerDecision[];
};

export type ConsensusRequest = {
  botId: string;
  symbol: string;
  snapshotId: string;
  nowMs: number;
  maxEvidenceAgeMs: number;
  minimumApprovingCategories: number;
  requiredCategories: Seven7LayerCategory[];
  candidates: CandidateEvaluation[];
  riskPaused: boolean;
  demoAccountConfirmed: boolean;
  proposalFresh: boolean;
  proposalSnapshotId: string | null;
  duplicateIntent: boolean;
};

export type ConsensusResult = {
  authorized: boolean;
  selected: CandidateEvaluation | null;
  rejected: Array<{ digit: number; reasons: string[] }>;
  reasons: string[];
};

const VALID_SYMBOL = /^[A-Z0-9_]{2,30}$/;
const VALID_BOT = /^[a-z0-9][a-z0-9_-]{1,63}$/i;
const ALLOWED_CATEGORIES: Seven7LayerCategory[] = [
  'data', 'digit_intelligence', 'volatility', 'strategy',
  'risk', 'execution', 'settlement', 'diagnostics',
];

/**
 * Selects a candidate only when independent, fresh layer evidence agrees.
 * Hard vetoes always win. The caller must still execute through the existing
 * shared Deriv gateway, which must independently enforce Demo authorization,
 * fresh proposal price, idempotency and broker settlement reconciliation.
 */
export function evaluateLayerConsensus(request: ConsensusRequest): ConsensusResult {
  const globalReasons: string[] = [];
  const rejected: Array<{ digit: number; reasons: string[] }> = [];

  if (!VALID_BOT.test(request.botId)) globalReasons.push('invalid_bot_id');
  if (!VALID_SYMBOL.test(request.symbol)) globalReasons.push('invalid_symbol');
  if (!request.snapshotId) globalReasons.push('missing_market_snapshot');
  if (!Number.isFinite(request.nowMs) || request.nowMs < 0) globalReasons.push('invalid_clock');
  if (!Number.isFinite(request.maxEvidenceAgeMs) || request.maxEvidenceAgeMs < 0) globalReasons.push('invalid_evidence_age_limit');
  if (!Number.isInteger(request.minimumApprovingCategories) || request.minimumApprovingCategories < 1) globalReasons.push('invalid_consensus_threshold');
  if (request.riskPaused) globalReasons.push('risk_pause_active');
  if (!request.demoAccountConfirmed) globalReasons.push('demo_account_not_confirmed');
  if (!request.proposalFresh || request.proposalSnapshotId !== request.snapshotId) globalReasons.push('fresh_matching_proposal_required');
  if (request.duplicateIntent) globalReasons.push('duplicate_trade_intent');

  if (globalReasons.length) return { authorized: false, selected: null, rejected, reasons: globalReasons };

  const required = Array.from(new Set(request.requiredCategories));
  if (required.some(category => !ALLOWED_CATEGORIES.includes(category))) {
    return { authorized: false, selected: null, rejected, reasons: ['unknown_required_layer_category'] };
  }

  const ranked = [...request.candidates]
    .filter(candidate => Number.isFinite(candidate.score))
    .sort((a, b) => b.score - a.score || a.digit - b.digit);

  for (const candidate of ranked) {
    const reasons: string[] = [];
    if (!Number.isInteger(candidate.digit) || candidate.digit < 3 || candidate.digit > 9) {
      reasons.push('digit_outside_allowed_range_3_to_9');
    }
    if (!candidate.contractType || !candidate.barrier) reasons.push('contract_definition_missing');

    const matching = candidate.evidence.filter(item => item.snapshotId === request.snapshotId);
    if (matching.length !== candidate.evidence.length) reasons.push('evidence_snapshot_mismatch');

    const seen = new Set<Seven7LayerCategory>();
    for (const item of matching) {
      if (item.hardVeto) reasons.push('hard_veto:' + item.layerId + ':' + item.reason);
      if (!Number.isFinite(item.observedAtMs) || request.nowMs - item.observedAtMs < 0 ||
          request.nowMs - item.observedAtMs > request.maxEvidenceAgeMs) {
        reasons.push('stale_or_future_evidence:' + item.layerId);
      }
      if (item.approved) seen.add(item.category);
    }

    for (const category of required) {
      if (!seen.has(category)) reasons.push('required_layer_not_approved:' + category);
    }
    if (seen.size < request.minimumApprovingCategories) reasons.push('insufficient_layer_consensus');

    if (reasons.length) {
      rejected.push({ digit: candidate.digit, reasons });
      continue;
    }

    return {
      authorized: true,
      selected: candidate,
      rejected,
      reasons: ['consensus_approved_for_existing_execution_gateway'],
    };
  }

  return {
    authorized: false,
    selected: null,
    rejected,
    reasons: rejected.length ? ['no_candidate_passed_all_layer_gates'] : ['no_eligible_candidates'],
  };
}

/** Create isolated per-bot coordinator state; no mutable state is shared. */
export function createBotConsensusProfile(botId: string) {
  if (!VALID_BOT.test(botId)) throw new Error('Invalid SEVEN 7 bot identifier.');
  return Object.freeze({
    botId,
    categories: Object.freeze([...ALLOWED_CATEGORIES]),
    eligibleDigits: Object.freeze([3, 4, 5, 6, 7, 8, 9]),
    volatilityIndices: SEVEN7_VOLATILITY_INDICES,
    requiresDemo: true,
    requiresFreshProposal: true,
    hardRiskVeto: true,
  });
}
