import { StyleSheet, View } from 'react-native';

import { AppText, Button, Card, Icon, ListRow, SegmentedControl, Sheet } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import type { AppSettings } from '@/domain/types';
import { useSettings } from '@/state/settings';

type GameSort = AppSettings['gameSort'];

const LAYOUT_OPTIONS = [
  { value: 'grid', label: 'Grid', icon: 'grid-outline' },
  { value: 'list', label: 'List', icon: 'list-outline' },
] as const;

export interface SortLayoutSheetProps {
  visible: boolean;
  onClose: () => void;
  unitPlural: string;
}

/**
 * How the game screen arranges players. Each choice is saved the moment it is
 * tapped (and remembered for every game), so the coach can see the players
 * re-arrange behind the sheet before closing it.
 */
export function SortLayoutSheet({ visible, onClose, unitPlural }: SortLayoutSheetProps) {
  const { settings, update } = useSettings();

  const sorts: readonly { value: GameSort; title: string; subtitle: string }[] = [
    { value: 'number', title: 'Number', subtitle: 'Jersey numbers, lowest first' },
    { value: 'name', title: 'Name', subtitle: 'First names, A to Z' },
    { value: 'needs', title: 'Needs the most', subtitle: `Players who still need the most ${unitPlural} come first` },
  ];

  return (
    <Sheet visible={visible} onClose={onClose} title="Sort and layout" testID="sort-sheet">
      <View style={styles.block}>
        <AppText variant="label" color="textSecondary">
          Sort players by
        </AppText>
        <Card flush>
          {sorts.map((sort, index) => {
            const selected = settings.gameSort === sort.value;
            return (
              <ListRow
                key={sort.value}
                title={sort.title}
                subtitle={sort.subtitle}
                left={
                  <Icon
                    name={selected ? 'radio-button-on' : 'radio-button-off'}
                    size={24}
                    color={selected ? 'primary' : 'textTertiary'}
                  />
                }
                chevron={false}
                onPress={() => update({ gameSort: sort.value })}
                divider={index < sorts.length - 1}
                accessibilityLabel={`Sort by ${sort.title}. ${sort.subtitle}${selected ? '. Selected' : ''}`}
                testID={`sort-${sort.value}`}
              />
            );
          })}
        </Card>
      </View>
      <View style={styles.block}>
        <AppText variant="label" color="textSecondary">
          Show players as
        </AppText>
        <SegmentedControl
          options={LAYOUT_OPTIONS}
          value={settings.gameLayout}
          onChange={(gameLayout) => update({ gameLayout })}
          testID="layout"
        />
      </View>
      <Button title="Done" onPress={onClose} fullWidth testID="sort-done" />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  block: { gap: Spacing.sm },
});
