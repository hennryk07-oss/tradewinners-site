import { describe, expect, it } from '@jest/globals';
import { analyzeAiBotPatterns, analyzeAiBotSniperTarget, createAiBotDualExecutionPlan, lockAiBotSniperSignal } from './execution-engines';
describe('AI BOT dual execution and sniper engines',()=>{
 const row={market:'R_100',stake:'1.00',stopLoss:'5',targetProfit:'5',martingale:false,enabled:true,excludedDigits:[],ticks:1};
 it.each([3,4,5,6])('accepts trigger digit %s',digit=>expect(analyzeAiBotSniperTarget({market:'R_100',digit,epoch:1800000000}).eligible).toBe(true));
 it.each([0,1,2,7,8,9])('rejects non-trigger digit %s',digit=>expect(analyzeAiBotSniperTarget({market:'R_100',digit,epoch:1800000000}).eligible).toBe(false));
 it('builds Over 2 and Under 7 legs',()=>expect(createAiBotDualExecutionPlan(row).map(x=>[x.strategy,x.barrier])).toEqual([['OVER','2'],['UNDER','7']]));
 it('locks each signal once',()=>{const locks=new Set<string>();expect(lockAiBotSniperSignal('R_100:1',locks)).toBe(true);expect(lockAiBotSniperSignal('R_100:1',locks)).toBe(false);});
 it('recognizes repeated tails in bounded samples',()=>expect(analyzeAiBotPatterns([1,2,2,2].map((digit,epoch)=>({digit,epoch}))).repeatedTail).toBe(3));
});
