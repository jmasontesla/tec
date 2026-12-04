import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, Button, NumberStepper, Sheet, TextField } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import type { GamePatch } from '@/db/repos/games';
import { capitalize } from '@/domain/stats';
import type { Game } from '@/domain/types';

import { DateField } from './DateField';

export interface GameDetailsSheetProps {
  visible: boolean;
  game: Game;
  onClose: () => void;
  /** Save the changes. Resolve true to close the sheet, false to keep it open (e.g. the save failed). */
  onSave: (patch: GamePatch) => Promise<boolean>;
}

/** Edit a game's opponent, date, minimum and notes. Used from the game-day and summary screens. */
export function GameDetailsSheet({ visible, game, onClose, onSave }: GameDetailsSheetProps) {
  return (
    <Sheet visible={visible} onClose={onClose} title="Game details" position="top" testID="game-details-sheet">
      {/* Mounted only while open, so the fields always start from the saved values. */}
      {visible ? <Form game={game} onClose={onClose} onSave={onSave} /> : null}
    </Sheet>
  );
}

function Form({ game, onClose, onSave }: Omit<GameDetailsSheetProps, 'visible'>) {
  const [opponent, setOpponent] = useState(game.opponent);
  const [gameDate, setGameDate] = useState(game.gameDate);
  const [minPlays, setMinPlays] = useState(game.minPlays);
  const [notes, setNotes] = useState(game.notes);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    const ok = await onSave({ opponent, gameDate, minPlays, notes });
    setSaving(false);
    if (ok) onClose();
  };

  return (
    <View style={styles.form}>
      <TextField
        label="Opponent"
        value={opponent}
        onChangeText={setOpponent}
        placeholder="Optional"
        maxLength={60}
        autoCapitalize="words"
        returnKeyType="done"
        testID="game-details-opponent"
      />
      <DateField value={gameDate} onChange={setGameDate} testID="game-details-date" />
      <View style={styles.row}>
        <View style={styles.rowText}>
          <AppText variant="bodyStrong">Minimum for this game</AppText>
          <AppText variant="caption" color="textSecondary">
            {capitalize(game.unitPlural)} every player must get
          </AppText>
        </View>
        <NumberStepper
          value={minPlays}
          onChange={setMinPlays}
          min={0}
          max={99}
          accessibilityLabel={`Minimum ${game.unitPlural}`}
          testID="game-details-min"
        />
      </View>
      <TextField
        label="Notes"
        value={notes}
        onChangeText={setNotes}
        placeholder="Optional - shown on the game report"
        maxLength={500}
        multiline
        testID="game-details-notes"
      />
      <View style={styles.actions}>
        <Button title="Cancel" variant="secondary" onPress={onClose} style={styles.action} testID="game-details-cancel" />
        <Button title="Save" onPress={save} loading={saving} style={styles.action} testID="game-details-save" />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: Spacing.lg },
  // On a narrow phone the stepper drops under the label instead of squeezing it.
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: Spacing.md },
  rowText: { flexGrow: 1, flexShrink: 1, flexBasis: 150, minWidth: 150, gap: 2 },
  actions: { flexDirection: 'row', gap: Spacing.md },
  action: { flex: 1 },
});
