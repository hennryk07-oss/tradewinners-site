import React, { useEffect, useState } from 'react';
import './index.scss';

const BotRiskNotice = () => {
    const [open, setOpen] = useState(false);

    useEffect(() => {
        if (!open) return undefined;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setOpen(false);
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [open]);

    return (
        <>
            <button
                type='button'
                className='seven7-risk-trigger'
                aria-label='Read SEVEN 7 trading risk notice'
                aria-haspopup='dialog'
                aria-expanded={open}
                onClick={() => setOpen(true)}
            >
                <span aria-hidden='true'>⚠️</span>
                <span className='seven7-risk-trigger__label'>Risk notice</span>
            </button>
            {open && (
                <div
                    className='seven7-risk-backdrop'
                    onMouseDown={event => {
                        if (event.target === event.currentTarget) setOpen(false);
                    }}
                >
                    <section
                        className='seven7-risk-dialog'
                        role='dialog'
                        aria-modal='true'
                        aria-labelledby='seven7-risk-title'
                        aria-describedby='seven7-risk-description'
                    >
                        <div className='seven7-risk-dialog__header'>
                            <div className='seven7-risk-dialog__icon' aria-hidden='true'>⚠️</div>
                            <div>
                                <p className='seven7-risk-dialog__eyebrow'>PLEASE READ BEFORE TRADING</p>
                                <h2 id='seven7-risk-title'>SEVEN 7 Trading Risk Notice</h2>
                            </div>
                            <button type='button' className='seven7-risk-dialog__close' onClick={() => setOpen(false)} aria-label='Close risk notice'>×</button>
                        </div>
                        <div id='seven7-risk-description' className='seven7-risk-dialog__body'>
                            <p><strong>Trading can result in the loss of money.</strong> Digital options and other leveraged or short-duration contracts are high-risk products. You may lose some or all of the amount staked.</p>
                            <ul>
                                <li>SEVEN 7 is trading software, not a bank, broker, investment manager or personal financial adviser.</li>
                                <li>Deriv is a separate third-party service. SEVEN 7 is independent and does not claim to be endorsed by Deriv.</li>
                                <li>Automated strategies, AI analysis and historical patterns cannot predict every market movement and do not guarantee profits or any particular win rate.</li>
                                <li>Network delays, market changes, rejected proposals, outages and execution latency can affect a trading decision or prevent a trade.</li>
                                <li>Check the selected account, contract, stake, duration, barrier and quoted payout before allowing a trade.</li>
                                <li>Test with a Demo account first. Only risk money you can afford to lose, and stop if you do not understand the product or its risks.</li>
                            </ul>
                            <p className='seven7-risk-dialog__note'>You remain responsible for your account and trading decisions. A bot signal is not a guarantee or a recommendation to trade.</p>
                        </div>
                        <div className='seven7-risk-dialog__footer'>
                            <a href='/trust-and-risk.html' target='_blank' rel='noreferrer'>Read full platform and risk information</a>
                            <button type='button' onClick={() => setOpen(false)}>Close</button>
                        </div>
                    </section>
                </div>
            )}
        </>
    );
};

export default BotRiskNotice;
