import { createContext, use, useEffect, useState, type ReactNode } from 'react';
import { Appearance, Platform, useColorScheme } from 'react-native';

import { DarkPalette, LightPalette, type Palette } from '@/constants/theme';
import { useDb } from '@/db/provider';
import { loadSettings, saveSettings } from '@/db/repos/settings';
import { DEFAULT_SETTINGS, type AppSettings } from '@/domain/types';
import { setHapticsEnabled } from '@/lib/haptics';

interface SettingsContextValue {
  settings: AppSettings;
  /** Change one or more preferences. Applied immediately and saved. */
  update: (patch: Partial<AppSettings>) => void;
}

const SettingsContext = createContext<SettingsContextValue>({
  settings: DEFAULT_SETTINGS,
  update: () => {},
});

/** Loads the user's preferences once, then keeps them in memory and in the database. */
export function SettingsProvider({ children, fallback = null }: { children: ReactNode; fallback?: ReactNode }) {
  const db = useDb();
  const [settings, setSettings] = useState<AppSettings | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadSettings(db).then(
      (loaded) => {
        if (!cancelled) setSettings(loaded);
      },
      () => {
        if (!cancelled) setSettings(DEFAULT_SETTINGS);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [db]);

  const theme = settings?.theme;
  const haptics = settings?.haptics;

  useEffect(() => {
    if (haptics !== undefined) setHapticsEnabled(haptics);
  }, [haptics]);

  useEffect(() => {
    // Make native pieces (keyboard, system dialogs, pickers) follow the chosen theme.
    if (theme === undefined || Platform.OS === 'web') return;
    Appearance.setColorScheme?.(theme === 'system' ? 'unspecified' : theme);
  }, [theme]);

  if (!settings) return <>{fallback}</>;

  const update = (patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...(prev ?? DEFAULT_SETTINGS), ...patch }));
    saveSettings(db, patch).catch(() => {
      // Preferences are not critical: if saving fails the change still applies for this session.
    });
  };

  return <SettingsContext value={{ settings, update }}>{children}</SettingsContext>;
}

export function useSettings(): SettingsContextValue {
  return use(SettingsContext);
}

export interface Theme {
  scheme: 'light' | 'dark';
  colors: Palette;
}

/** The active colour palette, honouring the user's light / dark / system choice. */
export function useTheme(): Theme {
  const system = useColorScheme();
  const { settings } = use(SettingsContext);
  const scheme = settings.theme === 'system' ? (system === 'dark' ? 'dark' : 'light') : settings.theme;
  return { scheme, colors: scheme === 'dark' ? DarkPalette : LightPalette };
}
