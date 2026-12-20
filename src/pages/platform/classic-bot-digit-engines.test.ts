import { ClassicBotDigitEngines, DigitFrequencyAnalyzer, Over2ProbabilityEngine, PayoutOptimizationEngine, RiskProtectionEngine, SniperBarrierEngine, TimingEngine } from './classic-bot-digit-engines';
const history=(count=40)=>Array.from({length:count},(_,index)=>({digit:[3,4,5,6,7,8,9][index%7],epoch:1_800_000_000+index}));
describe('Classic Bot background analysis and protection engines',()=>{
 it('marks only fresh digit 1 as the Lite Bot entry trigger',()=>{
  const engines=new ClassicBotDigitEngines(); engines.seed(history());
  expect(engines.processTick(123.41,2,1_800_000_041)).toMatchObject({digit:1,triggerReady:true,fresh:true});
  expect(engines.processTick(123.44,2,1_800_000_042)).toMatchObject({digit:4,triggerReady:false,fresh:true});
  expect(engines.processTick(123.47,2,1_800_000_043)).toMatchObject({digit:7,triggerReady:false,fresh:true});
 });
 it('does not treat digit 9 as an entry trigger and rejects duplicate epochs',()=>{
  const engines=new ClassicBotDigitEngines(); engines.seed(history());
  expect(engines.processTick(123.49,2,1_800_000_041)).toMatchObject({digit:9,triggerReady:false,fresh:true});
  expect(engines.processTick(123.45,2,1_800_000_041)).toMatchObject({digit:5,triggerReady:false,fresh:false});
 });
 it('keeps all ten digits in its descriptive frequency distribution',()=>{
  const frequency=new DigitFrequencyAnalyzer(); const probability=new Over2ProbabilityEngine();
  expect(probability.evaluate(frequency.analyze(history(12).map(x=>x.digit))).eligible).toBe(true);
  expect(probability.evaluate(frequency.analyze([])).eligible).toBe(false);
  expect(frequency.analyze([0,1,2,3,4,5,6,7,8,9]).counts).toEqual([1,1,1,1,1,1,1,1,1,1]);
 });
 it('allows only the Over 2 contract and rejects Under contracts',()=>{
  const barrier=new SniperBarrierEngine();
  expect(barrier.validate('DIGITOVER',2)).toBe(true);
  expect(barrier.validate('DIGITUNDER',8)).toBe(false);
  expect(barrier.validate('DIGITUNDER',2)).toBe(false);
  expect(barrier.validate('DIGITOVER',5)).toBe(false);
 });
 it('uses bounded timing, payout and risk guards',()=>{
  expect(new TimingEngine().isFresh(1_800_000_000,1_800_000_002)).toBe(true);
  expect(new TimingEngine().isFresh(1_800_000_000,1_800_000_010)).toBe(false);
  expect(new TimingEngine().selectDuration({observedRate:.84,sampleSize:60,currentRunLength:2})).toBe(2);
  expect(new PayoutOptimizationEngine().accepts(.35,.62)).toBe(true);
  expect(new PayoutOptimizationEngine().accepts(.35,.35)).toBe(false);
  const risk=new RiskProtectionEngine();
  expect(risk.canStart(.01,10)).toBe(true); expect(risk.canStart(0,10)).toBe(false); expect(risk.canStart(11,10)).toBe(false);
  expect(risk.canContinue({settledTrades:7,maxTradesPerSession:15})).toBe(true);
  expect(risk.canContinue({settledTrades:14,maxTradesPerSession:15})).toBe(true);
  expect(risk.canContinue({settledTrades:15,maxTradesPerSession:15})).toBe(false);
  expect(risk.canContinue({settledTrades:7,maxTradesPerSession:30})).toBe(true);
  expect(risk.canContinue({settledTrades:7,maxTradesPerSession:0})).toBe(false);
 });
});
