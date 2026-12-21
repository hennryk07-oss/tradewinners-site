import type { TickSample } from '../engine';
import { evaluateStrategyEvidence, type StrategyEvidence, type StrategyContractType } from './strategy-signal-evidence';
import { buildDerivProposal, type DerivProposalInput } from './deriv-strategy-adapters';
import { analyzeCandlestickIntelligence } from './candlestick-intelligence';
import { evaluateHybridEvenOddEngine } from './hybrid-even-odd-engine';
import { fetchHybridDigitSamples } from './hybrid-digit-fetch-engine';

export type NewStrategyId = 'flash-combo' | 'over2' | 'parity' | 'differs9' | 'rise-fall' | 'asian' | 'in-out' | 'diffx' | 'apex' | 'lite';
export type StrategyQuote = {
    id?: string;
    streamed?: boolean;
    ask_price?: number | string;
    payout?: number | string;
    spot_time?: number | string;
    valid_to?: number | string;
    contract_type?: string;
    underlying_symbol?: string;
    barrier?: string | number;
    barrier2?: string | number;
    duration?: number | string;
    duration_unit?: string;
};
export type InOutBarrierConfig = { lowerBarrier: number; upperBarrier: number };
export type StrategyEngineConfig = {
    symbol: string;
    stake: number;
    currency: string;
    durationTicks?: number;
    directionMode?: 'AUTO' | 'CALL' | 'PUT';
    nowEpoch?: number;
    minimumExpectedNet?: number;
    barriers?: InOutBarrierConfig;
    /** Internal strategy-session contract allowlist; never supplied by dashboard input. */
    allowedContracts?: readonly StrategyContractType[];
    /** Keep historical holdout statistics diagnostic for fast Flash execution. */
    diagnosticEvidenceOnly?: boolean;
    flashDirection?: 'OVER' | 'UNDER';
    flashBarrier?: number;
    flashMode?: 'AUTO' | 'MANUAL' | 'PAIRED';
};
export type StrategyTradeCandidate = {
    strategyId: NewStrategyId;
    contractType: StrategyContractType;
    symbol: string;
    stake: number;
    durationTicks: number;
    proposalId: string;
    askPrice: number;
    payout: number;
    breakEvenProbability: number;
    conservativeExpectedNet: number;
    evidence: StrategyEvidence;
    barriers?: InOutBarrierConfig;
    digitBarrier?: number;
};
export type StrategyEngineEvaluation = {
    strategyId: NewStrategyId;
    proposalRequests: Record<string, unknown>[];
    candidate: StrategyTradeCandidate | null;
    rejected: { contractType: string; reason: string }[];
    status: 'READY_FOR_PROPOSAL' | 'STAND_ASIDE' | 'PROPOSAL_REQUIRED';
    reason: string;
};

const CONTRACTS: Record<NewStrategyId, readonly StrategyContractType[]> = {
    'flash-combo': ['DIGITOVER', 'DIGITUNDER', 'CALL', 'PUT'],
    over2: ['DIGITOVER', 'DIGITUNDER', 'DIGITEVEN', 'DIGITODD'],
    parity: ['DIGITEVEN', 'DIGITODD'],
    differs9: ['DIGITDIFF'],
    'rise-fall': ['CALL', 'PUT'],
    asian: ['ASIANU', 'ASIAND'],
    'in-out': ['EXPIRYRANGE', 'EXPIRYMISS'],
    diffx: ['DIGITDIFF'],
    apex: ['DIGITOVER'],
    lite: ['DIGITUNDER'],
};

export const DEFAULT_STRATEGY_DURATION: Record<NewStrategyId, number> = {
    'flash-combo': 1,
    over2: 1,
    parity: 1,
    differs9: 1,
    'rise-fall': 5,
    asian: 5,
    'in-out': 5,
    diffx: 1,
    apex: 1,
    lite: 1,
};

function isInOut(type: StrategyContractType): boolean {
    return type === 'EXPIRYRANGE' || type === 'EXPIRYMISS';
}

export type FlashLivePrediction = { direction: 'OVER' | 'UNDER'; barrier: number };

/** Live-digit routing heuristic only; it does not predict or guarantee the next tick. */
export function selectFlashLivePrediction(samples: TickSample[]): FlashLivePrediction | null {
    const digits = samples.slice(-30).map(sample => sample.digit).filter(digit => Number.isInteger(digit) && digit >= 0 && digit <= 9);
    if (!digits.length) return null;
    const ordered = [...digits].sort((a, b) => a - b);
    const median = ordered[Math.floor(ordered.length / 2)];
    const latest = digits[digits.length - 1];
    return latest >= median
        ? { direction: 'UNDER', barrier: Math.max(1, Math.min(9, median)) }
        : { direction: 'OVER', barrier: Math.max(0, Math.min(8, median)) };
}

export function buildStrategyProposalRequests(
    strategyId: NewStrategyId,
    config: StrategyEngineConfig,
): Record<string, unknown>[] {
    if (!config.symbol || !/^[A-Z0-9_]+$/.test(config.symbol)) throw new Error('A valid Deriv market symbol is required.');
    if (!Number.isFinite(config.stake) || config.stake <= 0) throw new Error('A positive fixed stake is required.');
    if (!/^[A-Z]{3}$/.test(config.currency)) throw new Error('A valid account currency is required.');
    const durationTicks = config.durationTicks ?? DEFAULT_STRATEGY_DURATION[strategyId];
    if (!Number.isInteger(durationTicks) || durationTicks < 1) throw new Error('Duration must be a positive whole number of ticks.');
    if (strategyId === 'over2' && durationTicks !== 1) throw new Error('Flash AI Over/Under is configured for exactly one tick.');
    if (strategyId === 'over2' && config.flashMode !== 'AUTO' && config.flashMode !== 'PAIRED' && (!config.flashDirection || !Number.isInteger(config.flashBarrier) ||
        (config.flashDirection === 'OVER' && (config.flashBarrier! < 0 || config.flashBarrier! > 8)) ||
        (config.flashDirection === 'UNDER' && (config.flashBarrier! < 1 || config.flashBarrier! > 9)))) {
        throw new Error('Flash AI requires an Over barrier from 0–8 or an Under barrier from 1–9.');
    }
    if (strategyId === 'flash-combo' && (config.symbol !== '1HZ10V' || durationTicks !== 1)) {
        throw new Error('Flash AI is restricted to Volatility 10 (1s), symbol 1HZ10V, with one-tick contracts.');
    }
    if (strategyId === 'asian' && durationTicks !== 5) throw new Error('Asian Up / Down is configured for exactly five ticks.');
    if (strategyId === 'in-out' && (!config.barriers ||
        !Number.isFinite(config.barriers.lowerBarrier) ||
        !Number.isFinite(config.barriers.upperBarrier) ||
        config.barriers.lowerBarrier >= config.barriers.upperBarrier)) {
        throw new Error('In / Out requires explicit ascending lower and upper barrier offsets.');
    }
    if (strategyId === 'differs9') return [buildDerivProposal({ symbol: config.symbol, contractType: 'DIGITDIFF', stake: config.stake, currency: config.currency, durationTicks, barrier: 9 })];
    if (strategyId === 'diffx') return [buildDerivProposal({ symbol: config.symbol, contractType: 'DIGITDIFF', stake: config.stake, currency: config.currency, durationTicks: 1, barrier: 3 })];
    if (strategyId === 'apex') return [buildDerivProposal({ symbol: config.symbol, contractType: 'DIGITOVER', stake: config.stake, currency: config.currency, durationTicks: 1, barrier: 3 })];
    if (strategyId === 'lite') return [buildDerivProposal({ symbol: config.symbol, contractType: 'DIGITUNDER', stake: config.stake, currency: config.currency, durationTicks: 1, barrier: 8 })];
    if (strategyId === 'over2') {
        if (config.flashMode === 'PAIRED') return [
            buildDerivProposal({ symbol: config.symbol, contractType: 'DIGITOVER', stake: config.stake, currency: config.currency, durationTicks, barrier: 2 }),
            buildDerivProposal({ symbol: config.symbol, contractType: 'DIGITUNDER', stake: config.stake, currency: config.currency, durationTicks, barrier: 7 }),
        ];
        if (config.flashMode === 'AUTO') return [
            buildDerivProposal({ symbol: config.symbol, contractType: 'DIGITOVER', stake: config.stake, currency: config.currency, durationTicks, barrier: 2 }),
            buildDerivProposal({ symbol: config.symbol, contractType: 'DIGITUNDER', stake: config.stake, currency: config.currency, durationTicks, barrier: 8 }),
            buildDerivProposal({ symbol: config.symbol, contractType: 'DIGITEVEN', stake: config.stake, currency: config.currency, durationTicks }),
            buildDerivProposal({ symbol: config.symbol, contractType: 'DIGITODD', stake: config.stake, currency: config.currency, durationTicks }),
        ];
        const contractType: StrategyContractType = config.flashDirection === 'OVER' ? 'DIGITOVER' : 'DIGITUNDER';
        return [buildDerivProposal({ symbol: config.symbol, contractType, stake: config.stake, currency: config.currency, durationTicks, barrier: config.flashBarrier! })];
    }
    return CONTRACTS[strategyId].map(contractType => {
        const input: DerivProposalInput = {
            symbol: config.symbol, contractType, stake: config.stake, currency: config.currency, durationTicks,
            ...(isInOut(contractType) ? {
                barrier: config.barriers!.lowerBarrier,
                barrier2: config.barriers!.upperBarrier,
            } : {}),
        };
        return buildDerivProposal(input);
    });
}

export function validateStrategyQuote(
    strategyId: NewStrategyId,
    contractType: StrategyContractType,
    quote: StrategyQuote,
    expected: StrategyEngineConfig,
): { valid: boolean; reason?: string; cost?: number; payout?: number } {
    if (!CONTRACTS[strategyId].includes(contractType)) return { valid: false, reason: 'Contract type does not belong to this strategy.' };
    if (!quote?.id || quote.streamed !== true) return { valid: false, reason: 'A fresh streamed Deriv proposal ID is required.' };
    const cost = Number(quote.ask_price), payout = Number(quote.payout);
    if (!Number.isFinite(cost) || cost <= 0 || Math.abs(cost - expected.stake) > 0.000001) {
        return { valid: false, reason: 'Proposal does not match the configured fixed stake.' };
    }
    if (!Number.isFinite(payout) || payout <= cost) return { valid: false, reason: 'Proposal payout does not exceed its cost.' };
    if (quote.contract_type !== contractType) return { valid: false, reason: 'Proposal contract type does not match the selected strategy signal.' };
    if (strategyId === 'rise-fall' && (Number(quote.duration) !== (expected.durationTicks ?? DEFAULT_STRATEGY_DURATION[strategyId]) || quote.duration_unit !== 't')) return { valid: false, reason: 'Quantum AI proposal duration does not match the configured tick duration.' };
    if (quote.underlying_symbol !== expected.symbol) return { valid: false, reason: 'Proposal market does not match the verified market.' };
    const now = expected.nowEpoch ?? Math.floor(Date.now() / 1000);
    const spotTime = Number(quote.spot_time);
    const hasValidTo = quote.valid_to !== undefined && quote.valid_to !== null && quote.valid_to !== '';
    const validTo = hasValidTo ? Number(quote.valid_to) : null;
    if (!Number.isFinite(spotTime) || spotTime > now + 2 || now - spotTime > 5) return { valid: false, reason: 'Proposal is missing a fresh server timestamp.' };
    // Deriv proposal streams may omit valid_to. A fresh spot_time and streamed
    // proposal ID remain mandatory; when valid_to is supplied, validate it.
    if (hasValidTo && (!Number.isFinite(validTo) || validTo! <= now)) {
        return { valid: false, reason: Number.isFinite(validTo) ? 'Proposal has expired.' : 'Proposal has an invalid valid-to timestamp.' };
    }
    if (isInOut(contractType)) {
        if (!expected.barriers ||
            Number(quote.barrier) !== expected.barriers.lowerBarrier ||
            Number(quote.barrier2) !== expected.barriers.upperBarrier) {
            return { valid: false, reason: 'Proposal barriers do not match the configured In / Out offsets.' };
        }
    } else if (strategyId === 'over2' && (contractType === 'DIGITOVER' || contractType === 'DIGITUNDER')) {
        const autoBarrier = contractType === 'DIGITOVER' ? 2 : 8;
        const expectedBarrier = expected.flashMode === 'AUTO' ? autoBarrier : expected.flashMode === 'PAIRED' ? (contractType === 'DIGITOVER' ? 2 : 7) : expected.flashBarrier;
        const expectedType = expected.flashMode === 'AUTO' || expected.flashMode === 'PAIRED' ? contractType : expected.flashDirection === 'OVER' ? 'DIGITOVER' : 'DIGITUNDER';
        const minBarrier = contractType === 'DIGITOVER' ? 0 : 1;
        const maxBarrier = contractType === 'DIGITOVER' ? 8 : 9;
        if (contractType !== expectedType || !Number.isInteger(expectedBarrier) || expectedBarrier! < minBarrier || expectedBarrier! > maxBarrier || Number(quote.barrier) !== expectedBarrier || quote.barrier2 !== undefined) {
            return { valid: false, reason: 'Flash Over/Under proposal direction or barrier does not match the selected signal.' };
        }
    } else if (strategyId === 'diffx' && contractType === 'DIGITDIFF') {
        if ((expected.durationTicks ?? 1) !== 1 || Number(quote.barrier) !== 3 || quote.barrier2 !== undefined) return { valid: false, reason: 'Diffx requires a one-tick DIGITDIFF quote with barrier 3.' };
    } else if (strategyId === 'apex' && contractType === 'DIGITOVER') {
        if ((expected.durationTicks ?? 1) !== 1 || Number(quote.barrier) !== 3 || quote.barrier2 !== undefined) return { valid: false, reason: 'Apex requires a one-tick DIGITOVER quote with barrier 3.' };
    } else if (strategyId === 'lite' && contractType === 'DIGITUNDER') {
        if ((expected.durationTicks ?? 1) !== 1 || Number(quote.barrier) !== 8 || quote.barrier2 !== undefined) return { valid: false, reason: 'Lite requires a one-tick DIGITUNDER quote with barrier 8.' };
    } else if (strategyId === 'differs9' && contractType === 'DIGITDIFF') {
        if ((expected.durationTicks ?? DEFAULT_STRATEGY_DURATION[strategyId]) !== 1 || Number(quote.barrier) !== 9 || quote.barrier2 !== undefined) return { valid: false, reason: 'Diamond requires a one-tick DIGITDIFF quote with barrier 9.' };
    } else if (strategyId === 'over2' && (contractType === 'DIGITEVEN' || contractType === 'DIGITODD')) {
        if (quote.barrier !== undefined || quote.barrier2 !== undefined) return { valid: false, reason: 'Parity proposals must not include digit barriers.' };
    } else if (contractType === 'DIGITOVER' || contractType === 'DIGITUNDER') {
        const expectedBarrier = contractType === 'DIGITOVER' ? 2 : 8;
        if (Number(quote.barrier) !== expectedBarrier || quote.barrier2 !== undefined) {
            return { valid: false, reason: 'Digit proposal barrier does not match the fixed Over 2 / Under 8 configuration.' };
        }
    } else if (quote.barrier !== undefined || quote.barrier2 !== undefined) {
        return { valid: false, reason: 'Unexpected barriers were attached to a non-range contract.' };
    }
    return { valid: true, cost, payout };
}

export function buildStrategyBuyRequest(candidate: StrategyTradeCandidate, reqId: number): Record<string, unknown> {
    if (!candidate.proposalId || !Number.isInteger(reqId) || reqId < 1) throw new Error('A streamed proposal ID and valid request ID are required.');
    return { buy: candidate.proposalId, price: candidate.askPrice, req_id: reqId };
}

export function evaluateStrategyEngine(
    strategyId: NewStrategyId,
    samples: TickSample[],
    proposals: Partial<Record<StrategyContractType, StrategyQuote>>,
    config: StrategyEngineConfig,
): StrategyEngineEvaluation {
    const durationTicks = config.durationTicks ?? DEFAULT_STRATEGY_DURATION[strategyId];
    // Hybrid's fetching stage de-duplicates and chronologically orders only genuine scanner ticks
    // before either the parity decision engine or its independent evidence gate runs.
    const analysisSamples = strategyId === 'parity' ? fetchHybridDigitSamples(samples).samples : samples;
    const proposalRequests = buildStrategyProposalRequests(strategyId, { ...config, durationTicks });
    const rejected: { contractType: string; reason: string }[] = [];
    const candidates: StrategyTradeCandidate[] = [];
    const candleAnalysis = strategyId === 'rise-fall' || strategyId === 'flash-combo' ? analyzeCandlestickIntelligence(samples) : null;
    const hybridDecision = strategyId === 'parity'
        ? evaluateHybridEvenOddEngine(analysisSamples, proposals, {
            symbol: config.symbol, stake: config.stake, durationTicks, nowEpoch: config.nowEpoch,
        })
        : null;
    const forcedParity = config.allowedContracts?.find(type => type === 'DIGITEVEN' || type === 'DIGITODD');
    const paritySelection = strategyId === 'parity' && forcedParity
        ? forcedParity
        : hybridDecision?.selectedContract &&
            (!config.allowedContracts?.length || config.allowedContracts.includes(hybridDecision.selectedContract))
            ? hybridDecision.selectedContract : null;
    const contractTypes = strategyId === 'parity'
        ? (paritySelection ? [paritySelection] : [])
        : (config.allowedContracts?.length ? config.allowedContracts : CONTRACTS[strategyId]);
    if (strategyId === 'parity' && !paritySelection) {
        rejected.push(
            { contractType: 'DIGITEVEN', reason: hybridDecision?.reason ?? 'Hybrid AI has no eligible parity selection.' },
            { contractType: 'DIGITODD', reason: hybridDecision?.reason ?? 'Hybrid AI has no eligible parity selection.' },
        );
    }
    for (const contractType of contractTypes) {
        if (candleAnalysis && (contractType === 'CALL' || contractType === 'PUT') && (!candleAnalysis.ready || (strategyId === 'rise-fall' && config.directionMode === contractType ? false : candleAnalysis.direction !== contractType))) {
            rejected.push({ contractType, reason: candleAnalysis.reason });
            continue;
        }
        const quote = proposals[contractType];
        if (!quote) {
            rejected.push({ contractType, reason: 'Waiting for a fresh Deriv proposal.' });
            continue;
        }
        const validation = validateStrategyQuote(strategyId, contractType, quote, { ...config, durationTicks });
        if (!validation.valid || validation.cost === undefined || validation.payout === undefined) {
            rejected.push({ contractType, reason: validation.reason || 'Proposal validation failed.' });
            continue;
        }
        const breakEvenProbability = validation.cost / validation.payout;
        const evidence = evaluateStrategyEvidence({
            strategyId, contractType, samples: analysisSamples, durationTicks, breakEvenProbability,
            ...(strategyId === 'over2' && (contractType === 'DIGITOVER' || contractType === 'DIGITUNDER') ? { digitBarrier: config.flashMode === 'AUTO' ? (contractType === 'DIGITOVER' ? 2 : 8) : config.flashMode === 'PAIRED' ? (contractType === 'DIGITOVER' ? 2 : 7) : config.flashBarrier } : {}),
            ...(strategyId === 'differs9' && contractType === 'DIGITDIFF' ? { digitBarrier: 9 } : {}),
            ...(strategyId === 'diffx' && contractType === 'DIGITDIFF' ? { digitBarrier: 3 } : {}),
            ...(strategyId === 'apex' && contractType === 'DIGITOVER' ? { digitBarrier: 3 } : {}),
            ...(strategyId === 'lite' && contractType === 'DIGITUNDER' ? { digitBarrier: 8 } : {}),
            ...(strategyId === 'in-out' && config.barriers ? {
                lowerBarrier: config.barriers.lowerBarrier,
                upperBarrier: config.barriers.upperBarrier,
            } : {}),
        });
        // Rise/Fall's entry direction is determined by the completed candle.
        // MACD, RSI and BOP are calculated in the background; historical OOS
        // statistics remain informational and must not become a second entry gate.
        if (strategyId !== 'rise-fall' && !config.diagnosticEvidenceOnly && !evidence.eligibleForProposal) {
            rejected.push({ contractType, reason: evidence.reason });
            continue;
        }
        const conservativeExpectedNet = evidence.lowerConfidenceBound * validation.payout - validation.cost;
        if (strategyId !== 'rise-fall' && !config.diagnosticEvidenceOnly && conservativeExpectedNet <= (config.minimumExpectedNet ?? 0)) {
            rejected.push({ contractType, reason: 'Conservative out-of-sample expected net is not positive.' });
            continue;
        }
        candidates.push({
            strategyId, contractType, symbol: config.symbol, stake: config.stake, durationTicks,
            proposalId: quote.id!, askPrice: validation.cost, payout: validation.payout,
            breakEvenProbability, conservativeExpectedNet, evidence,
            ...(strategyId === 'over2' && (contractType === 'DIGITOVER' || contractType === 'DIGITUNDER') ? { digitBarrier: config.flashMode === 'PAIRED' ? (contractType === 'DIGITOVER' ? 2 : 7) : config.flashMode === 'AUTO' ? (contractType === 'DIGITOVER' ? 2 : 8) : config.flashBarrier } : {}),
            ...(strategyId === 'differs9' && contractType === 'DIGITDIFF' ? { digitBarrier: 9 } : {}),
            ...(strategyId === 'diffx' && contractType === 'DIGITDIFF' ? { digitBarrier: 3 } : {}),
            ...(strategyId === 'apex' && contractType === 'DIGITOVER' ? { digitBarrier: 3 } : {}),
            ...(strategyId === 'lite' && contractType === 'DIGITUNDER' ? { digitBarrier: 8 } : {}),
            ...(strategyId === 'in-out' && config.barriers ? { barriers: config.barriers } : {}),
        });
    }
    candidates.sort((a, b) => b.conservativeExpectedNet - a.conservativeExpectedNet || a.breakEvenProbability - b.breakEvenProbability);
    const candidate = candidates[0] ?? null;
    return {
        strategyId, proposalRequests, candidate, rejected,
        status: candidate ? 'READY_FOR_PROPOSAL' : proposals && Object.keys(proposals).length ? 'STAND_ASIDE' : 'PROPOSAL_REQUIRED',
        reason: candidate
            ? (strategyId === 'parity' ? (hybridDecision?.reason ?? 'Hybrid AI selected a parity contract after independent holdout analysis.') : strategyId === 'over2' ? (config.flashMode === 'AUTO' ? `Automatic Flash compared the four fixed one-tick quotes and selected ${candidate.contractType}.` : config.flashMode === 'PAIRED' ? `Paired Flash validated ${candidate.contractType} at its fixed one-tick barrier.` : `Manual Flash selected ${config.flashDirection} ${config.flashBarrier}; its fresh one-tick quote is validated.`) : strategyId === 'diffx' ? 'Diffx confirmed a repeated live digit and validated DIGITDIFF barrier 3.' : strategyId === 'apex' ? 'Apex confirmed live trigger digit 5 and validated DIGITOVER barrier 3.' : strategyId === 'lite' ? 'Lite confirmed live trigger digit 8 or 9 and validated DIGITUNDER barrier 8.' : strategyId === 'flash-combo' ? 'Best evidence-adjusted contract selected from Over 2, Under 8 and the completed-candle Rise/Fall direction.' : strategyId === 'rise-fall' && config.directionMode !== undefined && config.directionMode !== 'AUTO' ? 'Manual ' + config.directionMode + ' direction selected; a fresh Deriv proposal passed validation.' : 'Completed candle direction selected the contract; background MACD, RSI and Balance of Power remain informational.')
            : strategyId === 'parity' ? (hybridDecision?.reason ?? 'Hybrid AI is waiting for independent parity evidence.')
                : rejected.length ? (candleAnalysis?.reason || 'No contract passed all evidence and proposal checks; stand aside.') : 'Waiting for fresh strategy-specific proposals.',
    };
}
