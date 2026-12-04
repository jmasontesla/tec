import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MAX_CONTENT_WIDTH, Radius, Spacing, shadow } from '@/constants/theme';
import { useTheme } from '@/state/settings';

import { AppText } from './AppText';
import { IconButton } from './Button';
import { ToastHost, useToastsInSheet } from './Toast';

export interface SheetProps {
  visible: boolean;
  /** Called when the user taps outside, presses the X, or uses the Android back button. */
  onClose: () => void;
  title?: string;
  subtitle?: string;
  children: ReactNode;
  /** Pinned under the scrolling content (action buttons). */
  footer?: ReactNode;
  /**
   * "bottom" is anchored to the bottom edge (default - option lists, detail panels).
   * "top" sits near the top of the screen so an on-screen keyboard never covers it
   * (use for anything containing a text input).
   */
  position?: 'bottom' | 'top';
  testID?: string;
}

/**
 * A modal panel over the current screen. Works identically on iOS, Android and
 * web, in light and dark mode.
 */
export function Sheet({ visible, onClose, title, subtitle, children, footer, position = 'bottom', testID }: SheetProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const atBottom = position === 'bottom';
  useToastsInSheet(visible);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
      navigationBarTranslucent
      supportedOrientations={['portrait', 'landscape']}>
      <KeyboardAvoidingView
        style={[
          styles.backdrop,
          { backgroundColor: colors.scrim, justifyContent: atBottom ? 'flex-end' : 'flex-start' },
          !atBottom && { paddingTop: insets.top + Spacing.xxxl, paddingHorizontal: Spacing.lg },
        ]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close"
          testID="sheet-backdrop"
        />
        <View
          testID={testID}
          accessibilityViewIsModal
          style={[
            styles.panel,
            shadow(colors, 2),
            {
              backgroundColor: colors.surface,
              maxHeight: atBottom ? '88%' : '80%',
              paddingBottom: atBottom ? Math.max(insets.bottom, Spacing.lg) : Spacing.lg,
              paddingLeft: atBottom ? insets.left : 0,
              paddingRight: atBottom ? insets.right : 0,
            },
            atBottom ? styles.panelBottom : styles.panelTop,
          ]}>
          {atBottom ? <View style={[styles.grabber, { backgroundColor: colors.borderStrong }]} /> : null}
          {title ? (
            <View style={styles.header}>
              <View style={styles.headerText}>
                <AppText variant="heading" numberOfLines={2} accessibilityRole="header">
                  {title}
                </AppText>
                {subtitle ? (
                  <AppText variant="caption" color="textSecondary" numberOfLines={2}>
                    {subtitle}
                  </AppText>
                ) : null}
              </View>
              <IconButton icon="close" onPress={onClose} accessibilityLabel="Close" filled size={20} testID="sheet-close" />
            </View>
          ) : null}
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          {footer ? <View style={styles.footer}>{footer}</View> : null}
        </View>
        {/* Messages raised while the sheet is open would otherwise be hidden behind it. */}
        <ToastHost inSheet />
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, alignItems: 'center' },
  panel: {
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    overflow: 'hidden',
  },
  panelBottom: { borderTopLeftRadius: Radius.xl, borderTopRightRadius: Radius.xl },
  panelTop: { borderRadius: Radius.xl, maxWidth: 520 },
  grabber: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    marginTop: Spacing.sm,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingLeft: Spacing.xl,
    paddingRight: Spacing.md,
    paddingTop: Spacing.lg,
    paddingBottom: Spacing.sm,
  },
  headerText: { flex: 1, gap: 2 },
  scroll: { flexGrow: 0 },
  content: { paddingHorizontal: Spacing.xl, paddingTop: Spacing.sm, paddingBottom: Spacing.sm, gap: Spacing.md },
  footer: { paddingHorizontal: Spacing.xl, paddingTop: Spacing.md, gap: Spacing.sm },
});
