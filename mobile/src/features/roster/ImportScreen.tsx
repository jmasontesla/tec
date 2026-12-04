import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Linking, StyleSheet, View } from 'react-native';

import { AppText, EmptyState, Screen, useDialogs } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import type { RosterParseResult } from '@/domain/rosterParser';
import { formatCount } from '@/domain/stats';
import type { Player, Team } from '@/domain/types';
import { pickTextFile } from '@/lib/files';
import { captureRosterPages, pickRosterPhotos, readRosterFromImages } from '@/lib/rosterScan';
import { useTheme } from '@/state/settings';

import { PasteStep } from './PasteStep';
import { ReviewStep } from './ReviewStep';
import { SourceStep, type ImportSource } from './SourceStep';
import { LoadingScreen, TeamMissingScreen, useTeamRoster } from './TeamGate';
import { fileTeamResult, readRosterText, type FileContents } from './importSources';

const TITLE = 'Add players';

/** Route `/team/[teamId]/import`: bring a roster in from a photo, pasted text, a file or a team code. */
export function ImportScreen() {
  const { teamId } = useLocalSearchParams<{ teamId: string }>();
  const roster = useTeamRoster(teamId);
  if (roster.data) return <ImportWizard team={roster.data.team} players={roster.data.players} />;
  if (roster.loading) return <LoadingScreen title={TITLE} />;
  return <TeamMissingScreen title={TITLE} failed={roster.error != null} onRetry={roster.reload} />;
}

type Step =
  | { name: 'source' }
  | { name: 'paste' }
  /** Reading the text in a photo. */
  | { name: 'working' }
  /** Nothing that looks like a player was found. */
  | { name: 'nothing'; source: 'scan' | 'photo' | 'file' }
  | { name: 'review'; found: RosterParseResult; from: 'source' | 'paste'; id: number };

function ImportWizard({ team, players }: { team: Team; players: readonly Player[] }) {
  const router = useRouter();
  const { colors } = useTheme();
  const { alert, choose, confirm, toast } = useDialogs();
  const [step, setStep] = useState<Step>({ name: 'source' });
  const [text, setText] = useState('');
  const [pasteError, setPasteError] = useState<string | null>(null);
  /** True while the camera, the photo picker or the file picker is open, so a second tap cannot open another. */
  const picking = useRef(false);
  /** Counts reads and reviews. A read that finishes after the coach backed out no longer matches and is dropped. */
  const job = useRef(0);

  const leaveScreen = () => {
    if (router.canGoBack()) router.back();
    else router.replace({ pathname: '/team/[teamId]', params: { teamId: team.id } });
  };

  const toSource = () => {
    job.current += 1;
    setStep({ name: 'source' });
  };

  const stepName = step.name;
  useEffect(() => {
    // On Android the system back button should step back through the wizard like the arrow in the
    // header does. (The first step leaves the screen; the review step asks before discarding.)
    if (stepName === 'source' || stepName === 'review') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      job.current += 1;
      setStep({ name: 'source' });
      return true;
    });
    return () => subscription.remove();
  }, [stepName]);

  const review = (found: RosterParseResult, from: 'source' | 'paste') => {
    job.current += 1;
    setStep({ name: 'review', found, from, id: job.current });
  };

  /** Turn the contents of a file or pasted text into a list to review. Resolves null if the coach backs out. */
  const playersFrom = async (contents: Exclude<FileContents, { kind: 'unreadable' }>, sourceName: string) => {
    if (contents.kind === 'list') return contents.result;
    if (contents.teams.length === 1) return fileTeamResult(contents.teams[0]);
    const chosen = await choose({
      title: 'Which team?',
      message: `${sourceName} holds ${contents.teams.length} teams.`,
      options: contents.teams.map((fileTeam) => ({
        value: fileTeam,
        label: fileTeam.name,
        description: formatCount(fileTeam.players.length, 'player', 'players'),
        icon: 'people' as const,
        disabled: fileTeam.players.length === 0,
      })),
    });
    return chosen ? fileTeamResult(chosen) : null;
  };

  const readPhotos = async (source: 'scan' | 'photo') => {
    if (picking.current) return;
    picking.current = true;
    job.current += 1;
    const mine = job.current;
    try {
      const capture = source === 'scan' ? await captureRosterPages() : await pickRosterPhotos();
      if (capture.status === 'cancelled') return;
      if (capture.status === 'denied') {
        const openSettings = await confirm({
          title: 'Camera access is off',
          message:
            'To scan a paper roster, MinPlay needs to use the camera. Turn on Camera for MinPlay in Settings, then try again. You can also choose a photo or paste a list instead.',
          confirmLabel: 'Open Settings',
          cancelLabel: 'Not now',
        });
        if (openSettings) await Linking.openSettings().catch(() => {});
        return;
      }
      setStep({ name: 'working' });
      const scan = await readRosterFromImages(capture.uris);
      if (job.current !== mine) return;
      if (scan.players.length === 0) setStep({ name: 'nothing', source });
      else review(scan, 'source');
    } catch {
      if (job.current !== mine) return;
      setStep({ name: 'source' });
      toast({ message: 'That photo could not be read. Try again, or paste the list instead.', tone: 'danger' });
    } finally {
      picking.current = false;
    }
  };

  const openFile = async () => {
    if (picking.current) return;
    picking.current = true;
    try {
      const picked = await pickTextFile();
      if (!picked) return;
      const contents = readRosterText(picked.text);
      if (contents.kind === 'unreadable') {
        await alert('That file cannot be used', contents.message);
        return;
      }
      const found = await playersFrom(contents, picked.name);
      if (!found) return;
      if (found.players.length === 0) setStep({ name: 'nothing', source: 'file' });
      else review(found, 'source');
    } catch {
      toast({ message: 'That file could not be opened. Please try again.', tone: 'danger' });
    } finally {
      picking.current = false;
    }
  };

  const findPlayers = async () => {
    if (text.trim() === '') {
      setPasteError('Type or paste the list first.');
      return;
    }
    const contents = readRosterText(text);
    if (contents.kind === 'unreadable') {
      setPasteError(contents.message);
      return;
    }
    const found = await playersFrom(contents, 'This text');
    if (!found) return;
    if (found.players.length === 0) {
      setPasteError('We could not find any players in that text. Put one player on each line, like "12 Sam Carter".');
      return;
    }
    setPasteError(null);
    review(found, 'paste');
  };

  const onChooseSource = (source: ImportSource) => {
    switch (source) {
      case 'scan':
      case 'photo':
        void readPhotos(source);
        break;
      case 'paste':
        setStep({ name: 'paste' });
        break;
      case 'qr':
        router.push({ pathname: '/scan-qr', params: { teamId: team.id } });
        break;
      case 'file':
        void openFile();
        break;
    }
  };

  switch (step.name) {
    case 'source':
      return <SourceStep teamName={team.name} onChoose={onChooseSource} onBack={leaveScreen} />;

    case 'paste':
      return (
        <PasteStep
          text={text}
          onChangeText={(value) => {
            setText(value);
            setPasteError(null);
          }}
          error={pasteError}
          onFind={() => void findPlayers()}
          onBack={toSource}
        />
      );

    case 'working':
      return (
        <Screen title={TITLE} onBack={toSource} testID="import-working">
          <View style={styles.working}>
            <ActivityIndicator size="large" color={colors.primary} />
            <AppText variant="heading" align="center" accessibilityLiveRegion="polite">
              Reading the roster...
            </AppText>
            <AppText color="textSecondary" align="center">
              This takes a few seconds. The photo stays on this phone.
            </AppText>
          </View>
        </Screen>
      );

    case 'nothing': {
      const source = step.source;
      const fromFile = source === 'file';
      return (
        <Screen title={TITLE} onBack={toSource} testID="import-nothing">
          <EmptyState
            icon="search"
            title={fromFile ? "We couldn't find players in that file" : "We couldn't find players in that photo"}
            message={
              fromFile
                ? 'It needs one player on each line, like "12 Sam Carter". You can also paste or type the list.'
                : 'Try again with the page flat, in good light and filling the frame. You can also paste or type the list.'
            }
            actionLabel={fromFile ? 'Choose another file' : 'Try again'}
            onAction={() => void (source === 'file' ? openFile() : readPhotos(source))}
            secondaryLabel="Paste a list instead"
            onSecondary={() => setStep({ name: 'paste' })}
          />
        </Screen>
      );
    }

    case 'review':
      return (
        <ReviewStep
          // A new list starts a new review; nothing carries over from the one before.
          key={step.id}
          team={team}
          players={players}
          found={step.found}
          onDiscard={() => setStep(step.from === 'paste' ? { name: 'paste' } : { name: 'source' })}
        />
      );
  }
}

const styles = StyleSheet.create({
  working: {
    alignItems: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.xl,
    paddingVertical: Spacing.xxxl * 2,
  },
});
