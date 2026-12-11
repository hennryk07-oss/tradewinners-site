/**
 * Bounded supervisor for optional background work.
 *
 * There is deliberately no queue: if a task is already running or capacity is
 * full, the new observation is skipped. Tasks receive an AbortSignal and must
 * pass it to cancellable operations such as fetch(). A timeout never blocks a
 * bot's synchronous strategy or Deriv execution path.
 */
export type BackgroundTaskResult<T> =
  | { status: 'completed'; value: T; elapsedMs: number }
  | { status: 'timed_out'; elapsedMs: number }
  | { status: 'failed'; elapsedMs: number }
  | { status: 'skipped'; reason: 'already_running' | 'capacity'; elapsedMs: 0 };

export class BackgroundTaskSupervisor {
  private readonly active = new Map<string, AbortController>();

  constructor(private readonly maxConcurrent = 4) {
    if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 32) {
      throw new Error('Background task concurrency must be between 1 and 32.');
    }
  }

  isRunning(key: string): boolean {
    return this.active.has(key);
  }

  get activeCount(): number {
    return this.active.size;
  }

  async run<T>(
    key: string,
    timeoutMs: number,
    task: (signal: AbortSignal) => Promise<T>,
  ): Promise<BackgroundTaskResult<T>> {
    if (!key || key.length > 160 || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) {
      return { status: 'failed', elapsedMs: 0 };
    }
    if (this.active.has(key)) return { status: 'skipped', reason: 'already_running', elapsedMs: 0 };
    if (this.active.size >= this.maxConcurrent) return { status: 'skipped', reason: 'capacity', elapsedMs: 0 };

    const controller = new AbortController();
    const startedAt = Date.now();
    this.active.set(key, controller);
    let timer: ReturnType<typeof setTimeout> | null = null;

    // Start the task synchronously so callers can immediately abort/dispose it
    // after run() returns. The signal must already be delivered to the task.
    let taskPromise: Promise<T>;
    try {
      taskPromise = Promise.resolve(task(controller.signal));
    } catch (error) {
      taskPromise = Promise.reject(error);
    }
    const work: Promise<BackgroundTaskResult<T>> = taskPromise.then(
      value => ({ status: 'completed' as const, value, elapsedMs: Date.now() - startedAt }),
      () => ({ status: 'failed' as const, elapsedMs: Date.now() - startedAt }),
    );
    const deadline = new Promise<BackgroundTaskResult<T>>(resolve => {
      timer = setTimeout(() => {
        controller.abort();
        resolve({ status: 'timed_out', elapsedMs: Date.now() - startedAt });
      }, timeoutMs);
    });

    const result = await Promise.race([work, deadline]);
    if (timer !== null) clearTimeout(timer);
    if (this.active.get(key) === controller) this.active.delete(key);
    return result;
  }

  abortAll(): void {
    for (const controller of this.active.values()) controller.abort();
    this.active.clear();
  }
}
