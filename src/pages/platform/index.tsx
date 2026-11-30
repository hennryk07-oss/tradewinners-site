import React, { useEffect, useState } from 'react';
import { Link } from 'react-router';
import './platform.scss';

type BotCard = {
  title: string;
  eyebrow: string;
  description: string;
  href?: string;
  accent: 'cyan' | 'gold' | 'blue' | 'violet';
  artwork: string;
  status: string;
  action: string;
};

const bots: BotCard[] = [
  {
    title: 'Smart Trader',
    eyebrow: 'INTELLIGENT TRADING ASSISTANT',
    description: 'Your Smart Trader workspace for live Deriv market monitoring, contract selection and controlled strategy execution.',
    href: '/smart-trader',
    accent: 'cyan',
    artwork: 'https://images.unsplash.com/photo-1485827404703-89b55fcc595e?auto=format&fit=crop&w=900&q=85',
    status: 'WORKSPACE AVAILABLE',
    action: 'OPEN SMART TRADER',
  },
  {
    title: 'Diamond Bot',
    eyebrow: 'PREMIUM AI EXPERIENCE',
    description: 'The Diamond trading workspace with live Deriv prices, configurable contracts and independent session risk controls.',
    href: '/diamond-even',
    accent: 'gold',
    artwork: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?auto=format&fit=crop&w=900&q=85',
    status: 'WORKSPACE AVAILABLE',
    action: 'OPEN DIAMOND BOT',
  },
  {
    title: 'Flash AI',
    eyebrow: 'FAST MARKET ANALYSIS',
    description: 'Flash AI Over 2 workspace. Live last-digit 0 or 1 confirms an entry before a one-tick Deriv proposal is requested.',
    href: '/even-odd',
    accent: 'blue',
    artwork: 'https://images.unsplash.com/photo-1518770660439-4636190af475?auto=format&fit=crop&w=900&q=85',
    status: 'WORKSPACE AVAILABLE',
    action: 'OPEN FLASH AI',
  },
  {
    title: 'Hybrid AI',
    eyebrow: 'ADAPTIVE BACKGROUND INTELLIGENCE',
    description: 'Hybrid AI analysis tools are available inside the Smart Trader workspace. Open it to access the integrated intelligence and trading controls.',
    href: '/smart-trader',
    accent: 'violet',
    artwork: 'https://images.unsplash.com/photo-1634017839464-5c339ebe3cb4?auto=format&fit=crop&w=900&q=85',
    status: 'WORKSPACE AVAILABLE',
    action: 'OPEN HYBRID AI',
  },
];

const Platform = () => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/seven7/me', { credentials: 'same-origin' })
      .then(response => response.ok ? response.json() : null)
      .then(data => { if (active) setIsAdmin(data?.member?.role === 'admin'); })
      .catch(() => { if (active) setIsAdmin(false); });
    return () => { active = false; };
  }, []);

  const closeMenu = () => setMenuOpen(false);

  return (
    <main className="tw-home" id="home">
      <aside className="tw-sidebar">
        <Link to="/" className="tw-logo" aria-label="TradeWinners AI home" onClick={closeMenu}>
          <span className="tw-logo-mark">7</span>
          <span className="tw-logo-name">SEVEN 7 <b>TRADEWINNERS AI</b></span>
        </Link>
        <nav className="tw-side-nav" aria-label="Main navigation">
          <a className="is-active" href="#home"><span>⌂</span>Home</a>
          <a href="#bots"><span>▦</span>All Bots</a>
          <Link to="/funds"><span>◇</span>Commission Centre</Link>
          <a href="#support"><span>◉</span>Support</a>
          <a href="#about"><span>ⓘ</span>About</a>
          <Link to="/smart-trader"><span>⚙</span>Account &amp; Settings</Link>
          {isAdmin && <Link to="/smart-trader-admin"><span>♜</span>Admin Centre</Link>}
        </nav>
        <div className="tw-sidebar-bottom">
          <div className="tw-sidebar-orbit" aria-hidden="true"><span>7</span></div>
          <p>Trade smarter.<br /><em>Think ahead.</em></p>
          <small>TRADEWINNERS AI PLATFORM</small>
        </div>
      </aside>

      <div className="tw-main">
        <header className="tw-topbar">
          <button className="tw-mobile-menu" type="button" aria-label="Toggle navigation" aria-expanded={menuOpen} onClick={() => setMenuOpen(value => !value)}>☰</button>
          <div className="tw-topbar-brand"><span>SEVEN 7</span><i/> AI TRADING PLATFORM</div>
          <div className="tw-top-actions">
            <span className="tw-connection-note"><i/> Connect your Deriv account inside a bot</span>
            <Link to="/smart-trader" className="tw-profile" aria-label="Open Smart Trader account">↗</Link>
          </div>
        </header>

        {menuOpen && <nav className="tw-mobile-drawer" aria-label="Mobile navigation">
          <a href="#home" onClick={closeMenu}>Home</a>
          <a href="#bots" onClick={closeMenu}>All Bots</a>
          <Link to="/funds" onClick={closeMenu}>Commission Centre</Link>
          <a href="#support" onClick={closeMenu}>Support</a>
          <a href="#about" onClick={closeMenu}>About</a>
          <Link to="/smart-trader" onClick={closeMenu}>Account &amp; Settings</Link>
          {isAdmin && <Link to="/smart-trader-admin" onClick={closeMenu}>Admin Centre</Link>}
        </nav>}

        <section className="tw-hero" aria-labelledby="tw-hero-title">
          <div className="tw-hero-image" role="img" aria-label="Futuristic artificial intelligence and digital trading artwork"/>
          <div className="tw-hero-shade"/>
          <div className="tw-hero-copy">
            <div className="tw-kicker"><i/> THE NEXT GENERATION OF TRADING INTELLIGENCE</div>
            <h1 id="tw-hero-title">Meet Your<br/><span>Trading Intelligence.</span></h1>
            <p>One platform. Purpose-built AI trading workspaces.<br className="tw-desktop-break"/> Explore the tools and choose your next move.</p>
            <a className="tw-hero-cta" href="#bots">EXPLORE BOTS <b>↗</b></a>
          </div>
          <div className="tw-hero-orbit" aria-hidden="true"><span>7</span><i/><b/></div>
          <div className="tw-hero-caption">TRADEWINNERS AI <span>·</span> SEVEN 7 INTELLIGENCE PLATFORM</div>
          <div className="tw-hero-index">01 <span>/</span> 04</div>
        </section>

        <section className="tw-bots" id="bots">
          <div className="tw-section-heading">
            <div><span className="tw-section-kicker">THE BOT COLLECTION</span><h2>Choose your <em>AI.</em></h2></div>
            <p>Explore each workspace and its current availability.</p>
          </div>
          <div className="tw-bot-grid">
            {bots.map((bot, index) => {
              const card = <>
                <div className="tw-bot-image" style={{ backgroundImage: `linear-gradient(180deg,rgba(4,7,13,.02),rgba(4,7,13,.9)),url("${bot.artwork}")` }}>
                  <span className="tw-bot-number">0{index + 1}</span>
                  <span className="tw-bot-status">{bot.status}</span>
                  <span className="tw-bot-emblem" aria-hidden="true">{index === 0 ? '⌁' : index === 1 ? '◇' : index === 2 ? 'ϟ' : '∞'}</span>
                </div>
                <div className="tw-bot-copy">
                  <small>{bot.eyebrow}</small>
                  <h3>{bot.title}</h3>
                  <p>{bot.description}</p>
                  <span className="tw-bot-action">{bot.action} <b>↗</b></span>
                </div>
              </>;
              return bot.href
                ? <Link key={bot.title} to={bot.href} className={`tw-bot-card tw-${bot.accent}`}>{card}</Link>
                : <article key={bot.title} className={`tw-bot-card tw-${bot.accent} is-coming`} aria-label="Diamond Bot is coming soon">{card}</article>;
            })}
          </div>
        </section>

        <section className="tw-platform-note" id="about">
          <div className="tw-platform-note-mark">7</div>
          <div><span className="tw-section-kicker">BUILT AROUND YOUR WORKFLOW</span><h2>Intelligence meets <em>control.</em></h2><p>SEVEN 7 brings its available trading workspaces together in one place. Account authorization, balances, strategy controls and trade history remain inside their respective bot workspaces.</p></div>
          <Link to="/smart-trader">OPEN PLATFORM <b>↗</b></Link>
        </section>

        <section className="tw-support" id="support">
          <div><span className="tw-section-kicker">NEED A HAND?</span><h2>We're here to help.</h2><p>For platform assistance, contact the support team directly.</p></div>
          <a href="https://wa.me/254756135373" target="_blank" rel="noopener noreferrer">CONTACT SUPPORT <b>↗</b></a>
        </section>

        <footer className="tw-footer">
          <span className="tw-footer-brand"><b>7</b> SEVEN 7 <em>TRADEWINNERS AI</em></span>
          <span>Trading involves risk. No profit is guaranteed.</span>
          <a href="#home">BACK TO TOP ↑</a>
        </footer>
      </div>
    </main>
  );
};

export default Platform;
