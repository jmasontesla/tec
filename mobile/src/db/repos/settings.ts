import type { AppDatabase } from '../database';
import { DEFAULT_SETTINGS, type AppSettings } from '../../domain/types';

const VALID: { [K in keyof AppSettings]: (v: unknown) => v is AppSettings[K] } = {
  haptics: (v): v is boolean => typeof v === 'boolean',
  keepAwake: (v): v is boolean => typeof v === 'boolean',
  theme: (v): v is AppSettings['theme'] => v === 'system' || v === 'light' || v === 'dark',
  gameSort: (v): v is AppSettings['gameSort'] => v === 'number' || v === 'name' || v === 'needs',
  gameLayout: (v): v is AppSettings['gameLayout'] => v === 'grid' || v === 'list',
  onboarded: (v): v is boolean => typeof v === 'boolean',
};

/** True for the names of real settings only (not for "toString" and friends, which `in` would accept). */
function isSettingKey(key: string): key is keyof AppSettings {
  return Object.prototype.hasOwnProperty.call(VALID, key);
}

/** Load the user's preferences, falling back to defaults for anything missing or unreadable. */
export function loadSettings(db: AppDatabase): Promise<AppSettings> {
  return db.read(async (tx) => {
    const rows = await tx.all<{ key: string; value: string }>('SELECT key, value FROM settings');
    const settings: AppSettings = { ...DEFAULT_SETTINGS };
    for (const row of rows) {
      if (!isSettingKey(row.key)) continue;
      try {
        const value: unknown = JSON.parse(row.value);
        if (VALID[row.key](value)) (settings as unknown as Record<string, unknown>)[row.key] = value;
      } catch {
        // Ignore a corrupt value and keep the default.
      }
    }
    return settings;
  });
}

export function saveSettings(db: AppDatabase, patch: Partial<AppSettings>): Promise<void> {
  return db.write(['settings'], async (tx) => {
    for (const [key, value] of Object.entries(patch)) {
      // Unknown names and unusable values are skipped, so a bad patch can never wipe out a good setting.
      if (!isSettingKey(key) || !VALID[key](value)) continue;
      await tx.run(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        [key, JSON.stringify(value)]
      );
    }
  });
}
