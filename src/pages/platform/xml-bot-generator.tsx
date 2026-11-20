import { useMemo, useRef, useState } from 'react';
import * as Blockly from 'blockly';
import { Link } from 'react-router';
import './xml-bot-generator.scss';

const XmlBotGenerator = () => {
    const [request, setRequest] = useState('');
    const [contract, setContract] = useState('Rise/Fall');
    const [market, setMarket] = useState('R_100');
    const [stake, setStake] = useState('1');
    const [stopLoss, setStopLoss] = useState('10');
    const [takeProfit, setTakeProfit] = useState('10');
    const [xml, setXml] = useState('');
    const [status, setStatus] = useState('Describe the strategy and contract. The AI will build and validate a Deriv Blockly workspace.');
    const [busy, setBusy] = useState(false);
    const fileRef = useRef<HTMLInputElement>(null);

    const validateXml = (source: string) => {
        try {
            const dom = Blockly.utils.xml.textToDom(source);
            if (dom.tagName.toLowerCase() !== 'xml') throw new Error('A Deriv Blockly workspace must have an <xml> root element.');
            if (!dom.children.length) throw new Error('The XML workspace is empty.');
            return 'XML structure is valid. Deriv block compatibility and demo execution must still be confirmed in Deriv Bot.';
        } catch (error) {
            throw new Error(error instanceof Error ? error.message : 'Invalid XML.');
        }
    };

    const handleUpload = async (file?: File) => {
        if (!file) return;
        const source = await file.text();
        try {
            setStatus(validateXml(source));
            setXml(source);
        } catch (error) {
            setStatus(error instanceof Error ? error.message : 'Could not validate XML.');
        }
    };

    const download = () => {
        if (!xml) return;
        const blob = new Blob([xml], { type: 'text/xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = 'seven7-deriv-bot.xml';
        anchor.click();
        URL.revokeObjectURL(url);
    };

    const generate = async () => {
        if (request.trim().length < 12 || !contract.trim() || !market.trim()) return;
        setBusy(true);
        setStatus('Sarah AI is designing the strategy, generating the Deriv workspace and checking its registered block types…');
        setXml('');
        try {
            const response = await fetch('/api/ai/deriv-xml', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    strategy: request.trim(),
                    contract: contract.trim(),
                    market: market.trim(),
                    stake: Number(stake),
                    stopLoss: Number(stopLoss),
                    takeProfit: Number(takeProfit),
                }),
            });
            const result = await response.json() as { ok?: boolean; xml?: string; validation?: string; error?: string };
            if (!response.ok || !result.ok || !result.xml) throw new Error(result.error || 'The AI could not produce a validated Deriv workspace.');
            const localValidation = validateXml(result.xml);
            setXml(result.xml);
            setStatus((result.validation || 'Server validation passed.') + ' ' + localValidation);
        } catch (error) {
            setStatus(error instanceof Error ? error.message : 'AI generation failed. Please try again.');
        } finally {
            setBusy(false);
        }
    };

    const summary = useMemo(() => ({ contract, market, stake, stopLoss, takeProfit }), [contract, market, stake, stopLoss, takeProfit]);

    return <main className='xmlgen'>
        <header className='xmlgen__nav'><Link to='/' className='xmlgen__brand'>SEVEN <b>7</b></Link><nav><Link to='/deriv'>Deriv workspace</Link></nav></header>
        <section className='xmlgen__hero'><div className='xmlgen__eyebrow'>SEVEN 7 · PRIVATE AI BUILD ENGINE</div><h1>Deriv XML <em>Generator</em></h1><p>Describe the trading logic you want. Sarah AI builds a Blockly workspace using the Deriv block library and checks the generated structure before you export it.</p></section>
        <section className='xmlgen__layout'>
            <div className='xmlgen__panel'>
                <div className='xmlgen__panel-title'><span>01 / STRATEGY</span><b>BUILD SPECIFICATION</b></div>
                <label>Describe the strategy<textarea value={request} onChange={e=>setRequest(e.target.value)} placeholder='Describe entry logic, indicators, duration, exit rules and when the bot should restart.' rows={6}/></label>
                <div className='xmlgen__fields'>
                    <label>Contract type<input value={contract} onChange={e=>setContract(e.target.value)} placeholder='Enter the Deriv contract type'/></label>
                    <label>Market symbol<input value={market} onChange={e=>setMarket(e.target.value)} placeholder='Deriv market symbol'/></label>
                    <label>Stake amount<input type='number' min='0.35' step='0.01' value={stake} onChange={e=>setStake(e.target.value)}/></label>
                    <label>Stop loss<input type='number' min='0' step='0.01' value={stopLoss} onChange={e=>setStopLoss(e.target.value)}/></label>
                    <label>Take profit<input type='number' min='0' step='0.01' value={takeProfit} onChange={e=>setTakeProfit(e.target.value)}/></label>
                </div>
                <div className='xmlgen__lifecycle'><h3>Complete Deriv lifecycle</h3><ol><li>Trade parameters and run-once-at-start initialization</li><li>Purchase conditions and entry logic</li><li>Sell conditions and contract management</li><li>Restart trading conditions</li></ol></div>
                <button className='xmlgen__primary' onClick={generate} disabled={busy || request.trim().length < 12 || !contract.trim() || !market.trim()}>{busy ? 'Building and validating…' : 'Build complete XML bot'}</button>
                <p className='xmlgen__note'>Generation uses the server-side AI binding. Unsupported Deriv blocks are rejected rather than silently substituted. Always import and test on a demo account before live trading.</p>
            </div>
            <div className='xmlgen__panel xmlgen__output'>
                <div className='xmlgen__panel-title'><span>02 / XML WORKSPACE</span><b>IMPORT · VALIDATE · EXPORT</b></div>
                <div className='xmlgen__drop' onClick={()=>fileRef.current?.click()} role='button' tabIndex={0} onKeyDown={e=>{if(e.key==='Enter'||e.key===' ')fileRef.current?.click();}}><span className='xmlgen__file-icon'>⇧</span><b>Upload a Deriv XML bot</b><small>Import an existing Blockly XML workspace</small><input ref={fileRef} type='file' accept='.xml,text/xml' hidden onChange={e=>handleUpload(e.target.files?.[0])}/></div>
                <div className='xmlgen__status'><span className='xmlgen__pulse'/>{status}</div>
                <textarea className='xmlgen__code' value={xml} onChange={e=>setXml(e.target.value)} placeholder='Generated or uploaded XML appears here…' spellCheck={false}/>
                <div className='xmlgen__actions'><button onClick={()=>{try{setStatus(validateXml(xml));}catch(e){setStatus(e instanceof Error?e.message:'Invalid XML.');}}} disabled={!xml}>Validate XML</button><button onClick={download} disabled={!xml}>Download XML</button><Link to='/deriv' className='xmlgen__open-deriv'>Open Deriv</Link></div>
                <div className='xmlgen__warning'>A successful XML parse is not proof of correct contract fields or profitable behaviour. Confirm the generated workspace in Deriv Bot and test it on a demo account before using real funds.</div>
                <div className='xmlgen__spec'><b>Current specification</b><span>{summary.contract} · {summary.market}</span><span>Stake {summary.stake} · SL {summary.stopLoss} · TP {summary.takeProfit}</span></div>
            </div>
        </section>
        <footer className='xmlgen__footer'>SEVEN 7 · DERIV ACCOUNT AUTHORIZATION REMAINS WITH THE USER</footer>
    </main>;
};
export default XmlBotGenerator;
