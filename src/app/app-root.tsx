import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';
import ErrorBoundary from '@/components/error-component/error-boundary';
import ErrorComponent from '@/components/error-component/error-component';
import ChunkLoader from '@/components/loader/chunk-loader';
import { api_base } from '@/external/bot-skeleton';
import { CONNECTION_STATUS } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { useApiBase } from '@/hooks/useApiBase';
import { useStore } from '@/hooks/useStore';
import { localize } from '@deriv-com/translations';
import './app-root.scss';

const AppContent = lazy(() => import('./app-content'));
const AppRootLoader = ({ stage }: { stage: 'platform' | 'deriv' | 'market' }) => (
    <ChunkLoader message={localize('Preparing the live Deriv connection…')} stage={stage} />
);

const ErrorComponentWrapper = observer(() => {
    const { common } = useStore();
    if (!common.error) return null;
    return (
        <ErrorComponent
            header={common.error?.header}
            message={common.error?.message}
            redirect_label={common.error?.redirect_label}
            redirectOnClick={common.error?.redirectOnClick}
            should_clear_error_on_click={common.error?.should_clear_error_on_click}
            setError={common.setError}
            redirect_to={common.error?.redirect_to}
            should_redirect={common.error?.should_redirect}
        />
    );
});

const AppRoot = () => {
    const store = useStore();
    const { connectionStatus } = useApiBase();
    const initialized = useRef(false);
    const [isApiInitialized, setIsApiInitialized] = useState(false);

    useEffect(() => {
        let active = true;
        const initializeApi = async () => {
            if (initialized.current) return;
            try {
                await api_base.init();
                initialized.current = true;
            } catch (error) {
                console.error('API initialization failed:', error);
            } finally {
                if (active) setIsApiInitialized(true);
            }
        };
        void initializeApi();
        return () => { active = false; };
    }, []);

    const startupStage = !store ? 'platform' : !isApiInitialized ? 'deriv' : connectionStatus === CONNECTION_STATUS.OPENED ? 'market' : 'deriv';
    if (!store || !isApiInitialized) return <AppRootLoader stage={startupStage} />;

    return (
        <Suspense fallback={<AppRootLoader stage='market' />}>
            <ErrorBoundary root_store={store}>
                <ErrorComponentWrapper />
                <AppContent />
            </ErrorBoundary>
        </Suspense>
    );
};

export default AppRoot;
