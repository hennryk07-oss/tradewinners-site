interface EdgeSqlResult<T> { one(): T; toArray(): T[] }
interface EdgeSqlStorage { exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]): EdgeSqlResult<T> }
interface EdgeState { storage: { sql: EdgeSqlStorage } }

export class EdgeRateLimiter {
  private readonly sql: EdgeSqlStorage;
  constructor(state: EdgeState) {
    this.sql = state.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS rate_windows (
      bucket TEXT PRIMARY KEY,
      window_start INTEGER NOT NULL,
      request_count INTEGER NOT NULL
    )`);
  }

  async fetch(request: Request): Promise<Response> {
    if (request.method !== "POST") return Response.json({ error: "Method not allowed." }, { status: 405 });
    const body = await request.json().catch(() => null) as { limit?: unknown; window_ms?: unknown } | null;
    if (!body || !Number.isInteger(body.limit) || Number(body.limit) < 1 || Number(body.limit) > 10000 ||
        !Number.isInteger(body.window_ms) || Number(body.window_ms) < 1000 || Number(body.window_ms) > 3600000) {
      return Response.json({ error: "Invalid rate-limit policy." }, { status: 400 });
    }
    const now = Date.now();
    const windowMs = Number(body.window_ms);
    const limit = Number(body.limit);
    const row = this.sql.exec<{ request_count: number; window_start: number }>(
      `INSERT INTO rate_windows(bucket,window_start,request_count) VALUES('request',?,1)
       ON CONFLICT(bucket) DO UPDATE SET
        request_count=CASE WHEN rate_windows.window_start + ? <= ? THEN 1 ELSE rate_windows.request_count + 1 END,
        window_start=CASE WHEN rate_windows.window_start + ? <= ? THEN ? ELSE rate_windows.window_start END
       RETURNING request_count,window_start`,
      now, windowMs, now, windowMs, now, now
    ).one();
    const allowed = row.request_count <= limit;
    return Response.json({
      allowed,
      remaining: Math.max(0, limit - row.request_count),
      retry_after_seconds: allowed ? 0 : Math.max(1, Math.ceil((row.window_start + windowMs - now) / 1000))
    }, { status: allowed ? 200 : 429, headers: { "cache-control": "no-store" } });
  }
}
