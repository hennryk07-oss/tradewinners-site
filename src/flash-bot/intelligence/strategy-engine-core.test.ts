import { AsianEngine } from './asian-engine';
import { InOutEngine } from './in-out-engine';
import { ParityEngine } from './parity-engine';
import { RiseFallEngine } from './rise-fall-engine';
import { buildStrategyBuyRequest, buildStrategyProposalRequests, evaluateStrategyEngine, selectFlashLivePrediction, validateStrategyQuote } from './strategy-engine-core';
import type { StrategyQuote } from './strategy-engine-core';

const now = 1_800_000_000;
const quote = (contract_type: string, extra: Partial<StrategyQuote> = {}): StrategyQuote => ({
    id: 'streamed-proposal', streamed: true, ask_price: 0.35, payout: 0.7,
    spot_time: now, valid_to: now + 30, contract_type, underlying_symbol: 'R_100', ...extra,
});

describe('SEVEN 7 independent strategy engines', () => {
    it('rejects other markets and durations for the Flash AI engine', () => {
        expect(() => buildStrategyProposalRequests('flash-combo', { symbol: 'R_10', stake: 0.35, currency: 'USD' })).toThrow(/1HZ10V/);
        expect(() => buildStrategyProposalRequests('flash-combo', { symbol: '1HZ10V', stake: 0.35, currency: 'USD', durationTicks: 2 })).toThrow(/one-tick/);
    });

    it('builds the Flash AI proposal pool with fixed digit barriers', () => {
        const requests = buildStrategyProposalRequests('flash-combo', { symbol: '1HZ10V', stake: 0.35, currency: 'USD' });
        expect(requests.map(item => item.contract_type)).toEqual(['DIGITOVER', 'DIGITUNDER', 'CALL', 'PUT']);
        expect(requests.find(item => item.contract_type === 'DIGITOVER')?.barrier).toBe('2');
        expect(requests.find(item => item.contract_type === 'DIGITUNDER')?.barrier).toBe('8');
        expect(requests.filter(item => item.contract_type === 'CALL' || item.contract_type === 'PUT').every(item => !('barrier' in item))).toBe(true);
        expect(requests.every(item => item.duration === 1 && item.duration_unit === 't')).toBe(true);
    });

    it('builds valid one-tick Over and Under proposals with manually selected barriers', () => {
        const overConfig = { symbol: 'R_100', stake: 0.35, currency: 'USD', nowEpoch: now, flashDirection: 'OVER' as const, flashBarrier: 0 };
        const underConfig = { ...overConfig, flashDirection: 'UNDER' as const, flashBarrier: 9 };
        expect(buildStrategyProposalRequests('over2', overConfig)[0]).toMatchObject({ contract_type: 'DIGITOVER', barrier: '0', duration: 1, duration_unit: 't' });
        expect(buildStrategyProposalRequests('over2', underConfig)[0]).toMatchObject({ contract_type: 'DIGITUNDER', barrier: '9', duration: 1, duration_unit: 't' });
        expect(validateStrategyQuote('over2', 'DIGITOVER', quote('DIGITOVER', { underlying_symbol: 'R_100', barrier: '0' }), overConfig).valid).toBe(true);
        expect(validateStrategyQuote('over2', 'DIGITUNDER', quote('DIGITUNDER', { underlying_symbol: 'R_100', barrier: '9' }), underConfig).valid).toBe(true);
        expect(() => buildStrategyProposalRequests('over2', { ...overConfig, flashBarrier: 9 })).toThrow(/Over barrier from 0–8/);
        expect(() => buildStrategyProposalRequests('over2', { ...underConfig, flashBarrier: 0 })).toThrow(/Over barrier from 0–8/);
    });

    it('selects an automatic Over/Under barrier from the latest live digits', () => {
        const samples = Array.from({ length: 30 }, (_, index) => ({ quote: 100 + index * 0.01, epoch: index + 1, digit: index % 4 }));
        expect(selectFlashLivePrediction(samples)).toEqual({ direction: 'UNDER', barrier: 1 });
        const highSamples = Array.from({ length: 30 }, (_, index) => ({ quote: 100 + index * 0.01, epoch: index + 1, digit: 6 + (index % 4) }));
        expect(selectFlashLivePrediction(highSamples)).toEqual({ direction: 'UNDER', barrier: 7 });
        expect(selectFlashLivePrediction([])).toBeNull();
    });

    it('evaluates the exact selected Over/Under contract and barrier', () => {
        const samples = Array.from({ length: 120 }, (_, index) => ({ quote: 100 + index * 0.01, epoch: now - 119 + index, digit: index % 10 }));
        const config = { symbol: 'R_100', stake: 0.35, currency: 'USD', nowEpoch: now, flashDirection: 'OVER' as const, flashBarrier: 3, diagnosticEvidenceOnly: true };
        const result = evaluateStrategyEngine('over2', samples, { DIGITOVER: quote('DIGITOVER', { underlying_symbol: 'R_100', barrier: '3' }) }, config);
        expect(result.candidate).toMatchObject({ strategyId: 'over2', contractType: 'DIGITOVER', digitBarrier: 3, durationTicks: 1, symbol: 'R_100' });
    });

    it('builds independent parity proposals for Even and Odd', () => {
        const requests = buildStrategyProposalRequests('parity', { symbol: 'R_100', stake: 0.35, currency: 'USD' });
        expect(requests.map(item => item.contract_type)).toEqual(['DIGITEVEN', 'DIGITODD']);
        expect(requests.every(item => item.duration === 1 && item.duration_unit === 't')).toBe(true);
    });

    it('routes Hybrid parity decisions through the dedicated engine and buys only its selected side', () => {
        const samples = Array.from({ length: 120 }, (_, index) => ({
            quote: 100 + index * 0.01, epoch: now - 119 + index, digit: 2,
        }));
        const result = evaluateStrategyEngine('parity', samples, {
            DIGITEVEN: quote('DIGITEVEN'),
            DIGITODD: quote('DIGITODD'),
        }, { symbol: 'R_100', stake: 0.35, currency: 'USD', nowEpoch: now });

        expect(result.candidate?.contractType).toBe('DIGITEVEN');
        expect(result.candidate?.durationTicks).toBe(1);
        expect(result.reason).toMatch(/Hybrid AI selected DIGITEVEN/i);
        expect(result.rejected.some(item => item.contractType === 'DIGITODD')).toBe(false);
    });

    it('locks Diamond to a live-entry Differs 9 contract with barrier 9', () => {
        const config = { symbol: 'R_100', stake: 0.35, currency: 'USD', nowEpoch: now, diagnosticEvidenceOnly: true };
        const requests = buildStrategyProposalRequests('differs9', config);
        expect(requests).toEqual([expect.objectContaining({
            contract_type: 'DIGITDIFF', barrier: '9', duration: 1, duration_unit: 't',
        })]);
        expect(validateStrategyQuote('differs9', 'DIGITDIFF', quote('DIGITDIFF', {
            underlying_symbol: 'R_100', barrier: '9',
        }), config).valid).toBe(true);
        expect(validateStrategyQuote('differs9', 'DIGITDIFF', quote('DIGITDIFF', {
            underlying_symbol: 'R_100', barrier: '8',
        }), config).valid).toBe(false);
        const samples = Array.from({ length: 120 }, (_, index) => ({
            quote: 100 + index * 0.01, epoch: now - 119 + index, digit: index % 10,
        }));
        const result = evaluateStrategyEngine('differs9', samples, {
            DIGITDIFF: quote('DIGITDIFF', { underlying_symbol: 'R_100', barrier: '9' }),
        }, config);
        expect(result.candidate).toMatchObject({
            strategyId: 'differs9', contractType: 'DIGITDIFF', digitBarrier: 9, durationTicks: 1,
        });
    });

    it('builds Rise/Fall CALL and PUT proposals without digit barriers', () => {
        const requests = buildStrategyProposalRequests('rise-fall', { symbol: 'R_100', stake: 0.35, currency: 'USD' });
        expect(requests.map(item => item.contract_type)).toEqual(['CALL', 'PUT']);
        expect(requests.every(item => !('barrier' in item) && !('barrier2' in item))).toBe(true);
    });

    it('executes the direction from one completed five-tick candle without indicator or OOS gates', () => {
        const samples = Array.from({ length: 5 }, (_, index) => ({
            quote: 100 + index * 0.01,
            epoch: index + 1,
            digit: 5,
        }));
        const result = evaluateStrategyEngine('rise-fall', samples, {
            CALL: quote('CALL', { duration: 5, duration_unit: 't' }),
            PUT: quote('PUT', { duration: 5, duration_unit: 't' }),
        }, { symbol: 'R_100', stake: 0.35, currency: 'USD', nowEpoch: now });
        expect(result.candidate?.contractType).toBe('CALL');
        expect(result.candidate?.proposalId).toBe('streamed-proposal');
        expect(result.reason).toMatch(/background MACD, RSI and Balance of Power remain informational/i);
    });

    it('locks Asian contracts to five ticks', () => {
        const engine = new AsianEngine();
        const result = engine.evaluate([], {}, { symbol: 'R_100', stake: 0.35, currency: 'USD' });
        expect(result.proposalRequests.map(item => item.contract_type)).toEqual(['ASIANU', 'ASIAND']);
        expect(result.proposalRequests.every(item => item.duration === 5)).toBe(true);
        expect(() => buildStrategyProposalRequests('asian', { symbol: 'R_100', stake: 0.35, currency: 'USD', durationTicks: 3 })).toThrow(/exactly five ticks/);
    });

    it('builds Quantum AI Rise/Fall proposals using the configured 1–10 tick duration', () => {
        const defaults = buildStrategyProposalRequests('rise-fall', { symbol: 'R_100', stake: 0.35, currency: 'USD' });
        expect(defaults.map(item => item.contract_type)).toEqual(['CALL', 'PUT']);
        expect(defaults.every(item => item.duration === 5 && item.duration_unit === 't')).toBe(true);
        const custom = buildStrategyProposalRequests('rise-fall', { symbol: 'R_100', stake: 0.35, currency: 'USD', durationTicks: 3 });
        expect(custom.every(item => item.duration === 3 && item.duration_unit === 't')).toBe(true);
    });

    it('allows a user-selected Quantum AI CALL or PUT mode while keeping candle warm-up and quote checks', () => {
        const samples = Array.from({ length: 10 }, (_, index) => ({ quote: 100 + index, epoch: now - 9 + index, digit: index % 10 }));
        const config = { symbol: 'R_100', stake: 0.35, currency: 'USD', nowEpoch: now, durationTicks: 5, directionMode: 'PUT' as const, allowedContracts: ['PUT'] as const };
        const result = evaluateStrategyEngine('rise-fall', samples, { PUT: quote('PUT', { duration: 5, duration_unit: 't' }) }, config);
        expect(result.candidate?.contractType).toBe('PUT');
    });

    it('rejects Quantum AI proposals whose echoed duration differs from the selected ticks', () => {
        const config = { symbol: 'R_100', stake: 0.35, currency: 'USD', nowEpoch: now, durationTicks: 5 };
        expect(validateStrategyQuote('rise-fall', 'CALL', quote('CALL', { duration: 5, duration_unit: 't' }), config).valid).toBe(true);
        expect(validateStrategyQuote('rise-fall', 'CALL', quote('CALL', { duration: 1, duration_unit: 't' }), config).reason).toMatch(/duration/);
    });

    it('requires explicit ascending barriers for In/Out and builds both contracts', () => {
        expect(() => buildStrategyProposalRequests('in-out', { symbol: 'R_100', stake: 0.35, currency: 'USD' })).toThrow(/explicit ascending/);
        const requests = buildStrategyProposalRequests('in-out', {
            symbol: 'R_100', stake: 0.35, currency: 'USD', barriers: { lowerBarrier: -0.5, upperBarrier: 0.5 },
        });
        expect(requests.map(item => item.contract_type)).toEqual(['EXPIRYRANGE', 'EXPIRYMISS']);
        expect(requests.every(item => item.barrier === '-0.5' && item.barrier2 === '0.5')).toBe(true);
    });

    it('rejects stale, mismatched, non-streamed, or changed-stake proposals', () => {
        const config = { symbol: 'R_100', stake: 0.35, currency: 'USD', nowEpoch: now };
        expect(validateStrategyQuote('parity', 'DIGITEVEN', quote('DIGITEVEN'), config).valid).toBe(true);
        expect(validateStrategyQuote('parity', 'DIGITEVEN', quote('DIGITODD'), config).valid).toBe(false);
        expect(validateStrategyQuote('parity', 'DIGITEVEN', quote('DIGITEVEN', { streamed: false }), config).valid).toBe(false);
        expect(validateStrategyQuote('parity', 'DIGITEVEN', quote('DIGITEVEN', { ask_price: 0.5 }), config).valid).toBe(false);
        expect(validateStrategyQuote('parity', 'DIGITEVEN', quote('DIGITEVEN', { spot_time: now - 8 }), config).valid).toBe(false);
    });

    it('accepts a fresh streamed proposal when Deriv omits optional valid_to', () => {
        const config = { symbol: 'R_100', stake: 0.35, currency: 'USD', nowEpoch: now };
        const { valid_to: _validTo, ...quoteWithoutExpiry } = quote('DIGITEVEN');
        expect(validateStrategyQuote('parity', 'DIGITEVEN', quoteWithoutExpiry, config).valid).toBe(true);
    });

    it('rejects an explicitly expired or malformed valid_to timestamp', () => {
        const config = { symbol: 'R_100', stake: 0.35, currency: 'USD', nowEpoch: now };
        expect(validateStrategyQuote('parity', 'DIGITEVEN', quote('DIGITEVEN', { valid_to: now }), config).reason).toMatch(/expired/);
        expect(validateStrategyQuote('parity', 'DIGITEVEN', quote('DIGITEVEN', { valid_to: 'invalid' }), config).reason).toMatch(/invalid valid-to/);
    });

    it('validates range barriers against the exact configured offsets', () => {
        const config = { symbol: 'R_100', stake: 0.35, currency: 'USD', nowEpoch: now, barriers: { lowerBarrier: -0.5, upperBarrier: 0.5 } };
        expect(validateStrategyQuote('in-out', 'EXPIRYRANGE', quote('EXPIRYRANGE', { barrier: '-0.5', barrier2: '0.5' }), config).valid).toBe(true);
        expect(validateStrategyQuote('in-out', 'EXPIRYRANGE', quote('EXPIRYRANGE', { barrier: '-1', barrier2: '1' }), config).valid).toBe(false);
    });

    it('creates a buy request only from the exact validated streamed proposal candidate', () => {
        const candidate = {
            strategyId: 'parity' as const, contractType: 'DIGITEVEN' as const, symbol: 'R_100', stake: 0.35,
            durationTicks: 1, proposalId: 'streamed-proposal', askPrice: 0.35, payout: 0.7,
            breakEvenProbability: 0.5, conservativeExpectedNet: 0.01,
            evidence: {} as any,
        };
        expect(buildStrategyBuyRequest(candidate, 99)).toEqual({ buy: 'streamed-proposal', price: 0.35, req_id: 99 });
        expect(() => buildStrategyBuyRequest({ ...candidate, proposalId: '' }, 99)).toThrow(/proposal ID/);
    });

    it('keeps each engine bound to its own contract family', () => {
        expect(new ParityEngine().strategyId).toBe('parity');
        expect(new RiseFallEngine().strategyId).toBe('rise-fall');
        expect(new AsianEngine().strategyId).toBe('asian');
        expect(new InOutEngine().strategyId).toBe('in-out');
        expect(() => new InOutEngine().evaluate([], {}, { symbol: 'R_100', stake: 0.35, currency: 'USD' })).toThrow(/explicit ascending/);
    });
});
