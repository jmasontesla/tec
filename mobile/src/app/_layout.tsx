import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { AppText, Button, DialogProvider, Icon } from '@/components/ui';
import { APP_NAME } from '@/constants/app';
import { Spacing } from '@/constants/theme';
import { DatabaseProvider } from '@/db/provider';
import { NewerDataError } from '@/db/schema';
import { ScreenErrorView } from '@/features/home/ScreenErrorView';
import { clearTempFiles } from '@/lib/files';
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
    // Exported backups, reports and scanned pages from the last session are no longer needed.
    clearTempFiles();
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
        <Stack
          screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}
          // One screen failing must not take the whole app down with it.
          unstable_screenErrorBoundary={ScreenErrorView}
        />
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

  // Data from a newer version of the app: trying again cannot help, updating does.
  if (error instanceof NewerDataError) {
    return (
      <View style={[styles.error, { backgroundColor: colors.bg }]} testID="startup-newer-data">
        <Icon name="cloud-download-outline" size={48} color="primary" />
        <AppText variant="title" align="center">
          Update {APP_NAME} to open your data
        </AppText>
        <AppText color="textSecondary" align="center">
          Your teams and games were saved by a newer version of {APP_NAME}. Nothing is lost: install the latest
          version and everything will be here.
        </AppText>
        <Button title="Try again" variant="secondary" onPress={onRetry} icon="refresh" />
      </View>
    );
  }

  return (
    <View style={[styles.error, { backgroundColor: colors.bg }]} testID="startup-error">
      <Icon name="alert-circle" size={48} color="danger" />
      <AppText variant="title" align="center">
        Couldn’t open your data
      </AppText>
      <AppText color="textSecondary" align="center">
        {Platform.OS === 'web'
          ? 'The app’s storage could not be opened. If you have the app open in another browser tab, close that tab, then try again.'
          : 'The app’s storage could not be opened. Close the app completely and open it again.'}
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
