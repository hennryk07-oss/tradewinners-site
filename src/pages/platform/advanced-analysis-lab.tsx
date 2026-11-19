import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import './advanced-analysis-lab.scss';

type TickMessage = { msg_type?: string; tick?: { quote?: number; epoch?: number; pip_size?: number; symbol?: string }; error?: { message?: string } };
const APP_ID = process.env.NEXT_PUBLIC_DERIV_APP_ID || '34ZkCrLF2vSsE35nuxJoy';
const MARKETS = [
    { value: 'R_10', label: 'Volatility 10 Index' },
    { value: 'R_25', label: 'Volatility 25 Index' },
    { value: 'R_50', label: 'Volatility 50 Index' },
    { value: 'R_75', label: 'Volatility 75 Index' },
    { value: 'R_100', label: 'Volatility 100 Index' },
    { value: '1HZ10V', label: 'Volatility 10 (1s) Index' },
    { value: '1HZ25V', label: 'Volatility 25 (1s) Index' },
    { value: '1HZ50V', label: 'Volatility 50 (1s) Index' },
    { value: '1HZ75V', label: 'Volatility 75 (1s) Index' },
    { value: '1HZ100V', label: 'Volatility 100 (1s) Index' },
];
const saveText = (name: string, value: string, type: string) => {
    const url = URL.createObjectURL(new Blob([value], { type }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    URL.revokeObjectURL(url);
};
const digitOf = (quote: number, pipSize = 2) => {
    const fixed = Number(quote).toFixed(Math.max(0, Math.min(10, pipSize)));
    return Number(fixed.replace('.', '').slice(-1));
};

type ToolCard = { name: string; category: string; description: string; status: 'LIVE' | 'AVAILABLE' | 'IN DEVELOPMENT'; href?: string; action?: string };
const toolCards: ToolCard[] = [
    { name: 'SEVEN 7 Live Digit Scanner', category: 'Market Scanners', description: 'Stream live Deriv ticks, inspect last-digit frequency, repetition and 3–9 share. Statistics are descriptive, not forecasts.', status: 'LIVE', action: 'Open live scanner' },
    { name: 'Digit Distribution Lab', category: 'AI & Analysis', description: 'Analyze a supplied digit sample, compare all ten digits and export the results as CSV.', status: 'LIVE', action: 'Open digit lab' },
    { name: 'Bulk Contract Risk Planner', category: 'Bots & Automation', description: 'Calculate contract count, execution waves and maximum planned stake exposure before placing orders.', status: 'LIVE', action: 'Open risk planner' },
    { name: 'SEVEN 7 Smart Trader', category: 'AI & Analysis', description: 'Open the existing SEVEN 7 analysis terminal and review its supported Deriv contract workflow.', status: 'AVAILABLE', href: '/smart-trader', action: 'Open Smart Trader' },
    { name: 'Deriv Bot Workspace', category: 'Bots & Automation', description: 'Open the current SEVEN 7 bot workspace. Review the selected strategy and risk settings before use.', status: 'AVAILABLE', href: '/bot', action: 'Open bot workspace' },
    { name: 'Account & Funds', category: 'Account', description: 'View the SEVEN 7 funds dashboard and the currently implemented account actions.', status: 'AVAILABLE', href: '/funds', action: 'Open funds' },
    { name: 'TriMesh-style Digit Match AI', category: 'AI & Analysis', description: 'A dedicated multi-layer digit-match analysis and assisted execution workspace is not implemented yet.', status: 'IN DEVELOPMENT' },
    { name: 'Surge-style Even/Odd & Rise/Fall Scanner', category: 'Market Scanners', description: 'Dedicated parity and direction scanners with qualified entry-state handling are not implemented yet.', status: 'IN DEVELOPMENT' },
    { name: 'DualEdge-style Over/Under AI', category: 'AI & Analysis', description: 'A separate Over/Under analysis workspace with its own contract verification and controls is not implemented yet.', status: 'IN DEVELOPMENT' },
    { name: 'Market Regime Intelligence', category: 'Market Scanners', description: 'Monitor live Deriv ticks, measure volatility and market stability, and identify when conditions warrant caution or standing aside.', status: 'AVAILABLE', href: '/tools/market-regime', action: 'Open market monitor' },
    { name: 'Entry Scanner', category: 'Market Scanners', description: 'Monitor live Deriv ticks across the permitted Over 3–9 digit range and apply Market Regime checks. Analysis-only; no trade execution.', status: 'AVAILABLE', href: '/tools/entry-scanner', action: 'Open entry scanner' },
    { name: 'EVEN Radar & EO Analysis', category: 'Market Scanners', description: 'Dedicated parity-pressure analysis and configurable EVEN-focused monitoring are not implemented yet.', status: 'IN DEVELOPMENT' },
    { name: 'Over/Under Pro', category: 'Market Scanners', description: 'A dedicated barrier and digit-distribution workspace is not implemented yet.', status: 'IN DEVELOPMENT' },
    { name: 'Matrix Trader & Only Ups/Downs', category: 'Bots & Automation', description: 'Dedicated matrix and directional-contract workspaces are not implemented yet.', status: 'IN DEVELOPMENT' },
    { name: 'Manual Deriv Trading Terminal', category: 'Manual Trading', description: 'A separate manual terminal with full chart, indicator and contract controls is not implemented yet.', status: 'IN DEVELOPMENT' },
    { name: 'TradingView-style Charts', category: 'Manual Trading', description: 'An embedded charting workspace with indicators and market selection is not implemented yet.', status: 'IN DEVELOPMENT' },
];

export default function AdvancedAnalysisLab() {
    const [activeTab, setActiveTab] = useState<'overview' | 'scanner' | 'digits' | 'bulk'>(() => {
        const workspace = new URLSearchParams(window.location.search).get('workspace');
        return workspace === 'scanner' || workspace === 'digits' || workspace === 'bulk' ? workspace : 'overview';
    });
    const [category, setCategory] = useState('All tools');
    const [market, setMarket] = useState('R_100');
    const [connection, setConnection] = useState<'disconnected' | 'connecting' | 'connected' | 'error'>('disconnected');
    const [liveDigits, setLiveDigits] = useState<number[]>([]);
    const [lastQuote, setLastQuote] = useState<number | null>(null);
    const [lastTickTime, setLastTickTime] = useState<number | null>(null);
    const [scannerError, setScannerError] = useState('');
    const socketRef = useRef<WebSocket | null>(null);
    const [sampleText, setSampleText] = useState('');
    const [count, setCount] = useState('10');
    const [stake, setStake] = useState('0.35');
    const [parallel, setParallel] = useState('1');
    const [cap, setCap] = useState('5');
    const [notice, setNotice] = useState('');

    const sampleDigits = useMemo(() => (sampleText.match(/[0-9]/g) || []).map(Number), [sampleText]);
    const liveStats = useMemo(() => {
        const frequency = Array.from({ length: 10 }, (_, digit) => liveDigits.filter(value => value === digit).length);
        const eligible = liveDigits.filter(value => value >= 3 && value <= 9).length;
        let longest = 0;
        let run = 0;
        let previous = -1;
        liveDigits.forEach(value => { run = value === previous ? run + 1 : 1; previous = value; longest = Math.max(longest, run); });
        return { frequency, eligible, longest, even: liveDigits.filter(value => value % 2 === 0).length };
    }, [liveDigits]);
    const sampleStats = useMemo(() => {
        const frequency = Array.from({ length: 10 }, (_, digit) => sampleDigits.filter(value => value === digit).length);
        const even = sampleDigits.filter(value => value % 2 === 0).length;
        let longest = 0;
        let run = 0;
        let previous = -1;
        sampleDigits.forEach(value => { run = value === previous ? run + 1 : 1; previous = value; longest = Math.max(longest, run); });
        return { frequency, even, longest, eligible: sampleDigits.filter(value => value >= 3 && value <= 9).length };
    }, [sampleDigits]);
    const plan = useMemo(() => {
        const contracts = Math.max(0, Math.floor(Number(count) || 0));
        const amount = Math.max(0, Number(stake) || 0);
        const concurrency = Math.max(1, Math.floor(Number(parallel) || 1));
        const exposureCap = Math.max(0, Number(cap) || 0);
        const exposure = contracts * amount;
        return { contracts, amount, concurrency, exposureCap, exposure, waves: contracts ? Math.ceil(contracts / concurrency) : 0, valid: contracts > 0 && amount > 0 && exposure <= exposureCap };
    }, [count, stake, parallel, cap]);

    const disconnect = () => {
        if (socketRef.current) {
            socketRef.current.onclose = null;
            socketRef.current.close();
            socketRef.current = null;
        }
        setConnection('disconnected');
    };
    const connect = () => {
        disconnect();
        setScannerError('');
        setLiveDigits([]);
        setLastQuote(null);
        setConnection('connecting');
        try {
            const socket = new WebSocket('wss://ws.derivws.com/websockets/v3?app_id=' + encodeURIComponent(APP_ID));
            socketRef.current = socket;
            socket.onopen = () => socket.send(JSON.stringify({ ticks: market, subscribe: 1 }));
            socket.onmessage = event => {
                const message = JSON.parse(String(event.data)) as TickMessage;
                if (message.error) {
                    setScannerError(message.error.message || 'Deriv rejected the tick subscription.');
                    setConnection('error');
                    if (socketRef.current) { socketRef.current.onclose = null; socketRef.current.close(); socketRef.current = null; }
                    return;
                }
                if (message.msg_type === 'tick' && message.tick?.quote !== undefined) {
                    const digit = digitOf(message.tick.quote, message.tick.pip_size ?? 2);
                    setLastQuote(message.tick.quote);
                    setLastTickTime(message.tick.epoch ?? Date.now() / 1000);
                    setLiveDigits(current => [...current, digit].slice(-500));
                    setConnection('connected');
                }
            };
            socket.onerror = () => { setScannerError('Connection failed. Check your internet connection and try again.'); setConnection('error'); if (socketRef.current === socket) { socketRef.current = null; socket.onclose = null; socket.close(); } };
            socket.onclose = () => { if (socketRef.current === socket) { socketRef.current = null; setConnection('disconnected'); } };
        } catch {
            setScannerError('Unable to open a Deriv market-data connection.');
            setConnection('error');
        }
    };
    useEffect(() => () => {
        if (socketRef.current) {
            socketRef.current.onclose = null;
            socketRef.current.close();
        }
    }, []);

    const categories = ['All tools', 'AI & Analysis', 'Market Scanners', 'Bots & Automation', 'Manual Trading', 'Account'];
    const visibleTools = toolCards.filter(tool => category === 'All tools' || tool.category === category);
    const statusLabel = connection === 'connected' ? 'LIVE DATA CONNECTED' : connection === 'connecting' ? 'CONNECTING TO DERIV' : connection === 'error' ? 'CONNECTION ERROR' : 'NOT CONNECTED';

    return <main className='seven-tools'>
        <header className='seven-tools__header'>
            <Link to='/bots'>← Trading workspace</Link>
            <Link to='/'><img src='/seven7-logo.svg' alt='SEVEN 7' /></Link>
            <span>● SEVEN 7 TOOLS</span>
        </header>
        <section className='seven-tools__hero'>
            <small>SEVEN 7 · TRADING TECHNOLOGY</small>
            <h1>One hub. <em>Every tool.</em></h1>
            <p>Explore market analysis, live digit monitoring, bot workspaces and risk planning. Start with demo, understand each tool and stay in control of every trade.</p>
            <div className='seven-tools__hero-actions'>
                <button className='primary' onClick={() => setActiveTab('scanner')}>Launch live scanner</button>
                <button onClick={() => setActiveTab('overview')}>Explore all tools</button>
            </div>
        </section>
        <nav className='seven-tools__tabs' aria-label='Tool workspace'>
            <button className={activeTab === 'overview' ? 'active' : ''} onClick={() => setActiveTab('overview')}>Explore tools</button>
            <button className={activeTab === 'scanner' ? 'active' : ''} onClick={() => setActiveTab('scanner')}>Live digit scanner</button>
            <button className={activeTab === 'digits' ? 'active' : ''} onClick={() => setActiveTab('digits')}>Digit analysis</button>
            <button className={activeTab === 'bulk' ? 'active' : ''} onClick={() => setActiveTab('bulk')}>Bulk risk planner</button>
        </nav>

        {activeTab === 'overview' && <>
            <section className='seven-tools__catalog-head'><div><small>THE SEVEN 7 ECOSYSTEM</small><h2>Choose your workspace.</h2><p>Open an available SEVEN 7 workspace or explore tools in development. No tool guarantees a profitable outcome.</p></div><span>{toolCards.length} TOOLS & WORKSPACES</span></section>
            <div className='seven-tools__filters'>{categories.map(item => <button key={item} className={category === item ? 'active' : ''} onClick={() => setCategory(item)}>{item}</button>)}</div>
            <section className='seven-tools__catalog'>
                {visibleTools.map((tool, index) => <article className='seven-tools__tool-card' key={tool.name}>
                    <div className='seven-tools__tool-meta'><span>{tool.category.toUpperCase()}</span><b className={'status status--' + tool.status.toLowerCase().replace(/\s+/g, '-')}>{tool.status}</b></div>
                    <div className='seven-tools__tool-icon'>{String(index + 1).padStart(2, '0')}</div>
                    <h3>{tool.name}</h3><p>{tool.description}</p>
                    {tool.status === 'LIVE' ? <button className='tool-link' onClick={() => setActiveTab(tool.name.includes('Scanner') ? 'scanner' : tool.name.includes('Lab') ? 'digits' : 'bulk')}>{tool.action} ↗</button>
                        : tool.href ? <Link className='tool-link' to={tool.href}>{tool.action} ↗</Link>
                            : <span className='tool-disabled'>Workspace not yet available</span>}
                </article>)}
            </section>
        </>}

        {activeTab === 'scanner' && <section className='seven-tools__panel'>
            <div className='seven-tools__heading'><div><small>LIVE MARKET DATA · DERIV</small><h2>Live Digit Scanner</h2><p>Subscribe to public Deriv tick data and monitor the last digit of each received quote. No trading orders are sent.</p></div><b className='seven-tools__tag'>{statusLabel}</b></div>
            <div className='seven-tools__scanner-controls'><label>Market<select value={market} onChange={event => { setMarket(event.target.value); disconnect(); setLiveDigits([]); }} disabled={connection === 'connecting' || connection === 'connected'}>{MARKETS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
                {connection === 'connected' || connection === 'connecting' ? <button onClick={disconnect}>Stop scanner</button> : <button className='primary' onClick={connect}>Connect live data</button>}
                <button onClick={() => { setLiveDigits([]); setLastQuote(null); }}>Reset sample</button>
            </div>
            {scannerError && <p className='seven-tools__unsafe'>{scannerError}</p>}
            <div className='seven-tools__stats four'><div><small>TICKS RECEIVED</small><b>{liveDigits.length}</b></div><div><small>LATEST QUOTE</small><b>{lastQuote === null ? '—' : lastQuote}</b></div><div><small>3–9 SHARE</small><b>{liveDigits.length ? (liveStats.eligible / liveDigits.length * 100).toFixed(1) + '%' : '—'}</b></div><div><small>LONGEST REPEAT</small><b>{liveStats.longest}</b></div></div>
            <div className='seven-tools__bars'>{liveStats.frequency.map((value, digit) => <div key={digit}><b>{value}</b><i><span style={{ height: Math.max(3, value / Math.max(...liveStats.frequency, 1) * 100) + '%' }} /></i><small>{digit}</small></div>)}</div>
            <p className='seven-tools__note'>Last tick time: {lastTickTime ? new Date(lastTickTime * 1000).toLocaleTimeString() : 'Waiting for data'} · Sample is limited to the latest 500 ticks received in this browser. Frequency, repeats and 3–9 share are historical descriptions, not predictive signals.</p>
        </section>}

        {activeTab === 'digits' && <section className='seven-tools__panel'>
            <div className='seven-tools__heading'><div><small>MARKET DATA WORKBENCH</small><h2>Digit Distribution Analyzer</h2><p>Paste digits from a tick sample. The analysis runs locally in this browser.</p></div><b className='seven-tools__tag'>{sampleDigits.length} SAMPLES</b></div>
            <textarea className='seven-tools__digits' value={sampleText} onChange={event => setSampleText(event.target.value)} placeholder='3, 8, 1, 9, 4, 4, 0, 7, 2, 5…' />
            <div className='seven-tools__actions'><button onClick={() => setSampleText('')}>Clear sample</button><button disabled={!sampleDigits.length} onClick={() => saveText('seven7-digit-sample.csv', 'index,digit\n' + sampleDigits.map((digit, index) => (index + 1) + ',' + digit).join('\n'), 'text/csv')}>Export CSV</button></div>
            {sampleDigits.length > 0 && <><div className='seven-tools__stats'><div><small>3–9 SHARE</small><b>{(sampleStats.eligible / sampleDigits.length * 100).toFixed(1)}%</b></div><div><small>EVEN / ODD</small><b>{sampleStats.even} / {sampleDigits.length - sampleStats.even}</b></div><div><small>LONGEST REPEAT</small><b>{sampleStats.longest}</b></div></div><div className='seven-tools__bars'>{sampleStats.frequency.map((value, digit) => <div key={digit}><b>{value}</b><i><span style={{ height: Math.max(3, value / Math.max(...sampleStats.frequency, 1) * 100) + '%' }} /></i><small>{digit}</small></div>)}</div></>}
            <p className='seven-tools__note'>A digit sample is descriptive only. Random digit history does not establish the probability of the next tick.</p>
        </section>}

        {activeTab === 'bulk' && <section className='seven-tools__panel'>
            <div className='seven-tools__heading'><div><small>EXECUTION RISK WORKBENCH</small><h2>Bulk Contract Risk Planner</h2><p>Estimate total planned stake exposure, batch waves and concurrency before execution.</p></div><b className='seven-tools__tag warning-tag'>DRY-RUN ONLY</b></div>
            <div className='seven-tools__form'>{[['Contracts', count, setCount, '1'], ['Stake per contract (USD)', stake, setStake, '0.01'], ['Max concurrent', parallel, setParallel, '1'], ['Exposure cap (USD)', cap, setCap, '0.01']].map(([label, value, setter, min]: any) => <label key={label}>{label}<input type='number' min={min} step='0.01' value={value} onChange={event => setter(event.target.value)} /></label>)}</div>
            <div className='seven-tools__stats four'><div><small>CONTRACTS</small><b>{plan.contracts}</b></div><div><small>TOTAL EXPOSURE</small><b>{'$' + plan.exposure.toFixed(2)}</b></div><div><small>EXECUTION WAVES</small><b>{plan.waves}</b></div><div><small>CONCURRENCY</small><b>{plan.concurrency}</b></div></div>
            <p className={plan.valid ? 'seven-tools__safe' : 'seven-tools__unsafe'}>{plan.valid ? 'Plan is within the configured exposure cap. This is a calculation only; no Deriv orders are sent.' : 'Plan blocked: check the contract count, stake and exposure cap.'}</p>
            <div className='seven-tools__actions'><button onClick={() => setNotice(plan.valid ? 'Dry-run validated. No orders were placed.' : 'Dry-run failed risk checks.')}>Validate dry run</button><button onClick={() => { setCount('10'); setStake('0.35'); setParallel('1'); setCap('5'); }}>Reset</button></div>
            <p className='seven-tools__note'>Live bulk execution is not enabled. It must be built against the existing Deriv order and settlement services with duplicate-order protection, market-regime gates, hard loss limits and explicit confirmation.</p>
        </section>}
        {notice && <p className='seven-tools__notice' role='status'>{notice}</p>}
        <section className='seven-tools__risk'><b>RISK NOTICE</b><p>SEVEN 7 is independent software, not a broker. Trading can result in the loss of your capital. Market statistics and automated tools do not guarantee results. Practise on demo and only risk money you can afford to lose.</p></section>
        <footer className='seven-tools__footer'><span>SEVEN 7 · TRADING TECHNOLOGY</span><Link to='/bots'>Return to bot selector ↗</Link></footer>
    </main>;
}
