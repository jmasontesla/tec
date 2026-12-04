import { createContext, use, useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import { Animated, Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MAX_CONTENT_WIDTH, Radius, Spacing, shadow, toneColors, type Tone } from '@/constants/theme';
import { useTheme } from '@/state/settings';

import { AppText } from './AppText';
import { Button } from './Button';
import { Icon, type IconName } from './Icon';
import { TextField } from './Inputs';
import { Sheet } from './Sheet';

export interface ConfirmOptions {
  title: string;
  message?: string;
  /** Label of the confirming button. Default "OK". */
  confirmLabel?: string;
  /** Label of the cancelling button. Default "Cancel". Pass null for a single-button notice. */
  cancelLabel?: string | null;
  /** Style the confirm button as a destructive (red) action. */
  destructive?: boolean;
}

export interface PromptOptions {
  title: string;
  message?: string;
  /** Label above the input. */
  label?: string;
  placeholder?: string;
  initialValue?: string;
  confirmLabel?: string;
  maxLength?: number;
  /** Allow confirming with an empty value. Default false. */
  allowEmpty?: boolean;
  keyboardType?: 'default' | 'number-pad';
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
}

export interface ChoiceOption<T> {
  value: T;
  label: string;
  /** Second line under the label. */
  description?: string;
  icon?: IconName;
  destructive?: boolean;
  disabled?: boolean;
}

export interface ChooseOptions<T> {
  title?: string;
  message?: string;
  options: readonly ChoiceOption<T>[];
}

export interface ToastOptions {
  message: string;
  tone?: Tone;
  icon?: IconName;
  /** Optional action button, e.g. "Undo". */
  actionLabel?: string;
  onAction?: () => void;
  /** Milliseconds before the toast hides itself. Default 3500. */
  duration?: number;
}

export interface Dialogs {
  /** Ask a yes/no question. Resolves true if the user confirms. */
  confirm(options: ConfirmOptions): Promise<boolean>;
  /** Show a notice with a single OK button. */
  alert(title: string, message?: string): Promise<void>;
  /** Ask for a line of text. Resolves the trimmed text, or null if cancelled. */
  prompt(options: PromptOptions): Promise<string | null>;
  /** Show a list of actions to pick from. Resolves the chosen value, or null if dismissed. */
  choose<T>(options: ChooseOptions<T>): Promise<T | null>;
  /** Show a brief message at the bottom of the screen. */
  toast(options: ToastOptions | string): void;
}

const noop: Dialogs = {
  confirm: async () => false,
  alert: async () => {},
  prompt: async () => null,
  choose: async () => null,
  toast: () => {},
};

const DialogContext = createContext<Dialogs>(noop);

/** Access the app's dialogs: `const { confirm, prompt, choose, toast, alert } = useDialogs();` */
export function useDialogs(): Dialogs {
  return use(DialogContext);
}

type Active =
  | { kind: 'confirm'; options: ConfirmOptions; resolve: (v: boolean) => void }
  | { kind: 'prompt'; options: PromptOptions; resolve: (v: string | null) => void }
  | { kind: 'choose'; options: ChooseOptions<unknown>; resolve: (v: unknown) => void };

/**
 * Hosts confirm / prompt / choice dialogs and toasts for the whole app, with
 * one consistent look on iOS, Android and web. Mount once near the root.
 */
export function DialogProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<Active | null>(null);
  const [toast, setToast] = useState<(ToastOptions & { id: number }) | null>(null);
  const queue = useRef<Active[]>([]);
  const toastId = useRef(0);

  const open = (next: Active) => {
    setActive((current) => {
      if (current) {
        queue.current.push(next);
        return current;
      }
      return next;
    });
  };

  const close = () => {
    setActive(queue.current.shift() ?? null);
  };

  const [api] = useState<Dialogs>(() => ({
    confirm: (options) => new Promise<boolean>((resolve) => open({ kind: 'confirm', options, resolve })),
    alert: (title, message) =>
      new Promise<void>((resolve) =>
        open({ kind: 'confirm', options: { title, message, cancelLabel: null }, resolve: () => resolve() })
      ),
    prompt: (options) => new Promise<string | null>((resolve) => open({ kind: 'prompt', options, resolve })),
    choose: <T,>(options: ChooseOptions<T>) =>
      new Promise<T | null>((resolve) =>
        open({
          kind: 'choose',
          options: options as ChooseOptions<unknown>,
          resolve: resolve as (v: unknown) => void,
        })
      ),
    toast: (options) => {
      const normalized = typeof options === 'string' ? { message: options } : options;
      toastId.current += 1;
      setToast({ ...normalized, id: toastId.current });
    },
  }));

  return (
    <DialogContext value={api}>
      {children}
      {active?.kind === 'confirm' ? (
        <ConfirmDialog
          options={active.options}
          onDone={(value) => {
            active.resolve(value);
            close();
          }}
        />
      ) : null}
      {active?.kind === 'prompt' ? (
        <PromptDialog
          options={active.options}
          onDone={(value) => {
            active.resolve(value);
            close();
          }}
        />
      ) : null}
      {active?.kind === 'choose' ? (
        <ChoiceSheet
          options={active.options}
          onDone={(value) => {
            active.resolve(value);
            close();
          }}
        />
      ) : null}
      {toast ? <ToastView key={toast.id} toast={toast} onHide={() => setToast((t) => (t?.id === toast.id ? null : t))} /> : null}
    </DialogContext>
  );
}

function ConfirmDialog({ options, onDone }: { options: ConfirmOptions; onDone: (value: boolean) => void }) {
  const { colors } = useTheme();
  const single = options.cancelLabel === null;
  return (
    <Modal
      visible
      transparent
      animationType="fade"
      onRequestClose={() => onDone(false)}
      statusBarTranslucent
      navigationBarTranslucent>
      <View style={[styles.center, { backgroundColor: colors.scrim }]}>
        <View
          style={[styles.dialog, shadow(colors, 2), { backgroundColor: colors.surface }]}
          accessibilityViewIsModal
          accessibilityRole="alert"
          testID="confirm-dialog">
          <AppText variant="heading">{options.title}</AppText>
          {options.message ? <AppText color="textSecondary">{options.message}</AppText> : null}
          <View style={styles.dialogButtons}>
            {single ? null : (
              <Button
                title={options.cancelLabel ?? 'Cancel'}
                variant="secondary"
                onPress={() => onDone(false)}
                style={styles.dialogButton}
                testID="confirm-cancel"
              />
            )}
            <Button
              title={options.confirmLabel ?? 'OK'}
              variant={options.destructive ? 'danger' : 'primary'}
              onPress={() => onDone(true)}
              style={styles.dialogButton}
              testID="confirm-ok"
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

function PromptDialog({ options, onDone }: { options: PromptOptions; onDone: (value: string | null) => void }) {
  const [value, setValue] = useState(options.initialValue ?? '');
  const trimmed = value.trim();
  const canSubmit = options.allowEmpty || trimmed.length > 0;
  const submit = () => {
    if (canSubmit) onDone(trimmed);
  };
  return (
    <Sheet
      visible
      position="top"
      title={options.title}
      subtitle={options.message}
      onClose={() => onDone(null)}
      testID="prompt-dialog"
      footer={
        <View style={styles.dialogButtons}>
          <Button
            title="Cancel"
            variant="secondary"
            onPress={() => onDone(null)}
            style={styles.dialogButton}
            testID="prompt-cancel"
          />
          <Button
            title={options.confirmLabel ?? 'Save'}
            onPress={submit}
            disabled={!canSubmit}
            style={styles.dialogButton}
            testID="prompt-ok"
          />
        </View>
      }>
      <TextField
        label={options.label}
        value={value}
        onChangeText={setValue}
        placeholder={options.placeholder}
        maxLength={options.maxLength ?? 60}
        autoFocus
        autoCapitalize={options.autoCapitalize ?? 'sentences'}
        keyboardType={options.keyboardType ?? 'default'}
        returnKeyType="done"
        onSubmitEditing={submit}
        testID="prompt-input"
      />
    </Sheet>
  );
}

function ChoiceSheet({ options, onDone }: { options: ChooseOptions<unknown>; onDone: (value: unknown) => void }) {
  const { colors } = useTheme();
  return (
    <Sheet
      visible
      title={options.title ?? 'Choose'}
      subtitle={options.message}
      onClose={() => onDone(null)}
      testID="choice-sheet">
      <View style={styles.choices}>
        {options.options.map((option, index) => (
          <Pressable
            key={index}
            onPress={() => onDone(option.value)}
            disabled={option.disabled}
            accessibilityRole="button"
            accessibilityLabel={option.description ? `${option.label}. ${option.description}` : option.label}
            accessibilityState={{ disabled: option.disabled }}
            testID={`choice-${index}`}
            style={({ pressed }) => [
              styles.choice,
              {
                backgroundColor: pressed ? colors.surfacePressed : colors.surfaceAlt,
                opacity: option.disabled ? 0.4 : 1,
              },
            ]}>
            {option.icon ? (
              <Icon name={option.icon} size={22} color={option.destructive ? 'danger' : 'text'} />
            ) : null}
            <View style={styles.choiceText}>
              <AppText variant="bodyStrong" color={option.destructive ? 'danger' : 'text'}>
                {option.label}
              </AppText>
              {option.description ? (
                <AppText variant="caption" color="textSecondary">
                  {option.description}
                </AppText>
              ) : null}
            </View>
          </Pressable>
        ))}
      </View>
    </Sheet>
  );
}

/** The native animation driver does not exist in the browser build. */
const NATIVE_DRIVER = Platform.OS !== 'web';

function ToastView({ toast, onHide }: { toast: ToastOptions; onHide: () => void }) {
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
  const accent = tone === 'neutral' ? colors.surface : toneColors(colors, tone).solid;
  return (
    <Animated.View
      pointerEvents="box-none"
      style={[styles.toastWrap, { bottom: insets.bottom + Spacing.lg, opacity }]}
      accessibilityLiveRegion="polite">
      <View style={[styles.toast, shadow(colors, 2), { backgroundColor: colors.text }]} testID="toast">
        {toast.icon ? <Icon name={toast.icon} size={20} color={accent} /> : null}
        <AppText variant="label" color="bg" style={styles.toastText} numberOfLines={3}>
          {toast.message}
        </AppText>
        {toast.actionLabel && toast.onAction ? (
          <Pressable
            onPress={() => {
              toast.onAction?.();
              onHide();
            }}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel={toast.actionLabel}
            testID="toast-action"
            style={({ pressed }) => [styles.toastAction, { opacity: pressed ? 0.6 : 1 }]}>
            <AppText variant="label" color="bg" weight="800" style={styles.toastActionText}>
              {toast.actionLabel}
            </AppText>
          </Pressable>
        ) : null}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: Spacing.xl },
  dialog: {
    width: '100%',
    maxWidth: 420,
    borderRadius: Radius.xl,
    padding: Spacing.xl,
    gap: Spacing.md,
  },
  dialogButtons: { flexDirection: 'row', gap: Spacing.md, marginTop: Spacing.sm },
  dialogButton: { flex: 1 },
  choices: { gap: Spacing.sm, paddingBottom: Spacing.sm },
  choice: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    borderRadius: Radius.md,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
  },
  choiceText: { flex: 1, gap: 2 },
  toastWrap: {
    position: 'absolute',
    left: Spacing.lg,
    right: Spacing.lg,
    alignItems: 'center',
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
  toastText: { flexShrink: 1 },
  toastAction: { paddingLeft: Spacing.sm },
  toastActionText: { textDecorationLine: 'underline' },
});
