import type { TickSample } from '../engine';

export type DigitComboStrategyId =
    | 'over2-under7'
    | 'over5-under5'
    | 'over3-under8'
    | 'even-under7'
    | 'odd-over1';

export type DigitComboContractType = 'DIGITOVER' | 'DIGITUNDER' | 'DIGITEVEN' | 'DIGITODD';
export type DigitComboLeg = {
    contractType: DigitComboContractType;
    barrier?: string;
    label: string;
};
export type DigitComboProposal = {
    id: string;
    contract_type: string;
    underlying_symbol: string;
    ask_price: number | string;
    payout: number | string;
    spot_time: number | string;
    valid_to: number | string;
    streamed: boolean;
    barrier?: string | number;
    duration?: number | string;
};
export type DigitComboCandidate = {
    strategyId: DigitComboStrategyId;
    leg: DigitComboLeg;
    proposalId: string;
    symbol: string;
    stake: number;
    payout: number;
    breakEvenProbability: number;
    holdoutWins: number;
    holdoutObservations: number;
    holdoutRate: number;
    wilsonLowerBound: number;
    conservativeExpectedNet: number;
};
export type DigitComboEvaluation = {
    strategyId: DigitComboStrategyId;
    requests: Record<string, unknown>[];
    candidate: DigitComboCandidate | null;
    rejected: Array<{ leg: string; reason: string }>;
    reason: string;
};

export const DIGIT_COMBO_LEGS: Readonly<Record<DigitComboStrategyId, readonly DigitComboLeg[]>> = {
    'over2-under7': [
        { contractType: 'DIGITOVER', barrier: '2', label: 'Over 2' },
        { contractType: 'DIGITUNDER', barrier: '7', label: 'Under 7' },
    ],
    'over5-under5': [
        { contractType: 'DIGITOVER', barrier: '5', label: 'Over 5' },
        { contractType: 'DIGITUNDER', barrier: '5', label: 'Under 5' },
    ],
    'over3-under8': [
        { contractType: 'DIGITOVER', barrier: '3', label: 'Over 3' },
        { contractType: 'DIGITUNDER', barrier: '8', label: 'Under 8' },
    ],
    'even-under7': [
        { contractType: 'DIGITEVEN', label: 'Even' },
        { contractType: 'DIGITUNDER', barrier: '7', label: 'Under 7' },
    ],
    'odd-over1': [
        { contractType: 'DIGITODD', label: 'Odd' },
        { contractType: 'DIGITOVER', barrier: '1', label: 'Over 1' },
    ],
};

function isWinningDigit(leg: DigitComboLeg, digit: number): boolean {
    if (!Number.isInteger(digit) || digit < 0 || digit > 9) return false;
    switch (leg.contractType) {
        case 'DIGITOVER': return digit > Number(leg.barrier);
        case 'DIGITUNDER': return digit < Number(leg.barrier);
        case 'DIGITEVEN': return digit % 2 === 0;
        case 'DIGITODD': return digit % 2 === 1;
    }
}

function wilsonLowerBound(wins: number, count: number): number {
    if (count <= 0) return 0;
    const z = 1.96, p = wins / count, z2 = z * z;
    return Math.max(0, (p + z2 / (2 * count) - z * Math.sqrt((p * (1 - p) + z2 / (4 * count)) / count)) /
        (1 + z2 / count));
}

export function buildDigitComboProposalRequests(
    strategyId: DigitComboStrategyId,
    input: { symbol: string; stake: number; currency: string; duration?: 1 | 2 },
): Record<string, unknown>[] {
    if (!Object.prototype.hasOwnProperty.call(DIGIT_COMBO_LEGS, strategyId)) throw new Error('Unknown digit-combination strategy.');
    if (!/^[A-Z0-9_]+$/.test(input.symbol)) throw new Error('A valid Deriv market symbol is required.');
    if (!Number.isFinite(input.stake) || input.stake <= 0) throw new Error('A positive fixed stake is required.');
    if (!/^[A-Z]{3}$/.test(input.currency)) throw new Error('A valid account currency is required.');
    if (input.duration !== undefined && input.duration !== 1 && input.duration !== 2) throw new Error('Contract duration must be one or two ticks.');
    return DIGIT_COMBO_LEGS[strategyId].map(leg => ({
        proposal: 1,
        amount: input.stake,
        basis: 'stake',
        contract_type: leg.contractType,
        currency: input.currency,
        duration: input.duration ?? 1,
        duration_unit: 't',
        underlying_symbol: input.symbol,
        ...(leg.barrier !== undefined ? { barrier: leg.barrier } : {}),
        subscribe: 1,
    }));
}

/**
 * By default, compares strategy legs using a chronological, untouched final
 * 20% holdout and the streamed proposal payout. The Hybrid Under 7 path may
 * instead supply its explicit live cursor-triggered leg; that path validates
 * the quote but does not claim a historical edge or predict the next digit.
 * This evaluator never sends a proposal or buys.
 */
export function evaluateDigitComboStrategy(
    strategyId: DigitComboStrategyId,
    samples: TickSample[],
    proposals: Partial<Record<DigitComboContractType, DigitComboProposal>>,
    input: { symbol: string; stake: number; currency: string; duration?: 1 | 2; nowEpoch?: number; triggeredContractType?: DigitComboContractType },
): DigitComboEvaluation {
    const requests = buildDigitComboProposalRequests(strategyId, input);
    const rejected: DigitComboEvaluation['rejected'] = [];
    const candidates: DigitComboCandidate[] = [];
    const cursorTriggered = input.triggeredContractType !== undefined;
    const clean = samples.filter(item => Number.isInteger(item.digit) && item.digit >= 0 && item.digit <= 9)
        .sort((a, b) => a.epoch - b.epoch);
    // Every automated entry, including Hybrid's digit-9 setup, must clear the
    // same bounded chronological evidence gate. A trigger arms evaluation; it
    // never bypasses proof of a payout-adjusted edge.
    if (clean.length < 100) return { strategyId, requests, candidate: null, rejected: [{ leg: 'all', reason: 'At least 100 valid chronological ticks are required.' }], reason: 'Insufficient bounded history; stand aside.' };
    if (cursorTriggered && (strategyId !== 'over2-under7' || input.triggeredContractType !== 'DIGITUNDER')) {
        return { strategyId, requests, candidate: null, rejected: [{ leg: 'trigger', reason: 'Only Hybrid Under 7 may use the digit-9 arming signal.' }], reason: 'Cursor trigger is not enabled for this strategy.' };
    }
    if (cursorTriggered && !DIGIT_COMBO_LEGS[strategyId].some(leg => leg.contractType === input.triggeredContractType)) {
        return { strategyId, requests, candidate: null, rejected: [{ leg: 'trigger', reason: 'Cursor trigger does not map to an allowed contract leg.' }], reason: 'Invalid cursor-triggered contract; stand aside.' };
    }
    const now = input.nowEpoch ?? Math.floor(Date.now() / 1000);
    if (cursorTriggered) {
        const latest = clean[clean.length - 1];
        const age = latest ? now - latest.epoch : Infinity;
        if (!latest || latest.digit !== 9 || !Number.isFinite(age) || age < -2 || age > 2) {
            return { strategyId, requests, candidate: null, rejected: [{ leg: 'trigger', reason: 'A fresh live digit 9 is required to arm Hybrid Under 7; it is not a buy signal.' }], reason: 'No current digit-9 setup; stand aside.' };
        }
    }
    const split = Math.floor(clean.length * 0.8);
    const holdout = clean.slice(split);
    for (const leg of DIGIT_COMBO_LEGS[strategyId].filter(item => !cursorTriggered || item.contractType === input.triggeredContractType)) {
        const proposal = proposals[leg.contractType];
        if (!proposal) { rejected.push({ leg: leg.label, reason: 'Waiting for its fresh Deriv proposal.' }); continue; }
        const cost = Number(proposal.ask_price), payout = Number(proposal.payout);
        const spotTime = Number(proposal.spot_time), validTo = Number(proposal.valid_to);
        if (!proposal.id || proposal.streamed !== true || proposal.contract_type !== leg.contractType ||
            proposal.underlying_symbol !== input.symbol || Number(proposal.duration ?? 1) !== (input.duration ?? 1) || !Number.isFinite(cost) ||
            Math.abs(cost - input.stake) > 0.000001 || !Number.isFinite(payout) || payout <= cost ||
            !Number.isFinite(spotTime) || spotTime > now + 2 || now - spotTime > 5 ||
            !Number.isFinite(validTo) || validTo <= now) {
            rejected.push({ leg: leg.label, reason: 'Proposal is stale, unstreamed, or does not match the exact contract, market and fixed stake.' });
            continue;
        }
        if (leg.barrier !== undefined && Number(proposal.barrier) !== Number(leg.barrier)) {
            rejected.push({ leg: leg.label, reason: 'Proposal barrier does not match this strategy leg.' });
            continue;
        }
        if (leg.barrier === undefined && proposal.barrier !== undefined) {
            rejected.push({ leg: leg.label, reason: 'Unexpected barrier on a parity contract.' });
            continue;
        }
        // Hybrid's edge is measured only on historical transitions where a
        // digit 9 was followed by the one-tick expiry digit. This prevents the
        // trigger itself from being mistaken for a prediction.
        const evidence = cursorTriggered
            ? holdout.slice(0, -1).flatMap((sample, index) =>
                sample.digit === 9 ? [{ digit: holdout[index + 1].digit }] : [])
            : holdout;
        const wins = evidence.filter(sample => isWinningDigit(leg, sample.digit)).length;
        const count = evidence.length;
        const lower = wilsonLowerBound(wins, count);
        const breakEven = cost / payout;
        const expectedNet = lower * payout - cost;
        const minimumEvidence = cursorTriggered ? 20 : 20;
        if (count < minimumEvidence || lower <= breakEven || expectedNet <= 0) {
            rejected.push({ leg: leg.label, reason: cursorTriggered
                ? 'Digit-9-conditioned holdout has fewer than 20 outcomes or fails the conservative payout break-even edge. Stand aside.'
                : 'Untouched holdout does not clear proposal break-even with a conservative confidence bound.' });
            continue;
        }
        candidates.push({
            strategyId, leg, proposalId: proposal.id, symbol: input.symbol, stake: cost, payout,
            breakEvenProbability: breakEven, holdoutWins: wins, holdoutObservations: count,
            holdoutRate: count ? wins / count : 0, wilsonLowerBound: lower, conservativeExpectedNet: expectedNet,
        });
    }
    candidates.sort((a, b) => b.conservativeExpectedNet - a.conservativeExpectedNet);
    const candidate = candidates[0] ?? null;
    return {
        strategyId, requests, candidate, rejected,
        reason: candidate
            ? cursorTriggered
                ? 'Digit 9 armed the setup; its conditional holdout, conservative payout edge and fresh streamed Deriv proposal all passed. This is not a guarantee of the next result.'
                : 'One strategy leg cleared the historical holdout and fresh proposal checks. Account risk controls and contract-availability checks are still mandatory.'
            : 'Neither leg passed all independent evidence and proposal checks; stand aside.',
    };
}
