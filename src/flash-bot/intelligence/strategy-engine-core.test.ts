import { AsianEngine } from './asian-engine';
import { InOutEngine } from './in-out-engine';
import { ParityEngine } from './parity-engine';
import { RiseFallEngine } from './rise-fall-engine';
import { buildStrategyBuyRequest, buildStrategyProposalRequests, evaluateStrategyEngine, validateStrategyQuote } from './strategy-engine-core';
import { isFlashOver2TriggerDigit } from '../engine';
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

    it('uses only live cursor digits 0 and 1 as Flash Over 2 entry confirmation', () => {
        expect([0, 1].map(isFlashOver2TriggerDigit)).toEqual([true, true]);
        expect([2, 3, 9, -1, 1.5].map(isFlashOver2TriggerDigit)).toEqual([false, false, false, false, false]);
    });

    it('builds one-tick Digit Matches proposals for any manually selected digit', () => {
        const config = { symbol: 'R_100', stake: 0.35, currency: 'USD', nowEpoch: now, digitMatchTarget: 7 };
        const requests = buildStrategyProposalRequests('over2', config);
        expect(requests).toHaveLength(1);
        expect(requests[0]).toMatchObject({
            contract_type: 'DIGITMATCH', barrier: '7', duration: 1, duration_unit: 't',
        });
        expect('barrier2' in requests[0]).toBe(false);
        expect(validateStrategyQuote('over2', 'DIGITMATCH', quote('DIGITMATCH', {
            underlying_symbol: 'R_100', barrier: '7',
        }), config).valid).toBe(true);
        expect(validateStrategyQuote('over2', 'DIGITMATCH', quote('DIGITMATCH', {
            underlying_symbol: 'R_100', barrier: '3',
        }), config).valid).toBe(false);
        expect(() => buildStrategyProposalRequests('over2', {
            symbol: 'R_100', stake: 0.35, currency: 'USD', durationTicks: 2, digitMatchTarget: 7,
        })).toThrow(/exactly one tick/);
    });

    it('validates exact digit barriers and selects the strongest evidence-qualified Flash contract', () => {
        const config = { symbol: '1HZ10V', stake: 0.35, currency: 'USD', nowEpoch: now };
        expect(validateStrategyQuote('flash-combo', 'DIGITOVER', quote('DIGITOVER', { underlying_symbol: '1HZ10V', barrier: '2' }), config).valid).toBe(true);
        expect(validateStrategyQuote('flash-combo', 'DIGITUNDER', quote('DIGITUNDER', { underlying_symbol: '1HZ10V', barrier: '8' }), config).valid).toBe(true);
        expect(validateStrategyQuote('flash-combo', 'DIGITUNDER', quote('DIGITUNDER', { underlying_symbol: '1HZ10V', barrier: '7' }), config).valid).toBe(false);
        const samples = Array.from({ length: 220 }, (_, index) => ({ quote: 100 + index * 0.01, epoch: index + 1, digit: 3 + (index % 7) }));
        const result = evaluateStrategyEngine('flash-combo', samples, {
            DIGITOVER: quote('DIGITOVER', { underlying_symbol: '1HZ10V', barrier: '2' }),
            DIGITUNDER: quote('DIGITUNDER', { underlying_symbol: '1HZ10V', barrier: '8' }),
            CALL: quote('CALL', { underlying_symbol: '1HZ10V' }), PUT: quote('PUT', { underlying_symbol: '1HZ10V' }),
        }, config);
        expect(result.candidate?.contractType).toBe('DIGITOVER');
        expect(result.candidate?.symbol).toBe('1HZ10V');
        expect(result.candidate?.durationTicks).toBe(1);
    });

    it('builds the complete ten-digit Flash proposal pool without a hard-coded target digit', () => {
        const requests = Array.from({ length: 10 }, (_, digit) => buildStrategyProposalRequests('over2', {
            symbol: 'R_10', stake: 0.35, currency: 'USD', digitMatchTarget: digit,
        })[0]);
        expect(requests).toHaveLength(10);
        expect(requests.map(item => item.contract_type)).toEqual(Array(10).fill('DIGITMATCH'));
        expect(requests.map(item => Number(item.barrier)).sort((a, b) => a - b)).toEqual([0,1,2,3,4,5,6,7,8,9]);
        expect(requests.every(item => item.duration === 1 && item.duration_unit === 't')).toBe(true);
    });

    it('evaluates a selected Digit Matches target against its exact streamed proposal', () => {
        const samples = Array.from({ length: 120 }, (_, index) => ({
            quote: 100 + index * 0.01, epoch: now - 119 + index, digit: index % 10,
        }));
        const config = { symbol: 'R_100', stake: 0.35, currency: 'USD', nowEpoch: now, digitMatchTarget: 7 };
        const proposals = { DIGITMATCH: quote('DIGITMATCH', { underlying_symbol: 'R_100', barrier: '7' }) };
        const evaluation = evaluateStrategyEngine('over2', samples, proposals, {
            ...config, diagnosticEvidenceOnly: true,
        });
        expect(evaluation.candidate).toMatchObject({
            strategyId: 'over2', contractType: 'DIGITMATCH', digitMatchTarget: 7, durationTicks: 1, symbol: 'R_100',
        });
    });

    it('builds independent parity proposals for Even and Odd', () => {
        const requests = buildStrategyProposalRequests('parity', { symbol: 'R_100', stake: 0.35, currency: 'USD' });
        expect(requests.map(item => item.contract_type)).toEqual(['DIGITEVEN', 'DIGITODD']);
        expect(requests.every(item => item.duration === 1 && item.duration_unit === 't')).toBe(true);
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
            CALL: quote('CALL'),
            PUT: quote('PUT'),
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
