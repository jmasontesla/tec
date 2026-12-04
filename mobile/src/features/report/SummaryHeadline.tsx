import { StyleSheet, View } from 'react-native';

import { AppText, Card, Icon } from '@/components/ui';
import { Radius, Spacing, toneColors } from '@/constants/theme';
import type { GameReport } from '@/domain/report';
import { capitalize } from '@/domain/stats';
import { useTheme } from '@/state/settings';

import { verdictFor, type UnitWords } from './summaryModel';

interface Props {
  report: GameReport;
  units: UnitWords;
}

/**
 * The result of the game in one glance: a coloured verdict that can be read
 * at arm's length, and under it the numbers the league asks about.
 */
export function SummaryHeadline({ report, units }: Props) {
  const { colors } = useTheme();
  const verdict = verdictFor(report, units);
  const tone = toneColors(colors, verdict.tone);

  const facts: { label: string; value: number; testID: string }[] = [
    { label: `${capitalize(units.unitPlural)} counted`, value: report.totalPlays, testID: 'summary-fact-counted' },
    { label: `Minimum ${units.unitPlural}`, value: report.minPlays, testID: 'summary-fact-minimum' },
    { label: 'Players counted', value: report.eligible, testID: 'summary-fact-players' },
    { label: 'Absent', value: report.absent, testID: 'summary-fact-absent' },
    { label: 'Excused', value: report.exempt, testID: 'summary-fact-excused' },
  ];

  return (
    <Card flush testID="summary-headline">
      <View
        style={[styles.verdict, { backgroundColor: tone.bg }]}
        accessible
        accessibilityRole="summary"
        accessibilityLabel={`${verdict.title}. ${verdict.detail}`}>
        <Icon name={verdict.icon} size={40} color={tone.fg} />
        <View style={styles.verdictText}>
          <AppText variant="title" color={tone.fg} testID="summary-verdict">
            {verdict.title}
          </AppText>
          <AppText variant="bodyStrong" color={tone.fg} testID="summary-verdict-detail">
            {verdict.detail}
          </AppText>
        </View>
      </View>

      <View style={styles.facts}>
        {facts.map((fact) => (
          <View
            key={fact.testID}
            style={[styles.fact, { backgroundColor: colors.surfaceAlt }]}
            accessible
            accessibilityLabel={`${fact.label}: ${fact.value}`}
            testID={fact.testID}>
            <AppText variant="number">{fact.value}</AppText>
            <AppText variant="caption" color="textSecondary" numberOfLines={2}>
              {fact.label}
            </AppText>
          </View>
        ))}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  verdict: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.lg,
  },
  verdictText: { flex: 1, gap: Spacing.xs },
  // The tiles wrap: five across on a tablet, three and two on a phone, two per row on a very small phone.
  facts: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
    padding: Spacing.md,
  },
  fact: {
    flexGrow: 1,
    flexBasis: 96,
    minHeight: 64,
    borderRadius: Radius.md,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    justifyContent: 'center',
    gap: Spacing.xxs,
  },
});
