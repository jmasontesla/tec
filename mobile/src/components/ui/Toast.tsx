import { createContext, use, useEffect, useEffectEvent, useState, type ReactNode } from 'react';
import { Animated, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MAX_CONTENT_WIDTH, Radius, Spacing, shadow, toneColors, type Tone } from '@/constants/theme';
import { useTheme } from '@/state/settings';

import { AppText } from './AppText';
import { Icon, type IconName } from './Icon';

export interface ToastOptions {
  message: string;
  tone?: Tone;
  /** Default: an icon that matches the tone (none for a neutral toast). */
  icon?: IconName;
  /** Optional action button, e.g. "Undo". */
  actionLabel?: string;
  onAction?: () => void;
  /** Milliseconds before the toast hides itself. Default 3500. */
  duration?: number;
}

type ActiveToast = ToastOptions & { id: number };

interface ToastState {
  toast: ActiveToast | null;
  /** How many sheets are open. Each open sheet shows the toast itself (see ToastHost). */
  openSheets: number;
  hide: (id: number) => void;
  /** Called by a sheet when it opens; returns the function to call when it closes. */
  sheetOpened: () => () => void;
}

const ToastStateContext = createContext<ToastState>({
  toast: null,
  openSheets: 0,
  hide: () => {},
  sheetOpened: () => () => {},
});

const TONE_ICON: Record<Tone, IconName | undefined> = {
  neutral: undefined,
  primary: 'information-circle',
  success: 'checkmark-circle',
  warning: 'warning',
  danger: 'alert-circle',
};

/**
 * Keeps the current toast. `show` is handed to the render prop so the dialog
 * API (which never changes) can call it without re-rendering its users.
 */
export function ToastProvider({ children }: { children: (show: (options: ToastOptions) => void) => ReactNode }) {
  const [toast, setToast] = useState<ActiveToast | null>(null);
  const [openSheets, setOpenSheets] = useState(0);
  const [actions] = useState(() => {
    let nextId = 0;
    return {
      show: (options: ToastOptions) => {
        nextId += 1;
        setToast({ ...options, id: nextId });
      },
      hide: (id: number) => setToast((current) => (current?.id === id ? null : current)),
      sheetOpened: () => {
        setOpenSheets((n) => n + 1);
        return () => setOpenSheets((n) => Math.max(0, n - 1));
      },
    };
  });

  return (
    <ToastStateContext value={{ toast, openSheets, hide: actions.hide, sheetOpened: actions.sheetOpened }}>
      {children(actions.show)}
    </ToastStateContext>
  );
}

/** A sheet calls this so that toasts raised while it is open are drawn inside it. */
export function useToastsInSheet(visible: boolean): void {
  const { sheetOpened } = use(ToastStateContext);
  useEffect(() => {
    if (!visible) return;
    return sheetOpened();
  }, [visible, sheetOpened]);
}

/**
 * Draws the current toast. A sheet is a separate native window that covers the
 * rest of the app, so the app-level host stands down while a sheet is open and
 * the sheet's own host (`inSheet`) shows the message instead.
 */
export function ToastHost({ inSheet = false }: { inSheet?: boolean }) {
  const { toast, openSheets, hide } = use(ToastStateContext);
  if (!toast) return null;
  if (!inSheet && openSheets > 0) return null;
  return <ToastView key={toast.id} toast={toast} onHide={() => hide(toast.id)} />;
}

/** The native animation driver does not exist in the browser build. */
const NATIVE_DRIVER = Platform.OS !== 'web';

function ToastView({ toast, onHide }: { toast: ActiveToast; onHide: () => void }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [opacity] = useState(() => new Animated.Value(0));
  const hide = useEffectEvent(onHide);

  useEffect(() => {
    Animated.timing(opacity, { toValue: 1, duration: 150, useNativeDriver: NATIVE_DRIVER }).start();
    const timer = setTimeout(() => {
      Animated.timing(opacity, { toValue: 0, duration: 200, useNativeDriver: NATIVE_DRIVER }).start(() => hide());
    }, toast.duration ?? 3500);
    return () => clearTimeout(timer);
  }, [opacity, toast.duration]);

  const tone = toast.tone ?? 'neutral';
  const icon = toast.icon ?? TONE_ICON[tone];
  const accent = tone === 'neutral' ? colors.surface : toneColors(colors, tone).solid;
  const hasAction = Boolean(toast.actionLabel && toast.onAction);
  return (
    // At the top of the screen: never over the buttons pinned to the bottom (the Count
    // button, Save) and never behind the keyboard.
    <Animated.View
      style={[styles.wrap, { top: insets.top + Spacing.sm, opacity }]}
      accessibilityLiveRegion="polite">
      <View
        // Without an action the toast lets taps through to whatever is underneath.
        style={[
          styles.toast,
          shadow(colors, 2),
          { backgroundColor: colors.text, pointerEvents: hasAction ? 'auto' : 'none' },
        ]}
        accessibilityRole="alert"
        testID="toast">
        {icon ? <Icon name={icon} size={20} color={accent} /> : null}
        <AppText variant="label" color="bg" style={styles.text} numberOfLines={3}>
          {toast.message}
        </AppText>
        {hasAction ? (
          <Pressable
            onPress={() => {
              toast.onAction?.();
              onHide();
            }}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel={toast.actionLabel}
            testID="toast-action"
            style={({ pressed }) => [styles.action, { opacity: pressed ? 0.6 : 1 }]}>
            <AppText variant="label" color="bg" weight="800" style={styles.actionText}>
              {toast.actionLabel}
            </AppText>
          </Pressable>
        ) : null}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: Spacing.lg,
    right: Spacing.lg,
    alignItems: 'center',
    pointerEvents: 'box-none',
  },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    maxWidth: MAX_CONTENT_WIDTH,
    minHeight: 48,
    borderRadius: Radius.md,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
  },
  text: { flexShrink: 1 },
  action: { paddingLeft: Spacing.sm, minHeight: 32, justifyContent: 'center' },
  actionText: { textDecorationLine: 'underline' },
});
