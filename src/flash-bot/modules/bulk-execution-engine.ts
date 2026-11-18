import { ConsecutiveDigitDetector, type RepeatedDigitSignal } from './consecutive-digit-detector';
import { validateBulkRisk } from './risk-balance-manager';
import { DerivProposalManager, type DerivRequester } from './deriv-proposal-manager';
import { TransactionSettlementTracker } from './transaction-settlement-tracker';
import { selectPayoutCandidate } from './smart-payout-maximizer';

export type BulkEngineConfig = { stake:number; count:number; threshold:number; market:string; currency:string; balance:number; payoutTargetMultiple:number; enabled:boolean; demoOnly:boolean; allowReal?:boolean };
export type BulkEvent = { type:string; signal?:RepeatedDigitSignal; signalId?:string; detail?:string; records?:any[]; latencyMs?:number };
export class BulkExecutionEngine {
  readonly detector: ConsecutiveDigitDetector;
  readonly tracker = new TransactionSettlementTracker();
  private proposals: DerivProposalManager;
  private active = false;
  private processing = false;
  private lastBatchAt = 0;
  private seen = new Set<string>();
  private config: BulkEngineConfig;
  constructor(private request:DerivRequester, config:BulkEngineConfig, private onEvent:(event:BulkEvent)=>void) {
    this.config={...config}; this.detector=new ConsecutiveDigitDetector(config.threshold); this.proposals=new DerivProposalManager(request);
  }
  configure(patch:Partial<BulkEngineConfig>) { this.config={...this.config,...patch}; if(patch.threshold!==undefined)this.detector.setThreshold(patch.threshold); }
  start(accountType:'demo'|'real') {
    if(!this.config.enabled) throw new Error('Enable the Bulk Engine before starting it.');
    if(accountType==='real'&&(!this.config.allowReal||this.config.demoOnly)) throw new Error('Bulk Engine is locked to Demo. Explicit real-account activation is required.');
    this.active=true; this.detector.reset(); this.seen.clear(); this.lastBatchAt=0; this.onEvent({type:'ready',detail:'Bulk Engine listening for consecutive digits 3–9.'});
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
    if(Date.now()-this.lastBatchAt<12000) { this.onEvent({type:'rejected',signal,detail:'Maximum batch frequency limit reached; wait before the next batch.'}); this.processing=false; return; }
    const {stake,count,balance,currency,market,payoutTargetMultiple}=this.config;
    let liveBalance=balance;
    try {
      const balanceResponse=await this.request({balance:1});
      const refreshed=Number(balanceResponse?.balance?.balance??balanceResponse?.balance?.amount);
      if(!Number.isFinite(refreshed)) throw new Error('Deriv did not return a readable live balance.');
      liveBalance=refreshed; this.config.balance=refreshed;
    } catch(error) { this.onEvent({type:'rejected',signal,detail:error instanceof Error?error.message:'Unable to refresh live balance.'}); this.processing=false; return; }
    const risk=validateBulkRisk({stake,count,balance:liveBalance});
    if(!risk.allowed) { this.onEvent({type:'rejected',signal,detail:risk.reason}); this.processing=false; return; }
    this.lastBatchAt=Date.now();
    const records=this.tracker.begin(signal.id,count);
    this.onEvent({type:'signal_detected',signal,records});
    let spent=0;
    try {
      for(let index=1;index<=count;index++) {
        if(!this.active) throw new Error('Engine stopped before the next purchase.');
        const balanceCheck=await this.request({balance:1});
        const currentBalance=Number(balanceCheck?.balance?.balance??balanceCheck?.balance?.amount);
        if(!Number.isFinite(currentBalance)||currentBalance<stake) throw new Error('Live balance is unavailable or cannot cover the next purchase.');
        this.config.balance=currentBalance;
        const started=Date.now();
        const candidate=await this.proposals.requestFresh({amount:stake,currency,symbol:market,contractType:'DIGITMATCH',duration:1,durationUnit:'t',barrier:signal.digit});
        if(!this.active) throw new Error('Engine stopped before purchase confirmation.');
        if(Math.abs(candidate.cost-stake)>0.0000001) throw new Error('Deriv quote does not match the configured individual stake; purchase skipped.');
        if(candidate.netProfitMultiple<payoutTargetMultiple) throw new Error('Net-profit target not met; purchase skipped.');
        if(spent+candidate.cost>risk.required+0.0000001||candidate.cost>currentBalance||spent+candidate.cost>liveBalance) throw new Error('Fresh proposal exceeds the prevalidated batch budget or current balance.');
        this.tracker.update(signal.id,index,{status:'proposal_validated',cost:candidate.cost,latencyMs:Date.now()-started});
        this.onEvent({type:'proposal_validated',signal,detail:'DIGITMATCH · '+market+' · 1 tick · quoted payout '+candidate.payout.toFixed(2)+' · potential net profit '+candidate.netProfit.toFixed(2),latencyMs:Date.now()-started});
        // No retry after a timeout or ambiguous response: it could duplicate a purchase.
        const buy=await this.request({buy:candidate.quote.id,price:candidate.cost});
        const contractId=buy?.buy?.contract_id;
        if(!contractId) throw new Error(buy?.error?.message||'Deriv did not confirm a contract ID; remaining batch cancelled.');
        spent+=candidate.cost;
        const transactionId=buy?.buy?.transaction_id;
        this.tracker.update(signal.id,index,{status:'purchased',contractId:String(contractId),transactionId:transactionId?String(transactionId):undefined});
        this.onEvent({type:'purchased',signal,detail:'Purchase '+index+' confirmed · DIGITMATCH barrier '+signal.digit+' · contract '+contractId+(transactionId?' · transaction '+transactionId:' · transaction ID not supplied by API'),records:this.tracker.get(signal.id)});
        await this.request({proposal_open_contract:1,contract_id:contractId,subscribe:1});
      }
    } catch(error) {
      const detail=error instanceof Error?error.message:'Bulk execution failed.';
      const rows=this.tracker.get(signal.id);
      rows.filter(x=>x.status==='pending'||x.status==='proposal_validated').forEach(row=>this.tracker.update(signal.id,row.index,{status:'failed',error:detail}));
      this.onEvent({type:'batch_interrupted',signal,detail,records:this.tracker.get(signal.id)});
    } finally { this.processing=false; }
  }
  onSettlement(contract:any) {
    const contractId=String(contract?.contract_id??'');
    for(const item of this.tracker.all()) if(item.contractId===contractId) {
      const payout=Number(contract.sell_price??contract.payout??0);
      const profit=Number(contract.profit??(payout-Number(item.cost??0)));
      this.tracker.settle(item.signalId,item.index,payout,profit);
      this.onEvent({type:'settlement',signalId:item.signalId,detail:'Contract '+contractId+' settled.',records:this.tracker.get(item.signalId)});
      return;
    }
  }
  getHistory() { return this.tracker.all(); }
}
