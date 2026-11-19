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

type ToolCard = { name: string; category: string; description: string; status: 'LIVE' | 'AVAILABLE' | 'IN DEVELOPMENT'; href?: string; action?: string; workspace?: 'scanner' | 'digits' | 'bulk' | 'matches' | 'parity' | 'overunder' | 'direction' | 'matrix'; external?: boolean };
const toolCards: ToolCard[] = [
    { name: 'SEVEN 7 Live Digit Scanner', category: 'Market Scanners', description: 'Stream live Deriv ticks, inspect last-digit frequency, repetition and 3–9 share. Statistics are descriptive, not forecasts.', status: 'LIVE', action: 'Open live scanner', workspace: 'scanner' },
    { name: 'Digit Distribution Lab', category: 'AI & Analysis', description: 'Analyze a supplied digit sample, compare all ten digits and export the results as CSV.', status: 'LIVE', action: 'Open digit lab', workspace: 'digits' },
    { name: 'Bulk Contract Risk Planner', category: 'Bots & Automation', description: 'Calculate contract count, execution waves and maximum planned stake exposure before placing orders.', status: 'LIVE', action: 'Open risk planner', workspace: 'bulk' },
    { name: 'SEVEN 7 Smart Trader', category: 'AI & Analysis', description: 'Open the existing SEVEN 7 analysis terminal and review its supported Deriv contract workflow.', status: 'AVAILABLE', href: '/smart-trader', action: 'Open Smart Trader' },
    { name: 'Match Assisted Workflow', category: 'AI & Analysis', description: 'Open Smart Trader with Digit Match selected, fixed stake controls, proposal validation and demo-only execution.', status: 'AVAILABLE', href: '/smart-trader?contract=DIGITMATCH&barrier=7', action: 'Open Match workflow' },
    { name: 'Over Assisted Workflow', category: 'AI & Analysis', description: 'Open Smart Trader with Digit Over selected and its barrier preset for review before demo execution.', status: 'AVAILABLE', href: '/smart-trader?contract=DIGITOVER&barrier=2', action: 'Open Over workflow' },
    { name: 'Under Assisted Workflow', category: 'AI & Analysis', description: 'Open Smart Trader with Digit Under selected and its barrier preset for review before demo execution.', status: 'AVAILABLE', href: '/smart-trader?contract=DIGITUNDER&barrier=7', action: 'Open Under workflow' },
    { name: 'Only Ups Assisted Workflow', category: 'Bots & Automation', description: 'Open Smart Trader with CALL selected for the demo-only Rise workflow, using proposal validation and the shared regime gate.', status: 'AVAILABLE', href: '/smart-trader?contract=CALL', action: 'Open Only Ups' },
    { name: 'Only Downs Assisted Workflow', category: 'Bots & Automation', description: 'Open Smart Trader with PUT selected for the demo-only Fall workflow, using proposal validation and the shared regime gate.', status: 'AVAILABLE', href: '/smart-trader?contract=PUT', action: 'Open Only Downs' },
    { name: 'Deriv Bot Workspace', category: 'Bots & Automation', description: 'Open the current SEVEN 7 bot workspace. Review the selected strategy and risk settings before use.', status: 'AVAILABLE', href: '/bot', action: 'Open bot workspace' },
    { name: 'Account & Funds', category: 'Account', description: 'View the SEVEN 7 funds dashboard and the currently implemented account actions.', status: 'AVAILABLE', href: '/funds', action: 'Open funds' },
    { name: 'SEVEN 7 Digit Match Analyzer', category: 'AI & Analysis', description: 'Review match-digit frequency, sample size and rolling observations from live ticks or a supplied digit sample. Analysis only.', status: 'LIVE', action: 'Open match analyzer', workspace: 'matches' },
    { name: 'Parity & Direction Radar', category: 'Market Scanners', description: 'Monitor live Even/Odd balance and recent quote direction from the selected Deriv market. Historical observations are not predictions.', status: 'LIVE', action: 'Open parity radar', workspace: 'parity' },
    { name: 'SEVEN 7 Over/Under Analyzer', category: 'AI & Analysis', description: 'Compare observed digits above, below and equal to a selected barrier using the live sample. Analysis only.', status: 'LIVE', action: 'Open Over/Under analyzer', workspace: 'overunder' },
    { name: 'Market Regime Intelligence', category: 'Market Scanners', description: 'Monitor live Deriv ticks, measure volatility and market stability, and identify when conditions warrant caution or standing aside.', status: 'AVAILABLE', href: '/tools/market-regime', action: 'Open market monitor' },
    { name: 'Entry Scanner', category: 'Market Scanners', description: 'Monitor live Deriv ticks across the permitted Over 3–9 digit range and apply Market Regime checks. Analysis-only; no trade execution.', status: 'AVAILABLE', href: '/tools/entry-scanner', action: 'Open entry scanner' },
    { name: 'EVEN Radar & EO Analysis', category: 'Market Scanners', description: 'Inspect rolling even/odd counts, percentages and recent parity imbalance from live market data.', status: 'LIVE', action: 'Open parity radar', workspace: 'parity' },
    { name: 'Over/Under Pro', category: 'Market Scanners', description: 'Set a digit barrier and inspect the observed Over, Under and equals distribution in the current sample.', status: 'LIVE', action: 'Open Over/Under Pro', workspace: 'overunder' },
    { name: 'SEVEN 7 Strategy Matrix', category: 'AI & Analysis', description: 'Compare observed parity, digit-over barriers, match frequency and quote direction side by side from the same live sample. Analysis only.', status: 'LIVE', action: 'Open strategy matrix', workspace: 'matrix' },
    { name: 'Manual Deriv Trading Terminal', category: 'Manual Trading', description: 'Open Deriv’s official DTrader for manual contract selection and order placement. Deriv handles your account session and execution.', status: 'AVAILABLE', href: 'https://app.deriv.com/dtrader', external: true, action: 'Open Deriv DTrader' },
    { name: 'Deriv Chart Workspace', category: 'Manual Trading', description: 'Open the existing Deriv chart tab inside the SEVEN 7 bot builder. This is a charting workspace, not a trade signal.', status: 'AVAILABLE', href: '/bot#chart', action: 'Open Deriv charts' },
    { name: 'Rise / Fall Monitor', category: 'Market Scanners', description: 'Review upward, downward and unchanged quote movement from the selected live Deriv market.', status: 'LIVE', action: 'Open Rise / Fall monitor', workspace: 'direction' },
];

export default function AdvancedAnalysisLab() {
    const [activeTab, setActiveTab] = useState<'overview' | 'scanner' | 'digits' | 'bulk' | 'matches' | 'parity' | 'overunder' | 'direction' | 'matrix'>(() => {
        const workspace = new URLSearchParams(window.location.search).get('workspace');
        return workspace === 'scanner' || workspace === 'digits' || workspace === 'bulk' || workspace === 'matches' || workspace === 'parity' || workspace === 'overunder' || workspace === 'direction' || workspace === 'matrix' ? workspace : 'overview';
    });
    const [category, setCategory] = useState('All tools');
    const [market, setMarket] = useState('R_100');
    const [connection, setConnection] = useState<'disconnected' | 'connecting' | 'connected' | 'error'>('disconnected');
    const [liveDigits, setLiveDigits] = useState<number[]>([]);
    const [liveQuotes, setLiveQuotes] = useState<number[]>([]);
    const [matchDigit, setMatchDigit] = useState('7');
    const [overBarrier, setOverBarrier] = useState('2');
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
    const matchCount = liveDigits.filter(value => value === Number(matchDigit)).length;
    const overCount = liveDigits.filter(value => value > Number(overBarrier)).length;
    const underCount = liveDigits.filter(value => value < Number(overBarrier)).length;
    const equalCount = liveDigits.length - overCount - underCount;
    const parityOdd = liveDigits.length - liveStats.even;
    const directionStats = useMemo(() => {
        const moves = liveQuotes.slice(1).map((quote, index) => quote > liveQuotes[index] ? 'UP' : quote < liveQuotes[index] ? 'DOWN' : 'FLAT');
        return { up: moves.filter(move => move === 'UP').length, down: moves.filter(move => move === 'DOWN').length, flat: moves.filter(move => move === 'FLAT').length, last: moves[moves.length - 1] || 'WAITING' };
    }, [liveQuotes]);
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
        setLiveQuotes([]);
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
                    setLiveQuotes(current => [...current, Number(message.tick?.quote)].slice(-501));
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
            <button className={activeTab === 'matches' ? 'active' : ''} onClick={() => setActiveTab('matches')}>Digit Match</button>
            <button className={activeTab === 'parity' ? 'active' : ''} onClick={() => setActiveTab('parity')}>Even / Odd Radar</button>
            <button className={activeTab === 'overunder' ? 'active' : ''} onClick={() => setActiveTab('overunder')}>Over / Under</button>
            <button className={activeTab === 'direction' ? 'active' : ''} onClick={() => setActiveTab('direction')}>Rise / Fall</button>
            <button className={activeTab === 'matrix' ? 'active' : ''} onClick={() => setActiveTab('matrix')}>Strategy Matrix</button>
        </nav>

        {activeTab === 'overview' && <>
            <section className='seven-tools__catalog-head'><div><small>THE SEVEN 7 ECOSYSTEM</small><h2>Choose your workspace.</h2><p>Open an available SEVEN 7 workspace. Analysis results are descriptive and no tool guarantees a profitable outcome.</p></div><span>{toolCards.length} TOOLS & WORKSPACES</span></section>
            <div className='seven-tools__filters'>{categories.map(item => <button key={item} className={category === item ? 'active' : ''} onClick={() => setCategory(item)}>{item}</button>)}</div>
            <section className='seven-tools__catalog'>
                {visibleTools.map((tool, index) => <article className='seven-tools__tool-card' key={tool.name}>
                    <div className='seven-tools__tool-meta'><span>{tool.category.toUpperCase()}</span><b className={'status status--' + tool.status.toLowerCase().replace(/\s+/g, '-')}>{tool.status}</b></div>
                    <div className='seven-tools__tool-icon'>{String(index + 1).padStart(2, '0')}</div>
                    <h3>{tool.name}</h3><p>{tool.description}</p>
                    {tool.status === 'LIVE' ? <button className='tool-link' onClick={() => setActiveTab(tool.workspace || 'overview')}>{tool.action} ↗</button>
                        : tool.external && tool.href ? <a className='tool-link' href={tool.href} target='_blank' rel='noopener noreferrer'>{tool.action} ↗</a>
                            : tool.href ? <Link className='tool-link' to={tool.href}>{tool.action} ↗</Link>
                            : <span className='tool-disabled'>Workspace not yet available</span>}
                </article>)}
            </section>
        </>}

        {activeTab === 'scanner' && <section className='seven-tools__panel'>
            <div className='seven-tools__heading'><div><small>LIVE MARKET DATA · DERIV</small><h2>Live Digit Scanner</h2><p>Subscribe to public Deriv tick data and monitor the last digit of each received quote. No trading orders are sent.</p></div><b className='seven-tools__tag'>{statusLabel}</b></div>
            <div className='seven-tools__scanner-controls'><label>Market<select value={market} onChange={event => { setMarket(event.target.value); disconnect(); setLiveDigits([]); setLiveQuotes([]); }} disabled={connection === 'connecting' || connection === 'connected'}>{MARKETS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
                {connection === 'connected' || connection === 'connecting' ? <button onClick={disconnect}>Stop scanner</button> : <button className='primary' onClick={connect}>Connect live data</button>}
                <button onClick={() => { setLiveDigits([]); setLiveQuotes([]); setLastQuote(null); }}>Reset sample</button>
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

        {activeTab === 'matches' && <section className='seven-tools__panel'>
            <div className='seven-tools__heading'><div><small>DIGIT MATCH · LIVE OBSERVATIONS</small><h2>Digit Match Analyzer</h2><p>Choose a target digit and inspect how often it appeared in the current live sample. This does not estimate the next tick.</p></div><b className='seven-tools__tag'>{liveDigits.length} SAMPLES</b></div>
            <div className='seven-tools__scanner-controls'><label>Market<select value={market} onChange={event => { setMarket(event.target.value); disconnect(); setLiveDigits([]); setLiveQuotes([]); setLastTickTime(null); }} disabled={connection === 'connecting' || connection === 'connected'}>{MARKETS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>{connection === 'connected' || connection === 'connecting' ? <button onClick={disconnect}>Stop live data</button> : <button className='primary' onClick={connect}>Connect live data</button>}</div>
            <div className='seven-tools__scanner-controls'><label>Target digit<select value={matchDigit} onChange={event => setMatchDigit(event.target.value)}>{Array.from({ length: 10 }, (_, digit) => <option key={digit} value={digit}>{digit}</option>)}</select></label><span>Live sample: {connection === 'connected' ? 'connected' : 'not connected'}</span></div>
            <div className='seven-tools__stats four'><div><small>TARGET DIGIT</small><b>{matchDigit}</b></div><div><small>OBSERVED MATCHES</small><b>{matchCount}</b></div><div><small>HISTORICAL SHARE</small><b>{liveDigits.length ? (matchCount / liveDigits.length * 100).toFixed(1) + '%' : '—'}</b></div><div><small>NON-MATCHES</small><b>{liveDigits.length - matchCount}</b></div></div>
            <p className='seven-tools__note'>The displayed share is a summary of this sample only. It is not a forecast, a signal, or proof that the next digit will match.</p>
            {connection !== 'connected' && <p className='seven-tools__unsafe'>Connect live data in the Live Digit Scanner tab to populate this workspace.</p>}
        </section>}

        {activeTab === 'parity' && <section className='seven-tools__panel'>
            <div className='seven-tools__heading'><div><small>EVEN RADAR · EO ANALYSIS</small><h2>Parity &amp; Direction Radar</h2><p>Inspect even/odd counts and the direction of recent quote-to-quote movement in the selected market.</p></div><b className='seven-tools__tag'>{liveDigits.length} SAMPLES</b></div>
            <div className='seven-tools__scanner-controls'><label>Market<select value={market} onChange={event => { setMarket(event.target.value); disconnect(); setLiveDigits([]); setLiveQuotes([]); setLastTickTime(null); }} disabled={connection === 'connecting' || connection === 'connected'}>{MARKETS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>{connection === 'connected' || connection === 'connecting' ? <button onClick={disconnect}>Stop live data</button> : <button className='primary' onClick={connect}>Connect live data</button>}</div>
            <div className='seven-tools__stats four'><div><small>EVEN DIGITS</small><b>{liveStats.even}</b></div><div><small>ODD DIGITS</small><b>{parityOdd}</b></div><div><small>EVEN SHARE</small><b>{liveDigits.length ? (liveStats.even / liveDigits.length * 100).toFixed(1) + '%' : '—'}</b></div><div><small>ODD SHARE</small><b>{liveDigits.length ? (parityOdd / liveDigits.length * 100).toFixed(1) + '%' : '—'}</b></div></div>
            <div className='seven-tools__scanner-controls'><label>Market<select value={market} onChange={event => { setMarket(event.target.value); disconnect(); setLiveDigits([]); setLiveQuotes([]); setLastTickTime(null); }} disabled={connection === 'connecting' || connection === 'connected'}>{MARKETS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>{connection === 'connected' || connection === 'connecting' ? <button onClick={disconnect}>Stop live data</button> : <button className='primary' onClick={connect}>Connect live data</button>}</div>
            <div className='seven-tools__stats four'><div><small>UP MOVES</small><b>{directionStats.up}</b></div><div><small>DOWN MOVES</small><b>{directionStats.down}</b></div><div><small>UNCHANGED</small><b>{directionStats.flat}</b></div><div><small>LATEST MOVE</small><b>{directionStats.last}</b></div></div>
            <p className='seven-tools__note'>Parity counts and price direction are independent descriptive measurements. A recent imbalance or move does not predict the next tick.</p>
            {connection !== 'connected' && <p className='seven-tools__unsafe'>Connect live data in the Live Digit Scanner tab to populate this workspace.</p>}
        </section>}

        {activeTab === 'overunder' && <section className='seven-tools__panel'>
            <div className='seven-tools__heading'><div><small>OVER / UNDER PRO · BARRIER ANALYSIS</small><h2>Over/Under Analyzer</h2><p>Set a digit barrier and review the observed distribution above, below and equal to it.</p></div><b className='seven-tools__tag'>{liveDigits.length} SAMPLES</b></div>
            <div className='seven-tools__scanner-controls'><label>Market<select value={market} onChange={event => { setMarket(event.target.value); disconnect(); setLiveDigits([]); setLiveQuotes([]); setLastTickTime(null); }} disabled={connection === 'connecting' || connection === 'connected'}>{MARKETS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>{connection === 'connected' || connection === 'connecting' ? <button onClick={disconnect}>Stop live data</button> : <button className='primary' onClick={connect}>Connect live data</button>}</div>
            <div className='seven-tools__scanner-controls'><label>Digit barrier<select value={overBarrier} onChange={event => setOverBarrier(event.target.value)}>{Array.from({ length: 9 }, (_, digit) => <option key={digit} value={digit}>{digit}</option>)}</select></label><span>Contract interpretation: Over means digit &gt; barrier; Under means digit &lt; barrier.</span></div>
            <div className='seven-tools__stats four'><div><small>OVER {overBarrier}</small><b>{overCount}</b></div><div><small>UNDER {overBarrier}</small><b>{underCount}</b></div><div><small>EQUALS BARRIER</small><b>{equalCount}</b></div><div><small>OVER SHARE</small><b>{liveDigits.length ? (overCount / liveDigits.length * 100).toFixed(1) + '%' : '—'}</b></div></div>
            <div className='seven-tools__bars'>{liveStats.frequency.map((value, digit) => <div key={digit}><b>{value}</b><i><span style={{ height: Math.max(3, value / Math.max(...liveStats.frequency, 1) * 100) + '%' }} /></i><small>{digit}</small></div>)}</div>
            <p className='seven-tools__note'>This is a historical distribution tool. The share of past digits above a barrier does not establish the probability of the next digit.</p>
            {connection !== 'connected' && <p className='seven-tools__unsafe'>Connect live data in the Live Digit Scanner tab to populate this workspace.</p>}
        </section>}

        {activeTab === 'direction' && <section className='seven-tools__panel'>
            <div className='seven-tools__heading'><div><small>RISE / FALL · PRICE DIRECTION MONITOR</small><h2>Rise / Fall Monitor</h2><p>Compare consecutive live quotes to count upward, downward and unchanged moves.</p></div><b className='seven-tools__tag'>{liveQuotes.length} QUOTES</b></div>
            <div className='seven-tools__stats four'><div><small>UP MOVES</small><b>{directionStats.up}</b></div><div><small>DOWN MOVES</small><b>{directionStats.down}</b></div><div><small>UNCHANGED</small><b>{directionStats.flat}</b></div><div><small>LAST MOVE</small><b>{directionStats.last}</b></div></div>
            <div className='seven-tools__bars'>{liveQuotes.slice(-80).map((quote, index, values) => <div key={index}><b>{quote.toFixed(2)}</b><i><span style={{ height: Math.max(3, quote / Math.max(...values, 1) * 100) + '%' }} /></i><small>{index + 1}</small></div>)}</div>
            <p className='seven-tools__note'>This monitor records quote direction only. It does not calculate or emit an executable Rise/Fall signal.</p>
            {connection !== 'connected' && <p className='seven-tools__unsafe'>Connect live data in the Live Digit Scanner tab to populate this workspace.</p>}
        </section>}

        {activeTab === 'matrix' && <section className='seven-tools__panel'>
            <div className='seven-tools__heading'><div><small>SEVEN 7 · MULTI-MODE ANALYSIS</small><h2>Strategy Matrix</h2><p>Compare several descriptive contract observations from one synchronized live sample.</p></div><b className='seven-tools__tag'>{liveDigits.length} SAMPLES</b></div>
            <div className='seven-tools__scanner-controls'><label>Market<select value={market} onChange={event => { setMarket(event.target.value); disconnect(); setLiveDigits([]); setLiveQuotes([]); setLastTickTime(null); }} disabled={connection === 'connecting' || connection === 'connected'}>{MARKETS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>{connection === 'connected' || connection === 'connecting' ? <button onClick={disconnect}>Stop live data</button> : <button className='primary' onClick={connect}>Connect live data</button>}</div>
            <div className='seven-tools__matrix'>
                <div><span>MODE</span><b>OBSERVED COUNT</b><b>HISTORICAL SHARE</b><small>INTERPRETATION</small></div>
                <div><span>EVEN</span><b>{liveStats.even}</b><b>{liveDigits.length ? (liveStats.even / liveDigits.length * 100).toFixed(1) + '%' : '—'}</b><small>Parity sample</small></div>
                <div><span>ODD</span><b>{parityOdd}</b><b>{liveDigits.length ? (parityOdd / liveDigits.length * 100).toFixed(1) + '%' : '—'}</b><small>Parity sample</small></div>
                <div><span>OVER 2</span><b>{liveDigits.filter(value => value > 2).length}</b><b>{liveDigits.length ? (liveDigits.filter(value => value > 2).length / liveDigits.length * 100).toFixed(1) + '%' : '—'}</b><small>Digits 3–9</small></div>
                <div><span>OVER 4</span><b>{liveDigits.filter(value => value > 4).length}</b><b>{liveDigits.length ? (liveDigits.filter(value => value > 4).length / liveDigits.length * 100).toFixed(1) + '%' : '—'}</b><small>Digits 5–9</small></div>
                <div><span>TOP MATCH DIGIT</span><b>{liveStats.frequency.indexOf(Math.max(...liveStats.frequency))}</b><b>{liveDigits.length ? (Math.max(...liveStats.frequency) / liveDigits.length * 100).toFixed(1) + '%' : '—'}</b><small>Most frequent in sample</small></div>
                <div><span>RISE / FALL</span><b>{directionStats.up} / {directionStats.down}</b><b>{directionStats.up + directionStats.down ? (directionStats.up / (directionStats.up + directionStats.down) * 100).toFixed(1) + '% UP' : '—'}</b><small>Quote movement</small></div>
            </div>
            <p className='seven-tools__note'>This matrix compares historical observations only. It does not rank a winning strategy, forecast the next tick, request a proposal or place a trade.</p>
            {connection !== 'connected' && <p className='seven-tools__unsafe'>Connect live data above to populate this workspace.</p>}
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
