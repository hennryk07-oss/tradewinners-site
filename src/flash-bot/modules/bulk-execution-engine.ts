import { ConsecutiveDigitDetector, type RepeatedDigitSignal } from './consecutive-digit-detector';
import { validateBulkRisk } from './risk-balance-manager';
import { DerivProposalManager, type DerivRequester } from './deriv-proposal-manager';
import { TransactionSettlementTracker } from './transaction-settlement-tracker';
import { selectPayoutCandidate } from './smart-payout-maximizer';

export type BulkEngineConfig = { stake:number; count:number; threshold:number; market:string; currency:string; balance:number; payoutTargetMultiple:number; enabled:boolean; demoOnly:boolean; allowReal?:boolean };
export type BulkEvent = { type:string; signal?:RepeatedDigitSignal; detail?:string; records?:any[]; latencyMs?:number };
export class BulkExecutionEngine {
  readonly detector: ConsecutiveDigitDetector;
  readonly tracker = new TransactionSettlementTracker();
  private proposals: DerivProposalManager;
  private active = false;
  private processing = false;
  private seen = new Set<string>();
  private config: BulkEngineConfig;
  constructor(private request:DerivRequester, config:BulkEngineConfig, private onEvent:(event:BulkEvent)=>void) {
    this.config={...config}; this.detector=new ConsecutiveDigitDetector(config.threshold); this.proposals=new DerivProposalManager(request);
  }
  configure(patch:Partial<BulkEngineConfig>) { this.config={...this.config,...patch}; if(patch.threshold!==undefined)this.detector.setThreshold(patch.threshold); }
  start(accountType:'demo'|'real') {
    if(!this.config.enabled) throw new Error('Enable the Bulk Engine before starting it.');
    if(accountType==='real'&&(!this.config.allowReal||this.config.demoOnly)) throw new Error('Bulk Engine is locked to Demo. Explicit real-account activation is required.');
    this.active=true; this.detector.reset(); this.seen.clear(); this.onEvent({type:'ready',detail:'Bulk Engine listening for consecutive digits 3–9.'});
  }
  stop() { this.active=false; this.onEvent({type:'stopped',detail:'No new bulk purchases will be started.'}); }
  onTick(digit:number, epoch:number, accountType:'demo'|'real') {
    if(!this.active) return;
    if(accountType==='real'&&(!this.config.allowReal||this.config.demoOnly)) return;
    const signal=this.detector.push(digit,epoch);
    if(signal) void this.executeSignal(signal);
  }
  private async executeSignal(signal:RepeatedDigitSignal) {
    if(!this.active||this.processing||this.seen.has(signal.id)) { this.onEvent({type:'duplicate_blocked',signal}); return; }
    this.seen.add(signal.id); this.processing=true;
    const {stake,count,balance,currency,market,payoutTargetMultiple}=this.config;
    const risk=validateBulkRisk({stake,count,balance});
    if(!risk.allowed) { this.onEvent({type:'rejected',signal,detail:risk.reason}); this.processing=false; return; }
    const records=this.tracker.begin(signal.id,count);
    this.onEvent({type:'signal_detected',signal,records});
    let spent=0;
    try {
      for(let index=1;index<=count;index++) {
        if(!this.active) throw new Error('Engine stopped before the next purchase.');
        const started=Date.now();
        const candidate=await this.proposals.requestFresh({amount:stake,currency,symbol:market,contractType:'DIGITMATCH',duration:1,durationUnit:'t',barrier:signal.digit});
        if(candidate.netProfitMultiple<payoutTargetMultiple) throw new Error('Net-profit target not met; purchase skipped.');
        if(spent+candidate.cost>risk.required+0.0000001||spent+candidate.cost>this.config.balance) throw new Error('Fresh proposal exceeds the prevalidated batch budget.');
        this.tracker.update(signal.id,index,{status:'proposal_validated',cost:candidate.cost,latencyMs:Date.now()-started});
        this.onEvent({type:'proposal_validated',signal,detail:'Purchase '+index+' quote validated.',latencyMs:Date.now()-started});
        // No retry after a timeout or ambiguous response: it could duplicate a purchase.
        const buy=await this.request({buy:candidate.quote.id,price:candidate.cost});
        const contractId=buy?.buy?.contract_id;
        if(!contractId) throw new Error(buy?.error?.message||'Deriv did not confirm a contract ID; remaining batch cancelled.');
        spent+=candidate.cost;
        this.tracker.update(signal.id,index,{status:'purchased',contractId:String(contractId),transactionId:buy?.buy?.transaction_id?String(buy.buy.transaction_id):undefined});
        this.onEvent({type:'purchased',signal,detail:'Purchase '+index+' confirmed · contract '+contractId,records:this.tracker.get(signal.id)});
        await this.request({proposal_open_contract:1,contract_id:contractId,subscribe:1});
      }
    } catch(error) {
      const detail=error instanceof Error?error.message:'Bulk execution failed.';
      const rows=this.tracker.get(signal.id);
      const next=rows.find(x=>x.status==='pending'||x.status==='proposal_validated');
      if(next)this.tracker.update(signal.id,next.index,{status:'failed',error:detail});
      this.onEvent({type:'batch_interrupted',signal,detail,records:this.tracker.get(signal.id)});
    } finally { this.processing=false; }
  }
  onSettlement(contract:any) {
    const contractId=String(contract?.contract_id??'');
    for(const item of this.tracker.all()) if(item.contractId===contractId) {
      const payout=Number(contract.sell_price??contract.payout??0);
      const profit=Number(contract.profit??(payout-Number(item.cost??0)));
      this.tracker.settle(item.signalId,item.index,payout,profit);
      this.onEvent({type:'settlement',detail:'Contract '+contractId+' settled.',records:this.tracker.get(item.signalId)});
      return;
    }
  }
  getHistory() { return this.tracker.all(); }
}
