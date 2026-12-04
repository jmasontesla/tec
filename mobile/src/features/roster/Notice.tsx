import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, Icon, type IconName } from '@/components/ui';
import { Radius, Spacing, toneColors, type Tone } from '@/constants/theme';
import { useTheme } from '@/state/settings';

export interface NoticeProps {
  tone?: Tone;
  icon?: IconName;
  title: string;
  message?: string;
  /** Full-size buttons shown under the text. */
  children?: ReactNode;
  testID?: string;
}

/**
 * A tinted notice with room for real buttons underneath.
 *
 * The UI kit's <Banner> is the right choice for a notice without actions; its
 * built-in action is a small text pill that cannot carry a testID, so notices
 * that ask the coach to decide something use this instead.
 */
export function Notice({ tone = 'primary', icon, title, message, children, testID }: NoticeProps) {
  const { colors } = useTheme();
  const c = toneColors(colors, tone);
  return (
    <View style={[styles.box, { backgroundColor: c.bg }]} testID={testID}>
      <View style={styles.head}>
        {icon ? <Icon name={icon} size={24} color={c.fg} /> : null}
        <View style={styles.text}>
          <AppText variant="bodyStrong" color={c.fg}>
            {title}
          </AppText>
          {message ? (
            <AppText variant="caption" color={c.fg}>
              {message}
            </AppText>
          ) : null}
        </View>
      </View>
      {children ? <View style={styles.actions}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderRadius: Radius.lg,
    padding: Spacing.lg,
    gap: Spacing.md,
  },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.md },
  text: { flex: 1, gap: 2 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
});
