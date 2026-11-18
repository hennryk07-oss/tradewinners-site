import { SingleDigitEntryDetector } from './single-digit-entry-detector';
import { BulkExecutionEngine } from './bulk-execution-engine';
import { evaluatePayoutQuote } from './smart-payout-maximizer';
import { validateBulkRisk } from './risk-balance-manager';

const flush=()=>new Promise(resolve=>setTimeout(resolve,0));
const config=(overrides:any={})=>({stake:0.35,count:3,threshold:1,market:'R_100',currency:'USD',balance:100,payoutTargetMultiple:2,enabled:true,demoOnly:true,...overrides});
const mockDeriv=(overrides:any={})=>{
  const calls:any[]=[];
  const request=jest.fn(async(payload:any)=>{
    calls.push(payload);
    if(payload.balance)return {balance:{balance:100}};
    if(payload.proposal)return {proposal:{id:'proposal-'+calls.filter(x=>x.proposal).length,ask_price:payload.amount,payout:1.2,date_expiry:Math.floor(Date.now()/1000)+60}};
    if(payload.buy)return {buy:{contract_id:'contract-'+calls.filter(x=>x.buy).length,transaction_id:'transaction-'+calls.filter(x=>x.buy).length}};
    if(payload.proposal_open_contract)return {proposal_open_contract:{contract_id:payload.contract_id,is_sold:false}};
    return {};
  });
  return {calls,request,...overrides};
};

describe('SEVEN 7 single-digit entry detector',()=>{
  test.each([3,4,5,6,7,8,9])('emits an immediate signal for tick digit %s',digit=>{
    const detector=new SingleDigitEntryDetector();
    const signal=detector.push(digit,100+digit);
    expect(signal?.digit).toBe(digit);
    expect(signal?.sequence).toEqual([digit]);
    expect(signal?.threshold).toBe(1);
  });
  test.each([0,1,2])('ignores tick digit %s',digit=>{
    expect(new SingleDigitEntryDetector().push(digit,100+digit)).toBeNull();
  });
  test('does not require consecutive or repeated digits',()=>{
    const detector=new SingleDigitEntryDetector();
    const signals=[0,4,1,3,0,2,9].map((digit,index)=>detector.push(digit,200+index)).filter(Boolean);
    expect(signals.map(x=>x?.digit)).toEqual([4,3,9]);
  });
  test('blocks duplicate delivery of the same tick but accepts a new tick',()=>{
    const detector=new SingleDigitEntryDetector();
    expect(detector.push(7,500)?.digit).toBe(7);
    expect(detector.push(7,500)).toBeNull();
    expect(detector.push(7,501)?.digit).toBe(7);
  });
});

describe('SEVEN 7 payout and bulk execution',()=>{
  test('calculates net profit from payout less purchase cost',()=>{
    const result=evaluatePayoutQuote({id:'p1',ask_price:0.35,payout:1.20},0.35);
    expect(result?.netProfit).toBeCloseTo(0.85);
  });
  test('rejects a batch when the full three-contract stake is unaffordable',()=>{
    expect(validateBulkRisk({stake:0.35,count:3,balance:0.99}).allowed).toBe(false);
  });
  test.each([3,4,5,6,7,8,9])('executes three separate DIGITMATCH purchases for exact barrier %s',async digit=>{
    const {calls,request}=mockDeriv();
    const engine=new BulkExecutionEngine(request,config(),jest.fn());
    engine.start('demo');
    engine.onTick(digit,1000+digit,'demo');
    await flush();
    const proposals=calls.filter(x=>x.proposal),buys=calls.filter(x=>x.buy);
    expect(proposals).toHaveLength(3);
    expect(proposals.every(x=>x.contract_type==='DIGITMATCH'&&x.barrier===String(digit)&&x.amount===0.35)).toBe(true);
    expect(buys).toHaveLength(3);
    expect(engine.getHistory().filter(x=>x.status==='purchased')).toHaveLength(3);
    expect(engine.getHistory().map(x=>x.transactionId)).toEqual(['transaction-1','transaction-2','transaction-3']);
  });
  test('does not create a batch for digits 0, 1 or 2',async()=>{
    const {calls,request}=mockDeriv();
    const engine=new BulkExecutionEngine(request,config(),jest.fn());engine.start('demo');
    [0,1,2].forEach((digit,index)=>engine.onTick(digit,1100+index,'demo'));
    await flush();
    expect(calls.some(x=>x.buy)).toBe(false);
  });
  test('does not replay the same tick signal',async()=>{
    const {calls,request}=mockDeriv();
    const engine=new BulkExecutionEngine(request,config({count:1}),jest.fn());engine.start('demo');
    engine.onTick(6,1200,'demo');engine.onTick(6,1200,'demo');
    await flush();
    expect(calls.filter(x=>x.buy)).toHaveLength(1);
  });
  test('does not start overlapping batches while a batch awaits Deriv',async()=>{
    let release!:()=>void;
    const {calls,request}=mockDeriv();
    request.mockImplementation(async(payload:any)=>{
      calls.push(payload);
      if(payload.balance)return {balance:{balance:100}};
      if(payload.proposal)return {proposal:{id:'p'+calls.filter(x=>x.proposal).length,ask_price:0.35,payout:1.2}};
      if(payload.buy){await new Promise<void>(resolve=>{release=resolve;});return {buy:{contract_id:'c1',transaction_id:'t1'}};}
      return {};
    });
    const engine=new BulkExecutionEngine(request,config({count:1}),jest.fn());engine.start('demo');
    engine.onTick(7,1300,'demo');await flush();engine.onTick(8,1301,'demo');
    expect(calls.filter(x=>x.buy)).toHaveLength(1);
    release();await flush();
  });
  test('stops without retry when Deriv buy response is ambiguous',async()=>{
    const {calls,request}=mockDeriv();
    request.mockImplementation(async(payload:any)=>{
      calls.push(payload);
      if(payload.balance)return {balance:{balance:100}};
      if(payload.proposal)return {proposal:{id:'p1',ask_price:0.35,payout:1.2}};
      if(payload.buy)throw new Error('WebSocket disconnected');
      return {};
    });
    const engine=new BulkExecutionEngine(request,config({count:1}),jest.fn());engine.start('demo');
    engine.onTick(5,1400,'demo');await flush();
    expect(calls.filter(x=>x.buy)).toHaveLength(1);
    expect(engine.getHistory().some(x=>x.status==='failed')).toBe(true);
  });
  test('tracks transaction IDs and actual settlement net profit',async()=>{
    const {request}=mockDeriv();
    const engine=new BulkExecutionEngine(request,config({count:1}),jest.fn());engine.start('demo');
    engine.onTick(9,1500,'demo');await flush();
    engine.onSettlement({contract_id:'contract-1',is_sold:true,sell_price:1.2,profit:0.85});
    const row=engine.getHistory()[0];
    expect(row.transactionId).toBe('transaction-1');
    expect(row.status).toBe('settled');
    expect(row.netProfit).toBeCloseTo(0.85);
  });
  test('keeps real-account execution locked',()=>{
    const {request}=mockDeriv();
    const engine=new BulkExecutionEngine(request,config({demoOnly:true}),jest.fn());
    expect(()=>engine.start('real')).toThrow(/locked to Demo/);
  });
});
