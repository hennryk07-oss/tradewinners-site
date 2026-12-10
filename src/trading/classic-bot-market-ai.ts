import { isClassicBotMarket } from './classic-bot-contract-policy';

type VerifiedAccount = { account_id: string; account_type: 'demo' | 'real'; currency: string };
type AiEnv = {
  AI?: { run(model: string, input: { messages: Array<{ role: 'system' | 'user'; content: string }> }): Promise<unknown> };
};
type Tick = { quote: number; digit: number; epoch: number };

const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

/** Real Workers AI inference over authenticated, recent Deriv tick observations. */
export async function classicBotMarketAiApi(
  request: Request,
  env: AiEnv,
  url: URL,
  verifyAccount: (request: Request, accountId: string) => Promise<VerifiedAccount | null>,
): Promise<Response | null> {
  if (url.pathname !== '/api/classic-bot/ai-analysis') return null;
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);
  if (request.headers.get('Origin') !== url.origin) return jsonResponse({ error: 'Invalid request origin.' }, 403);
  if (!env.AI) return jsonResponse({ error: 'Cloudflare Workers AI binding is not configured.' }, 503);
  const authorization = request.headers.get('Authorization') || '';
  if (!authorization.startsWith('Bearer ') || authorization.length > 8192) {
    return jsonResponse({ error: 'Connect your Deriv account before requesting AI analysis.' }, 401);
  }

  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > 16000) return jsonResponse({ error: 'AI analysis request is too large.' }, 413);
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid body');
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'Invalid AI analysis request.' }, 400);
  }

  const accountId = body.account_id;
  const symbol = body.symbol;
  const ticks = body.ticks as Tick[];
  if (typeof accountId !== 'string' || !/^[A-Z0-9]{3,32}$/.test(accountId) ||
      !isClassicBotMarket(symbol) || !Array.isArray(ticks) || ticks.length < 20 || ticks.length > 30) {
    return jsonResponse({ error: 'A verified account, supported Deriv market and 20–30 live ticks are required.' }, 400);
  }

  let previousEpoch = 0;
  for (const tick of ticks) {
    if (!tick || typeof tick !== 'object' || !Number.isFinite(tick.quote) || tick.quote <= 0 ||
        !Number.isInteger(tick.digit) || tick.digit < 0 || tick.digit > 9 ||
        !Number.isSafeInteger(tick.epoch) || tick.epoch <= previousEpoch) {
      return jsonResponse({ error: 'Invalid or out-of-order Deriv tick data.' }, 400);
    }
    previousEpoch = tick.epoch;
  }
  if (Math.abs(Date.now() / 1000 - previousEpoch) > 10) {
    return jsonResponse({ error: 'The latest Deriv tick is stale. Waiting for live market data.' }, 400);
  }

  const verified = await verifyAccount(request, accountId);
  if (!verified) return jsonResponse({ error: 'Deriv account authorization failed.' }, 401);

  const counts = Array(10).fill(0) as number[];
  for (const tick of ticks) counts[tick.digit] += 1;
  const over2Count = ticks.filter(tick => tick.digit > 2).length;
  const over2Rate = over2Count / ticks.length;
  const quoteMoves = ticks.slice(1).map((tick, index) => Math.abs(tick.quote - ticks[index].quote));
  const meanAbsoluteMove = quoteMoves.reduce((sum, value) => sum + value, 0) / Math.max(1, quoteMoves.length);
  const observations = {
    symbol,
    tick_count: ticks.length,
    latest_tick_epoch: previousEpoch,
    last_digit: ticks[ticks.length - 1].digit,
    digit_frequency_0_to_9: counts,
    observed_over_2_rate: Number(over2Rate.toFixed(4)),
    observed_over_2_percent: Number((over2Rate * 100).toFixed(1)),
    mean_absolute_quote_move: Number(meanAbsoluteMove.toPrecision(8)),
    ticks,
  };

  try {
    const result = await env.AI.run('@cf/google/gemma-4-26b-a4b-it', {
      messages: [
        {
          role: 'system',
          content: 'You are a market-observation analyst. Analyze only the supplied live Deriv tick observations. Do not invent prices, indicators, news, or data. Explain recent digit distribution, observed Digit Over 2 frequency, short-term quote movement and whether the sample is too small or unstable. Separate historical observations from any forward-looking uncertainty. Do not promise a win, do not claim a reliable next-digit probability, and do not issue an instruction to place a trade. Return a concise, readable analysis in 3–5 sentences.',
        },
        {
          role: 'user',
          content: 'Analyze these recent live Deriv observations for the Classic Bot fixed DIGITOVER barrier 2 strategy. This is descriptive analysis only; do not change the contract type or barrier. Data: ' + JSON.stringify(observations),
        },
      ],
    });
    const responseText = typeof result === 'string'
      ? result
      : result && typeof result === 'object' && typeof (result as { response?: unknown }).response === 'string'
        ? (result as { response: string }).response
        : JSON.stringify(result);
    const analysis = responseText.trim().slice(0, 1800);
    if (!analysis) return jsonResponse({ error: 'The AI model returned an empty analysis.' }, 502);
    return jsonResponse({
      analysis,
      model: '@cf/google/gemma-4-26b-a4b-it',
      symbol,
      analyzed_at: new Date().toISOString(),
      sample_size: ticks.length,
      observed_over_2_percent: observations.observed_over_2_percent,
    });
  } catch {
    return jsonResponse({ error: 'Cloudflare AI analysis is temporarily unavailable. Live Deriv scanning can continue.' }, 503);
  }
}
