import { analyzeRepetitions, analyzeSniperTargets, normalizeSniperTicks, recognizeLastDigit, SNIPER_MARKETS, LiveForwardTestTracker, buildDigitMatchProposalRequest, supportsOneTickDigitMatch, SniperScanBudget, SniperLossGuard, buildDigitMatchBuyRequest, runDigitIntelligencePipeline } from './engine';
import type { DigitProposal, SniperTick, SniperDigit } from './engine';

const makeTicks=(digit:number,count=700):SniperTick[]=>Array.from({length:count},(_,i)=>({digit:digit as SniperDigit,epoch:1800000000+i,quote:100+i/100}));
const proposal=(digit:number):DigitProposal=>({id:'p'+digit,contract_type:'DIGITMATCH',underlying_symbol:'R_100',barrier:String(digit),ask_price:0.35,payout:4,spot_time:1800000700,valid_to:1900000000});

describe('SEVEN 7 Sniper Digit Match analysis',()=>{
 it('exposes all thirteen supported volatility indices',()=>{expect(SNIPER_MARKETS).toHaveLength(13);expect(SNIPER_MARKETS).toContain('1HZ90V');});
 it('stops after a bounded number of unqualified analysis cycles and resets on a signal',()=>{
  const budget=new SniperScanBudget(3);
  expect(budget.recordNoSignal()).toBe(false);
  expect(budget.recordNoSignal()).toBe(false);
  expect(budget.recordNoSignal()).toBe(true);
  budget.recordSignal();
  expect(budget.consecutiveNoSignalCycles).toBe(0);
  expect(budget.recordNoSignal()).toBe(false);
  budget.reset();
  expect(budget.consecutiveNoSignalCycles).toBe(0);
 });
 it('pauses the session on the first losing settlement and resets on a new session',()=>{
  const guard=new SniperLossGuard(1);
  expect(guard.recordSettlement(0.5)).toBe(false);
  expect(guard.recordSettlement(-0.35)).toBe(true);
  expect(guard.lossStreak).toBe(1);
  guard.reset();
  expect(guard.lossStreak).toBe(0);
  expect(guard.recordSettlement(0.2)).toBe(false);
 });
 it('records actual live next-tick outcomes for selected targets',()=>{
  const tracker=new LiveForwardTestTracker();tracker.schedule([4,1],10);
  expect(tracker.observe(4,10).find(x=>x.digit===4)?.observations).toBe(0);
  const stats=tracker.observe(4,11);
  expect(stats.find(x=>x.digit===4)).toMatchObject({wins:1,observations:1,rate:1});
  expect(stats.find(x=>x.digit===1)).toMatchObject({wins:0,observations:1,rate:0});
 });
 it('requires Deriv to publish DIGITMATCH with a supported one-tick duration',()=>{
  expect(supportsOneTickDigitMatch([{contract_type:'DIGITMATCH',min_contract_duration:'1t',max_contract_duration:'10t'}])).toBe(true);
  expect(supportsOneTickDigitMatch([{contract_type:'DIGITMATCH',min_contract_duration:'1t',max_contract_duration:'1d'}])).toBe(true);
  expect(supportsOneTickDigitMatch([{contract_type:'DIGITMATCH',min_contract_duration:'2t',max_contract_duration:'10t'}])).toBe(false);
  expect(supportsOneTickDigitMatch([{contract_type:'DIGITDIFF',min_contract_duration:'1t',max_contract_duration:'10t'}])).toBe(false);
  expect(supportsOneTickDigitMatch([{contract_type:'DIGITMATCH'}])).toBe(false);
 });
 it('builds exact one-tick DIGITMATCH proposal requests for all ten targets',()=>{
  const requests=Array.from({length:10},(_,digit)=>buildDigitMatchProposalRequest({symbol:'R_100',stake:0.35,currency:'USD',digit:digit as SniperDigit}));
  expect(requests).toHaveLength(10);
  expect(requests.map(r=>r.contract_type)).toEqual(Array(10).fill('DIGITMATCH'));
  expect(requests.map(r=>r.barrier)).toEqual(['0','1','2','3','4','5','6','7','8','9']);
  expect(requests.every(r=>r.duration===1&&r.duration_unit==='t'&&!('subscribe' in r))).toBe(true);
 });
 it('buys only the exact validated proposal at its quoted ask price',()=>{
  expect(buildDigitMatchBuyRequest('proposal-123',0.35)).toEqual({buy:'proposal-123',price:0.35});
  expect(()=>buildDigitMatchBuyRequest('',0.35)).toThrow();
  expect(()=>buildDigitMatchBuyRequest('proposal-123',0)).toThrow();
 });
 it('runs all background digit engines over a bounded rolling window',()=>{
  const result=runDigitIntelligencePipeline(makeTicks(7,1500),700);
  expect(result.processedTicks).toBe(700);
  expect(result.topCandidates[0]).toBe(7);
  expect(result.stages).toEqual({
   'digit-recognition':'complete','digit-processing':'complete','digit-processor':'complete',
   'repetition-patterns':'complete','data-analysis':'complete','digit-picker-algorithms':'complete'
  });
  expect(result.frequencies).toHaveLength(10);
  expect(result.repetitions.latestRun).toBe(700);
 });
 it('does not label a digit ranking score as a 100 percent probability',()=>{
  const result=runDigitIntelligencePipeline(makeTicks(3,500));
  expect(result.frequencies[0].score).toBeLessThanOrEqual(1);
  expect(result).not.toHaveProperty('probability');
  expect(result).not.toHaveProperty('confidence');
 });
 it('recognizes digits using Deriv decimal precision',()=>{
  expect(recognizeLastDigit(123.47,2)).toBe(7);
  expect(recognizeLastDigit(123.456,3)).toBe(6);
  expect(recognizeLastDigit(123,0)).toBe(3);
  expect(()=>recognizeLastDigit(NaN,2)).toThrow();
 });
 it('normalizes, orders and bounds valid tick samples',()=>{
  const result=normalizeSniperTicks([{digit:2,epoch:2,quote:2},{digit:4,epoch:1,quote:1},{digit:12,epoch:3,quote:3},{digit:9,epoch:2,quote:9}],2);
  expect(result.map(t=>t.digit)).toEqual([4,9]);
  expect(new Set(result.map(t=>t.epoch)).size).toBe(result.length);
 });
 it('counts repeated runs, pairs and triples',()=>{
  const ticks=[1,2,1,2,1,2,2,2].map((digit,i)=>({digit,epoch:i+1,quote:i}));
  expect(analyzeRepetitions(ticks).latestRun).toBe(3);
  expect(analyzeRepetitions(ticks).repeatedPairs).toBeGreaterThan(0);
  expect(analyzeRepetitions(ticks).topPairs.length).toBeGreaterThan(0);
  expect(analyzeRepetitions(ticks).topTriples.length).toBeGreaterThan(0);
 });
 it('ranks every digit but does not select targets without a fresh exact proposal',()=>{
  const result=analyzeSniperTargets({ticks:makeTicks(4),mode:'three'});
  expect(result.rankings).toHaveLength(10);
  expect(result.selectedTargets).toHaveLength(0);
  expect(result.rankings.find(r=>r.digit===4)?.historicalFrequency).toBeGreaterThan(0.4);
  expect(result.rankings.find(r=>r.digit===4)?.recentFrequency).toBe(1);
 });
 it('requires independent holdout evidence and real quote economics before selecting',()=>{
  const ticks=makeTicks(4);
  const proposals=Object.fromEntries(Array.from({length:10},(_,d)=>[d,proposal(d)] as const)) as Partial<Record<SniperDigit,DigitProposal>>;
  const result=analyzeSniperTargets({ticks,proposals,mode:'single',symbol:'R_100',stake:0.35,nowEpoch:1800000700});
  expect(result.selectedTargets).toHaveLength(1);
  expect(result.selectedTargets[0].digit).toBe(4);
  expect(result.selectedTargets.every(r=>r.eligible)).toBe(true);
  expect(result.rankings).toHaveLength(10);
 });
 it('supports independent multi-target selection without duplicate digits',()=>{
  const ticks=Array.from({length:700},(_,i)=>({digit:(i%2?1:4) as 1|4,epoch:1800000000+i,quote:100+i/100}));
  const proposals=Object.fromEntries(Array.from({length:10},(_,d)=>[d,proposal(d)]));
  const result=analyzeSniperTargets({ticks,proposals,mode:'two',symbol:'R_100',stake:0.35,nowEpoch:1800000700});
  expect(result.selectedTargets).toHaveLength(2);
  expect(new Set(result.selectedTargets.map(r=>r.digit)).size).toBe(2);
 });
 it('does not fabricate a confidence percentage or select from frequency alone',()=>{
  const result=analyzeSniperTargets({ticks:makeTicks(4),proposals:{4:{...proposal(4),payout:0.351}},mode:'single'});
  expect(result.selectedTargets).toHaveLength(0);
 });
});
