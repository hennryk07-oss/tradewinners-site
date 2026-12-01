import React, { useEffect } from 'react';
import './target-profit-celebration.scss';

type Props = { open: boolean; botName: string; onClose: () => void };

export default function TargetProfitCelebration({ open, botName, onClose }: Props) {
  useEffect(() => {
    if (!open || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const speak = () => {
      const voices = window.speechSynthesis.getVoices();
      const preferred = voices.find(voice => /female|samantha|zira|aria|jenny|victoria|karen|susan|google.*english.*female/i.test(voice.name));
      const utterance = new SpeechSynthesisUtterance('Congratulations! Target profit reached.');
      if (preferred) utterance.voice = preferred;
      utterance.lang = preferred?.lang || 'en-US';
      utterance.rate = 0.92;
      utterance.pitch = 1.18;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
    };
    if (window.speechSynthesis.getVoices().length) speak();
    else window.speechSynthesis.addEventListener('voiceschanged', speak, { once: true });
    return () => { window.speechSynthesis.removeEventListener('voiceschanged', speak); };
  }, [open]);

  if (!open) return null;
  return (
    <div className="seven7-target-celebration" role="dialog" aria-modal="true" aria-labelledby="seven7-target-title">
      <section className="seven7-target-celebration__card">
        <div className="seven7-target-celebration__sparkles" aria-hidden="true">✦　✧　✦</div>
        <div className="seven7-target-celebration__trophy" aria-hidden="true">🏆</div>
        <p>SEVEN 7 · {botName.toUpperCase()}</p>
        <h2 id="seven7-target-title">CONGRATULATIONS!</h2>
        <strong>TARGET PROFIT REACHED</strong>
        <span>Your session target has been reached. Trading has stopped for this session.</span>
        <button type="button" onClick={onClose}>CONTINUE</button>
      </section>
    </div>
  );
}
