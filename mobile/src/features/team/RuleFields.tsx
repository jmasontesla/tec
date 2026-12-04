import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, Banner, Card, Chip, Divider, NumberStepper, Section, SwitchRow, useDialogs } from '@/components/ui';
import { APP_NAME } from '@/constants/app';
import { Spacing } from '@/constants/theme';
import { MAX_LABEL_LENGTH } from '@/db/repos/teams';
import { PERIOD_CHOICES, UNIT_CHOICES, getSportPreset, pluralize } from '@/domain/sports';
import { capitalize, formatCount } from '@/domain/stats';

import { dialogHasClosed } from './navigation';
import {
  FALLBACK_FIELD_SIZE,
  FIELD_SIZE_MAX,
  MIN_PLAYS_MAX,
  PERIOD_COUNT_MAX,
  cleanUnitWord,
  isCustomPeriod,
  isCustomUnit,
  periodWord,
  ruleSummary,
  samePeriodName,
  type TeamDraft,
} from './teamDraft';

export interface RuleFieldsProps {
  draft: TeamDraft;
  change: (patch: Partial<TeamDraft>) => void;
}

/**
 * "The rule": what is counted, how many each player needs, how many are on the
 * field and how long a game is. The sport fills these in; all stay editable
 * because every league writes its own rules.
 */
export function RuleFields({ draft, change }: RuleFieldsProps) {
  const { prompt } = useDialogs();
  // Remembered so that switching "players on the field" off and on again brings the number back.
  const [lastFieldSize, setLastFieldSize] = useState(draft.fieldSize);

  const sport = getSportPreset(draft.sportKey);
  const customUnit = isCustomUnit(draft.unitSingular);
  // The sport's usual minimums only mean something while its own unit is being counted.
  const commonMinimums = draft.unitSingular === sport.unitSingular ? sport.minChoices : [];
  const customPeriod = isCustomPeriod(draft.periodName);
  const summary = ruleSummary(draft);

  const askForOwnUnit = async () => {
    const typedOne = await prompt({
      title: 'What do you count?',
      message: 'Type the word for just one of them, like "rotation" or "drive".',
      label: 'The word for one',
      placeholder: 'e.g. rotation',
      initialValue: customUnit ? draft.unitSingular : '',
      confirmLabel: 'Next',
      maxLength: MAX_LABEL_LENGTH,
      autoCapitalize: 'none',
    });
    const one = cleanUnitWord(typedOne ?? '');
    if (!one) return;
    const keepPlural = customUnit && one === draft.unitSingular;
    await dialogHasClosed();
    const typedMany = await prompt({
      title: 'And for two or more?',
      message: `Check the word for several. ${APP_NAME} will show it like "8 ${pluralize(one)}".`,
      label: 'The word for several',
      initialValue: keepPlural ? draft.unitPlural : pluralize(one),
      confirmLabel: 'Use this',
      maxLength: MAX_LABEL_LENGTH,
      autoCapitalize: 'none',
    });
    const many = cleanUnitWord(typedMany ?? '');
    if (!many) return;
    change({ unitSingular: one, unitPlural: many });
  };

  const toggleFieldSize = (on: boolean) => {
    if (on) {
      change({ fieldSize: lastFieldSize ?? sport.fieldSize ?? FALLBACK_FIELD_SIZE });
    } else {
      setLastFieldSize(draft.fieldSize);
      change({ fieldSize: null });
    }
  };

  return (
    <Section title="The rule">
      <Card flush>
        <View style={styles.block}>
          <AppText variant="bodyStrong">What do you count?</AppText>
          <View style={styles.chips}>
            {UNIT_CHOICES.map((unit) => (
              <Chip
                key={unit.singular}
                label={capitalize(unit.plural)}
                selected={!customUnit && unit.singular === draft.unitSingular.trim().toLowerCase()}
                onPress={() => change({ unitSingular: unit.singular, unitPlural: unit.plural })}
                testID={`unit-${unit.singular}`}
              />
            ))}
            <Chip
              label={customUnit ? `Other: ${draft.unitPlural}` : 'Other...'}
              selected={customUnit}
              onPress={askForOwnUnit}
              accessibilityLabel={customUnit ? `Other: ${draft.unitPlural}. Change the word` : 'Other. Type your own word'}
              testID="unit-other"
            />
          </View>
        </View>

        <Divider />
        <View style={styles.block}>
          <StepperRow title="Minimum per player, each game">
            <NumberStepper
              value={draft.minPlays}
              onChange={(minPlays) => change({ minPlays })}
              min={0}
              max={MIN_PLAYS_MAX}
              suffix={draft.minPlays === 1 ? draft.unitSingular : draft.unitPlural}
              accessibilityLabel={`Minimum ${draft.unitPlural} per player`}
              testID="team-min"
            />
          </StepperRow>
          <AppText variant="caption" color="textSecondary" testID="team-min-caption">
            {draft.minPlays > 0
              ? 'Every player at the game must get at least this many.'
              : 'No minimum - just counting.'}
          </AppText>
          {commonMinimums.length > 0 ? (
            <View style={styles.common}>
              <AppText variant="caption" color="textSecondary">
                {`Common in ${sport.name.toLowerCase()} leagues:`}
              </AppText>
              <View style={styles.chips}>
                {commonMinimums.map((minimum) => (
                  <Chip
                    key={minimum}
                    label={formatCount(minimum, draft.unitSingular, draft.unitPlural)}
                    selected={minimum === draft.minPlays}
                    onPress={() => change({ minPlays: minimum })}
                    accessibilityLabel={`Set the minimum to ${formatCount(minimum, draft.unitSingular, draft.unitPlural)}`}
                    testID={`team-min-choice-${minimum}`}
                  />
                ))}
              </View>
            </View>
          ) : null}
        </View>

        <Divider />
        <SwitchRow
          title="Players on the field at once"
          subtitle={`${APP_NAME} warns you when more or fewer players are checked.`}
          value={draft.fieldSize != null}
          onValueChange={toggleFieldSize}
          testID="team-fieldsize-switch"
        />
        {draft.fieldSize != null ? (
          <View style={[styles.block, styles.underSwitch]}>
            <StepperRow title="How many?" quiet>
              <NumberStepper
                value={draft.fieldSize}
                onChange={(fieldSize) => change({ fieldSize })}
                min={1}
                max={FIELD_SIZE_MAX}
                suffix={draft.fieldSize === 1 ? 'player' : 'players'}
                accessibilityLabel="Players on the field at once"
                testID="team-fieldsize"
              />
            </StepperRow>
          </View>
        ) : null}

        <Divider />
        <View style={styles.block}>
          <StepperRow title="A game has">
            <NumberStepper
              value={draft.periodCount}
              onChange={(periodCount) => change({ periodCount })}
              min={1}
              max={PERIOD_COUNT_MAX}
              suffix={periodWord(draft.periodName, draft.periodCount).toLowerCase()}
              accessibilityLabel={`Number of ${periodWord(draft.periodName, 2).toLowerCase()} in a game`}
              testID="team-periods"
            />
          </StepperRow>
          <View style={styles.chips}>
            {PERIOD_CHOICES.map((name) => (
              <Chip
                key={name}
                label={periodWord(name, draft.periodCount)}
                selected={samePeriodName(name, draft.periodName)}
                onPress={() => change({ periodName: name })}
                testID={`period-${name.toLowerCase()}`}
              />
            ))}
            {customPeriod ? (
              <Chip
                label={periodWord(draft.periodName, draft.periodCount)}
                selected
                onPress={() => {}}
                testID={`period-${draft.periodName.trim().toLowerCase()}`}
              />
            ) : null}
          </View>
        </View>
      </Card>

      <Banner
        tone="primary"
        icon="checkmark-circle-outline"
        title={summary.title}
        message={summary.details}
        testID="team-rule-summary"
      />
    </Section>
  );
}

/** A label with a stepper at its right; the stepper drops underneath on narrow phones. */
function StepperRow({ title, quiet = false, children }: { title: string; quiet?: boolean; children: ReactNode }) {
  return (
    <View style={styles.stepperRow}>
      <AppText variant={quiet ? 'body' : 'bodyStrong'} color={quiet ? 'textSecondary' : 'text'} style={styles.stepperTitle}>
        {title}
      </AppText>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { paddingHorizontal: Spacing.lg, paddingVertical: Spacing.lg, gap: Spacing.md },
  underSwitch: { paddingTop: 0 },
  // The row gap is larger than the column gap so the chips' enlarged touch areas never overlap.
  chips: { flexDirection: 'row', flexWrap: 'wrap', columnGap: Spacing.sm, rowGap: Spacing.md },
  common: { gap: Spacing.sm },
  stepperRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: Spacing.md,
    rowGap: Spacing.sm,
  },
  stepperTitle: { flexGrow: 1, flexShrink: 1, flexBasis: 120 },
});
