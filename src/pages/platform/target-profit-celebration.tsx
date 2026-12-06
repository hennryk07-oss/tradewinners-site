import React, { useEffect, useRef, useState } from 'react';
import './target-profit-celebration.scss';

type Props = { open: boolean; botName: string; onClose: () => void; mode?: 'target' | 'win'; description?: string; buttonLabel?: string; speak?: boolean };

export default function TargetProfitCelebration({ open, botName, onClose, mode = 'target', description, buttonLabel = 'CONTINUE', speak = true }: Props) {
  const [closing, setClosing] = useState(false);
  const closeTimerRef = useRef<number | null>(null);
  useEffect(() => {
    if (open) setClosing(false);
    return () => { if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current); };
  }, [open, mode, speak]);
  const closeWithFade = () => {
    if (closing) return;
    setClosing(true);
    closeTimerRef.current = window.setTimeout(onClose, 220);
  };
  useEffect(() => {
    if (!open || !speak || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const speakCelebration = () => {
      const voices = window.speechSynthesis.getVoices();
      const preferred = voices.find(voice => /female|samantha|zira|aria|jenny|victoria|karen|susan|google.*english.*female/i.test(voice.name));
      const utterance = new SpeechSynthesisUtterance(mode === 'win' ? 'Congratulations! You have a winning trade.' : 'Congratulations! Target profit reached.');
      if (preferred) utterance.voice = preferred;
      utterance.lang = preferred?.lang || 'en-US';
      utterance.rate = 0.92;
      utterance.pitch = 1.18;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
    };
    if (window.speechSynthesis.getVoices().length) speakCelebration();
    else window.speechSynthesis.addEventListener('voiceschanged', speakCelebration, { once: true });
    return () => { window.speechSynthesis.removeEventListener('voiceschanged', speakCelebration); };
  }, [open, speak, mode]);

  if (!open) return null;
  return (
    <div className={"seven7-target-celebration" + (closing ? " is-closing" : "")} role="dialog" aria-modal="true" aria-labelledby="seven7-target-title">
      <section className="seven7-target-celebration__card">
        <div className="seven7-target-celebration__sparkles" aria-hidden="true">✦　✧　✦</div>
        <div className="seven7-target-celebration__trophy" aria-hidden="true">🏆</div>
        <p>SEVEN 7 · {botName.toUpperCase()}</p>
        <h2 id="seven7-target-title">CONGRATULATIONS!</h2>
        <strong>{mode === 'win' ? 'WIN CONFIRMED!' : 'TARGET PROFIT REACHED'}</strong>
        <span>{description || (mode === 'win' ? 'Deriv confirmed this contract closed in profit. Keep managing risk carefully.' : 'Your session target has been reached. Trading has stopped for this session.')}</span>
        <button type="button" onClick={closeWithFade} disabled={closing}>{buttonLabel}</button>
      </section>
    </div>
  );
}
