import { ConsecutiveDigitDetector } from './consecutive-digit-detector';
import { BulkExecutionEngine } from './bulk-execution-engine';
import { selectPayoutCandidate, evaluatePayoutQuote } from './smart-payout-maximizer';
import { validateBulkRisk } from './risk-balance-manager';

const tick = (engine:BulkExecutionEngine,digit:number,base=1000) => {
  for(let i=0;i<5;i++) engine.onTick(digit,base+i,'demo');
};
const flush = () => new Promise(resolve=>setTimeout(resolve,0));
const config = (overrides:any={}) => ({stake:0.35,count:3,threshold:5,market:'R_100',currency:'USD',balance:100,payoutTargetMultiple:2,enabled:true,demoOnly:true,...overrides});

describe('SEVEN 7 consecutive digit detector',()=>{
  test.each([3,4,5,6,7,8,9])('detects five consecutive %s digits',digit=>{
    const detector=new ConsecutiveDigitDetector(5);
    let signal:any=null;
    for(let i=0;i<5;i++) signal=detector.push(digit,100+i);
    expect(signal?.digit).toBe(digit);
    expect(signal?.sequence).toEqual(Array(5).fill(digit));
  });
  test.each([{digits:[0,4,1,3,0,2]},{digits:[1,4,3,0,2,2]},{digits:[3,0,4,1,2,3]},{digits:[0,1,2,3,4,5]},{digits:[3,4,5,6,7,8]}])('rejects mixed sequence %s',({digits})=>{
    const detector=new ConsecutiveDigitDetector(5);
    const signals=digits.map((d,i)=>detector.push(d,i)).filter(Boolean);
    expect(signals).toHaveLength(0);
  });
  test.each([0,1,2])('rejects repeated digit %s',digit=>{
    const detector=new ConsecutiveDigitDetector(5);
    let signal=null;
    for(let i=0;i<8;i++) signal=detector.push(digit,i);
    expect(signal).toBeNull();
  });
  test('does not trigger incomplete repeated sequences',()=>{
    const detector=new ConsecutiveDigitDetector(5);
    expect([3,3,3,3].map((d,i)=>detector.push(d,i)).filter(Boolean)).toHaveLength(0);
  });
  test('locks a qualifying streak and allows a new independent streak',()=>{
    const detector=new ConsecutiveDigitDetector(5);
    const first=[7,7,7,7,7,7,7].map((d,i)=>detector.push(d,i)).filter(Boolean);
    expect(first).toHaveLength(1);
    detector.push(4,20);
    const second=[8,8,8,8,8].map((d,i)=>detector.push(d,21+i)).filter(Boolean);
    expect(second).toHaveLength(1);
  });
});

describe('SEVEN 7 payout and bulk execution',()=>{
  test('calculates net profit from payout less purchase cost',()=>{
    const result=evaluatePayoutQuote({id:'p1',ask_price:0.35,payout:1.20},0.35);
    expect(result?.netProfit).toBeCloseTo(0.85);
    expect(result?.netProfitMultiple).toBeCloseTo(0.85/0.35);
  });
  test('selects a quote only when the configured net-profit target is met',()=>{
    const quote=selectPayoutCandidate([{id:'low',ask_price:0.35,payout:0.80},{id:'high',ask_price:0.35,payout:1.20}],0.35,2);
    expect(quote?.quote.id).toBe('high');
    expect(selectPayoutCandidate([{id:'low',ask_price:0.35,payout:0.80}],0.35,2)).toBeNull();
  });
  test('does not choose the highest payout when a lower payout has stronger expected net return',()=>{
    const selected=selectPayoutCandidate([{id:'high-payout',ask_price:0.35,payout:1.20,duration:1},{id:'better-odds',ask_price:0.35,payout:1.10,duration:2}],0.35,2,{1:0.30,2:0.80});
    expect(selected?.quote.id).toBe('better-odds');
  });
  test('rejects expired proposals',()=>{
    expect(evaluatePayoutQuote({id:'expired',ask_price:0.35,payout:1.2,date_expiry:1},0.35)).toBeNull();
  });
  test('rejects batch when available balance is insufficient',()=>{
    expect(validateBulkRisk({stake:0.35,count:3,balance:0.99}).allowed).toBe(false);
  });
  test('executes three distinct purchases with the exact detected barrier and same stake',async()=>{
    const calls:any[]=[];
    const request=jest.fn(async(payload:any)=>{
      calls.push(payload);
      if(payload.balance)return {balance:{balance:100}};
      if(payload.proposal)return {proposal:{id:'proposal-'+calls.filter(x=>x.proposal).length,ask_price:0.35,payout:1.20}};
      if(payload.buy)return {buy:{contract_id:'contract-'+calls.filter(x=>x.buy).length,transaction_id:'tx-'+calls.filter(x=>x.buy).length}};
      return {proposal_open_contract:{contract_id:payload.contract_id,is_sold:false}};
    });
    const engine=new BulkExecutionEngine(request,config(),jest.fn());
    engine.start('demo');tick(engine,8);await flush();
    const proposals=calls.filter(x=>x.proposal),buys=calls.filter(x=>x.buy);
    expect(proposals).toHaveLength(3);
    expect(proposals.every(x=>x.contract_type==='DIGITMATCH'&&x.barrier==='8'&&x.amount===0.35)).toBe(true);
    expect(buys).toHaveLength(3);
    expect(engine.getHistory().filter(x=>x.status==='purchased')).toHaveLength(3);
    expect(engine.getHistory().map(x=>x.transactionId)).toEqual(['tx-1','tx-2','tx-3']);
  });
  test('does not create repeated batches from one uninterrupted streak',async()=>{
    const request=jest.fn(async(payload:any)=>{
      if(payload.balance)return {balance:{balance:100}};
      if(payload.proposal)return {proposal:{id:'p'+String(payload.barrier),ask_price:0.35,payout:1.2}};
      if(payload.buy)return {buy:{contract_id:'c'+String(request.mock.calls.filter(([x])=>x.buy).length),transaction_id:'t'+String(request.mock.calls.filter(([x])=>x.buy).length)}};
      return {};
    });
    const engine=new BulkExecutionEngine(request,config({count:1}),jest.fn());
    engine.start('demo');
    for(let i=0;i<12;i++)engine.onTick(7,2000+i,'demo');
    await flush();
    expect(request.mock.calls.filter(([x])=>x.buy)).toHaveLength(1);
  });
  test('does not buy when live balance cannot fund the complete batch',async()=>{
    const request=jest.fn(async(payload:any)=>payload.balance?{balance:{balance:0.5}}:{});
    const events:any[]=[];
    const engine=new BulkExecutionEngine(request,config(),e=>events.push(e));
    engine.start('demo');tick(engine,4);await flush();
    expect(request.mock.calls.some(([x])=>x.buy)).toBe(false);
    expect(events.some(x=>x.type==='rejected')).toBe(true);
  });
  test('stops safely when a proposal is expired or invalid',async()=>{
    const request=jest.fn(async(payload:any)=>{
      if(payload.balance)return {balance:{balance:100}};
      if(payload.proposal)return {proposal:{id:'expired',ask_price:0.35,payout:1.2,date_expiry:1}};
      return {};
    });
    const events:any[]=[];const engine=new BulkExecutionEngine(request,config(),e=>events.push(e));
    engine.start('demo');tick(engine,5);await flush();
    expect(request.mock.calls.some(([x])=>x.buy)).toBe(false);
    expect(events.some(x=>x.type==='batch_interrupted')).toBe(true);
  });
  test('handles WebSocket disconnect without retrying or duplicating a purchase',async()=>{
    const request=jest.fn(async(payload:any)=>{
      if(payload.balance)return {balance:{balance:100}};
      if(payload.proposal)return {proposal:{id:'p',ask_price:0.35,payout:1.2}};
      if(payload.buy)throw new Error('WebSocket disconnected');
      return {};
    });
    const engine=new BulkExecutionEngine(request,config(),jest.fn());
    engine.start('demo');tick(engine,6);await flush();
    expect(request.mock.calls.filter(([x])=>x.buy)).toHaveLength(1);
  });
  test('handles partial purchase failures and stops the remaining batch',async()=>{
    let buys=0;
    const request=jest.fn(async(payload:any)=>{
      if(payload.balance)return {balance:{balance:100}};
      if(payload.proposal)return {proposal:{id:'p'+Math.random(),ask_price:0.35,payout:1.2}};
      if(payload.buy){buys++;if(buys===2)throw new Error('purchase rejected');return {buy:{contract_id:'c1',transaction_id:'t1'}};}
      return {};
    });
    const engine=new BulkExecutionEngine(request,config(),jest.fn());
    engine.start('demo');tick(engine,9);await flush();
    expect(buys).toBe(2);
  });
  test('tracks confirmed transaction identifiers and actual settlement net profit',async()=>{
    const request=jest.fn(async(payload:any)=>{
      if(payload.balance)return {balance:{balance:100}};
      if(payload.proposal)return {proposal:{id:'p',ask_price:0.35,payout:1.2}};
      if(payload.buy)return {buy:{contract_id:'c1',transaction_id:'t1'}};
      return {};
    });
    const engine=new BulkExecutionEngine(request,config({count:1}),jest.fn());
    engine.start('demo');tick(engine,7);await flush();
    engine.onSettlement({contract_id:'c1',is_sold:true,sell_price:1.2,profit:0.85});
    const row=engine.getHistory()[0];
    expect(row.transactionId).toBe('t1');
    expect(row.status).toBe('settled');
    expect(row.netProfit).toBeCloseTo(0.85);
  });
});
