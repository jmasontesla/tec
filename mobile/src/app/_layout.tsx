import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, Button, DialogProvider, Icon } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { DatabaseProvider } from '@/db/provider';
import { SettingsProvider, useTheme } from '@/state/settings';

// Keep the launch screen up until the database and settings are ready.
SplashScreen.preventAutoHideAsync().catch(() => {});

export default function RootLayout() {
  return (
    <DatabaseProvider renderError={(error, retry) => <StartupError error={error} onRetry={retry} />}>
      <SettingsProvider>
        <App />
      </SettingsProvider>
    </DatabaseProvider>
  );
}

function App() {
  const { colors, scheme } = useTheme();

  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
  }, []);

  useEffect(() => {
    // The colour behind screens during transitions and keyboard animations.
    SystemUI.setBackgroundColorAsync(colors.bg).catch(() => {});
  }, [colors.bg]);

  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  const navigationTheme = {
    ...base,
    colors: {
      ...base.colors,
      primary: colors.primary,
      background: colors.bg,
      card: colors.surface,
      text: colors.text,
      border: colors.border,
      notification: colors.danger,
    },
  };

  return (
    <ThemeProvider value={navigationTheme}>
      <DialogProvider>
        <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} />
      </DialogProvider>
    </ThemeProvider>
  );
}

/** Shown only if the on-device database cannot be opened at all. */
function StartupError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const { colors } = useTheme();

  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
  }, []);

  return (
    <View style={[styles.error, { backgroundColor: colors.bg }]}>
      <Icon name="alert-circle" size={48} color="danger" />
      <AppText variant="title" align="center">
        Couldn’t open your data
      </AppText>
      <AppText color="textSecondary" align="center">
        The app’s storage could not be opened. Close the app completely and open it again. If you have the app open
        in another browser tab, close that tab first.
      </AppText>
      <AppText variant="caption" color="textTertiary" align="center" selectable>
        {error.message}
      </AppText>
      <Button title="Try again" onPress={onRetry} icon="refresh" />
    </View>
  );
}

const styles = StyleSheet.create({
  error: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.lg,
    padding: Spacing.xxl,
  },
});
