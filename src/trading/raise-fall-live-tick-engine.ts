type Tick = { quote: number; epoch: number; pip_size: number; digit: number };
type Socket = WebSocket;
type State = { storage: { get<T>(key:string):Promise<T|undefined>; put<T>(key:string,value:T):Promise<void>; setAlarm(time:number):Promise<void> } };
type Snapshot = { symbol:string; status:'connecting'|'live'|'reconnecting'|'stopped'; ticks:Tick[]; updated_at:string; reconnect_attempts:number };
const ALLOWED = new Set(['R_10','R_25','R_50','R_75','R_100','1HZ10V','1HZ15V','1HZ25V','1HZ30V','1HZ50V','1HZ75V','1HZ90V','1HZ100V']);
const MAX_TICKS = 300;
const RECONNECT_MS = 5000;
const digitOf = (quote:number, precision:number) => {
  if (!Number.isFinite(quote) || !Number.isInteger(precision) || precision < 0 || precision > 8) return null;
  const fixed = quote.toFixed(precision);
  const digit = Number(fixed.replace('.','').slice(-1));
  return Number.isInteger(digit) && digit >= 0 && digit <= 9 ? digit : null;
};
/**
 * Public, read-only Deriv tick collector. It never authorizes accounts or places trades.
 * One object per symbol keeps the upstream stream shared by terminal viewers.
 */
export class RaiseFallLiveTickEngine {
  private socket: Socket | null = null;
  private readonly storage: State['storage'];
  constructor(state: State) { this.storage = state.storage; }
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const symbol = url.searchParams.get('symbol') || '';
    if (!ALLOWED.has(symbol)) return Response.json({ error:'Unsupported Deriv market.' }, { status:400 });
    const action = url.searchParams.get('action') || 'snapshot';
    let snapshot = await this.read(symbol);
    if (action === 'start' && (!snapshot || snapshot.status === 'stopped' || this.socket?.readyState !== WebSocket.OPEN)) {
      snapshot = { symbol, status:'connecting', ticks:snapshot?.ticks || [], updated_at:new Date().toISOString(), reconnect_attempts:snapshot?.reconnect_attempts || 0 };
      await this.storage.put('snapshot', snapshot);
      await this.connect(symbol, snapshot);
    }
    if (!snapshot) snapshot = { symbol, status:'stopped', ticks:[], updated_at:new Date().toISOString(), reconnect_attempts:0 };
    const fresh = await this.read(symbol) || snapshot;
    return Response.json({ ...fresh, latest_tick:fresh.ticks[fresh.ticks.length-1] || null, execution_authority:'none', orders_submitted:false }, { headers:{'cache-control':'no-store'} });
  }
  async alarm(): Promise<void> {
    const snapshot = await this.storage.get<Snapshot>('snapshot');
    if (!snapshot || snapshot.status === 'stopped') return;
    if (this.socket?.readyState === WebSocket.OPEN) { await this.storage.setAlarm(Date.now()+30000); return; }
    snapshot.status='reconnecting'; snapshot.reconnect_attempts++; snapshot.updated_at=new Date().toISOString();
    await this.storage.put('snapshot',snapshot);
    await this.connect(snapshot.symbol,snapshot);
  }
  private async connect(symbol:string, snapshot:Snapshot):Promise<void> {
    try {
      const socket = new WebSocket('wss://ws.derivws.com/websockets/v3?app_id=351cxvdGd2hNjSeFppaO4');
      this.socket=socket;
      socket.addEventListener('open',()=>{
        if(this.socket!==socket)return;
        snapshot.status='live'; snapshot.updated_at=new Date().toISOString();
        void this.storage.put('snapshot',snapshot);
        socket.send(JSON.stringify({ticks_history:symbol,count:MAX_TICKS,end:'latest',style:'ticks',subscribe:1,req_id:1}));
        void this.storage.setAlarm(Date.now()+30000);
      });
      socket.addEventListener('message',event=>{
        if(this.socket!==socket||typeof event.data!=='string')return;
        let data:Record<string,any>; try{data=JSON.parse(event.data) as Record<string,any>;}catch{return;}
        if(data.error){snapshot.status='reconnecting';snapshot.updated_at=new Date().toISOString();void this.storage.put('snapshot',snapshot);void this.storage.setAlarm(Date.now()+RECONNECT_MS);return;}
        if(data.history&&Array.isArray(data.history.prices)){
          const precision=Number(data.pip_size);
          const history:Tick[]=data.history.prices.map((raw:unknown,i:number)=>{
            const quote=Number(raw),epoch=Number(data.history.times?.[i]),digit=digitOf(quote,precision);
            return digit===null||!Number.isSafeInteger(epoch)?null:{quote,epoch,pip_size:precision,digit};
          }).filter((tick:Tick|null):tick is Tick=>!!tick);
          snapshot.ticks=history.slice(-MAX_TICKS);snapshot.status='live';snapshot.updated_at=new Date().toISOString();void this.storage.put('snapshot',snapshot);return;
        }
        const tick=data.tick;if(!tick||tick.symbol!==symbol)return;
        const quote=Number(tick.quote),epoch=Number(tick.epoch),precision=Number(tick.pip_size),digit=digitOf(quote,precision);
        if(digit===null||!Number.isSafeInteger(epoch)||epoch<0)return;
        const last=snapshot.ticks[snapshot.ticks.length-1];if(last&&epoch<=last.epoch)return;
        snapshot.ticks=[...snapshot.ticks,{quote,epoch,pip_size:precision,digit}].slice(-MAX_TICKS);
        snapshot.status='live';snapshot.updated_at=new Date().toISOString();void this.storage.put('snapshot',snapshot);
      });
      const reconnect=()=>{if(this.socket!==socket)return;this.socket=null;snapshot.status='reconnecting';snapshot.reconnect_attempts++;snapshot.updated_at=new Date().toISOString();void this.storage.put('snapshot',snapshot);void this.storage.setAlarm(Date.now()+RECONNECT_MS);};
      socket.addEventListener('close',reconnect);socket.addEventListener('error',reconnect);
    } catch {
      snapshot.status='reconnecting';snapshot.reconnect_attempts++;snapshot.updated_at=new Date().toISOString();
      await this.storage.put('snapshot',snapshot);await this.storage.setAlarm(Date.now()+RECONNECT_MS);
    }
  }
  private async read(symbol:string):Promise<Snapshot|null>{const value=await this.storage.get<Snapshot>('snapshot');return value?.symbol===symbol?value:null;}
}
