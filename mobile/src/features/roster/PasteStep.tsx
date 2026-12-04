import * as Clipboard from 'expo-clipboard';
import { StyleSheet, View } from 'react-native';

import { AppText, Button, Screen, TextField, useDialogs } from '@/components/ui';
import { Spacing } from '@/constants/theme';

export interface PasteStepProps {
  text: string;
  onChangeText: (text: string) => void;
  /** Shown under the box when no players were found in the text. */
  error: string | null;
  onFind: () => void;
  onBack: () => void;
}

/** Longest list the reader looks at; more than any roster needs, and it keeps a stray huge paste harmless. */
const MAX_PASTE_LENGTH = 20_000;

const EXAMPLE = '12 Sam Carter\n7 Riley Nguyen\nJordan Lee';

/** Second step when the coach chose "Paste or type a list". */
export function PasteStep({ text, onChangeText, error, onFind, onBack }: PasteStepProps) {
  const { toast } = useDialogs();

  const pasteFromClipboard = async () => {
    let copied = '';
    try {
      copied = await Clipboard.getStringAsync();
    } catch {
      // The browser or the system refused: the coach can still paste into the box by hand.
      toast({ message: 'The clipboard could not be read. Press and hold in the box, then choose Paste.' });
      return;
    }
    if (copied.trim() === '') {
      toast({ message: 'There is nothing to paste yet. Copy the list first.' });
      return;
    }
    const incoming = copied.slice(0, MAX_PASTE_LENGTH);
    // Add to what is already typed rather than wiping it out.
    onChangeText(text.trim() === '' ? incoming : `${text.replace(/\s+$/, '')}\n${incoming}`);
  };

  return (
    <Screen
      title="Paste or type a list"
      onBack={onBack}
      testID="import-paste-step"
      footer={<Button title="Find players" icon="search" size="lg" fullWidth onPress={onFind} testID="import-parse" />}>
      <View style={styles.body}>
        <AppText color="textSecondary">
          Paste a roster from an email, a message or a spreadsheet, or type the players in. Extra lines such as
          headings are sorted out for you.
        </AppText>
        <TextField
          value={text}
          onChangeText={onChangeText}
          multiline
          numberOfLines={8}
          maxLength={MAX_PASTE_LENGTH}
          placeholder={EXAMPLE}
          help="One player per line. Numbers are optional."
          error={error}
          autoCapitalize="words"
          autoCorrect={false}
          spellCheck={false}
          accessibilityLabel="List of players"
          testID="import-text"
        />
        <Button
          title="Paste from clipboard"
          variant="secondary"
          icon="clipboard-outline"
          onPress={() => void pasteFromClipboard()}
          testID="import-clipboard"
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: Spacing.lg },
});
