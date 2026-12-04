import { useRouter } from 'expo-router';
import { StyleSheet } from 'react-native';

import { Card, Screen, Section, SegmentedControl, SwitchRow, type SegmentOption } from '@/components/ui';
import { MIN_TOUCH, Spacing } from '@/constants/theme';
import type { AppSettings } from '@/domain/types';
import { useSettings } from '@/state/settings';

import { AboutSection } from './AboutSection';
import { DataSection } from './DataSection';
import { DEVICE_WORD } from './thisDevice';

const THEME_OPTIONS: readonly SegmentOption<AppSettings['theme']>[] = [
  { value: 'system', label: 'System', icon: 'phone-portrait-outline' },
  { value: 'light', label: 'Light', icon: 'sunny-outline' },
  { value: 'dark', label: 'Dark', icon: 'moon-outline' },
];

/** Settings: game-day preferences, appearance, backup / restore, and about. */
export default function SettingsScreen() {
  const router = useRouter();
  const { settings, update } = useSettings();

  // Passing our own handler keeps the back arrow on screen even when Settings is the only screen
  // open (the browser preview after a reload), where it leads home instead of nowhere.
  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  return (
    <Screen title="Settings" onBack={goBack} testID="settings-screen">
      <Section title="Game day" style={styles.firstSection}>
        <Card flush>
          <SwitchRow
            title="Vibrate when I tap"
            subtitle="A small buzz when you check a player or count a play"
            value={settings.haptics}
            onValueChange={(haptics) => update({ haptics })}
            divider
            testID="settings-haptics"
          />
          <SwitchRow
            title="Keep the screen on during a game"
            subtitle={`So your ${DEVICE_WORD} doesn’t lock while you are counting`}
            value={settings.keepAwake}
            onValueChange={(keepAwake) => update({ keepAwake })}
            testID="settings-keep-awake"
          />
        </Card>
      </Section>

      <Section title="Appearance" footnote={`“System” follows the light or dark setting of your ${DEVICE_WORD}.`}>
        <SegmentedControl
          options={THEME_OPTIONS}
          value={settings.theme}
          onChange={(theme) => update({ theme })}
          style={styles.theme}
          testID="settings-theme"
        />
      </Section>

      <DataSection />
      <AboutSection />
    </Screen>
  );
}

const styles = StyleSheet.create({
  // The first block on the screen sits closer to the header than later sections do.
  firstSection: { marginTop: Spacing.sm },
  // The kit's segments are 40pt tall; stretch them to a full-size tap target (48pt plus the 3pt inset each side).
  theme: { minHeight: MIN_TOUCH + 6 },
});
