import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, Banner, Button, Icon, Screen, TextField, useDialogs } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useDb, useLiveQuery } from '@/db/provider';
import { addPlayers } from '@/db/repos/players';
import { listTeams, normalizeRules } from '@/db/repos/teams';
import { ROSTER_SHARE_PREFIX, decodeRosterShare, type SharedRoster } from '@/domain/rosterShare';
import { formatCount } from '@/domain/stats';
import { successFeedback } from '@/lib/haptics';

import { CodeCamera } from './CodeCamera';
import { ScanResultSheet } from './ScanResultSheet';
import { useTeamRoster } from './TeamGate';
import { errorText } from './errorText';
import { createTeamFromShare, extractTeamCode, nameKey, splitNewPlayers } from './rosterTools';

const NOT_A_CODE = "That isn't a MinPlay team code.";
/** How long the "not a team code" message stays after the camera last saw a wrong code. */
const WRONG_CODE_MS = 3000;
/** After the coach closes a result, the camera ignores that same code for this long. */
const REOPEN_PAUSE_MS = 2500;
/** Repeats of a code that has just been accepted are ignored for this long. */
const ACCEPT_PAUSE_MS = 1500;
/** The longest text looked at for a code (the reader itself turns down anything longer). */
const MAX_CODE_LENGTH = 20_000;

/**
 * Route `/scan-qr` (optional `?teamId=`): read another coach's team code with
 * the camera, or from pasted text, and add it as a new team - or, when opened
 * from a team, add its players to that team.
 */
export function ScanScreen() {
  const params = useLocalSearchParams<{ teamId?: string }>();
  const teamId = typeof params.teamId === 'string' && params.teamId !== '' ? params.teamId : undefined;
  const db = useDb();
  const router = useRouter();
  const { toast } = useDialogs();
  // The team to add players to. A team that has been deleted meanwhile simply means "no team".
  const target = useTeamRoster(teamId).data ?? null;
  const teams = useLiveQuery((d) => listTeams(d), [], ['teams']);

  const [mode, setMode] = useState<'camera' | 'paste'>('camera');
  const [cameraBroken, setCameraBroken] = useState(false);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);
  /** Counts the wrong codes the camera has seen lately; 0 hides the message. */
  const [wrongCodes, setWrongCodes] = useState(0);
  const [result, setResult] = useState<SharedRoster | null>(null);
  const [saving, setSaving] = useState<'add' | 'create' | null>(null);
  const working = useRef(false);
  /** The code the camera read last, and until when it is ignored (see `closeResult`). */
  const lastScan = useRef({ data: '', ignoreUntil: 0 });

  useEffect(() => {
    if (wrongCodes === 0) return;
    // Restarts every time the camera reports the wrong code again, so the message stays steady
    // while the code is in view and clears shortly after it is gone.
    const timer = setTimeout(() => setWrongCodes(0), WRONG_CODE_MS);
    return () => clearTimeout(timer);
  }, [wrongCodes]);

  /** Returns true when `text` held a team code (and the result is now showing). */
  const acceptCode = (text: string): boolean => {
    const roster = decodeRosterShare(extractTeamCode(text));
    if (!roster) return false;
    successFeedback();
    setWrongCodes(0);
    setCodeError(null);
    // The same tidying the team gets when it is saved (a code made by hand can have empty unit
    // words, for instance), so the sheet describes exactly the team that would be created.
    setResult(normalizeRules(roster));
    return true;
  };

  const onCameraCode = (data: string) => {
    if (data === lastScan.current.data && Date.now() < lastScan.current.ignoreUntil) return;
    // The camera can report the same code once more before it is told to stop: without the
    // short pause the result would be set (and the phone would buzz) twice.
    if (acceptCode(data)) lastScan.current = { data, ignoreUntil: Date.now() + ACCEPT_PAUSE_MS };
    else setWrongCodes((n) => n + 1);
  };

  const closeResult = () => {
    // The camera is usually still pointing at the code. Without a short pause the result
    // would pop straight back up, and closing it would seem not to work.
    lastScan.current = { ...lastScan.current, ignoreUntil: Date.now() + REOPEN_PAUSE_MS };
    setResult(null);
  };

  const submitCode = (text: string) => {
    if (text.trim() === '') setCodeError('Paste the code first.');
    else if (!acceptCode(text)) setCodeError(NOT_A_CODE);
  };

  const pasteFromClipboard = async () => {
    let copied = '';
    try {
      copied = await Clipboard.getStringAsync();
    } catch {
      toast({ message: 'The clipboard could not be read. Press and hold in the box, then choose Paste.' });
      return;
    }
    if (copied.trim() === '') {
      toast({ message: 'There is nothing to paste yet. Copy the code first.' });
      return;
    }
    // A whole message can be on the clipboard; keep what the box itself would accept.
    const pasted = extractTeamCode(copied).slice(0, MAX_CODE_LENGTH);
    setCode(pasted);
    submitCode(pasted);
  };

  const split = result && target ? splitNewPlayers(result.players, target.players) : null;
  const nameTaken =
    result != null && (teams.data ?? []).some((team) => nameKey(team.name) === nameKey(result.teamName));

  const addToTeam = async () => {
    if (!target || !split || split.fresh.length === 0 || working.current) return;
    working.current = true;
    setSaving('add');
    try {
      const added = await addPlayers(db, target.team.id, split.fresh);
      successFeedback();
      const skipped =
        split.already > 0 ? ` (${split.already} ${split.already === 1 ? 'was' : 'were'} already on the team)` : '';
      toast({
        message: `Added ${formatCount(added.length, 'player', 'players')}${skipped}`,
        tone: 'success',
        icon: 'checkmark-circle',
      });
      setResult(null);
      // Back to the team itself, also when this screen was opened from "Add players".
      router.dismissTo({ pathname: '/team/[teamId]', params: { teamId: target.team.id } });
    } catch (e) {
      toast({ message: errorText(e, 'The players could not be added. Please try again.'), tone: 'danger' });
    } finally {
      working.current = false;
      setSaving(null);
    }
  };

  const createTeam = async () => {
    if (!result || working.current) return;
    working.current = true;
    setSaving('create');
    try {
      const { team, added } = await createTeamFromShare(db, result);
      successFeedback();
      toast({
        message: `Added ${team.name} with ${formatCount(added, 'player', 'players')}`,
        tone: 'success',
        icon: 'checkmark-circle',
      });
      setResult(null);
      router.replace({ pathname: '/team/[teamId]', params: { teamId: team.id } });
    } catch (e) {
      toast({ message: errorText(e, 'The team could not be added. Please try again.'), tone: 'danger' });
    } finally {
      working.current = false;
      setSaving(null);
    }
  };

  const pasting = mode === 'paste' || cameraBroken;

  return (
    <Screen
      title="Team code"
      subtitle={target ? `Adding players to ${target.team.name}` : undefined}
      onBack={() => {
        if (router.canGoBack()) router.back();
        else if (target) router.replace({ pathname: '/team/[teamId]', params: { teamId: target.team.id } });
        else router.replace('/');
      }}
      testID="scan-screen"
      footer={
        pasting ? (
          <Button
            title="Use this code"
            icon="checkmark"
            size="lg"
            fullWidth
            onPress={() => submitCode(code)}
            testID="scan-code-submit"
          />
        ) : undefined
      }>
      <View style={styles.body}>
        {pasting ? (
          <>
            {cameraBroken ? (
              <Banner
                tone="warning"
                icon="videocam-off-outline"
                title="The camera could not be started"
                message="Ask the other coach to send you the code as text, then paste it here."
                testID="scan-camera-broken"
              />
            ) : null}
            <AppText color="textSecondary">
              The other coach opens their team, taps Share, then &quot;Copy the code as text&quot; and sends it to you
              in a message. Copy it from the message and paste it here.
            </AppText>
            <TextField
              label="Team code"
              value={code}
              onChangeText={(value) => {
                setCode(value);
                setCodeError(null);
              }}
              multiline
              numberOfLines={5}
              maxLength={MAX_CODE_LENGTH}
              placeholder={`${ROSTER_SHARE_PREFIX}...`}
              help={`The code starts with ${ROSTER_SHARE_PREFIX}`}
              error={codeError}
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              testID="scan-code-input"
            />
            <Button
              title="Paste from clipboard"
              variant="secondary"
              icon="clipboard-outline"
              onPress={() => void pasteFromClipboard()}
              testID="scan-clipboard"
            />
          </>
        ) : (
          <>
            <CodeCamera paused={result != null} onCode={onCameraCode} onBroken={() => setCameraBroken(true)} />
            {wrongCodes > 0 ? (
              <View style={styles.wrong} accessibilityLiveRegion="polite" testID="scan-error">
                <Icon name="alert-circle" size={20} color="danger" />
                <AppText variant="bodyStrong" color="danger">
                  {NOT_A_CODE}
                </AppText>
              </View>
            ) : null}
          </>
        )}

        {cameraBroken ? null : (
          <Button
            title={mode === 'paste' ? 'Scan with the camera instead' : 'Paste a code instead'}
            variant={mode === 'paste' ? 'ghost' : 'secondary'}
            icon={mode === 'paste' ? 'camera-outline' : 'clipboard-outline'}
            onPress={() => setMode(mode === 'paste' ? 'camera' : 'paste')}
            testID="scan-paste-toggle"
          />
        )}
      </View>

      {result ? (
        <ScanResultSheet
          roster={result}
          target={target?.team ?? null}
          fresh={split?.fresh ?? []}
          already={split?.already ?? 0}
          nameTaken={nameTaken}
          saving={saving}
          onAddPlayers={() => void addToTeam()}
          onCreateTeam={() => void createTeam()}
          onClose={closeResult}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: Spacing.lg },
  wrong: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Spacing.sm },
});
