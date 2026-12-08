import type { TickSample } from '../engine';
import { isAllowedDigit } from './allowed-digit-policy';
import { runDigitSelectionEngine, type DigitSelectionSnapshot } from './digit-selection-engine';
import { evaluateDigitMatchCandidates, type DigitMatchEngineInput, type DigitMatchEvaluation } from './digit-match-engine';\nimport { authorizeFlashBotMatchEntry, type FlashBotSessionState } from './session-controller';

export type IntelligentDigitSelectionSnapshot = {
    status: 'SEARCHING' | 'SIGNAL_READY' | 'REJECTED';
    selectedDigit: number | null;
    selection: DigitSelectionSnapshot;
    evaluation: DigitMatchEvaluation | null;
    reason: string;
};

/**
 * Intelligent Digit Selection Engine. Combines the hidden descriptive ranking
 * with the stricter Digit Match proposal/holdout/risk evaluator. It returns a
 * target only if the evaluator independently approves an allowed digit.
 */
export function runIntelligentDigitSelectionEngine(
    input: DigitMatchEngineInput,
): IntelligentDigitSelectionSnapshot {
    const selection = runDigitSelectionEngine(input.samples);
    const evaluation = evaluateDigitMatchCandidates(input);
    const digit = evaluation.candidate?.digit ?? null;
    if (digit !== null && !isAllowedDigit(digit)) {
        return {
            status: 'REJECTED', selectedDigit: null, selection, evaluation,
            reason: 'Safety gate rejected a prohibited digit. No proposal or purchase may proceed.',
        };
    }
    if (!digit) {
        return {
            status: 'SEARCHING', selectedDigit: null, selection, evaluation,
            reason: evaluation.reason || 'Searching for an eligible allowed-digit signal.',
        };
    }
    return {
        status: 'SIGNAL_READY', selectedDigit: digit, selection,
        evaluation, reason: 'Allowed Digit Match candidate passed current proposal, evidence and risk checks. Revalidate immediately before purchase.',
    };
}

/** Cheap last-line guard for proposal and buy handlers. */
export function authorizeFlashBotDigitPurchase(digit: unknown): { allowed: boolean; reason: string } {
    return isAllowedDigit(digit)
        ? { allowed: true, reason: 'Target digit is within the SEVEN 7 FLASH BOT whitelist.' }
        : { allowed: false, reason: 'Purchase blocked: only digits 2 through 9 are permitted.' };
}


/**
 * System-level entry decision: both background selectors must approve the
 * candidate, then the session gate enforces Digit Match, 2–9, fresh signal,
 * post-settlement tick, one-open-contract and the configured 1–5 cap.
 */
export function runFlashBotIntelligentExecutionEngine(
    input: DigitMatchEngineInput,
    session: FlashBotSessionState,
    signal: { signalId: string; tickEpoch: number; hasOpenContract: boolean },
): IntelligentDigitSelectionSnapshot & { executionAuthorized: boolean } {
    const snapshot = runIntelligentDigitSelectionEngine(input);
    if (snapshot.status !== 'SIGNAL_READY' || snapshot.selectedDigit === null) {
        return { ...snapshot, executionAuthorized: false };
    }
    const gate = authorizeFlashBotMatchEntry(session, {
        contractType: 'DIGITMATCH',
        digit: snapshot.selectedDigit,
        signalId: signal.signalId,
        tickEpoch: signal.tickEpoch,
        hasOpenContract: signal.hasOpenContract,
    });
    return {
        ...snapshot,
        status: gate.allowed ? 'SIGNAL_READY' : 'SEARCHING',
        selectedDigit: gate.allowed ? snapshot.selectedDigit : null,
        executionAuthorized: gate.allowed,
        reason: gate.allowed ? snapshot.reason : gate.reason,
    };
}
