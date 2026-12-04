import type { DbEnv, SqlDriver, SqlRunResult, SqlValue } from './driver';

/** Coarse areas of data that screens can subscribe to. */
export type Topic = 'teams' | 'players' | 'lineups' | 'games' | 'settings';

export const ALL_TOPICS: readonly Topic[] = ['teams', 'players', 'lineups', 'games', 'settings'];

type Listener = (topics: ReadonlySet<Topic>) => void;

/** Query helpers handed to repository functions. */
export interface Tx {
  readonly env: DbEnv;
  run(sql: string, params?: SqlValue[]): Promise<SqlRunResult>;
  all<T>(sql: string, params?: SqlValue[]): Promise<T[]>;
  first<T>(sql: string, params?: SqlValue[]): Promise<T | null>;
  exec(sql: string): Promise<void>;
}

/**
 * Wraps the SQLite connection with two guarantees the rest of the app relies on:
 *
 * 1. Every read and write runs one at a time, in the order it was requested,
 *    and every write runs inside a transaction. A burst of rapid taps on game
 *    day can therefore never interleave or half-apply.
 * 2. After a write commits, subscribers are told which areas of data changed
 *    so that open screens can refresh themselves.
 */
export class AppDatabase {
  private tail: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<Listener>();
  private readonly tx: Tx;

  constructor(
    private readonly driver: SqlDriver,
    readonly env: DbEnv
  ) {
    this.tx = {
      env,
      run: (sql, params = []) => driver.runAsync(sql, params),
      all: (sql, params = []) => driver.getAllAsync(sql, params),
      first: (sql, params = []) => driver.getFirstAsync(sql, params),
      exec: (sql) => driver.execAsync(sql),
    };
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const result = this.tail.then(job, job);
    // Keep the chain alive whether the job succeeds or fails.
    this.tail = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }

  /** Run read-only queries with a consistent view of the data. */
  read<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.enqueue(() => fn(this.tx));
  }

  /**
   * Run a write inside a transaction. If `fn` throws, nothing is saved.
   * Subscribers to any of `topics` are notified after a successful commit.
   */
  write<T>(topics: readonly Topic[], fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.enqueue(async () => {
      await this.driver.execAsync('BEGIN IMMEDIATE');
      let value: T;
      try {
        value = await fn(this.tx);
        await this.driver.execAsync('COMMIT');
      } catch (e) {
        await this.driver.execAsync('ROLLBACK').catch(() => {});
        throw e;
      }
      this.notify(topics);
      return value;
    });
  }

  /** Resolves once everything queued so far has finished. */
  idle(): Promise<void> {
    return this.enqueue(async () => {});
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(topics: readonly Topic[]): void {
    if (topics.length === 0) return;
    const set: ReadonlySet<Topic> = new Set(topics);
    for (const listener of [...this.listeners]) {
      try {
        listener(set);
      } catch {
        // A misbehaving screen must never break a database write.
      }
    }
  }
}
