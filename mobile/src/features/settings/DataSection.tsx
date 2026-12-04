import { ActivityIndicator, StyleSheet } from 'react-native';

import { AppText, Card, ListRow, Section } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useLiveQuery } from '@/db/provider';
import { countData } from '@/db/repos/maintenance';
import { useTheme } from '@/state/settings';

import { dataSummary } from './dataText';
import { DEVICE_WORD } from './thisDevice';
import { useDataActions } from './useDataActions';

/** "Your data": how much is stored, back up, restore, delete everything. */
export function DataSection() {
  const { colors } = useTheme();
  const counts = useLiveQuery((d) => countData(d), [], ['teams', 'players', 'games']);
  const { busy, backUp, restore, deleteAll } = useDataActions();
  const spinner = <ActivityIndicator color={colors.primary} />;

  return (
    <Section
      title="Your data"
      footnote={`Everything is stored only on this ${DEVICE_WORD}. Make a backup before you switch ${DEVICE_WORD}s.`}>
      <AppText color="textSecondary" style={styles.summary} testID="settings-data-summary">
        {/* A blank line of the same height until the count arrives, so the rows below do not jump. */}
        {counts.data ? dataSummary(counts.data, DEVICE_WORD) : ' '}
      </AppText>
      <Card flush>
        <ListRow
          title="Back up everything"
          subtitle="Save a copy of all your teams and games as a file"
          icon="save-outline"
          right={busy === 'backup' ? spinner : undefined}
          chevron={false}
          disabled={busy !== null}
          onPress={backUp}
          divider
          testID="settings-backup"
        />
        <ListRow
          title="Restore from a backup"
          subtitle="Bring teams and games back from a backup file"
          icon="folder-open-outline"
          right={busy === 'restore' ? spinner : undefined}
          chevron={false}
          disabled={busy !== null}
          onPress={restore}
          divider
          testID="settings-restore"
        />
        <ListRow
          title="Delete all data"
          subtitle={`Erase every team, player and game from this ${DEVICE_WORD}`}
          icon="trash-outline"
          destructive
          right={busy === 'delete' ? spinner : undefined}
          chevron={false}
          disabled={busy !== null}
          onPress={deleteAll}
          testID="settings-delete-all"
        />
      </Card>
    </Section>
  );
}

const styles = StyleSheet.create({
  summary: { paddingHorizontal: Spacing.xs },
});
