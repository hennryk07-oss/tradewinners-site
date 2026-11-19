import { Link, useParams } from 'react-router';
import './strategy-terminal.scss';

const engines = {
    parity: {
        number: '02', name: 'Parity Intelligence', subtitle: 'Even / Odd', contracts: 'DIGITEVEN · DIGITODD',
        duration: '1 tick default', signal: 'Digit parity with independent chronological holdout evidence',
        validation: 'Both contract types receive separate live proposals, break-even calculations and conservative evidence checks.',
    },
    'rise-fall': {
        number: '03', name: 'Rise / Fall', subtitle: 'Price direction', contracts: 'CALL · PUT',
        duration: '1 tick default', signal: 'Entry-to-expiry price movement with a separate direction signal for each contract',
        validation: 'CALL and PUT are evaluated independently; digit barriers are never attached to price-direction contracts.',
    },
    asian: {
        number: '04', name: 'Asian Up / Asian Down', subtitle: 'Five-tick average context', contracts: 'ASIANU · ASIAND',
        duration: 'Exactly 5 ticks', signal: 'Inclusive entry-to-expiry average path, evaluated separately for Asian Up and Asian Down',
        validation: 'Five-tick duration is locked. The entry spot is included in the average and incomplete paths are rejected.',
    },
    'in-out': {
        number: '05', name: 'In / Out', subtitle: 'Ends Between / Ends Outside', contracts: 'EXPIRYRANGE · EXPIRYMISS',
        duration: '5 ticks default', signal: 'Expiry displacement relative to entry spot and explicit ordered barrier offsets',
        validation: 'Both barriers must be supplied, ascending and exactly matched against the fresh Deriv proposal.',
    },
} as const;

export default function StrategyTerminal() {
    const { strategyId } = useParams();
    const engine = strategyId && Object.prototype.hasOwnProperty.call(engines, strategyId)
        ? engines[strategyId as keyof typeof engines] : null;

    if (!engine) {
        return <main className='seven-strategy-terminal'><Link to='/bots'>← Back to strategy selector</Link><h1>Strategy not found</h1></main>;
    }

    return (
        <main className='seven-strategy-terminal'>
            <header className='seven-strategy-terminal__header'>
                <Link to='/bots' className='seven-strategy-terminal__brand'><img src='/seven7-logo.svg' alt='SEVEN 7' /></Link>
                <nav><Link to='/'>Platform Home</Link><Link to='/funds'>Account &amp; Funds</Link><Link to='/bots'>All strategies</Link></nav>
            </header>
            <section className='seven-strategy-terminal__intro'>
                <div className='seven-strategy-terminal__eyebrow'>SEVEN 7 · INDEPENDENT ENGINE · {engine.number}</div>
                <h1>{engine.name}</h1>
                <p>{engine.subtitle} · {engine.contracts}</p>
            </section>
            <section className='seven-strategy-terminal__status' role='status'>
                <span>DEMO INTEGRATION REQUIRED</span>
                <h2>Engine logic created. Trading remains disabled.</h2>
                <p>This workspace cannot submit a purchase yet. The strategy-specific signal and proposal logic is implemented, but authenticated demo execution, contract subscription/settlement reconciliation and end-to-end tests must pass before activation.</p>
            </section>
            <section className='seven-strategy-terminal__grid'>
                <article><small>CONTRACT DURATION</small><b>{engine.duration}</b></article>
                <article><small>INDEPENDENT SIGNAL</small><b>{engine.signal}</b></article>
                <article><small>PROPOSAL VALIDATION</small><b>{engine.validation}</b></article>
            </section>
            <section className='seven-strategy-terminal__safeguards'>
                <h2>Activation requirements</h2>
                <ul>
                    <li>Deriv must confirm the exact contract type and tick duration through <code>contracts_for</code>.</li>
                    <li>Use fresh streamed proposals matching the selected market, fixed stake, contract and expiry.</li>
                    <li>Require stable market-regime evidence and positive conservative out-of-sample expected value.</li>
                    <li>Allow one open contract at a time; enforce balance, daily-loss and consecutive-loss limits.</li>
                    <li>Run demo-only purchase, open-contract subscription and settlement reconciliation tests.</li>
                </ul>
                <p>Fixed stake only. No martingale, no blind recovery, and no forced purchases when evidence is weak.</p>
            </section>
            <footer><Link to='/bots'>← Return to all five strategies</Link><span>SEVEN 7 · No guaranteed returns</span></footer>
        </main>
    );
}
