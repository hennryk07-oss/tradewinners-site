import React, { useMemo, useState } from 'react';
import { Link } from 'react-router';
import './advanced-analysis-lab.scss';

type Report = { blocks: number; types: Array<[string, number]>; warnings: string[]; error?: string };
function inspectXml(source: string): Report {
    const doc = new DOMParser().parseFromString(source, 'application/xml');
    const parserError = doc.querySelector('parsererror');
    if (parserError) return { blocks: 0, types: [], warnings: [], error: parserError.textContent || 'Invalid XML.' };
    const nodes = Array.from(doc.getElementsByTagName('*'));
    const blocks = nodes.filter(node => node.tagName === 'block' || node.tagName === 'shadow');
    const counts = new Map<string, number>();
    blocks.forEach(node => { const type = node.getAttribute('type') || 'unknown'; counts.set(type, (counts.get(type) || 0) + 1); });
    const fields = nodes.filter(node => node.tagName === 'field').map(node => (node.getAttribute('name') || '') + ':' + (node.textContent || ''));
    const haystack = (Array.from(counts.keys()).join(' ') + ' ' + fields.join(' ')).toLowerCase();
    const warnings: string[] = [];
    if (!blocks.length) warnings.push('No Blockly blocks found. Check that this is a DBot XML export.');
    if (/martingale|recovery|multiplier/.test(haystack)) warnings.push('Recovery or stake-multiplier logic detected. Trace every loss path and calculate worst-case exposure.');
    if (/infinite|forever/.test(haystack)) warnings.push('A repeating loop appears. Verify stop conditions and API pacing.');
    if (/token|password|api_key|authorization/.test(haystack)) warnings.push('Credential-like field names detected. Never share XML containing API tokens or passwords.');
    if (!warnings.length) warnings.push('No obvious structural risk pattern detected. Static inspection cannot prove profitability or safety.');
    return { blocks: blocks.length, types: Array.from(counts.entries()).sort((a,b) => b[1]-a[1]), warnings };
}
const saveText = (name: string, text: string, type: string) => {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = name; anchor.click(); URL.revokeObjectURL(url);
};

export default function AdvancedAnalysisLab() {
    const [tab, setTab] = useState<'xml'|'digits'|'bulk'>('xml');
    const [xml, setXml] = useState('');
    const [report, setReport] = useState<Report|null>(null);
    const [digitsText, setDigitsText] = useState('');
    const [count, setCount] = useState('10');
    const [stake, setStake] = useState('0.35');
    const [parallel, setParallel] = useState('1');
    const [cap, setCap] = useState('5');
    const [notice, setNotice] = useState('');
    const digits = useMemo(() => (digitsText.match(/[0-9]/g) || []).map(Number), [digitsText]);
    const stats = useMemo(() => {
        const freq = Array.from({length:10}, (_,d) => digits.filter(x => x===d).length);
        const even = digits.filter(x => x%2===0).length;
        let run=0, longest=0, prev=-1;
        digits.forEach(d => { run=d===prev?run+1:1; prev=d; longest=Math.max(longest,run); });
        let current=0;
        for(let i=digits.length-1;i>=0 && digits[i]===digits[digits.length-1];i--) current++;
        return {freq, even, odd:digits.length-even, eligible:digits.filter(d=>d>=3&&d<=9).length, longest, current};
    }, [digits]);
    const plan = useMemo(() => {
        const n=Math.max(0,Math.floor(Number(count)||0)), s=Math.max(0,Number(stake)||0);
        const c=Math.max(1,Math.floor(Number(parallel)||1)), limit=Math.max(0,Number(cap)||0);
        const exposure=n*s;
        return {n,s,c,limit,exposure,waves:n?Math.ceil(n/c):0,valid:n>0&&s>0&&exposure<=limit};
    },[count,stake,parallel,cap]);
    const upload = (event: React.ChangeEvent<HTMLInputElement>) => {
        const file=event.target.files?.[0]; if(!file)return;
        if(file.size>2*1024*1024){setNotice('Choose an XML file smaller than 2 MB.');return;}
        const reader=new FileReader();
        reader.onload=()=>{setXml(String(reader.result||''));setReport(null);setNotice('XML loaded locally. Select Analyze XML.');};
        reader.onerror=()=>setNotice('Unable to read the selected file.');
        reader.readAsText(file); event.target.value='';
    };
    return <main className='seven-tools'>
        <header className='seven-tools__header'><Link to='/bots'>← Trading workspace</Link><Link to='/'><img src='/seven7-logo.svg' alt='SEVEN 7'/></Link><span>● LOCAL ANALYSIS</span></header>
        <section className='seven-tools__hero'><small>SEVEN 7 · ADVANCED TOOLS</small><h1>Advanced Analysis <em>Lab.</em></h1><p>Inspect DBot XML, study digit samples and calculate batch exposure in one workspace. Analysis describes supplied data; it does not predict random outcomes.</p></section>
        <nav className='seven-tools__tabs'><button className={tab==='xml'?'active':''} onClick={()=>setTab('xml')}>01 · XML Analyzer</button><button className={tab==='digits'?'active':''} onClick={()=>setTab('digits')}>02 · Digit Analysis</button><button className={tab==='bulk'?'active':''} onClick={()=>setTab('bulk')}>03 · Bulk Planner</button></nav>
        {tab==='xml'&&<section className='seven-tools__panel'>
            <div className='seven-tools__heading'><div><small>XML WORKBENCH</small><h2>DBot XML Inspector</h2><p>Upload or paste an XML export. Inspection happens locally in this browser.</p></div><label className='seven-tools__upload'>Upload XML<input type='file' accept='.xml,text/xml,application/xml' onChange={upload}/></label></div>
            <textarea className='seven-tools__xml' value={xml} onChange={e=>setXml(e.target.value)} placeholder='Paste your Deriv DBot XML here…' spellCheck={false}/>
            <div className='seven-tools__actions'><button className='primary' onClick={()=>{setReport(xml.trim()?inspectXml(xml):{blocks:0,types:[],warnings:[],error:'Paste or upload XML first.'});setNotice('Static XML inspection complete. No strategy was executed.');}}>Analyze XML</button><button disabled={!xml.trim()} onClick={()=>saveText('seven7-strategy.xml',xml,'application/xml')}>Export XML</button><button onClick={()=>{setXml('');setReport(null);}}>Clear</button></div>
            {report&&<div className='seven-tools__report'>{report.error?<p className='danger'>{report.error}</p>:<><div className='seven-tools__stats'><div><small>BLOCKS</small><b>{report.blocks}</b></div><div><small>BLOCK TYPES</small><b>{report.types.length}</b></div></div><div className='seven-tools__columns'><article><h3>Block inventory</h3>{report.types.map(([type,n])=><p key={type}><span>{type}</span><b>{n}</b></p>)}</article><article><h3>Inspection notes</h3>{report.warnings.map((w,i)=><p className='warning' key={i}>{w}</p>)}</article></div></>}</div>}
        </section>}
        {tab==='digits'&&<section className='seven-tools__panel'>
            <div className='seven-tools__heading'><div><small>MARKET DATA WORKBENCH</small><h2>Digit Distribution Analyzer</h2><p>Paste digits from your own tick history or exported sample, separated by spaces or commas.</p></div><b className='seven-tools__tag'>{digits.length} SAMPLES</b></div>
            <textarea className='seven-tools__digits' value={digitsText} onChange={e=>setDigitsText(e.target.value)} placeholder='3, 8, 1, 9, 4, 4, 0, 7, 2, 5…'/>
            <div className='seven-tools__actions'><button className='primary' onClick={()=>setNotice(digits.length?'Statistics refreshed from supplied sample.':'Enter digits from 0 to 9.')}>Analyze sample</button><button onClick={()=>setDigitsText('')}>Clear</button><button disabled={!digits.length} onClick={()=>saveText('seven7-digits.csv','index,digit\n'+digits.map((d,i)=>(i+1)+','+d).join('\n'),'text/csv')}>Export CSV</button></div>
            {digits.length>0&&<><div className='seven-tools__stats'><div><small>3–9 SHARE</small><b>{(stats.eligible/digits.length*100).toFixed(1)}%</b></div><div><small>EVEN / ODD</small><b>{stats.even} / {stats.odd}</b></div><div><small>LONGEST REPEAT</small><b>{stats.longest}</b></div></div><div className='seven-tools__bars'>{stats.freq.map((n,d)=><div key={d}><b>{n}</b><i><span style={{height:Math.max(3,n/Math.max(...stats.freq,1)*100)+'%'}}/></i><small>{d}</small></div>)}</div><p className='seven-tools__note'>Latest digit: {digits[digits.length-1]} · Current repeat run: {stats.current} · Frequency and repetition describe only this sample; they do not predict the next digit.</p></>}
        </section>}
        {tab==='bulk'&&<section className='seven-tools__panel'>
            <div className='seven-tools__heading'><div><small>EXECUTION RISK WORKBENCH</small><h2>Bulk Contract Planner</h2><p>Calculate batch size, concurrency and maximum stake exposure before execution.</p></div><b className='seven-tools__tag warning-tag'>DRY-RUN ONLY</b></div>
            <div className='seven-tools__form'>{[['Contracts',count,setCount,'1'],['Stake per contract (USD)',stake,setStake,'0.01'],['Max concurrent',parallel,setParallel,'1'],['Exposure cap (USD)',cap,setCap,'0.01']].map(([label,value,setter,min]:any)=><label key={label}>{label}<input type='number' min={min} step='0.01' value={value} onChange={e=>setter(e.target.value)}/></label>)}</div>
            <div className='seven-tools__stats four'><div><small>CONTRACTS</small><b>{plan.n}</b></div><div><small>TOTAL EXPOSURE</small><b>{'$'+plan.exposure.toFixed(2)}</b></div><div><small>EXECUTION WAVES</small><b>{plan.waves}</b></div><div><small>CONCURRENCY</small><b>{plan.c}</b></div></div>
            <p className={plan.valid?'seven-tools__safe':'seven-tools__unsafe'}>{plan.valid?'Plan is within the configured cap. Calculation only; no Deriv orders are sent.':'Plan blocked: verify contract count, stake and exposure cap before proceeding.'}</p>
            <div className='seven-tools__actions'><button className='primary' onClick={()=>setNotice(plan.valid?'Dry-run validated. No orders were placed.':'Dry-run failed risk checks.')}>Validate dry run</button><button onClick={()=>{setCount('10');setStake('0.35');setParallel('1');setCap('5');}}>Reset</button></div>
            <p className='seven-tools__note'>Live bulk execution is not enabled here. It requires a separately tested Deriv order queue, duplicate-order protection, account-level loss limits, settlement reconciliation and explicit confirmation before any real-money order.</p>
        </section>}
        {notice&&<p className='seven-tools__notice' role='status'>{notice}</p>}
        <footer className='seven-tools__footer'><span>SEVEN 7 ADVANCED ANALYSIS LAB</span><Link to='/bots'>Return to bot selector ↗</Link></footer>
    </main>;
}
