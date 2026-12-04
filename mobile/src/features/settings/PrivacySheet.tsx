import { Platform, StyleSheet, View } from 'react-native';

import { AppText, Button, Icon, Sheet, type IconName } from '@/components/ui';
import { APP_NAME } from '@/constants/app';
import { Spacing } from '@/constants/theme';

import { DEVICE_WORD } from './thisDevice';

const POINTS: readonly { icon: IconName; text: string }[] = [
  { icon: 'person-outline', text: 'No account. You never sign up, log in or hand over your name or email.' },
  { icon: 'eye-off-outline', text: 'No ads and no tracking.' },
  {
    icon: 'phone-portrait-outline',
    text: `Your teams, players and games never leave this ${DEVICE_WORD} unless you share them: a report, a roster or a backup that you choose to send.`,
  },
  { icon: 'camera-outline', text: 'The camera is used only when you scan a roster or a team code.' },
  { icon: 'image-outline', text: `Roster photos are read on this ${DEVICE_WORD} and are not kept.` },
  // Only true of the Android build, which reads photos with Google's ML Kit (see store/privacy-policy.md).
  ...(Platform.OS === 'android'
    ? [
        {
          icon: 'hardware-chip-outline' as const,
          text: 'The part that reads roster photos comes from Google. It sends Google basic technical details about how it is running (such as the phone model), never your photos or your rosters.',
        },
      ]
    : []),
];

/** "Privacy": what the app does and does not do with a team's information, in plain words. */
export function PrivacySheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Privacy"
      testID="settings-privacy-sheet"
      footer={<Button title="Got it" onPress={onClose} fullWidth testID="settings-privacy-done" />}>
      <AppText>
        {APP_NAME} keeps your teams, players and games on this {DEVICE_WORD} and nowhere else.
      </AppText>
      <View style={styles.points}>
        {POINTS.map((point) => (
          <View key={point.icon} style={styles.point}>
            <Icon name={point.icon} size={22} color="primaryStrong" style={styles.icon} />
            <AppText style={styles.text}>{point.text}</AppText>
          </View>
        ))}
      </View>
      <AppText color="textSecondary">
        You can erase everything at any time with “Delete all data” in Settings.
      </AppText>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  points: { gap: Spacing.md },
  point: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.md },
  // Lines the icon up with the first line of its text.
  icon: { marginTop: 1 },
  text: { flex: 1 },
});
