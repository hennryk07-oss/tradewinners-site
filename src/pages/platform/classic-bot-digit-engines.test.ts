import { ClassicBotDigitEngines, DigitAutoSelectionEngine, DigitFetchingEngine, DigitFrequencyAnalyzer, Over2ProbabilityEngine, PayoutOptimizationEngine, RepetitionPatternsEngine, RiskProtectionEngine, SniperBarrierEngine, TimingEngine, VolatilityIntelligenceEngine } from './classic-bot-digit-engines';
const history=(count=100)=>Array.from({length:count},(_,index)=>({digit:[3,4,5,6,7,8,9][index%7],epoch:1_800_000_000+index}));
describe('Classic Bot background analysis and protection engines',()=>{
 it('marks only fresh digit 1 as the Lite Bot entry trigger',()=>{
  const engines=new ClassicBotDigitEngines(); engines.seed(history());
  expect(engines.processTick(123.41,2,1_800_000_101)).toMatchObject({digit:1,triggerReady:true,fresh:true,autoSelectedDigit:1});
  expect(engines.processTick(123.44,2,1_800_000_102)).toMatchObject({digit:4,triggerReady:false,fresh:true,autoSelectedDigit:null});
  expect(engines.processTick(123.47,2,1_800_000_103)).toMatchObject({digit:7,triggerReady:false,fresh:true});
 });
 it('does not treat digit 9 as an entry trigger and rejects duplicate epochs',()=>{
  const engines=new ClassicBotDigitEngines(); engines.seed(history());
  expect(engines.processTick(123.49,2,1_800_000_101)).toMatchObject({digit:9,triggerReady:false,fresh:true});
  expect(engines.processTick(123.45,2,1_800_000_101)).toMatchObject({digit:5,triggerReady:false,fresh:false});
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

 it('rejects weak, stale, unavailable or under-sampled markets and scores only strong live observations',()=>{
  const engine=new VolatilityIntelligenceEngine();
  const now=1_800_000_000;
  expect(engine.score({symbol:'R_10',observedRate:.74,sampleSize:100,available:true,epoch:now,nowSeconds:now})).toBeNull();
  expect(engine.score({symbol:'R_10',observedRate:.82,sampleSize:79,available:true,epoch:now,nowSeconds:now})).toBeNull();
  expect(engine.score({symbol:'R_10',observedRate:.82,sampleSize:100,available:false,epoch:now,nowSeconds:now})).toBeNull();
  expect(engine.score({symbol:'R_10',observedRate:.82,sampleSize:100,available:true,epoch:now-6,nowSeconds:now})).toBeNull();
  expect(engine.score({symbol:'R_10',observedRate:.82,sampleSize:100,available:true,epoch:now,nowSeconds:now})).toBe(76);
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
 it('detects repeated digit-pairs and alternating repetition without using them as a trade trigger',()=>{
  const patterns=new RepetitionPatternsEngine();
  [1,2,1,2,1,2].forEach(digit=>patterns.observe(digit));
  const result=patterns.observe(1);
  expect(result.repeatingPattern).toBe(true);
  expect(result.repeatedPairs.some(pair=>pair.pattern==='12'&&pair.count>1)).toBe(true);
  expect(result.repeatedTriples.some(triple=>triple.pattern==='121'&&triple.count>1)).toBe(true);
  expect(result.currentRunLength).toBe(1);
 });
 it('fetches, sorts and deduplicates real tick history before accepting newer epochs',()=>{
  const fetching=new DigitFetchingEngine();
  fetching.seed([{digit:3,epoch:102},{digit:2,epoch:100},{digit:11,epoch:101},{digit:4,epoch:102}]);
  // The latest valid observation for a duplicate epoch wins.
  expect(fetching.snapshot()).toEqual([2,4]);
  expect(fetching.accept(4,102)).toBe(false);
  expect(fetching.accept(4,103)).toBe(true);
  expect(fetching.recentDigits(2)).toEqual([4,4]);
 });
 it('automatically selects only the fixed live digit 1 for Over 2',()=>{
  const selector=new DigitAutoSelectionEngine();
  expect(selector.select({digit:1,epoch:200,fresh:true,detected:true})).toMatchObject({eligible:true,selectedDigit:1,barrier:2});
  expect(selector.select({digit:8,epoch:201,fresh:true,detected:true})).toMatchObject({eligible:false,selectedDigit:null,barrier:2});
  expect(selector.select({digit:1,epoch:201,fresh:false,detected:false})).toMatchObject({eligible:false,selectedDigit:null});
 });
});
