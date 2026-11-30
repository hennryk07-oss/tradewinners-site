import React, { useState } from 'react';
import { Link } from 'react-router';
import './platform.scss';
import smartTraderAndroid from './robot-portraits/smart-trader-android.svg';
import diamondAndroid from './robot-portraits/diamond-android.svg';
import flashAndroid from './robot-portraits/flash-ai-android.svg';
import hybridAndroid from './robot-portraits/hybrid-ai-android.svg';

type BotCard = {
  title: string;
  eyebrow: string;
  description: string;
  href: string;
  accent: 'mint' | 'violet' | 'blue' | 'orange';
  symbol: string;
  image: string;
  imageAlt: string;
  tag: string;
  action: string;
};

const bots: BotCard[] = [
  {
    title: 'Smart Trader',
    eyebrow: 'INTELLIGENT TRADING WORKSPACE',
    description: 'Your established Deriv workspace for live market monitoring, digit analysis and strategy execution.',
    href: '/smart-trader',
    accent: 'mint',
    symbol: 'S7',
    image: smartTraderAndroid,
    imageAlt: 'Original futuristic female android portrait in teal and emerald armor',
    tag: 'CORE WORKSPACE',
    action: 'Explore Smart Trader',
  },
  {
    title: 'Diamond Bot',
    eyebrow: 'EVEN-ONLY TRADING WORKSPACE',
    description: 'An independent Even-only Deriv terminal with its own account connection, stake controls, risk settings and trade history.',
    href: '/diamond-even',
    accent: 'violet',
    symbol: '◆',
    image: diamondAndroid,
    imageAlt: 'Original futuristic female android portrait in violet and diamond-inspired armor',
    tag: 'DIAMOND SERIES',
    action: 'Explore Diamond Bot',
  },
  {
    title: 'Flash AI',
    eyebrow: 'FAST MARKET ANALYSIS',
    description: 'Open the existing Flash AI workspace for its dedicated digit-strategy analysis and trading controls.',
    href: '/even-odd',
    accent: 'blue',
    symbol: 'ϟ',
    image: flashAndroid,
    imageAlt: 'Original futuristic female android portrait in electric blue armor',
    tag: 'AI WORKSPACE',
    action: 'Explore Flash AI',
  },
  {
    title: 'Hybrid AI',
    eyebrow: 'ADAPTIVE BACKGROUND INTELLIGENCE',
    description: 'Hybrid analysis capabilities are available inside the Smart Trader workspace. Continue there to use the existing tools.',
    href: '/smart-trader',
    accent: 'orange',
    symbol: '∞',
    image: hybridAndroid,
    imageAlt: 'Original futuristic female android portrait in warm gold and copper armor',
    tag: 'SMART TRADER SUITE',
    action: 'Open Smart Trader',
  },
];

const Platform = () => {
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = () => setMenuOpen(false);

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
          <Link to="/funds" onClick={closeMenu}>Commission Centre</Link>
        </nav>

        <div className="tw-header-actions">
          <span className="tw-deriv-note"><i/> Connect Deriv inside your workspace</span>
          <Link to="/smart-trader" className="tw-login-link">Open platform <b>↗</b></Link>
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
          {bots.map((bot, index) => (
            <Link key={bot.title} to={bot.href} className={`tw-bot-card tw-${bot.accent}`}>
              <div className="tw-bot-card-top">
                <span className="tw-bot-tag">{bot.tag}</span>
                <span className="tw-bot-index">0{index + 1}</span>
              </div>
              <div className="tw-bot-photo">
                <img src={bot.image} alt={bot.imageAlt} loading="lazy"/>
                <span className="tw-bot-photo-brand"><b>{bot.symbol}</b> SEVEN 7</span>
                <span className="tw-bot-photo-glow" aria-hidden="true"/>
              </div>
              <div className="tw-bot-card-copy">
                <p>{bot.eyebrow}</p>
                <h3>{bot.title}</h3>
                <span className="tw-bot-description">{bot.description}</span>
              </div>
              <div className="tw-bot-card-action"><strong>{bot.action}</strong><span>↗</span></div>
            </Link>
          ))}
        </div>
      </section>

      <section className="tw-victory" aria-labelledby="tw-victory-title">
        <div className="tw-victory-copy">
          <span className="tw-victory-kicker">A SEVEN 7 MOMENT</span>
          <h2 id="tw-victory-title">Big smiles.<br/><em>Bright possibilities.</em></h2>
          <p>See the Smart Trader workspace on mobile and explore how a settled trade is displayed. The phone artwork is an illustrative interface, not a customer result. Every trade is different and losses are possible.</p>
          <Link to="/smart-trader" className="tw-victory-cta">Explore Smart Trader <b>↗</b></Link>
          <small className="tw-victory-disclaimer">Illustrative Smart Trader screen only — not a verified customer testimonial or evidence of live winnings. Trading involves risk.</small>
        </div>
        <div className="tw-victory-visual">
          <div className="tw-victory-photo-wrap">
            <img src="https://images.pexels.com/photos/5356720/pexels-photo-5356720.jpeg?auto=compress&cs=tinysrgb&w=1400" alt="Joyful woman holding her smartphone outdoors" loading="lazy"/>
            <span className="tw-victory-shirt-mark">SEVEN 7</span>
            <span className="tw-victory-spark spark-one">✦</span><span className="tw-victory-spark spark-two">✧</span>
          </div>
          <div className="tw-victory-phone" aria-label="Illustrative Smart Trader trade result screen on a phone">
            <div className="tw-phone-speaker"/>
            <div className="tw-phone-brand"><b>7</b><span>SEVEN 7 <small>SMART TRADER</small></span></div>
            <div className="tw-phone-label">ACCOUNT BALANCE · ILLUSTRATIVE VALUE</div>
            <strong className="tw-phone-profit">$1,000.57 <small>USD</small></strong>
            <div className="tw-phone-label">TRADE RESULT · SAMPLE VIEW</div>
            <div className="tw-phone-status">✓ SETTLED · SAMPLE</div>
            <div className="tw-phone-divider"/>
            <div className="tw-phone-row"><span>Contract</span><b>Over 2</b></div>
            <div className="tw-phone-row"><span>Stake</span><b>1.00 USD</b></div>
            <div className="tw-phone-row"><span>Market</span><b>Volatility 100</b></div>
            <small className="tw-phone-foot">Illustrative interface · not live account data</small>
          </div>
          <span className="tw-victory-confetti confetti-one">✦</span><span className="tw-victory-confetti confetti-two">✧</span>
        </div>
      </section>

      <section className="tw-christmas" id="christmas">
        <div className="tw-christmas-stars" aria-hidden="true"><i>✦</i><i>✧</i><i>✦</i><i>✧</i><i>✦</i></div>
        <div className="tw-christmas-copy">
          <span className="tw-christmas-label">🎄 SEVEN 7 CHRISTMAS SPECIAL</span>
          <h2>Make this season<br/>a little more <em>brilliant.</em></h2>
          <p>Celebrate the season with a fresh look at the SEVEN 7 platform. Explore the bot collection, discover each workspace and find the tools that fit your trading approach.</p>
          <a href="#bots" className="tw-christmas-button">Explore the festive collection <b>↗</b></a>
        </div>
        <div className="tw-christmas-gift" aria-hidden="true"><div className="gift-glow"/><span>🎁</span><small>A SEASON OF POSSIBILITIES</small></div>
        <div className="tw-christmas-bottom">SEASONAL HIGHLIGHTS <span>✦</span> EXPLORE · DISCOVER · TRADE RESPONSIBLY</div>
      </section>

      <section className="tw-about" id="about">
        <div className="tw-about-mark">7</div>
        <div className="tw-about-copy"><p className="tw-eyebrow">THE SEVEN 7 PLATFORM</p><h2>Everything starts<br/>with the <em>right workspace.</em></h2><p>SEVEN 7 brings its available trading workspaces together in one clear destination. Account authorization, balances, strategy controls and trade history remain inside their respective bot workspaces.</p></div>
        <Link to="/smart-trader" className="tw-about-link">Enter platform <b>↗</b></Link>
      </section>

      <section className="tw-support" id="support">
        <div><p className="tw-eyebrow">WE'RE HERE TO HELP</p><h2>Need a hand?</h2><p>For platform assistance, contact the support team through the available support channels.</p></div>
        <Link to="/smart-trader">Visit your workspace <b>↗</b></Link>
      </section>

      <footer className="tw-footer">
        <Link to="/" className="tw-footer-brand"><b>7</b><span>SEVEN 7<small>TRADEWINNERS AI</small></span></Link>
        <span className="tw-footer-risk">Trading involves risk. No profit is guaranteed.</span>
        <a href="#home">Back to top ↑</a>
      </footer>
    </main>
  );
};

export default Platform;
