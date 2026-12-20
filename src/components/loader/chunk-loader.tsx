import './chunk-loader.scss';

type StartupStage = 'network' | 'platform' | 'deriv' | 'market' | 'workspace';
type Props = { message: string; stage?: StartupStage; progress?: number; networkStatus?: 'checking' | 'online' | 'offline' | 'restoring' | 'socket-disconnected' };

const STARTUP_STAGES: { id: StartupStage; label: string }[] = [
    { id: 'network', label: 'Network' },
    { id: 'platform', label: 'Platform' },
    { id: 'deriv', label: 'Deriv' },
    { id: 'market', label: 'Market data' },
    { id: 'workspace', label: 'Workspace' },
];

export default function ChunkLoader({ message, stage = 'platform', networkStatus = 'online' }: Props) {
    const blocked = networkStatus === 'offline' || networkStatus === 'checking';
    const stageIndex = STARTUP_STAGES.findIndex(item => item.id === stage);
    const statusText = networkStatus === 'offline'
        ? 'SOCKET DISCONNECTED · Waiting for your internet connection'
        : networkStatus === 'checking' ? 'CHECKING NETWORK CONNECTION…'
        : networkStatus === 'restoring' ? 'BACK ONLINE · Reconnecting live services…'
        : networkStatus === 'socket-disconnected' ? 'DERIV SOCKET DISCONNECTED · Waiting for live market data…'
        : message || 'Preparing your trading workspace…';
    return (
        <div className={`seven7-platform-loader${blocked ? ' seven7-platform-loader--offline' : ''}`} role='status' aria-live='polite'
            aria-label={blocked ? 'Network disconnected' : `Loading SEVEN 7: ${STARTUP_STAGES[stageIndex]?.label || 'Platform'}`}>
            <div className='seven7-platform-loader__orbit seven7-platform-loader__orbit--clockwise'><i /></div>
            <div className='seven7-platform-loader__orbit seven7-platform-loader__orbit--counterclockwise'><i /></div>
            <div className='seven7-platform-loader__core'><img src='/seven7-logo.svg' alt='SEVEN 7' /></div>
            <div className='seven7-platform-loader__analysis'><i/><i/><i/><i/><i/><i/><i/></div>
            <strong>SEVEN 7</strong>
            <div className='seven7-platform-loader__message'>{statusText}</div>
            <ol className='seven7-platform-loader__milestones' aria-label='Startup milestones'>
                {STARTUP_STAGES.map((item, index) => (
                    <li key={item.id} className={index < stageIndex ? 'is-complete' : index === stageIndex ? 'is-active' : ''}>
                        <span aria-hidden='true'>{index < stageIndex ? '✓' : index + 1}</span>
                        <small>{item.label}</small>
                    </li>
                ))}
            </ol>
            <small>{blocked ? 'LIVE DATA PAUSED UNTIL NETWORK RETURNS' : networkStatus === 'socket-disconnected' ? 'WAITING FOR DERIV LIVE MARKET CONNECTION' : 'STARTUP MILESTONES · LIVE STATUS'}</small>
        </div>
    );
}
