import { StyleSheet, View } from 'react-native';

import { AppText, Button, Icon } from '@/components/ui';
import { Radius, Spacing, toneColors } from '@/constants/theme';
import { useTheme } from '@/state/settings';

interface Props {
  /** Second line, e.g. "Quarter 3 - these numbers can still change." */
  message: string;
  onBack: () => void;
}

/**
 * The "this game is still in progress" notice on the summary of a live game.
 *
 * It is drawn like the UI kit's <Banner>, but the kit's banner action is a
 * small text pill with no testID; here the way back to the game is a
 * full-size button, because it is the one thing a coach who opened the
 * summary mid-game needs to find again quickly.
 */
export function LiveGameNotice({ message, onBack }: Props) {
  const { colors } = useTheme();
  const tone = toneColors(colors, 'primary');
  return (
    <View style={[styles.box, { backgroundColor: tone.bg }]} testID="summary-live-banner">
      <View style={styles.text}>
        <Icon name="radio-button-on" size={24} color={tone.fg} />
        <View style={styles.words}>
          <AppText variant="bodyStrong" color={tone.fg}>
            This game is still in progress
          </AppText>
          <AppText variant="caption" color={tone.fg}>
            {message}
          </AppText>
        </View>
      </View>
      <Button
        title="Back to the game"
        icon="arrow-back"
        onPress={onBack}
        style={styles.button}
        accessibilityHint="Returns to the game screen to keep counting"
        testID="summary-back-to-game"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // Text and button share a row on wide screens; the button drops underneath on a phone.
  box: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: Spacing.md,
    borderRadius: Radius.lg,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
    marginBottom: Spacing.md,
  },
  text: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 220,
  },
  words: { flex: 1, gap: Spacing.xxs },
  button: { flexGrow: 1, flexBasis: 180 },
});
