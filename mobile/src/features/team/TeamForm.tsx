import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, Button, Chip, Icon, Section, TeamBadge, TextField, useDialogs } from '@/components/ui';
import { MIN_TOUCH, Spacing } from '@/constants/theme';
import { MAX_TEAM_NAME_LENGTH, type TeamInput } from '@/db/repos/teams';
import { SPORT_PRESETS, getSportPreset, type SportPreset } from '@/domain/sports';

import { ColorPicker } from './ColorPicker';
import { RuleFields } from './RuleFields';
import {
  cleanTeamName,
  hasUnsavedWork,
  isValidTeamName,
  presetRules,
  presetSummary,
  type TeamDraft,
} from './teamDraft';
import { useUnsavedGuard } from './useUnsavedGuard';

export type TeamFormMode = 'new' | 'edit';

export interface TeamFormState {
  mode: TeamFormMode;
  draft: TeamDraft;
  change: (patch: Partial<TeamDraft>) => void;
  /** True once the team has a name - the only thing that can be wrong on this form. */
  valid: boolean;
  /** The values to hand to createTeam / updateTeam. */
  input: TeamInput;
  /** Call right before leaving the screen on purpose (after saving or deleting). */
  releaseGuard: () => void;
}

/** The state behind <TeamForm>, plus the "discard your changes?" guard. */
export function useTeamForm(initial: TeamDraft, mode: TeamFormMode): TeamFormState {
  const [draft, setDraft] = useState(initial);
  const releaseGuard = useUnsavedGuard(hasUnsavedWork(draft, initial, mode));
  return {
    mode,
    draft,
    change: (patch) => setDraft((current) => ({ ...current, ...patch })),
    valid: isValidTeamName(draft.name),
    input: { ...draft, name: cleanTeamName(draft.name) },
    releaseGuard,
  };
}

/** The fields shared by "New team" and "Edit team": name, colour, sport and the rule. */
export function TeamForm({ form }: { form: TeamFormState }) {
  const { draft, change, mode } = form;
  const { confirm } = useDialogs();
  const sport = getSportPreset(draft.sportKey);

  const pickSport = async (next: SportPreset) => {
    if (next.key === draft.sportKey) return;
    if (mode === 'new') {
      // Nothing is saved yet, so the sport simply sets the starting point.
      change({ sportKey: next.key, ...presetRules(next) });
      return;
    }
    // An existing team's rule may have been tuned to its league: never overwrite it without asking.
    const usePreset = await confirm({
      title: `Use the usual settings for ${next.name}?`,
      message: `That is ${presetSummary(next)}. You can still change anything afterwards.`,
      confirmLabel: 'Use them',
      cancelLabel: 'Keep mine',
    });
    change(usePreset ? { sportKey: next.key, ...presetRules(next) } : { sportKey: next.key });
  };

  return (
    <>
      <View style={styles.nameRow}>
        <TeamBadge name={draft.name} color={draft.color} size={MIN_TOUCH + 2} />
        <TextField
          label="Team name"
          value={draft.name}
          onChangeText={(name) => change({ name })}
          placeholder="e.g. Tigers 10U"
          maxLength={MAX_TEAM_NAME_LENGTH}
          autoCapitalize="words"
          autoCorrect={false}
          autoFocus={mode === 'new'}
          returnKeyType="done"
          containerStyle={styles.nameField}
          testID="team-name"
        />
      </View>

      <Section title="Team color">
        <ColorPicker value={draft.color} onChange={(color) => change({ color })} />
      </Section>

      <Section title="Sport">
        <View style={styles.chips}>
          {SPORT_PRESETS.map((preset) => (
            <Chip
              key={preset.key}
              label={`${preset.emoji} ${preset.name}`}
              accessibilityLabel={preset.name}
              selected={preset.key === draft.sportKey}
              onPress={() => pickSport(preset)}
              testID={`sport-${preset.key}`}
            />
          ))}
        </View>
        <View style={styles.tip}>
          <Icon name="bulb-outline" size={18} color="textSecondary" />
          <AppText variant="caption" color="textSecondary" style={styles.tipText} testID="sport-tip">
            {sport.tip}
          </AppText>
        </View>
      </Section>

      <RuleFields draft={draft} change={change} />
    </>
  );
}

export interface TeamFormFooterProps {
  form: TeamFormState;
  saving: boolean;
  onSave: () => void;
}

/** The pinned save button, with a hint while it cannot be pressed yet. */
export function TeamFormFooter({ form, saving, onSave }: TeamFormFooterProps) {
  return (
    <View style={styles.footer}>
      {form.valid ? null : (
        <AppText variant="caption" color="textSecondary" align="center" testID="team-save-hint">
          Give your team a name to continue.
        </AppText>
      )}
      <Button
        title={form.mode === 'new' ? 'Create team' : 'Save changes'}
        onPress={onSave}
        size="lg"
        fullWidth
        disabled={!form.valid}
        loading={saving}
        testID="team-save"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  nameRow: { flexDirection: 'row', alignItems: 'flex-end', gap: Spacing.md, marginTop: Spacing.sm },
  nameField: { flex: 1 },
  // The row gap is larger than the column gap so the chips' enlarged touch areas never overlap.
  chips: { flexDirection: 'row', flexWrap: 'wrap', columnGap: Spacing.sm, rowGap: Spacing.md },
  tip: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm, paddingHorizontal: Spacing.xs },
  tipText: { flex: 1 },
  footer: { gap: Spacing.sm },
});
