/**
 * Test-only: runs the app's data layer against a real in-memory SQLite engine
 * (the one built into Node) so that every SQL statement is genuinely executed.
 */
import { AppDatabase } from '../src/db/database';
import type { DbEnv, SqlDriver, SqlValue } from '../src/db/driver';
import { migrate } from '../src/db/schema';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');

export function createNodeDriver(): SqlDriver & { close(): void } {
  const db = new DatabaseSync(':memory:');
  return {
    async execAsync(sql: string) {
      db.exec(sql);
    },
    async runAsync(sql: string, params: SqlValue[]) {
      const result = db.prepare(sql).run(...params);
      return { changes: Number(result.changes) };
    },
    async getAllAsync<T>(sql: string, params: SqlValue[]) {
      return db.prepare(sql).all(...params).map((row) => ({ ...row })) as T[];
    },
    async getFirstAsync<T>(sql: string, params: SqlValue[]) {
      const row = db.prepare(sql).get(...params);
      return row ? ({ ...row } as T) : null;
    },
    close() {
      db.close();
    },
  };
}

export interface TestDb {
  db: AppDatabase;
  driver: SqlDriver & { close(): void };
  env: DbEnv & { advance(ms: number): void };
}

/** A fresh, migrated database with predictable ids ("id-1", "id-2" ...) and clock. */
export async function createTestDb(): Promise<TestDb> {
  const driver = createNodeDriver();
  await migrate(driver);
  let counter = 0;
  let clock = 1_700_000_000_000;
  const env = {
    newId: () => `id-${++counter}`,
    now: () => ++clock,
    advance: (ms: number) => {
      clock += ms;
    },
  };
  return { db: new AppDatabase(driver, env), driver, env };
}
