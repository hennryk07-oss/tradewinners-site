import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import './platform.scss';
import './platform-install.scss';

type BotCard = {
  title: string;
  eyebrow: string;
  description: string;
  href: string;
  accent: 'mint' | 'violet' | 'blue' | 'orange';
  symbol: string;
  tier: 'VIP' | 'FREE';
  botKey?: 'smart-trader' | 'hybrid-ai' | 'flash-ai';
  tag: string;
  action: string;
};

const bots: BotCard[] = [
  {
    title: 'Smart Trader',
    eyebrow: 'INTELLIGENT TRADING WORKSPACE',
    description: 'Live Deriv market monitoring, contract selection and controlled strategy execution in your dedicated Smart Trader workspace.',
    href: '/smart-trader',
    accent: 'mint',
    symbol: 'S',
    tier: 'VIP', botKey: 'smart-trader',
    tag: 'VIP ACCESS',
    action: 'Open Smart Trader',
  },
  {
    title: 'Diamond Bot',
    eyebrow: 'ADAPTIVE EVEN / ODD WORKSPACE',
    description: 'An independent parity workspace that selects Even or Odd from current Deriv tick conditions, with its own account connection and session risk controls.',
    href: '/diamond-even',
    accent: 'violet',
    symbol: 'D',
    tier: 'FREE',
    tag: 'FREE ACCESS',
    action: 'Open Diamond Bot',
  },
  {
    title: 'Flash AI',
    eyebrow: 'LIVE OVER / UNDER · ONE-TICK ENTRY',
    description: 'Flash AI compares fresh Over 2, Under 8, Even and Odd quotes in automatic mode, or follows your manual digit barrier with an entry-confirmation rule.',
    href: '/even-odd',
    accent: 'blue',
    symbol: 'ϟ',
    tier: 'VIP', botKey: 'flash-ai',
    tag: 'VIP ACCESS',
    action: 'Open Flash AI',
  },
  {
    title: 'Hybrid AI',
    eyebrow: 'UNDER 7 · ADAPTIVE INTELLIGENCE',
    description: 'Hybrid AI uses a last digit of 9 as entry confirmation before Under 7 execution. Its integrated controls are available inside Smart Trader.',
    href: '/smart-trader?bot=hybrid',
    accent: 'orange',
    symbol: 'H',
    tier: 'VIP', botKey: 'hybrid-ai',
    tag: 'VIP ACCESS',
    action: 'Open Hybrid AI',
  },
];

const Platform = () => {
  const [menuOpen, setMenuOpen] = useState(false);
  const offerDeadline = new Date('2026-12-23T23:59:59+03:00').getTime();
  const [offerTimeLeft, setOfferTimeLeft] = useState(() => Math.max(0, offerDeadline - Date.now()));
  useEffect(() => {
    const updateCountdown = () => setOfferTimeLeft(Math.max(0, offerDeadline - Date.now()));
    updateCountdown();
    const timer = window.setInterval(updateCountdown, 1000);
    return () => window.clearInterval(timer);
  }, []);
  const [isAdmin, setIsAdmin] = useState(false);
  const [installedBots, setInstalledBots] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('seven7_installed_bots') || '[]').filter((name: string) => name === 'Diamond Bot'); } catch { return []; } });
  const [installProgress, setInstallProgress] = useState<Record<string, number>>({});
  const [pendingBot, setPendingBot] = useState<BotCard | null>(null);
  const [accessCode, setAccessCode] = useState('');
  const [accessError, setAccessError] = useState('');
  const [accessBusy, setAccessBusy] = useState(false);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [accessLocked, setAccessLocked] = useState(false);
  const installTimers = useRef<Record<string, number>>({});

  useEffect(() => {
    let active = true;
    fetch('/api/smart-trader/access', { credentials: 'same-origin', cache: 'no-store' })
      .then(response => response.ok ? response.json() : null)
      .then(data => { if (active) setIsAdmin(data?.authorized === true); })
      .catch(() => { if (active) setIsAdmin(false); });
    void Promise.all(bots.filter(bot => bot.tier === 'VIP' && bot.botKey).map(async bot => {
      try {
        const response = await fetch('/api/vip-bots/access?bot=' + encodeURIComponent(bot.botKey || ''), { credentials: 'same-origin', cache: 'no-store' });
        const data = response.ok ? await response.json() : null;
        if (active && data?.authorized) setInstalledBots(current => current.includes(bot.title) ? current : [...current, bot.title]);
      } catch { /* Server verification remains authoritative when the user opens the bot. */ }
    }));
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get('vip');
    const requestedBot = bots.find(bot => bot.botKey === requested);
    if (requestedBot) { setPendingBot(requestedBot); setAccessCode(''); fetch('/api/vip-bots/access?bot=' + encodeURIComponent(requestedBot.botKey || ''), { credentials: 'same-origin', cache: 'no-store' }).then(r => r.json()).then(data => { setFailedAttempts(data.attemptsUsed || 0); setAccessLocked(data.locked === true); }).catch(() => {}); }
  }, []);

  const closeMenu = () => setMenuOpen(false);
  const redeemBotCode = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!pendingBot?.botKey) return;
    if (accessLocked) return;
    setAccessBusy(true); setAccessError('');
    try {
      const response = await fetch('/api/vip-bots/access', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'redeem', bot: pendingBot.botKey, code: accessCode.trim() }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) { setFailedAttempts(data.attemptsUsed || failedAttempts); setAccessLocked(data.locked === true); throw new Error(data.error || 'This code could not unlock the selected bot.'); }
      setFailedAttempts(0); setAccessLocked(false);
      setInstalledBots(current => { const next = current.includes(pendingBot.title) ? current : [...current, pendingBot.title]; try { localStorage.setItem('seven7_installed_bots', JSON.stringify(next)); } catch {} return next; });
      setPendingBot(null); setAccessCode(''); setFailedAttempts(0); setAccessLocked(false);
    } catch (error) { setAccessError(error instanceof Error ? error.message : 'Code verification failed.'); }
    finally { setAccessBusy(false); }
  };

  const installBot = (title: string) => {
    if (installedBots.includes(title) || installTimers.current[title]) return;
    let progress = 0;
    setInstallProgress(current => ({ ...current, [title]: 0 }));
    installTimers.current[title] = window.setInterval(() => {
      progress = Math.min(100, progress + 1);
      setInstallProgress(current => ({ ...current, [title]: progress }));
      if (progress >= 100) {
        window.clearInterval(installTimers.current[title]);
        delete installTimers.current[title];
        const selected = bots.find(item => item.title === title);
        if (!selected || selected.tier === 'FREE') {
          setInstalledBots(current => { const next = current.includes(title) ? current : [...current, title]; try { localStorage.setItem('seven7_installed_bots', JSON.stringify(next)); } catch {} return next; });
        } else {
          fetch('/api/vip-bots/access?bot=' + encodeURIComponent(selected.botKey || ''), { credentials: 'same-origin', cache: 'no-store' })
            .then(response => response.ok ? response.json() : null)
            .then(data => {
              if (data?.authorized) setInstalledBots(current => { const next = current.includes(title) ? current : [...current, title]; try { localStorage.setItem('seven7_installed_bots', JSON.stringify(next)); } catch {} return next; });
              else { setPendingBot(selected); setAccessCode(''); setAccessError(''); setFailedAttempts(data?.attemptsUsed || 0); setAccessLocked(data?.locked === true); }
            }).catch(() => { setPendingBot(selected); setAccessError('Could not verify access. Please try again.'); });
        }
      }
    }, 24);
  };

  useEffect(() => () => {
    Object.values(installTimers.current).forEach(timer => window.clearInterval(timer));
    installTimers.current = {};
  }, []);

  return (
    <main className="tw-home" id="home">
      <header className="tw-header">
        <Link to="/" className="tw-brand" aria-label="SEVEN 7 home" onClick={closeMenu}>
          <span className="tw-brand-mark">7</span>
          <span className="tw-brand-copy"><strong>SEVEN 7</strong><small>TRADEWINNERS AI</small></span>
        </Link>

        <button className="tw-menu-toggle" type="button" aria-label="Toggle navigation" aria-expanded={menuOpen} onClick={() => setMenuOpen(value => !value)}>
          <span/><span/><span/>
        </button>

        <nav className={`tw-nav ${menuOpen ? 'is-open' : ''}`} aria-label="Main navigation">
          <a className="is-active" href="#home" onClick={closeMenu}>Home</a>
          <a href="#bots" onClick={closeMenu}>Trading bots</a>
          <a href="#christmas" onClick={closeMenu}>Christmas offers</a>
          <a href="#about" onClick={closeMenu}>About</a>
          <a href="#support" onClick={closeMenu}>Support</a>
          <Link to="/funds" onClick={closeMenu}>Funds History</Link>
          {isAdmin && <Link to="/smart-trader-admin" onClick={closeMenu}>Admin Centre</Link>}
        </nav>

        <div className="tw-header-actions">
          <span className="tw-deriv-note"><i/> Connect Deriv inside your workspace</span>
          <a href="/smart-trader" className="tw-login-link">Open platform <b>↗</b></a>
        </div>
      </header>

      <section className="tw-hero" aria-labelledby="tw-hero-title">
        <div className="tw-hero-stars" aria-hidden="true">
          <i className="star star-a">✦</i><i className="star star-b">✧</i><i className="star star-c">✦</i>
          <i className="star star-d">✧</i><i className="star star-e">✦</i><i className="star star-f">✧</i>
          <i className="star star-g">✦</i><i className="star star-h">✧</i>
        </div>
        <div className="tw-hero-content">
          <div className="tw-season-pill"><span>✦</span> THE SEVEN 7 FESTIVE SEASON <span>🎄</span></div>
          <p className="tw-eyebrow">WELCOME TO THE SEVEN 7 EXPERIENCE</p>
          <h1 id="tw-hero-title">Your trading tools.<br/><em>One bright destination.</em></h1>
          <p className="tw-hero-description">Explore colourful, purpose-built trading workspaces. Choose a bot, connect your Deriv account securely and manage each strategy in its own dedicated space.</p>
          <div className="tw-hero-actions">
            <a className="tw-primary-button" href="#bots">Explore trading bots <span>↗</span></a>
            <a className="tw-secondary-button" href="#about">Discover SEVEN 7</a>
          </div>
          <div className="tw-hero-footnote"><span className="tw-live-dot"/> YOUR WORKSPACES. ONE DESTINATION.</div>
        </div>
        <div className="tw-hero-art" aria-hidden="true">
          <div className="tw-art-glow"/>
          <div className="tw-art-ring ring-one"/><div className="tw-art-ring ring-two"/>
          <div className="tw-art-core"><span>7</span><small>SEVEN</small></div>
          <div className="tw-art-chip chip-top">AI <b>✦</b></div>
          <div className="tw-art-chip chip-bottom">TRADE SMARTER <b>↗</b></div>
          <div className="tw-gift gift-one">🎁</div><div className="tw-gift gift-two">✨</div>
        </div>
        <div className="tw-hero-bottomline"><span>SEVEN 7 · TRADEWINNERS AI</span><span>BUILT FOR CLARITY. DESIGNED FOR DISCOVERY.</span></div>
      </section>

      <section className="tw-trust-strip" aria-label="Platform highlights">
        <div><span className="tw-strip-icon">✦</span><p><strong>Purpose-built workspaces</strong><small>Dedicated tools for each strategy</small></p></div>
        <div><span className="tw-strip-icon">◈</span><p><strong>Your account, your control</strong><small>Connect securely inside each bot</small></p></div>
        <div><span className="tw-strip-icon">⌁</span><p><strong>One organised platform</strong><small>Find your tools in one place</small></p></div>
      </section>

      <section className="tw-bots-section" id="bots">
        <div className="tw-section-top">
          <div><p className="tw-eyebrow">FIND YOUR WORKSPACE</p><h2>Meet the <em>trading bots.</em></h2></div>
          <p className="tw-section-description">Choose a workspace to view its tools and controls. Each bot keeps its own trading session and settings.</p>
        </div>
        <div className="tw-bot-grid">
          {[bots[0], bots[3], bots[2], bots[1]].map((bot, index) => {
            const installed = installedBots.includes(bot.title);
            const progress = installProgress[bot.title];
            return (
              <article key={bot.title} className={`tw-bot-card tw-${bot.accent}`}>
                <div className="tw-bot-card-top">
                  <span className={'tw-bot-tag tw-tier-' + bot.tier.toLowerCase()}>{bot.tier}</span>
                  <span className="tw-bot-index">0{index + 1}</span>
                </div>
                <div className={'tw-bot-emblem tw-emblem-' + bot.accent} aria-label={bot.title + ' logo'}>
                  <span>{bot.symbol}</span><i aria-hidden="true"/><small>{bot.title.toUpperCase()}</small>
                </div>
                <div className="tw-bot-card-copy">
                  <p>{bot.eyebrow}</p>
                  <h3>{bot.title}</h3>
                  <span className="tw-bot-description">{bot.description}</span><small className="tw-bot-access-note">{bot.tier === "FREE" ? "Free access · No code required" : "VIP access · Individual bot code required"}</small>
                </div>
                {installed ? (
                  <a href={bot.href} className="tw-bot-install-action is-installed"><strong>Explore Bot</strong><span>↗</span></a>
                ) : (
                  <button type="button" className="tw-bot-install-action" onClick={() => installBot(bot.title)} disabled={progress !== undefined}>
                    <strong>{progress !== undefined ? `Preparing · ${progress}%` : `Download ${bot.title}`}</strong><span>{progress !== undefined ? `${progress}%` : '↓'}</span>
                    {progress !== undefined && <i className="tw-bot-install-progress"><b style={{ width: `${progress}%` }}/></i>}
                  </button>
                )}
              </article>
            );
          })}
        </div>
      </section>

      {pendingBot && <div className="tw-vip-modal-backdrop" role="presentation">
        <section className="tw-vip-modal" role="dialog" aria-modal="true" aria-labelledby="tw-vip-title">
          <button type="button" className="tw-vip-close" onClick={() => setPendingBot(null)} aria-label="Close">×</button>
          <span className="tw-vip-modal-mark" aria-hidden="true">{accessLocked || failedAttempts > 0 ? '🔓' : '🔒'}</span><p className="tw-vip-modal-kicker">PRIVATE VIP ACCESS · {pendingBot.title.toUpperCase()}</p>
          <h2 id="tw-vip-title">Unlock {pendingBot.title}</h2>
          <p>Enter the unique access code issued for this bot. Codes for other bots will not work here.</p>
          <form onSubmit={redeemBotCode}><label htmlFor="tw-vip-code">Bot access code</label>
            <input id="tw-vip-code" type="password" autoComplete="off" value={accessCode} onChange={event => setAccessCode(event.target.value)} placeholder="Enter your private code" required minLength={20} disabled={accessLocked}/>
            <small className="tw-vip-attempt-count">🔒 {Math.max(0, 3 - failedAttempts)} of 3 attempts remaining</small>
            {accessError && <small role="alert">{accessError}</small>}
            {failedAttempts > 0 && !accessLocked && <p className="tw-vip-broken-lock" role="status">🔓 Padlock broken · Incorrect code. Try again carefully.</p>}
            {accessLocked && <p className="tw-vip-locked-message" role="alert">🔒 You have exceeded 3 attempts. Please contact Customer Care to restore access.</p>}
            <button type="submit" disabled={accessBusy || accessLocked}>{accessBusy ? 'VERIFYING CODE…' : accessLocked ? 'ACCESS LOCKED' : 'UNLOCK BOT'}</button>
          </form><small className="tw-vip-modal-note">Need a code or help unlocking? <a href="https://wa.me/254756135373" target="_blank" rel="noopener noreferrer">Contact SEVEN 7 Customer Care</a>.</small>
        </section></div>}
      <section className="tw-christmas tw-christmas-campaign" id="christmas">
        <div className="tw-campaign-topline"><span>🎄 SEVEN 7 FESTIVE SEASON</span><span>LIMITED-TIME VIP OFFER</span></div>
        <div className="tw-campaign-layout">
          <div className="tw-campaign-copy">
            <span className="tw-christmas-label">🎁 THE SEVEN 7 CHRISTMAS SPECIAL</span>
            <h2>Give yourself<br/>a brighter <em>trading season.</em></h2>
            <p>Celebrate the season with special pricing on eligible SEVEN 7 VIP bot subscriptions. Choose your workspace and contact our team to claim the offer.</p>
            <div className="tw-campaign-price-row">
              <div className="tw-price-ticket"><small>REGULAR PRICE</small><s>KSh 4,000</s></div>
              <div className="tw-price-now"><small>FESTIVE OFFER</small><strong>KSh 1,500</strong></div>
              <span className="tw-discount-sticker">63%<small>OFF</small></span>
            </div>
            <a className="tw-christmas-button" href="https://wa.me/254756135373?text=Hello%20SEVEN%207%2C%20I%20would%20like%20to%20claim%20the%20Christmas%20VIP%20bot%20offer." target="_blank" rel="noopener noreferrer">Claim your Christmas offer <b>↗</b></a>
            <small className="tw-campaign-footnote">Offer applies to eligible VIP bot subscriptions. Diamond Bot remains free. Trading involves risk; no profit is guaranteed.</small>
          </div>
          <div className="tw-campaign-photo-wrap">
            <img src="https://images.pexels.com/photos/5727896/pexels-photo-5727896.jpeg?auto=compress&cs=tinysrgb&w=1400" alt="A family enjoying Christmas preparations together at home" loading="lazy"/>
            <span className="tw-photo-sticker">MERRY<br/>CHRISTMAS <b>✦</b></span>
            <div className="tw-photo-caption"><strong>Make room for what matters.</strong><span>Celebrate, connect and share the season.</span></div>
          </div>
        </div>
        <div className="tw-countdown-panel">
          <div><small>OFFER ENDS</small><strong>23 DECEMBER 2026</strong></div>
          {offerTimeLeft > 0 ? <div className="tw-countdown-digits" aria-live="off">
            <span><b>{Math.floor(offerTimeLeft / 86400000)}</b><small>DAYS</small></span>
            <i>:</i><span><b>{String(Math.floor((offerTimeLeft % 86400000) / 3600000)).padStart(2,'0')}</b><small>HRS</small></span>
            <i>:</i><span><b>{String(Math.floor((offerTimeLeft % 3600000) / 60000)).padStart(2,'0')}</b><small>MINS</small></span>
            <i>:</i><span><b>{String(Math.floor((offerTimeLeft % 60000) / 1000)).padStart(2,'0')}</b><small>SECS</small></span>
          </div> : <strong className="tw-offer-ended">THIS OFFER HAS ENDED</strong>}
        </div>
        <div className="tw-offer-ribbon">✦ SPECIAL FESTIVE PRICING ✦ WHILE THE OFFER LASTS ✦</div>
      </section>

      <section className="tw-about" id="about">
        <div className="tw-about-mark">7</div>
        <div className="tw-about-copy"><p className="tw-eyebrow">THE SEVEN 7 PLATFORM</p><h2>Everything starts<br/>with the <em>right workspace.</em></h2><p>SEVEN 7 brings its available trading workspaces together in one clear destination. Account authorization, balances, strategy controls and trade history remain inside their respective bot workspaces.</p></div>
        <a href="/smart-trader" className="tw-about-link">Enter platform <b>↗</b></a>
      </section>

      <section className="tw-support" id="support">
        <div><p className="tw-eyebrow">WE'RE HERE TO HELP</p><h2>Need a hand?</h2><p>For platform assistance, contact the support team directly on WhatsApp.</p></div>
        <a href="https://wa.me/254756135373" target="_blank" rel="noopener noreferrer">Contact Customer Care <b>↗</b></a>
      </section>

      <footer className="tw-footer">
        <Link to="/" className="tw-footer-brand"><b>7</b><span>SEVEN 7<small>TRADEWINNERS AI</small></span></Link>
        <span className="tw-footer-risk">Trading involves risk. No profit is guaranteed.</span>
        <a href="#home">Back to top ↑</a>
      </footer>

      <a className="tw-customer-care" href="https://wa.me/254756135373" target="_blank" rel="noopener noreferrer" aria-label="Contact SEVEN 7 Customer Care on WhatsApp">
        <span>SUPPORT</span><span>CUSTOMER</span><span>CARE</span><b>↗</b>
      </a>
    </main>
  );
};

export default Platform;
