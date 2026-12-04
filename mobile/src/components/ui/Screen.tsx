import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MAX_CONTENT_WIDTH, SHORT_WINDOW_HEIGHT, Spacing } from '@/constants/theme';
import { useTheme } from '@/state/settings';

import { AppText } from './AppText';
import { IconButton } from './Button';

export interface ScreenProps {
  /** Title shown in the header bar. Omit `title` to render no header at all. */
  title?: string;
  /** Smaller line under the title. */
  subtitle?: string;
  /**
   * Leading header button. Default: a back arrow (it goes to the home screen when
   * there is nothing to go back to, e.g. after opening a link straight to this
   * screen). Pass "close" for an X, or false to hide it (home screen).
   */
  back?: boolean | 'close';
  /** Called instead of the default "go back" when the back / close button is pressed. */
  onBack?: () => void;
  /** Buttons shown at the right end of the header (usually <IconButton>s). */
  headerRight?: ReactNode;
  /** Wrap the content in a vertical ScrollView. Default true. Pass false for screens that manage their own list. */
  scroll?: boolean;
  /** Apply the standard horizontal padding to the content. Default true. */
  padded?: boolean;
  /**
   * Pinned to the bottom of the screen, above the home indicator (primary action buttons).
   * On a phone held sideways a scrolling screen puts it at the end of the content instead,
   * so the little height there is goes to the content (and to the keyboard).
   */
  footer?: ReactNode;
  /** Extra style for the content container. */
  contentStyle?: StyleProp<ViewStyle>;
  /**
   * Let the content run to the right-hand edge of the screen instead of stopping at the
   * safe area (for a panel that is drawn up to the edge and pads its own content there).
   */
  bleedRight?: boolean;
  children?: ReactNode;
  testID?: string;
}

/**
 * The frame every screen is built in: themed background, safe-area handling,
 * an optional header bar with a back button, keyboard avoidance, an optional
 * scrolling body (centred with a comfortable max width on tablets) and an
 * optional pinned footer.
 */
export function Screen({
  title,
  subtitle,
  back = true,
  onBack,
  headerRight,
  scroll = true,
  padded = true,
  footer,
  contentStyle,
  bleedRight = false,
  children,
  testID,
}: ScreenProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();

  const hasHeader = title !== undefined;
  const showBack = back !== false;

  const goBack = () => {
    if (onBack) onBack();
    else if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  const sidePadding = {
    paddingLeft: (padded ? Spacing.lg : 0) + insets.left,
    paddingRight: bleedRight ? 0 : (padded ? Spacing.lg : 0) + insets.right,
  };
  const { height: windowHeight } = useWindowDimensions();
  const footerInFlow = Boolean(footer) && scroll && windowHeight < SHORT_WINDOW_HEIGHT;
  const footerPinned = Boolean(footer) && !footerInFlow;
  const bottomGap = footerPinned ? Spacing.lg : insets.bottom + (footerInFlow ? Spacing.lg : Spacing.xxl);

  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]} testID={testID}>
      <View style={{ paddingTop: insets.top, backgroundColor: colors.bg }}>
        {hasHeader && (
          <View
            style={[
              styles.header,
              { paddingLeft: insets.left + (showBack ? Spacing.xs : Spacing.lg), paddingRight: insets.right + Spacing.xs },
            ]}>
            {showBack && (
              <IconButton
                icon={back === 'close' ? 'close' : Platform.OS === 'ios' ? 'chevron-back' : 'arrow-back'}
                onPress={goBack}
                accessibilityLabel={back === 'close' ? 'Close' : 'Back'}
                testID="header-back"
              />
            )}
            <View style={styles.titleBox}>
              <AppText variant="heading" numberOfLines={1} accessibilityRole="header">
                {title}
              </AppText>
              {subtitle ? (
                // Two lines, so that on a narrow phone (or with large text) the end is not cut off.
                <AppText variant="caption" color="textSecondary" numberOfLines={2}>
                  {subtitle}
                </AppText>
              ) : null}
            </View>
            {headerRight ? <View style={styles.headerRight}>{headerRight}</View> : null}
          </View>
        )}
      </View>

      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {scroll ? (
          <ScrollView
            style={styles.flex}
            contentContainerStyle={[styles.scrollContent, sidePadding, { paddingBottom: bottomGap }]}
            keyboardShouldPersistTaps="handled"
            // In a browser any scroll counts as a drag, which would take the cursor out of the field being typed in.
            keyboardDismissMode={Platform.OS === 'web' ? 'none' : 'on-drag'}
            showsVerticalScrollIndicator={false}>
            <View style={[styles.column, contentStyle]}>{children}</View>
            {footerInFlow ? <View style={[styles.column, styles.footerInFlow]}>{footer}</View> : null}
          </ScrollView>
        ) : (
          <View style={[styles.flex, styles.center, sidePadding]}>
            <View style={[styles.column, styles.flex, contentStyle]}>{children}</View>
          </View>
        )}

        {footerPinned ? (
          <View
            style={[
              styles.footer,
              {
                backgroundColor: colors.surface,
                borderTopColor: colors.border,
                paddingBottom: Math.max(insets.bottom, Spacing.md),
                paddingLeft: Spacing.lg + insets.left,
                paddingRight: Spacing.lg + insets.right,
              },
            ]}>
            <View style={styles.column}>{footer}</View>
          </View>
        ) : null}
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  center: { alignItems: 'center' },
  header: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
  titleBox: { flex: 1, justifyContent: 'center' },
  headerRight: { flexDirection: 'row', alignItems: 'center' },
  scrollContent: {
    flexGrow: 1,
    alignItems: 'center',
    paddingTop: Spacing.sm,
  },
  column: {
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
  },
  footer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: Spacing.md,
    alignItems: 'center',
  },
  footerInFlow: { paddingTop: Spacing.xl },
});
