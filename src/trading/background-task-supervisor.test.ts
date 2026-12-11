import { describe, expect, it } from '@jest/globals';
import { BackgroundTaskSupervisor } from './background-task-supervisor';

describe('bounded background task supervisor', () => {
  it('returns completed results without retaining an in-flight slot', async () => {
    const supervisor = new BackgroundTaskSupervisor(2);
    await expect(supervisor.run('market-analysis', 100, async () => 42)).resolves.toMatchObject({
      status: 'completed', value: 42,
    });
    expect(supervisor.activeCount).toBe(0);
  });

  it('aborts a task at its finite deadline and releases its slot', async () => {
    const supervisor = new BackgroundTaskSupervisor(1);
    let receivedSignal: AbortSignal | null = null;
    const result = await supervisor.run('python-shadow', 5, signal => {
      receivedSignal = signal;
      return new Promise<number>(() => undefined);
    });
    expect(result.status).toBe('timed_out');
    expect(receivedSignal?.aborted).toBe(true);
    expect(supervisor.activeCount).toBe(0);
  });

  it('skips duplicate work instead of creating an unbounded queue', async () => {
    const supervisor = new BackgroundTaskSupervisor(1);
    let release!: (value: string) => void;
    const first = supervisor.run('same-key', 1000, () => new Promise<string>(resolve => { release = resolve; }));
    await expect(supervisor.run('same-key', 1000, async () => 'duplicate')).resolves.toMatchObject({
      status: 'skipped', reason: 'already_running',
    });
    release('first');
    await expect(first).resolves.toMatchObject({ status: 'completed', value: 'first' });
  });

  it('enforces global concurrency without queueing additional work', async () => {
    const supervisor = new BackgroundTaskSupervisor(1);
    let release!: (value: string) => void;
    const first = supervisor.run('first', 1000, () => new Promise<string>(resolve => { release = resolve; }));
    await expect(supervisor.run('second', 1000, async () => 'second')).resolves.toMatchObject({
      status: 'skipped', reason: 'capacity',
    });
    release('first');
    await first;
  });

  it('aborts active optional work when the supervisor is disposed', async () => {
    const supervisor = new BackgroundTaskSupervisor(1);
    let receivedSignal: AbortSignal | null = null;
    const pending = supervisor.run('dispose-me', 1000, signal => {
      receivedSignal = signal;
      return new Promise<void>((_resolve, reject) => {
        if (signal.aborted) reject(new Error('aborted'));
        else signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      });
    });
    // The supervisor starts task callbacks on the next microtask.
    await Promise.resolve();
    supervisor.abortAll();
    expect(receivedSignal?.aborted).toBe(true);
    expect(supervisor.activeCount).toBe(0);
    await expect(pending).resolves.toMatchObject({ status: 'failed' });
  });
});
