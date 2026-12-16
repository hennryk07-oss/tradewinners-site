import {
  prepareExecutionIntent,
  recordExecutionIntentOutcome,
  type ExecutionIntentDatabase,
} from './execution-intent-journal';

function createDatabase(initial: Record<string, any> | null = null) {
  let row = initial ? { ...initial } : null;
  const db = {
    prepare(sql: string) {
      let values: unknown[] = [];
      return {
        bind(...args: unknown[]) { values = args; return this; },
        async first() { return row ? { ...row } : null; },
        async run() {
          if (sql.includes('INSERT INTO execution_intents') && !row) {
            row = {
              idempotency_key: values[0], account_id: values[1],
              contract_type: values[2], symbol: values[3], stake: values[4],
              status: 'prepared', contract_id: null,
            };
          } else if (sql.includes("SET status = 'submitted'") && row?.status === 'prepared') {
            row.status = 'submitted';
          } else if (sql.includes("SET status = 'confirmed'")) {
            row.status = 'confirmed';
            row.contract_id = values[0];
          } else if (sql.includes("SET status = 'unknown'") && row?.status !== 'confirmed') {
            row.status = 'unknown';
          }
          return { success: true };
        },
      };
    },
  };
  return { db: db as unknown as ExecutionIntentDatabase, getRow: () => row };
}

const input = {
  idempotencyKey: 'smart_trader_demo_signal_001',
  accountId: 'VRTC123456',
  contractType: 'DIGITOVER',
  symbol: 'R_100',
  stake: 0.35,
};

describe('Smart Trader D1 execution-intent journal', () => {
  it('creates a submitted shadow intent before the Python execution request', async () => {
    const { db, getRow } = createDatabase();
    const intent = await prepareExecutionIntent(db, input);
    expect(intent.status).toBe('submitted');
    expect(getRow()).toMatchObject({
      idempotency_key: input.idempotencyKey,
      account_id: input.accountId,
      contract_type: 'DIGITOVER',
      symbol: 'R_100',
      status: 'submitted',
    });
  });

  it('rejects reuse of an idempotency key for a different request', async () => {
    const { db } = createDatabase();
    await prepareExecutionIntent(db, input);
    await expect(prepareExecutionIntent(db, { ...input, symbol: 'R_50' }))
      .rejects.toThrow('already bound to a different account or contract request');
  });

  it('records a broker-confirmed contract and never downgrades it to unknown', async () => {
    const { db, getRow } = createDatabase();
    await prepareExecutionIntent(db, input);
    await recordExecutionIntentOutcome(db, input.idempotencyKey, { contractId: '123456789' });
    await recordExecutionIntentOutcome(db, input.idempotencyKey, { uncertain: true });
    expect(getRow()).toMatchObject({ status: 'confirmed', contract_id: '123456789' });
  });

  it('marks a timed-out or uncertain request as unknown', async () => {
    const { db, getRow } = createDatabase();
    await prepareExecutionIntent(db, input);
    await recordExecutionIntentOutcome(db, input.idempotencyKey, { uncertain: true });
    expect(getRow()).toMatchObject({ status: 'unknown', contract_id: null });
  });
});
