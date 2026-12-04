import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import QRCode from 'react-native-qrcode-svg';

import { AppText, Banner, Card, EmptyState, Screen, Section, TeamBadge, useDialogs } from '@/components/ui';
import { LightPalette, Radius, Spacing } from '@/constants/theme';
import { useDb } from '@/db/provider';
import { exportBackup } from '@/db/repos/backup';
import { QR_COMFORT_BYTES, encodeRosterShare, fitsInQr, payloadBytes } from '@/domain/rosterShare';
import { formatCount } from '@/domain/stats';
import type { Player, Team } from '@/domain/types';
import { canShareFiles, shareText, shareTextFile } from '@/lib/files';

import { OptionCard } from './OptionCard';
import { LoadingScreen, TeamMissingScreen, useTeamRoster } from './TeamGate';
import { describeRule, rosterAsText, teamToSharedRoster } from './rosterTools';

const TITLE = 'Share roster';

// A team code is always drawn dark-on-white, in dark mode too: phone cameras
// read inverted or tinted codes badly. (Fixed colours on purpose, not theme colours.)
const CODE_DARK = '#000000';
const CODE_LIGHT = LightPalette.surface;

/** Route `/team/[teamId]/share`: hand the roster to another coach as a code, a file or plain text. */
export function ShareScreen() {
  const { teamId } = useLocalSearchParams<{ teamId: string }>();
  const roster = useTeamRoster(teamId);
  if (roster.data) return <ShareRoster team={roster.data.team} players={roster.data.players} />;
  if (roster.loading) return <LoadingScreen title={TITLE} />;
  return <TeamMissingScreen title={TITLE} failed={roster.error != null} onRetry={roster.reload} />;
}

function ShareRoster({ team, players }: { team: Team; players: readonly Player[] }) {
  const db = useDb();
  const router = useRouter();
  const { toast } = useDialogs();
  const { width } = useWindowDimensions();
  const [codeFailed, setCodeFailed] = useState(false);
  const [busy, setBusy] = useState<'file' | 'text' | null>(null);
  /** Guards against a second tap while a share sheet is opening (state alone updates a render too late). */
  const sharing = useRef(false);

  const toTeam = { pathname: '/team/[teamId]', params: { teamId: team.id } } as const;
  const back = () => (router.canGoBack() ? router.back() : router.replace(toTeam));

  if (players.length === 0) {
    return (
      <Screen title={TITLE} subtitle={team.name} onBack={back}>
        <EmptyState
          icon="people-outline"
          title="No players to share yet"
          message="Add players to this team first. Then you can share the roster with another coach."
          actionLabel="Add players"
          actionIcon="person-add"
          onAction={() => router.replace({ pathname: '/team/[teamId]/import', params: { teamId: team.id } })}
          testID="share-empty"
        />
      </Screen>
    );
  }

  const payload = encodeRosterShare(teamToSharedRoster(team, players));
  const showCode = fitsInQr(payload) && !codeFailed;
  const codeSize = Math.max(160, Math.min(width - 64, 320));

  const copyCode = async () => {
    let copied = false;
    try {
      // Resolves to false (it does not throw) when a browser refuses to let the page copy.
      copied = await Clipboard.setStringAsync(payload);
    } catch {
      copied = false;
    }
    if (copied) {
      toast({ message: 'Code copied. Paste it into a message to the other coach.', icon: 'checkmark-circle', tone: 'success' });
    } else {
      toast({ message: 'The code could not be copied. Share the team file instead.', tone: 'danger' });
    }
  };

  const run = async (kind: 'file' | 'text', action: () => Promise<void>, failure: string) => {
    if (sharing.current) return;
    sharing.current = true;
    setBusy(kind);
    try {
      await action();
    } catch {
      toast({ message: failure, tone: 'danger' });
    } finally {
      sharing.current = false;
      setBusy(null);
    }
  };

  const shareFile = () =>
    run(
      'file',
      async () => {
        const file = await exportBackup(db, { teamId: team.id, rosterOnly: true });
        await shareTextFile(`${team.name}-team.json`, JSON.stringify(file), 'application/json', `Share ${team.name}`);
        // In a browser there is no share sheet: the file goes to the downloads folder.
        if (!canShareFiles) toast({ message: 'The team file was saved to your downloads.', icon: 'checkmark-circle', tone: 'success' });
      },
      'The team file could not be shared. Please try again.'
    );

  const shareAsText = () =>
    run(
      'text',
      async () => {
        const outcome = await shareText(rosterAsText(team.name, players), `${team.name} roster`);
        // A browser without a share sheet copies the text instead - say so, or nothing seems to happen.
        if (outcome === 'copied') {
          toast({ message: 'Roster copied. Paste it into a message or an email.', icon: 'checkmark-circle', tone: 'success' });
        }
      },
      'The roster could not be shared. Please try again.'
    );

  return (
    <Screen title={TITLE} subtitle={team.name} onBack={back} testID="share-screen">
      <Card style={styles.codeCard}>
        <View style={styles.team}>
          <TeamBadge name={team.name} color={team.color} size={40} />
          <View style={styles.teamText}>
            <AppText variant="subheading" numberOfLines={2}>
              {team.name}
            </AppText>
            <AppText variant="caption" color="textSecondary">
              {`${formatCount(players.length, 'player', 'players')} \u00B7 ${describeRule(team)}`}
            </AppText>
          </View>
        </View>

        {showCode ? (
          <>
            <View
              style={[styles.code, { backgroundColor: CODE_LIGHT }]}
              accessible
              accessibilityRole="image"
              accessibilityLabel={`Team code for ${team.name}`}
              testID="share-qr">
              <QRCode
                value={payload}
                size={codeSize}
                // Small rosters can afford the sturdier code; big ones need the room.
                ecl={payloadBytes(payload) <= QR_COMFORT_BYTES ? 'M' : 'L'}
                quietZone={12}
                backgroundColor={CODE_LIGHT}
                color={CODE_DARK}
                onError={() => setCodeFailed(true)}
              />
            </View>
            <AppText align="center">
              On the other phone, open MinPlay, choose &apos;I have a team code&apos; and point the camera here.
            </AppText>
            <AppText variant="caption" color="textSecondary" align="center">
              If it will not scan, turn the brightness of this screen up.
            </AppText>
          </>
        ) : (
          <Banner
            tone="warning"
            icon="alert-circle"
            title="This roster is too big for one code - share the team file instead."
            style={styles.tooBig}
            testID="share-too-big"
          />
        )}
      </Card>

      <Section title="Other ways to share">
        <View style={styles.options}>
          <OptionCard
            icon="copy"
            title="Copy the code as text"
            description="Send it in a message. The other coach pastes it under 'I have a team code'."
            onPress={() => void copyCode()}
            testID="share-copy-code"
          />
          <OptionCard
            icon="document-text"
            title="Share team file"
            description="Includes players and lineups - not game history."
            onPress={() => void shareFile()}
            busy={busy === 'file'}
            testID="share-file"
          />
          <OptionCard
            icon="chatbubble-ellipses"
            title="Share roster as text"
            description="A plain list of numbers and names, for a message or an email."
            onPress={() => void shareAsText()}
            busy={busy === 'text'}
            testID="share-text"
          />
        </View>
      </Section>
    </Screen>
  );
}

const styles = StyleSheet.create({
  codeCard: { alignItems: 'center', gap: Spacing.md },
  team: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, alignSelf: 'stretch' },
  teamText: { flex: 1, gap: 2 },
  code: { borderRadius: Radius.md, overflow: 'hidden' },
  tooBig: { alignSelf: 'stretch' },
  options: { gap: Spacing.md },
});
