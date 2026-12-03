export type EngineHealthState = 'online' | 'degraded' | 'offline' | 'not_configured';

export type PlatformHealthSnapshot = {
  status: 'operational' | 'degraded' | 'offline';
  services: Record<string, EngineHealthState>;
};

/** Summarize explicit dependency checks; never infer health from a configured binding alone. */
export function summarizePlatformHealth(services: Record<string, EngineHealthState>): PlatformHealthSnapshot {
  const states = Object.values(services);
  const status = states.some((state) => state === 'offline')
    ? 'offline'
    : states.every((state) => state === 'online')
      ? 'operational'
      : 'degraded';
  return { status, services: { ...services } };
}

/** Check one internal service with a strict response-size and time bound. */
export async function checkInternalEngine(
  fetcher: (request: Request) => Promise<Response>,
  internalUrl: string,
  timeoutMs = 2500,
): Promise<EngineHealthState> {
  try {
    const response = await fetcher(new Request(internalUrl, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    }));
    if (!response.ok) return 'offline';
    const raw = await response.text();
    if (raw.length > 8000) return 'degraded';
    const payload = JSON.parse(raw) as { status?: unknown };
    return payload.status === 'healthy' ? 'online' : 'degraded';
  } catch {
    return 'offline';
  }
}
