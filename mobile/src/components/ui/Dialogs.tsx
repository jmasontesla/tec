import { createContext, use, useRef, useState, type ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';

import { Radius, Spacing, shadow } from '@/constants/theme';
import { useTheme } from '@/state/settings';

import { AppText } from './AppText';
import { Button } from './Button';
import { Icon, type IconName } from './Icon';
import { TextField } from './Inputs';
import { Sheet } from './Sheet';
import { ToastHost, ToastProvider, type ToastOptions } from './Toast';

export type { ToastOptions } from './Toast';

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

export interface Dialogs {
  /** Ask a yes/no question. Resolves true if the user confirms. */
  confirm(options: ConfirmOptions): Promise<boolean>;
  /** Show a notice with a single OK button. */
  alert(title: string, message?: string): Promise<void>;
  /** Ask for a line of text. Resolves the trimmed text, or null if cancelled. */
  prompt(options: PromptOptions): Promise<string | null>;
  /** Show a list of actions to pick from. Resolves the chosen value, or null if dismissed. */
  choose<T>(options: ChooseOptions<T>): Promise<T | null>;
  /** Show a brief message at the top of the screen. */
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

type Request =
  | { kind: 'confirm'; options: ConfirmOptions; resolve: (v: boolean) => void }
  | { kind: 'prompt'; options: PromptOptions; resolve: (v: string | null) => void }
  | { kind: 'choose'; options: ChooseOptions<unknown>; resolve: (v: unknown) => void };

/** `id` makes every dialog a fresh component, so one prompt never shows what was typed into the last. */
type Active = Request & { id: number };

/**
 * Hosts confirm / prompt / choice dialogs and toasts for the whole app, with
 * one consistent look on iOS, Android and web. Mount once near the root.
 */
export function DialogProvider({ children }: { children: ReactNode }) {
  return <ToastProvider>{(showToast) => <DialogHost showToast={showToast}>{children}</DialogHost>}</ToastProvider>;
}

function DialogHost({ children, showToast }: { children: ReactNode; showToast: (options: ToastOptions) => void }) {
  // The dialog on screen and the ones waiting behind it. Kept together in one state value so
  // every change is a pure function of the previous one.
  const [{ active }, setDialogs] = useState<{ active: Active | null; waiting: Active[] }>({ active: null, waiting: [] });
  const lastId = useRef(0);

  const open = (request: Request) => {
    lastId.current += 1;
    const next: Active = { ...request, id: lastId.current };
    setDialogs((current) =>
      current.active ? { active: current.active, waiting: [...current.waiting, next] } : { active: next, waiting: current.waiting }
    );
  };

  /** Closes dialog `id` only: a second tap on its button must not also dismiss the next dialog in line. */
  const close = (id: number) => {
    setDialogs((current) => {
      if (current.active?.id !== id) return current;
      const [next, ...rest] = current.waiting;
      return { active: next ?? null, waiting: rest };
    });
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
    toast: (options) => showToast(typeof options === 'string' ? { message: options } : options),
  }));

  return (
    <DialogContext value={api}>
      {children}
      {active?.kind === 'confirm' ? (
        <ConfirmDialog
          key={active.id}
          options={active.options}
          onDone={(value) => {
            active.resolve(value);
            close(active.id);
          }}
        />
      ) : null}
      {active?.kind === 'prompt' ? (
        <PromptDialog
          key={active.id}
          options={active.options}
          onDone={(value) => {
            active.resolve(value);
            close(active.id);
          }}
        />
      ) : null}
      {active?.kind === 'choose' ? (
        <ChoiceSheet
          key={active.id}
          options={active.options}
          onDone={(value) => {
            active.resolve(value);
            close(active.id);
          }}
        />
      ) : null}
      <ToastHost />
    </DialogContext>
  );
}

/** Two buttons side by side have room for about this many letters each on a small phone. */
const SIDE_BY_SIDE_MAX = 12;

function ConfirmDialog({ options, onDone }: { options: ConfirmOptions; onDone: (value: boolean) => void }) {
  const { colors } = useTheme();
  const single = options.cancelLabel === null;
  const cancelLabel = options.cancelLabel ?? 'Cancel';
  const confirmLabel = options.confirmLabel ?? 'OK';
  // Long labels get a full-width button each (the confirming one on top) instead of being cut off.
  const stacked = !single && Math.max(cancelLabel.length, confirmLabel.length) > SIDE_BY_SIDE_MAX;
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
          <View style={stacked ? styles.dialogButtonsStacked : styles.dialogButtons}>
            {single ? null : (
              <Button
                title={cancelLabel}
                variant="secondary"
                onPress={() => onDone(false)}
                style={stacked ? undefined : styles.dialogButton}
                fullWidth={stacked}
                testID="confirm-cancel"
              />
            )}
            <Button
              title={confirmLabel}
              variant={options.destructive ? 'danger' : 'primary'}
              onPress={() => onDone(true)}
              style={stacked ? undefined : styles.dialogButton}
              fullWidth={stacked}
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
  dialogButtonsStacked: { flexDirection: 'column-reverse', gap: Spacing.sm, marginTop: Spacing.sm },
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
});
