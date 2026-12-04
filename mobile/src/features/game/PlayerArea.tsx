import { useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View, type GestureResponderEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Button, Card } from '@/components/ui';
import { MAX_CONTENT_WIDTH, Spacing } from '@/constants/theme';
import { totalFor } from '@/domain/stats';
import type { GamePlayer, ID } from '@/domain/types';

import { PlayerListRow } from './PlayerListRow';
import { PlayerTile } from './PlayerTile';

/** Space around and between tiles. */
const PAD = Spacing.md;
const GAP = Spacing.sm;
/** A tile is never narrower than roughly this - it decides how many fit in a row. */
const TILE_TARGET_WIDTH = 104;
const MIN_COLUMNS = 3;
const MAX_COLUMNS = 8;

export interface PlayerAreaProps {
  /** Already ordered and filtered. */
  players: readonly GamePlayer[];
  layout: 'grid' | 'list';
  minPlays: number;
  unitSingular: string;
  unitPlural: string;
  /** The game has ended: nothing can be tapped. */
  locked: boolean;
  onToggle: (playerId: ID) => void;
  onOpen: (playerId: ID) => void;
  /** The press on a player ended (finger or mouse button came up). */
  onRelease?: (event: GestureResponderEvent) => void;
  /** Shown instead of the players when the current filter hides everyone. */
  emptyMessage: string;
  /** Offered under the empty message to get back to the full list. */
  onShowAll?: () => void;
  /** Notices drawn above the players (they scroll away with them). */
  header?: ReactNode;
  /** Drawn under the players: the hint and the "Finish game" button. */
  footer?: ReactNode;
  /** Keep the end of the list clear of the home indicator (when no bar is pinned under the list). */
  padBottom?: boolean;
}

/** The scrolling part of the game screen: the players as a grid of tiles or as a list. */
export function PlayerArea({
  players,
  layout,
  minPlays,
  unitSingular,
  unitPlural,
  locked,
  onToggle,
  onOpen,
  onRelease,
  emptyMessage,
  onShowAll,
  header,
  footer,
  padBottom = false,
}: PlayerAreaProps) {
  const { width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // Until the area has been measured, assume it spans the window, so the first frame is already right.
  const [measured, setMeasured] = useState<number | null>(null);
  const available = Math.max(0, (measured ?? windowWidth - insets.left - insets.right) - PAD * 2);
  const columns = Math.min(MAX_COLUMNS, Math.max(MIN_COLUMNS, Math.floor(available / TILE_TARGET_WIDTH)));
  // Rounded down so a stray fraction of a point can never push the last tile onto the next row.
  const tileWidth = Math.floor((available - GAP * (columns - 1)) / columns);

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[styles.content, padBottom && { paddingBottom: PAD + insets.bottom }]}
      onLayout={(event) => setMeasured(Math.round(event.nativeEvent.layout.width))}
      showsVerticalScrollIndicator={false}
      testID="player-area">
      {header}
      {players.length === 0 ? (
        <View style={styles.empty} testID="players-empty">
          <AppText color="textSecondary" align="center">
            {emptyMessage}
          </AppText>
          {onShowAll ? (
            <Button title="Show all players" variant="secondary" onPress={onShowAll} testID="players-show-all" />
          ) : null}
        </View>
      ) : layout === 'grid' ? (
        <View style={styles.grid}>
          {players.map((p) => (
            <PlayerTile
              key={p.playerId}
              playerId={p.playerId}
              number={p.number}
              name={p.name}
              total={totalFor(p)}
              minPlays={minPlays}
              status={p.status}
              onField={p.onField}
              unitSingular={unitSingular}
              unitPlural={unitPlural}
              width={tileWidth}
              locked={locked}
              onToggle={onToggle}
              onOpen={onOpen}
              onRelease={onRelease}
            />
          ))}
        </View>
      ) : (
        <Card flush style={styles.list}>
          {players.map((p, index) => (
            <PlayerListRow
              key={p.playerId}
              playerId={p.playerId}
              number={p.number}
              name={p.name}
              total={totalFor(p)}
              minPlays={minPlays}
              status={p.status}
              onField={p.onField}
              unitSingular={unitSingular}
              unitPlural={unitPlural}
              divider={index < players.length - 1}
              locked={locked}
              onToggle={onToggle}
              onOpen={onOpen}
              onRelease={onRelease}
            />
          ))}
        </Card>
      )}
      {footer}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: { padding: PAD, gap: Spacing.md, flexGrow: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP },
  // A list row stretched across a tablet is hard to read across; keep it to a comfortable width.
  list: { width: '100%', maxWidth: MAX_CONTENT_WIDTH, alignSelf: 'center' },
  empty: { alignItems: 'center', gap: Spacing.md, paddingVertical: Spacing.xxxl, paddingHorizontal: Spacing.lg },
});
