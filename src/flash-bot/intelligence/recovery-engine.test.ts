import { analyzeParity, selectParityRecoveryQuote } from './recovery-engine';
const samples = (digits: number[]) => digits.map((digit, index) => ({ digit, epoch: index + 1, quote: 100 + index / 100 }));
describe('guarded parity recovery analysis', () => {
  test('calculates even and odd distribution', () => {
    const result = analyzeParity(samples([2, 4, 6, 8, 1, 3, 5, 7]));
    expect(result.observations).toBe(8); expect(result.evenCount).toBe(4); expect(result.oddCount).toBe(4);
    expect(result.evenProbability).toBe(0.5); expect(result.oddProbability).toBe(0.5);
  });
  test('refuses recovery when parity sample is too small', () => {
    const evidence = analyzeParity(samples(Array.from({ length: 40 }, (_, i) => i % 10)));
    const quote = { id: 'even', ask_price: 0.35, payout: 1.9, contract_type: 'DIGITEVEN', underlying_symbol: 'R_10', valid_to: 9999999999, spot_time: Math.floor(Date.now() / 1000) };
    expect(selectParityRecoveryQuote({ DIGITEVEN: quote }, evidence, { symbol: 'R_10', stake: 0.35, balance: 2 })).toBeNull();
  });
  test('rejects wrong contract, changed stake and wrong symbol', () => {
    const evidence = analyzeParity(samples(Array.from({ length: 300 }, (_, i) => i % 10)));
    const base = { id: 'even', ask_price: 0.35, payout: 1.9, contract_type: 'DIGITEVEN', underlying_symbol: 'R_10', valid_to: 9999999999, spot_time: Math.floor(Date.now() / 1000) };
    expect(selectParityRecoveryQuote({ DIGITEVEN: { ...base, contract_type: 'DIGITOVER' } }, evidence, { symbol: 'R_10', stake: 0.35, balance: 2 })).toBeNull();
    expect(selectParityRecoveryQuote({ DIGITEVEN: { ...base, ask_price: 0.4 } }, evidence, { symbol: 'R_10', stake: 0.35, balance: 2 })).toBeNull();
    expect(selectParityRecoveryQuote({ DIGITEVEN: { ...base, underlying_symbol: 'R_25' } }, evidence, { symbol: 'R_10', stake: 0.35, balance: 2 })).toBeNull();
  });
  test('requires positive conservative expected net', () => {
    const evidence = analyzeParity(samples(Array.from({ length: 300 }, (_, i) => i % 10)));
    const base = { id: 'even', ask_price: 0.35, payout: 0.4, contract_type: 'DIGITEVEN', underlying_symbol: 'R_10', valid_to: 9999999999, spot_time: Math.floor(Date.now() / 1000) };
    expect(selectParityRecoveryQuote({ DIGITEVEN: base }, evidence, { symbol: 'R_10', stake: 0.35, balance: 2 })).toBeNull();
  });
});
