/**
 * The small slice of a SQLite connection that the app needs.
 *
 * expo-sqlite's SQLiteDatabase satisfies this on iOS, Android and web, and the
 * unit tests satisfy it with Node's built-in SQLite, so every query in the app
 * is exercised by the test-suite against a real SQLite engine.
 */
export type SqlValue = string | number | null;

export interface SqlRunResult {
  changes: number;
}

export interface SqlDriver {
  /** Run one or more statements with no parameters. */
  execAsync(sql: string): Promise<void>;
  /** Run a single write statement. */
  runAsync(sql: string, params: SqlValue[]): Promise<SqlRunResult>;
  getAllAsync<T>(sql: string, params: SqlValue[]): Promise<T[]>;
  getFirstAsync<T>(sql: string, params: SqlValue[]): Promise<T | null>;
}

/** Things the data layer needs from the outside world (swappable in tests). */
export interface DbEnv {
  newId(): string;
  now(): number;
}
