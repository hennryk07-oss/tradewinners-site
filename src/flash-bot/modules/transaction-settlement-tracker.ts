export type BulkPurchaseRecord = { index: number; contractId?: string; transactionId?: string; status: 'pending'|'proposal_validated'|'purchased'|'settled'|'failed'; cost?: number; payout?: number; netProfit?: number; error?: string; latencyMs?: number };
export class TransactionSettlementTracker {
  private records = new Map<string, BulkPurchaseRecord[]>();
  begin(signalId: string, count: number) { const rows = Array.from({length:count},(_,i)=>({index:i+1,status:'pending' as const})); this.records.set(signalId,rows); return rows; }
  update(signalId: string, index: number, patch: Partial<BulkPurchaseRecord>) {
    const rows=this.records.get(signalId); if(!rows) return;
    const at=rows.findIndex(x=>x.index===index); if(at>=0) rows[at]={...rows[at],...patch};
  }
  get(signalId: string) { return (this.records.get(signalId)||[]).map(x=>({...x})); }
  all() { return Array.from(this.records.entries()).flatMap(([signalId,rows])=>rows.map(row=>({signalId,...row}))).slice(-60); }
  settle(signalId: string, index: number, payout: number, profit: number) { this.update(signalId,index,{status:'settled',payout,netProfit:profit}); }
}
