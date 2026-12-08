import { analyzeOddContractTarget } from './classic-bot-signal-engine';

describe('Classic Bot background Sniper Target Analysis for Digit Odd', () => {
  it('selects DIGITODD only when all rolling windows support an above-baseline odd rate', () => {
    const history = Array.from({ length: 200 }, (_, index) => index % 10 < 6 ? 1 : 2);
    const signal = analyzeOddContractTarget(history);
    expect(signal).not.toBeNull();
    expect(signal?.contractType).toBe('DIGITODD');
    expect(signal?.target).toBe('ODD');
    expect(signal?.windowsSupported).toBe(3);
    expect(signal?.lowerBound).toBeGreaterThan(0.5);
  });

  it('stands aside when there is insufficient history', () => {
    expect(analyzeOddContractTarget([1, 3, 5, 7, 9])).toBeNull();
  });

  it('stands aside when odd outcomes do not beat the even baseline', () => {
    expect(analyzeOddContractTarget(Array.from({ length: 200 }, (_, index) => index % 10))).toBeNull();
  });

  it('never returns a Digit Match contract or an even target', () => {
    const history = [...Array.from({ length: 200 }, () => 3), 10, -1, 2.5];
    const signal = analyzeOddContractTarget(history);
    expect(signal === null || (signal.contractType === 'DIGITODD' && signal.target === 'ODD')).toBe(true);
  });
});
