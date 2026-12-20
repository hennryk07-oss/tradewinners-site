import React from 'react';

// The five-stage SEVEN 7 startup screen is handled once by
// NetworkConnectionGuard. Do not add a second numeric countdown overlay.
type Props = { children: React.ReactNode };

export default function BotDashboardLoader({ children }: Props) {
    return <>{children}</>;
}
