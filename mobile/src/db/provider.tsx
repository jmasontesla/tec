import * as SQLite from 'expo-sqlite';
import { createContext, use, useEffect, useState, type ReactNode } from 'react';
import { Platform } from 'react-native';

import { newId } from '@/lib/id';

import { AppDatabase, type Topic } from './database';
import type { SqlDriver } from './driver';
import { migrate } from './schema';

const DATABASE_NAME = 'minplay.db';

let opening: Promise<AppDatabase> | null = null;

/**
 * Open (once) the on-device database, upgrade its schema if needed and wrap it
 * in the app's serialised, transactional access layer.
 */
export function openAppDatabase(): Promise<AppDatabase> {
  opening ??= (async () => {
    const sqlite = await SQLite.openDatabaseAsync(DATABASE_NAME);
    if (Platform.OS !== 'web') {
      // Write-ahead logging: faster, and safer if the app is killed mid-write.
      await sqlite.execAsync('PRAGMA journal_mode = WAL').catch(() => {});
    }
    const driver: SqlDriver = {
      execAsync: (sql) => sqlite.execAsync(sql),
      runAsync: async (sql, params) => {
        const result = await sqlite.runAsync(sql, params);
        return { changes: result.changes };
      },
      getAllAsync: <T,>(sql: string, params: (string | number | null)[]) => sqlite.getAllAsync<T>(sql, params),
      getFirstAsync: <T,>(sql: string, params: (string | number | null)[]) => sqlite.getFirstAsync<T>(sql, params),
    };
    await migrate(driver);
    return new AppDatabase(driver, { newId, now: () => Date.now() });
  })().catch((e) => {
    opening = null;
    throw e;
  });
  return opening;
}

const DbContext = createContext<AppDatabase | null>(null);

interface ProviderProps {
  children: ReactNode;
  /** Shown while the database is opening (normally a few milliseconds). */
  fallback?: ReactNode;
  /** Shown if the database cannot be opened at all. */
  renderError?: (error: Error, retry: () => void) => ReactNode;
}

export function DatabaseProvider({ children, fallback = null, renderError }: ProviderProps) {
  const [db, setDb] = useState<AppDatabase | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    openAppDatabase().then(
      (opened) => {
        if (!cancelled) setDb(opened);
      },
      (e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e : new Error(String(e)));
      }
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  if (error) {
    const retry = () => {
      setError(null);
      setAttempt((n) => n + 1);
    };
    return <>{renderError ? renderError(error, retry) : null}</>;
  }
  if (!db) return <>{fallback}</>;
  return <DbContext value={db}>{children}</DbContext>;
}

/** The app database. Only usable beneath <DatabaseProvider>. */
export function useDb(): AppDatabase {
  const db = use(DbContext);
  if (!db) throw new Error('useDb() must be used inside <DatabaseProvider>.');
  return db;
}

/** For tests and previews: supply a ready-made database. */
export function StaticDatabaseProvider({ db, children }: { db: AppDatabase; children: ReactNode }) {
  return <DbContext value={db}>{children}</DbContext>;
}

export interface LiveQuery<T> {
  /** The latest result, or undefined before the first load finishes. */
  data: T | undefined;
  /** True until the first result (or error) arrives. */
  loading: boolean;
  error: Error | null;
  /** Run the query again now. */
  reload: () => void;
}

/**
 * Run a database query and keep its result fresh: the query re-runs whenever
 * `deps` change or another part of the app writes to one of `topics`.
 *
 *   const teams = useLiveQuery((db) => listTeams(db), [], ['teams']);
 */
export function useLiveQuery<T>(
  query: (db: AppDatabase) => Promise<T>,
  deps: readonly unknown[],
  topics: readonly Topic[]
): LiveQuery<T> {
  const db = useDb();
  const [state, setState] = useState<{ data: T | undefined; loading: boolean; error: Error | null }>({
    data: undefined,
    loading: true,
    error: null,
  });
  const [tick, setTick] = useState(0);
  const topicKey = topics.join(',');

  useEffect(() => {
    let cancelled = false;
    let running = false;
    let again = false;

    const run = () => {
      if (running) {
        again = true;
        return;
      }
      running = true;
      query(db)
        .then(
          (data) => {
            if (!cancelled) setState({ data, loading: false, error: null });
          },
          (e: unknown) => {
            if (!cancelled) {
              setState((prev) => ({
                data: prev.data,
                loading: false,
                error: e instanceof Error ? e : new Error(String(e)),
              }));
            }
          }
        )
        .finally(() => {
          running = false;
          if (again && !cancelled) {
            again = false;
            run();
          }
        });
    };

    run();
    const wanted = topicKey ? topicKey.split(',') : [];
    const unsubscribe = db.subscribe((changed) => {
      if (wanted.some((t) => changed.has(t as Topic))) run();
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
    // `query` is intentionally not a dependency: callers pass an inline function
    // and list what it depends on in `deps`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, tick, topicKey, ...deps]);

  return { ...state, reload: () => setTick((n) => n + 1) };
}
