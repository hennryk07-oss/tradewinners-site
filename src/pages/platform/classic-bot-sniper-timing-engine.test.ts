import { ClassicBotSniperTimingEngine } from './classic-bot-sniper-timing-engine';
describe('Classic Bot sniper timing',()=>{
 it('freezes a rotating Over 2 entry and rejects changed or stale ticks',()=>{
  const engine=new ClassicBotSniperTimingEngine();
  const signal={symbol:'1HZ10V',target:2,digit:1,epoch:1_800_000_000,createdAt:10_000,contractType:'DIGITOVER' as const};
  expect(engine.arm(signal)).toBe(true);
  const base={symbol:'1HZ10V',target:2,digit:1,epoch:signal.epoch,latestDigit:1,latestEpoch:signal.epoch,requestedAt:10_050,contractType:'DIGITOVER' as const};
  expect(engine.validateProposal({...base,nowMs:10_180}).accepted).toBe(true);
  expect(engine.validateProposal({...base,latestEpoch:signal.epoch+1,nowMs:10_180}).accepted).toBe(false);
  expect(engine.validateProposal({...base,nowMs:11_900}).accepted).toBe(false);
 });
 it('requires the same market, barrier, epoch and contract at purchase',()=>{
  const engine=new ClassicBotSniperTimingEngine();
  engine.arm({symbol:'1HZ10V',target:2,digit:4,epoch:1_800_000_001,createdAt:10_000,contractType:'DIGITOVER'});
  const valid={symbol:'1HZ10V',target:2,digit:4,epoch:1_800_000_001,contractType:'DIGITOVER',barrier:2};
  expect(engine.validatePurchase(valid)).toBe(true);
  expect(engine.validatePurchase({...valid,target:8})).toBe(false);
  expect(engine.validatePurchase({...valid,contractType:'DIGITUNDER'})).toBe(false);
  expect(engine.validatePurchase({...valid,barrier:5})).toBe(false);
 });
 it('accepts Under 8 recovery and rejects wrong barrier',()=>{
  const engine=new ClassicBotSniperTimingEngine();
  engine.arm({symbol:'R_100',target:8,digit:7,epoch:1_800_000_002,createdAt:10_000,contractType:'DIGITUNDER'});
  expect(engine.validatePurchase({symbol:'R_100',target:8,digit:7,epoch:1_800_000_002,contractType:'DIGITUNDER',barrier:8})).toBe(true);
  expect(engine.validatePurchase({symbol:'R_100',target:8,digit:7,epoch:1_800_000_002,contractType:'DIGITUNDER',barrier:5})).toBe(false);
 });
});
