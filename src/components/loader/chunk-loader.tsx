import './chunk-loader.scss';

export default function ChunkLoader({ message }: { message: string }) {
    return (
        <div className='seven7-platform-loader' role='status' aria-live='polite'>
            <div className='seven7-platform-loader__orbit seven7-platform-loader__orbit--clockwise'><i /></div>
            <div className='seven7-platform-loader__orbit seven7-platform-loader__orbit--counterclockwise'><i /></div>
            <div className='seven7-platform-loader__core'><img src='/seven7-logo.svg' alt='SEVEN 7' /></div>
            <div className='seven7-platform-loader__analysis'><i/><i/><i/><i/><i/><i/><i/></div>
            <strong>SEVEN 7 PLATFORM</strong>
            <div className='seven7-platform-loader__message'>{message}</div>
            <small>SECURE PLATFORM INITIALIZATION</small>
        </div>
    );
}
