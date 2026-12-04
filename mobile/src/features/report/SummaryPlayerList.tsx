import { StyleSheet } from 'react-native';

import { PlayerRow } from '@/components/PlayerRow';
import { Badge, Card, Section } from '@/components/ui';
import type { GameReport, ReportRow } from '@/domain/report';

import { rowBadge, rowSubtitle, type UnitWords } from './summaryModel';

interface Props {
  /** Section heading, e.g. "Below the minimum". */
  title: string;
  /** Prefix for testIDs: the card is `<idPrefix>-list`, the rows `<idPrefix>-0`, `<idPrefix>-1` ... */
  idPrefix: string;
  rows: readonly ReportRow[];
  report: GameReport;
  units: UnitWords;
  footnote?: string;
  /** Called with the tapped player's id (opens the breakdown sheet). */
  onSelect: (playerId: string) => void;
}

/** One titled list of players on the game summary. Renders nothing when the list is empty. */
export function SummaryPlayerList({ title, idPrefix, rows, report, units, footnote, onSelect }: Props) {
  if (rows.length === 0) return null;
  return (
    <Section title={`${title} · ${rows.length}`} footnote={footnote}>
      <Card flush testID={`${idPrefix}-list`}>
        {rows.map((row, index) => {
          const badge = rowBadge(report, row);
          return (
            <PlayerRow
              key={row.playerId}
              number={row.number}
              name={row.name}
              subtitle={rowSubtitle(report, row, units)}
              right={
                badge ? <Badge label={badge.label} tone={badge.tone} icon={badge.icon} style={styles.badge} /> : undefined
              }
              onPress={() => onSelect(row.playerId)}
              divider={index < rows.length - 1}
              testID={`${idPrefix}-${index}`}
            />
          );
        })}
      </Card>
    </Section>
  );
}

const styles = StyleSheet.create({
  // Badges pin themselves to the top by default; in a row they read better centred.
  badge: { alignSelf: 'center' },
});
