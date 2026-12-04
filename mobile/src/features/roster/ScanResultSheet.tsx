import { StyleSheet, View, useWindowDimensions } from 'react-native';

import { AppText, Banner, Button, Sheet, TeamBadge } from '@/components/ui';
import { MAX_CONTENT_WIDTH, Spacing } from '@/constants/theme';
import type { SharedRoster } from '@/domain/rosterShare';
import { formatCount } from '@/domain/stats';
import type { PlayerDraft, Team } from '@/domain/types';

import { describeRule, playerLine, sportLabel } from './rosterTools';

/** How many names are spelled out before "and 11 more". */
const NAMES_SHOWN = 5;
/**
 * How many characters fit on the main button, for a sheet this wide. A longer label would be
 * cut off, so the button then says "this team" instead of the team's name. (About 8pt a letter,
 * after the sheet's margins and the button's icon - measured on a 320pt and a 390pt phone.)
 */
const lettersThatFit = (windowWidth: number) => Math.floor((Math.min(windowWidth, MAX_CONTENT_WIDTH) - 96) / 8.2);

export interface ScanResultSheetProps {
  /** The roster that was read from the code. */
  roster: SharedRoster;
  /** The team the coach came from, when adding players to an existing team. */
  target: Team | null;
  /** The code's players that the target team does not have yet. */
  fresh: readonly PlayerDraft[];
  /** How many of the code's players the target team already has. */
  already: number;
  /** A team with the same name already exists on this phone (only relevant without a target). */
  nameTaken: boolean;
  /** Which button is working, if any. */
  saving: 'add' | 'create' | null;
  onAddPlayers: () => void;
  onCreateTeam: () => void;
  onClose: () => void;
}

/** What a scanned or pasted team code contains, and the choice of what to do with it. */
export function ScanResultSheet({
  roster,
  target,
  fresh,
  already,
  nameTaken,
  saving,
  onAddPlayers,
  onCreateTeam,
  onClose,
}: ScanResultSheetProps) {
  const total = roster.players.length;
  const named = roster.players.slice(0, NAMES_SHOWN).map(playerLine).join(', ');
  const names = total > NAMES_SHOWN ? `${named} and ${total - NAMES_SHOWN} more` : named;
  const { width } = useWindowDimensions();
  const addCount = `Add ${formatCount(fresh.length, 'player', 'players')}`;
  const addToNamed = target ? `${addCount} to ${target.name}` : addCount;
  const addLabel = addToNamed.length <= lettersThatFit(width) ? addToNamed : `${addCount} to this team`;
  const busy = saving !== null;

  return (
    <Sheet
      visible
      onClose={busy ? () => {} : onClose}
      title="Team code found"
      testID="scan-result"
      footer={
        target ? (
          <>
            <Button
              title={fresh.length > 0 ? addLabel : 'Nobody new to add'}
              icon="person-add"
              size="lg"
              fullWidth
              onPress={onAddPlayers}
              disabled={fresh.length === 0 || saving === 'create'}
              loading={saving === 'add'}
              accessibilityLabel={fresh.length > 0 ? addToNamed : undefined}
              testID="scan-add-players"
            />
            <Button
              title="Add as a new team"
              variant="secondary"
              fullWidth
              onPress={onCreateTeam}
              disabled={saving === 'add'}
              loading={saving === 'create'}
              testID="scan-create-team"
            />
          </>
        ) : (
          <Button
            title="Add this team"
            icon="add"
            size="lg"
            fullWidth
            onPress={onCreateTeam}
            loading={saving === 'create'}
            testID="scan-create-team"
          />
        )
      }>
      <View style={styles.team}>
        <TeamBadge name={roster.teamName} color={roster.color} size={48} />
        <View style={styles.teamText}>
          <AppText variant="heading" numberOfLines={2} testID="scan-result-team">
            {roster.teamName}
          </AppText>
          <AppText color="textSecondary">{sportLabel(roster.sportKey)}</AppText>
        </View>
      </View>

      {/* What is about to happen comes before the details: on a small phone the sheet is short,
          and this must not be the part that is scrolled out of sight. */}
      {target && total > 0 ? (
        <Banner
          tone={fresh.length > 0 ? 'primary' : 'neutral'}
          icon={fresh.length > 0 ? 'person-add' : 'checkmark-circle'}
          title={
            fresh.length > 0
              ? `${formatCount(fresh.length, 'player is', 'players are')} new to ${target.name}`
              : `Everyone in this code is already on ${target.name}`
          }
          message={
            already > 0 && fresh.length > 0
              ? `${formatCount(already, 'is', 'are')} already on the team and will be skipped.`
              : undefined
          }
          testID="scan-result-target"
        />
      ) : null}

      {!target && nameTaken ? (
        <Banner
          tone="warning"
          icon="alert-circle"
          title={`You already have a team called ${roster.teamName}`}
          message="Adding this one gives you a second team with the same name."
          testID="scan-result-duplicate"
        />
      ) : null}

      <View style={styles.facts}>
        <Fact label="Rule" value={describeRule(roster)} />
        <Fact label="Roster" value={formatCount(total, 'player', 'players')} detail={names} testID="scan-result-players" />
      </View>
    </Sheet>
  );
}

function Fact({ label, value, detail, testID }: { label: string; value: string; detail?: string; testID?: string }) {
  return (
    <View style={styles.fact} testID={testID}>
      <AppText variant="label" color="textSecondary" style={styles.factLabel}>
        {label}
      </AppText>
      <View style={styles.factValue}>
        <AppText variant="bodyStrong">{value}</AppText>
        {detail ? (
          <AppText variant="caption" color="textSecondary">
            {detail}
          </AppText>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  team: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  teamText: { flex: 1, gap: 2 },
  facts: { gap: Spacing.sm },
  fact: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.md },
  factLabel: { width: 64, paddingTop: 2 },
  factValue: { flex: 1, gap: 2 },
});
