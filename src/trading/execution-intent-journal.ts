export type ExecutionIntentInput = {
  idempotencyKey: string;
  accountId: string;
  contractType: string;
  symbol: string;
  stake: number;
};

type IntentRow = {
  idempotency_key: string;
  account_id: string;
  contract_type: string;
  symbol: string;
  stake: number;
  status: 'prepared' | 'submitted' | 'confirmed' | 'failed' | 'unknown';
  contract_id: string | null;
};

type Statement = {
  bind(...values: unknown[]): Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<unknown>;
};

export type ExecutionIntentDatabase = { prepare(sql: string): Statement };

export class ExecutionIntentConflict extends Error {
  constructor() {
    super('The idempotency key is already bound to a different account or contract request.');
    this.name = 'ExecutionIntentConflict';
  }
}

/**
 * Durable D1 shadow journal for the existing Python idempotency ledger.
 * Python remains the sole BUY authority; this record is not an execution lock.
 */
export async function prepareExecutionIntent(
  db: ExecutionIntentDatabase,
  input: ExecutionIntentInput,
): Promise<IntentRow> {
  await db.prepare(
    `INSERT INTO execution_intents
      (idempotency_key, account_id, contract_type, symbol, stake, status)
     VALUES (?, ?, ?, ?, ?, 'prepared')
     ON CONFLICT(idempotency_key) DO NOTHING`,
  ).bind(input.idempotencyKey, input.accountId, input.contractType, input.symbol, input.stake).run();

  const existing = await db.prepare(
    `SELECT idempotency_key, account_id, contract_type, symbol, stake, status, contract_id
       FROM execution_intents WHERE idempotency_key = ?`,
  ).bind(input.idempotencyKey).first<IntentRow>();

  if (!existing ||
      existing.account_id !== input.accountId ||
      existing.contract_type !== input.contractType ||
      existing.symbol !== input.symbol ||
      Math.abs(Number(existing.stake) - input.stake) > 1e-8) {
    throw new ExecutionIntentConflict();
  }

  // Never downgrade a confirmed intent. The Python ledger independently
  // enforces the same idempotency key at the actual broker execution boundary.
  if (existing.status === 'prepared') {
    await db.prepare(
      `UPDATE execution_intents
          SET status = 'submitted', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE idempotency_key = ? AND status = 'prepared'`,
    ).bind(input.idempotencyKey).run();
    existing.status = 'submitted';
  }
  return existing;
}

export async function recordExecutionIntentOutcome(
  db: ExecutionIntentDatabase,
  idempotencyKey: string,
  outcome: { contractId?: string | number | null; uncertain?: boolean },
): Promise<void> {
  const contractId = outcome.contractId == null ? null : String(outcome.contractId);
  if (contractId && !/^\d{5,24}$/.test(contractId)) {
    throw new Error('Invalid broker contract ID for execution-intent journal.');
  }
  if (contractId) {
    await db.prepare(
      `UPDATE execution_intents
          SET status = 'confirmed', contract_id = ?,
              updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE idempotency_key = ?`,
    ).bind(contractId, idempotencyKey).run();
    return;
  }
  await db.prepare(
    `UPDATE execution_intents
        SET status = 'unknown',
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE idempotency_key = ? AND status != 'confirmed'`,
  ).bind(idempotencyKey).run();
}
