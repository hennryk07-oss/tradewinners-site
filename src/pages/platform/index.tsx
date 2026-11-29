import React, { useEffect, useState } from 'react';
import { Link } from 'react-router';
import './platform.scss';

type BotCard = {
  title: string;
  eyebrow: string;
  description: string;
  href?: string;
  accent: string;
  artwork: string;
  status: string;
  action: string;
  featured?: boolean;
};

const bots: BotCard[] = [
  {
    title: 'Smart Trader',
    eyebrow: 'INTELLIGENT TRADING ASSISTANT',
    description: 'Your established Deriv workspace for live market monitoring, digit analysis and risk-aware execution.',
    href: '/smart-trader',
    accent: 'cyan',
    artwork: 'https://images.unsplash.com/photo-1485827404703-89b55fcc595e?auto=format&fit=crop&w=900&q=85',
    status: 'AVAILABLE',
    action: 'OPEN BOT',
    featured: true,
  },
  {
    title: 'Diamond Bot',
    eyebrow: 'PREMIUM AI EXPERIENCE',
    description: 'A new premium trading system is being designed. Its own strategy and workspace will be built next.',
    accent: 'gold',
    artwork: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?auto=format&fit=crop&w=900&q=85',
    status: 'IN DEVELOPMENT',
    action: 'COMING SOON',
  },
  {
    title: 'Flash AI',
    eyebrow: 'FAST MARKET ANALYSIS',
    description: 'Quick digit-strategy analysis with its existing dedicated Flash AI workspace.',
    href: '/even-odd',
    accent: 'blue',
    artwork: 'https://images.unsplash.com/photo-1518770660439-4636190af475?auto=format&fit=crop&w=900&q=85',
    status: 'AVAILABLE',
    action: 'OPEN BOT',
  },
  {
    title: 'Hybrid AI',
    eyebrow: 'ADAPTIVE BACKGROUND INTELLIGENCE',
    description: 'Hybrid analysis layers support the existing SmartTrader experience. Its engine remains in place.',
    href: '/smart-trader',
    accent: 'violet',
    artwork: 'https://images.unsplash.com/photo-1634017839464-5c339ebe3cb4?auto=format&fit=crop&w=900&q=85',
    status: 'AVAILABLE',
    action: 'OPEN WORKSPACE',
  },
];

const Platform = () => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    fetch('/api/seven7/me', { credentials: 'same-origin' })
      .then(response => response.ok ? response.json() : null)
      .then(data => setIsAdmin(data?.member?.role === 'admin'))
      .catch(() => setIsAdmin(false));
  }, []);

  return (
    <main className="tw-home">
      <aside className="tw-sidebar">
        <Link to="/" className="tw-logo" aria-label="TradeWinners AI home">
          <span className="tw-logo-mark">TW</span>
          <span>TRADEWINNERS<br />AI</span>
        </Link>
        <nav className="tw-side-nav" aria-label="Main navigation">
          <a className="is-active" href="#home" onClick={() => setMenuOpen(false)}><span>⌂</span>Home</a>
          <a href="#bots" onClick={() => setMenuOpen(false)}><span>▦</span>All Bots</a>
          <Link to="/funds"><span>♙</span>Commission</Link>
          <a href="#support" onClick={() => setMenuOpen(false)}><span>◉</span>Support</a>
          <a href="#about" onClick={() => setMenuOpen(false)}><span>▣</span>About</a>
          <Link to="/smart-trader"><span>⚙</span>Settings</Link>
          {isAdmin && <Link to="/smart-trader-admin"><span>♜</span>Admin Centre</Link>}
        </nav>
        <div className="tw-sidebar-bottom">
          <div className="tw-mini-chart" aria-hidden="true"><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/></div>
          <p>Trade smarter<br /><em>with AI</em></p>
        </div>
      </aside>

      <div className="tw-main">
        <header className="tw-topbar">
          <button className="tw-mobile-menu" type="button" aria-label="Toggle menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(value => !value)}>☰</button>
          <div className="tw-online"><i/> Platform Online</div>
          <div className="tw-top-actions">
            <div className="tw-account-switch" aria-label="Account mode shortcuts">
              <Link to="/smart-trader" className="selected">Demo</Link>
              <Link to="/smart-trader">Real</Link>
            </div>
            <Link to="/smart-trader" className="tw-profile" aria-label="Open account workspace">♙</Link>
          </div>
        </header>

        {menuOpen && <nav className="tw-mobile-drawer" aria-label="Mobile navigation">
          <a href="#home" onClick={() => setMenuOpen(false)}>Home</a>
          <a href="#bots" onClick={() => setMenuOpen(false)}>All Bots</a>
          <Link to="/funds">Commission</Link>
          <a href="#support" onClick={() => setMenuOpen(false)}>Support</a>
          <a href="#about" onClick={() => setMenuOpen(false)}>About</a>
          <Link to="/smart-trader">Settings</Link>
        </nav>}

        <section className="tw-hero" id="home">
          <div className="tw-hero-image" role="img" aria-label="Futuristic AI trading intelligence artwork"/>
          <div className="tw-hero-shade"/>
          <div className="tw-hero-copy">
            <div className="tw-kicker"><i/> YOUR INTELLIGENT TRADING PLATFORM</div>
            <h1><span>TRADEWINNERS</span> AI</h1>
            <p>Meet your trading intelligence.</p>
            <a className="tw-hero-cta" href="#bots">Explore bots <b>›</b></a>
          </div>
          <div className="tw-hero-orbit" aria-hidden="true"><span>✧</span><i/><b/></div>
          <div className="tw-hero-caption">INTELLIGENCE IN MOTION <span>·</span> BUILT FOR BETTER DECISIONS</div>
        </section>

        <section className="tw-bots" id="bots">
          <div className="tw-section-title"><span/><h2>Choose your <em>AI</em> bot</h2><span/></div>
          <div className="tw-bot-grid">
            {bots.map(bot => {
              const content = <>
                <div className="tw-bot-image" style={{ backgroundImage: `linear-gradient(180deg,rgba(4,7,13,.05),rgba(4,7,13,.94)),url("${bot.artwork}")` }}>
                  <span className="tw-bot-status">{bot.status === 'AVAILABLE' ? '✓ ' : '◆ '}{bot.status}</span>
                  <div className="tw-bot-symbol">{bot.accent === 'gold' ? '◇' : bot.accent === 'cyan' ? '▥' : bot.accent === 'blue' ? 'ϟ' : '∞'}</div>
                </div>
                <div className="tw-bot-copy">
                  <small>{bot.eyebrow}</small>
                  <h3>{bot.title}</h3>
                  <p>{bot.description}</p>
                  <span className="tw-bot-action">{bot.action} <b>›</b></span>
                </div>
              </>;
              return bot.href
                ? <Link key={bot.title} to={bot.href} className={`tw-bot-card tw-${bot.accent}`}>{content}</Link>
                : <article key={bot.title} className={`tw-bot-card tw-${bot.accent} is-coming`}>{content}</article>;
            })}
          </div>
        </section>

        <section className="tw-benefits" id="about">
          <div><b>♢</b><span>Secure &amp; Reliable</span></div>
          <i/>
          <div><b>ϟ</b><span>Real-Time Analysis</span></div>
          <i/>
          <div><b>▥</b><span>Advanced AI Engine</span></div>
          <i/>
          <div id="support"><b>◉</b><span>Support &amp; Help</span></div>
          <a href="#home">Trade with Confidence <b>›</b></a>
        </section>

        <footer className="tw-footer">
          <span className="tw-footer-brand">TW <b>TRADEWINNERS AI</b></span>
          <span>Trading involves risk. No profit is guaranteed.</span>
          <a href="#home">BACK TO TOP ↑</a>
        </footer>
      </div>
    </main>
  );
};

export default Platform;
