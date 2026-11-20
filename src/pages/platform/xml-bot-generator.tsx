import { useMemo, useRef, useState } from 'react';
import * as Blockly from 'blockly';
import { Link } from 'react-router';
import './xml-bot-generator.scss';

type Contract = 'CALL' | 'PUT' | 'DIGITOVER' | 'DIGITUNDER' | 'DIGITEVEN' | 'DIGITODD' | 'DIGITMATCH' | 'DIGITDIFF';
const contracts: Contract[] = ['CALL','PUT','DIGITOVER','DIGITUNDER','DIGITEVEN','DIGITODD','DIGITMATCH','DIGITDIFF'];

const XmlBotGenerator = () => {
    const [request, setRequest] = useState('');
    const [contract, setContract] = useState<Contract>('CALL');
    const [market, setMarket] = useState('R_100');
    const [stake, setStake] = useState('1');
    const [stopLoss, setStopLoss] = useState('10');
    const [takeProfit, setTakeProfit] = useState('10');
    const [xml, setXml] = useState('');
    const [status, setStatus] = useState('Upload an existing Deriv XML bot to validate its XML structure.');
    const [busy, setBusy] = useState(false);
    const fileRef = useRef<HTMLInputElement>(null);

    const validateXml = (source: string) => {
        try {
            const dom = Blockly.utils.xml.textToDom(source);
            if (dom.tagName.toLowerCase() !== 'xml') throw new Error('A Deriv Blockly XML workspace must have an <xml> root element.');
            if (!dom.children.length) throw new Error('The XML workspace is empty.');
            return 'XML is well-formed and contains workspace blocks. This does not prove Deriv block compatibility or safe execution.';
        } catch (error) {
            throw new Error(error instanceof Error ? error.message : 'Invalid XML.');
        }
    };

    const handleUpload = async (file?: File) => {
        if (!file) return;
        const source = await file.text();
        try {
            const result = validateXml(source);
            setXml(source);
            setStatus(result);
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
        setBusy(true);
        setStatus('AI generation service is not configured yet. No XML has been fabricated or marked executable.');
        setBusy(false);
    };

    const summary = useMemo(() => ({ contract, market, stake, stopLoss, takeProfit }), [contract, market, stake, stopLoss, takeProfit]);

    return <main className='xmlgen'>
        <header className='xmlgen__nav'><Link to='/' className='xmlgen__brand'>SEVEN <b>7</b></Link><nav><Link to='/bots/over2'>Over 2 Flash Bot</Link><Link to='/deriv'>Deriv Dashboard</Link></nav></header>
        <section className='xmlgen__hero'><div className='xmlgen__eyebrow'>SEVEN 7 · AI WORKSPACE</div><h1>Deriv XML Bot <em>Generator</em></h1><p>Describe a strategy, select its contract and configure the complete trading lifecycle. Generated workspaces must pass Deriv's own block validation before execution.</p></section>
        <section className='xmlgen__layout'>
            <div className='xmlgen__panel'>
                <div className='xmlgen__panel-title'><span>01 / STRATEGY DESIGN</span><b>BOT SPECIFICATION</b></div>
                <label>Describe your strategy<textarea value={request} onChange={e=>setRequest(e.target.value)} placeholder='Example: Buy a Rise contract when the last completed candle closes above the previous candle. Use a 5-minute duration and stop after the profit target is reached.' rows={5}/></label>
                <div className='xmlgen__fields'>
                    <label>Contract type<select value={contract} onChange={e=>setContract(e.target.value as Contract)}>{contracts.map(item=><option key={item}>{item}</option>)}</select></label>
                    <label>Market symbol<input value={market} onChange={e=>setMarket(e.target.value)} placeholder='R_100'/></label>
                    <label>Stake amount<input type='number' min='0.35' step='0.01' value={stake} onChange={e=>setStake(e.target.value)}/></label>
                    <label>Stop loss<input type='number' min='0' step='0.01' value={stopLoss} onChange={e=>setStopLoss(e.target.value)}/></label>
                    <label>Take profit<input type='number' min='0' step='0.01' value={takeProfit} onChange={e=>setTakeProfit(e.target.value)}/></label>
                </div>
                <div className='xmlgen__lifecycle'><h3>Required XML lifecycle</h3><ol><li>Trade parameters and market selection</li><li>Purchase conditions and entry logic</li><li>Sell conditions and contract management</li><li>Restart trading conditions</li><li>Run once at start initialization</li></ol></div>
                <button className='xmlgen__primary' onClick={generate} disabled={busy || !request.trim()}> {busy ? 'Preparing…' : 'Generate Deriv XML bot'} </button>
                <p className='xmlgen__note'>AI generation is pending server-side model configuration. This form does not invent executable XML.</p>
            </div>
            <div className='xmlgen__panel xmlgen__output'>
                <div className='xmlgen__panel-title'><span>02 / XML WORKSPACE</span><b>IMPORT &amp; VALIDATE</b></div>
                <div className='xmlgen__drop' onClick={()=>fileRef.current?.click()} role='button' tabIndex={0} onKeyDown={e=>{if(e.key==='Enter'||e.key===' ')fileRef.current?.click();}}><span className='xmlgen__file-icon'>⇧</span><b>Upload a Deriv XML bot</b><small>Choose an XML file exported from Deriv Bot</small><input ref={fileRef} type='file' accept='.xml,text/xml' hidden onChange={e=>handleUpload(e.target.files?.[0])}/></div>
                <div className='xmlgen__status'><span className='xmlgen__pulse'/>{status}</div>
                <textarea className='xmlgen__code' value={xml} onChange={e=>setXml(e.target.value)} placeholder='Your validated XML workspace will appear here…' spellCheck={false}/>
                <div className='xmlgen__actions'><button onClick={()=>{try{setStatus(validateXml(xml));}catch(e){setStatus(e instanceof Error?e.message:'Invalid XML.');}}} disabled={!xml}>Validate XML</button><button onClick={download} disabled={!xml}>Download XML</button></div>
                <div className='xmlgen__warning'>Structural XML validation is not a Deriv execution test. Confirm every block and parameter in Deriv Bot and test on a demo account before real trading.</div>
                <div className='xmlgen__spec'><b>Current specification</b><span>{summary.contract} · {summary.market}</span><span>Stake {summary.stake} · SL {summary.stopLoss} · TP {summary.takeProfit}</span></div>
            </div>
        </section>
        <footer className='xmlgen__footer'>SEVEN 7 · KEEP YOUR DERIV ACCOUNT AUTHORIZATION PRIVATE</footer>
    </main>;
};
export default XmlBotGenerator;
