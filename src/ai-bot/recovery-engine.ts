import type { DigitSample } from './green-digit-engine';

export const AI_BOT_RECOVERY_WINDOW = 10;
export const AI_BOT_RECOVERY_MIN_SIDE_COUNT = 8;
export const AI_BOT_RECOVERY_MAX_PARITY_SWITCHES = 3;
export const AI_BOT_RECOVERY_MAX_ATTEMPTS_PER_STREAK = 1;
export type AiBotRecoverySide = 'EVEN' | 'ODD';

export type AiBotRecoveryDecision = {
  side: AiBotRecoverySide | null; sampleCount: number; evenCount: number; oddCount: number;
  observedShare: number; distribution: number[];
  reason: 'clear-even-majority' | 'clear-odd-majority' | 'insufficient-sample' | 'no-clear-majority' | 'unstable-parity-sequence' | 'invalid-or-stale-samples';
};

export function analyzeAiBotLiveDigitProbability(samples: readonly DigitSample[]) {
  const window=samples.slice(-AI_BOT_RECOVERY_WINDOW);
  const counts=Array(10).fill(0) as number[];
  for(const sample of window) if(Number.isInteger(sample.digit)&&sample.digit>=0&&sample.digit<=9) counts[sample.digit]+=1;
  return {sampleCount:window.length,counts,percentages:counts.map(count=>window.length?count/window.length*100:0),
    evenCount:counts.reduce((sum,count,digit)=>sum+(digit%2===0?count:0),0),
    oddCount:counts.reduce((sum,count,digit)=>sum+(digit%2===1?count:0),0)};
}

export function selectAiBotRecoverySide(samples: readonly DigitSample[]): AiBotRecoveryDecision {
  const window=samples.slice(-AI_BOT_RECOVERY_WINDOW),distribution=analyzeAiBotLiveDigitProbability(window);
  const empty={side:null,sampleCount:window.length,evenCount:0,oddCount:0,observedShare:0,distribution:distribution.percentages};
  if(window.length!==AI_BOT_RECOVERY_WINDOW)return {...empty,reason:'insufficient-sample'};
  if(window.some((sample,index)=>!Number.isInteger(sample.digit)||sample.digit<0||sample.digit>9||
    !Number.isFinite(sample.epoch)||sample.epoch<=0||(index>0&&sample.epoch<=window[index-1].epoch)))
    return {...empty,reason:'invalid-or-stale-samples'};
  const {evenCount,oddCount}=distribution;
  const parity=(digit:number)=>digit%2;
  const paritySwitches=window.slice(1).reduce((switches,sample,index)=>
    switches+(parity(sample.digit)!==parity(window[index].digit)?1:0),0);
  const majorityCount=Math.max(evenCount,oddCount);
  if(majorityCount<AI_BOT_RECOVERY_MIN_SIDE_COUNT)
    return {side:null,sampleCount:window.length,evenCount,oddCount,observedShare:majorityCount/window.length,distribution:distribution.percentages,reason:'no-clear-majority'};
  if(paritySwitches>AI_BOT_RECOVERY_MAX_PARITY_SWITCHES)
    return {side:null,sampleCount:window.length,evenCount,oddCount,observedShare:majorityCount/window.length,distribution:distribution.percentages,reason:'unstable-parity-sequence'};
  if(evenCount>=AI_BOT_RECOVERY_MIN_SIDE_COUNT)return {side:'EVEN',sampleCount:window.length,evenCount,oddCount,observedShare:evenCount/window.length,distribution:distribution.percentages,reason:'clear-even-majority'};
  if(oddCount>=AI_BOT_RECOVERY_MIN_SIDE_COUNT)return {side:'ODD',sampleCount:window.length,evenCount,oddCount,observedShare:oddCount/window.length,distribution:distribution.percentages,reason:'clear-odd-majority'};
  return {side:null,sampleCount:window.length,evenCount,oddCount,observedShare:majorityCount/window.length,distribution:distribution.percentages,reason:'no-clear-majority'};
}

export function coordinateAiBotLossRecovery(input:{confirmedLoss:boolean;alreadyAttempted:boolean;baseStake:number;lossAmount:number}) {
  const baseStake=Number.isFinite(input.baseStake)&&input.baseStake>0?input.baseStake:0;
  const activate=input.confirmedLoss&&!input.alreadyAttempted&&baseStake>0&&Number.isFinite(input.lossAmount)&&input.lossAmount>0;
  return {activate,baseStake,attempt:activate?1:0,reason:!input.confirmedLoss?'No broker-confirmed loss.':
    input.alreadyAttempted?'One recovery attempt has already been used in this losing streak.':
    !baseStake?'Configured base stake is invalid.':!(input.lossAmount>0)?'Loss amount is invalid.':'Recovery evaluation activated after confirmed loss.'};
}

export function calculateAiBotRecoveryStake(input:{baseStake:number;availableBalance:number;maxStake?:number}) {
  const baseStake=Number.isFinite(input.baseStake)?Math.max(0,input.baseStake):0;
  const cap=Number.isFinite(input.maxStake)&&input.maxStake!>0?Math.min(baseStake,input.maxStake!):baseStake;
  const allowed=cap>0&&Number.isFinite(input.availableBalance)&&input.availableBalance>=cap;
  return {allowed,amount:allowed?Number(cap.toFixed(2)):0,cap:Number(cap.toFixed(2)),
    reason:!cap?'Recovery stake cap is zero or invalid.':!Number.isFinite(input.availableBalance)||input.availableBalance<cap?'Available balance is below the capped base stake.':null};
}

export function evaluateAiBotRecoveryStop(input:{attemptsUsed:number;lossAmount:number;baseStake:number}) {
  const attemptLimitReached=input.attemptsUsed>=AI_BOT_RECOVERY_MAX_ATTEMPTS_PER_STREAK;
  const lossLimit=Number.isFinite(input.baseStake)&&input.baseStake>0?input.baseStake:0;
  const lossLimitReached=lossLimit>0&&Number.isFinite(input.lossAmount)&&input.lossAmount>=lossLimit;
  return {allowed:!attemptLimitReached&&!lossLimitReached,attemptLimitReached,lossLimitReached,
    reason:attemptLimitReached?'Recovery attempt limit reached for this losing streak.':lossLimitReached?'Recovery loss limit reached.':'Recovery remains within configured limits.'};
}

export type AiBotRecoveryPerformance={attempts:number;recoveredLosses:number;failedAttempts:number;grossRecoveryPnl:number;priorLosses:number;netRecoveryResult:number};
export function createAiBotRecoveryPerformance():AiBotRecoveryPerformance {
  return {attempts:0,recoveredLosses:0,failedAttempts:0,grossRecoveryPnl:0,priorLosses:0,netRecoveryResult:0};
}
export function recordAiBotRecoveryPerformance(performance:AiBotRecoveryPerformance,input:{priorLoss:number;recoveryPnl:number}) {
  const roundFinancialValue=(value:number)=>Math.round((value+Number.EPSILON)*1e8)/1e8;
  const priorLoss=Number.isFinite(input.priorLoss)?Math.max(0,input.priorLoss):0;
  const recoveryPnl=Number.isFinite(input.recoveryPnl)?input.recoveryPnl:0;
  const netAfterRecovery=roundFinancialValue(recoveryPnl-priorLoss);
  return {performance:{
    attempts:performance.attempts+1,recoveredLosses:performance.recoveredLosses+(netAfterRecovery>=0?1:0),
    failedAttempts:performance.failedAttempts+(netAfterRecovery<0?1:0),
    grossRecoveryPnl:roundFinancialValue(performance.grossRecoveryPnl+recoveryPnl),
    priorLosses:roundFinancialValue(performance.priorLosses+priorLoss),
    netRecoveryResult:roundFinancialValue(performance.netRecoveryResult+netAfterRecovery)},netAfterRecovery};
}
