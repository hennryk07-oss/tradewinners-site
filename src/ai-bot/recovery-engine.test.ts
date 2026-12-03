import { describe, expect, it } from '@jest/globals';
import {
  AI_BOT_RECOVERY_WINDOW, selectAiBotRecoverySide, analyzeAiBotLiveDigitProbability,
  coordinateAiBotLossRecovery, calculateAiBotRecoveryStake, evaluateAiBotRecoveryStop,
  createAiBotRecoveryPerformance, recordAiBotRecoveryPerformance,
} from './recovery-engine';

const samples=(digits:number[])=>digits.map((digit,index)=>({digit,epoch:1800000000+index}));

describe('AI BOT adaptive bounded recovery services',()=>{
  it('requires at least 8 of 10 matching parities before recovery',()=>{
    expect(selectAiBotRecoverySide(samples([0,2,4,6,8,0,2,1,3,5])).side).toBeNull();
    expect(selectAiBotRecoverySide(samples([0,2,4,6,8,0,2,4,1,3])).side).toBe('EVEN');
    expect(selectAiBotRecoverySide(samples([1,3,5,7,9,1,3,5,0,2])).side).toBe('ODD');
  });
  it('rejects choppy alternating parity even when one side barely reaches the count threshold',()=>{
    const noisy=selectAiBotRecoverySide(samples([0,1,2,3,4,5,6,8,7,9]));
    expect(noisy.evenCount).toBe(5);
    expect(noisy.side).toBeNull();
    const alternating=selectAiBotRecoverySide(samples([0,1,2,3,4,6,8,5,7,9]));
    expect(alternating.side).toBeNull();
    expect(alternating.reason).toBe('no-clear-majority');
  });
  it('rejects an 8-to-2 majority when the ten-tick parity sequence flips too often',()=>{
    const noisy=selectAiBotRecoverySide(samples([0,1,2,4,6,8,0,2,3,4]));
    expect(noisy.evenCount).toBe(8);
    expect(noisy.oddCount).toBe(2);
    expect(noisy.side).toBeNull();
    expect(noisy.reason).toBe('unstable-parity-sequence');
  });
  it('uses a fixed ten-tick probability window and rejects stale epochs',()=>{
    expect(AI_BOT_RECOVERY_WINDOW).toBe(10);
    expect(analyzeAiBotLiveDigitProbability(samples([0,2,4,6,8,0,2,1,3,5])).evenCount).toBe(7);
    const invalid=samples([0,2,4,6,8,0,2,4,6,8]);invalid[8].epoch=invalid[7].epoch;
    expect(selectAiBotRecoverySide(invalid).reason).toBe('invalid-or-stale-samples');
  });
  it('activates only after a confirmed loss and only once per losing streak',()=>{
    expect(coordinateAiBotLossRecovery({confirmedLoss:false,alreadyAttempted:false,baseStake:2,lossAmount:1}).activate).toBe(false);
    expect(coordinateAiBotLossRecovery({confirmedLoss:true,alreadyAttempted:true,baseStake:2,lossAmount:1}).activate).toBe(false);
    expect(coordinateAiBotLossRecovery({confirmedLoss:true,alreadyAttempted:false,baseStake:2,lossAmount:1}).activate).toBe(true);
  });
  it('caps recovery stake at base stake and available balance',()=>{
    expect(calculateAiBotRecoveryStake({baseStake:2,availableBalance:10}).amount).toBe(2);
    expect(calculateAiBotRecoveryStake({baseStake:2,availableBalance:1}).allowed).toBe(false);
    expect(calculateAiBotRecoveryStake({baseStake:2,availableBalance:10,maxStake:1.5}).amount).toBe(1.5);
  });
  it('blocks recovery at the attempt or loss limit',()=>{
    expect(evaluateAiBotRecoveryStop({attemptsUsed:1,lossAmount:0,baseStake:2}).allowed).toBe(false);
    expect(evaluateAiBotRecoveryStop({attemptsUsed:0,lossAmount:2,baseStake:2}).allowed).toBe(false);
    expect(evaluateAiBotRecoveryStop({attemptsUsed:0,lossAmount:0,baseStake:2}).allowed).toBe(true);
  });
  it('tracks recovered and failed attempts against the prior confirmed loss',()=>{
    const initial=createAiBotRecoveryPerformance();
    const recovered=recordAiBotRecoveryPerformance(initial,{priorLoss:1,recoveryPnl:1.5});
    expect(recovered.performance.recoveredLosses).toBe(1);
    expect(recovered.netAfterRecovery).toBe(0.5);
    const failed=recordAiBotRecoveryPerformance(recovered.performance,{priorLoss:1,recoveryPnl:0.2});
    expect(failed.performance.failedAttempts).toBe(1);
    expect(failed.performance.netRecoveryResult).toBeCloseTo(-0.3,10);
  });
});
