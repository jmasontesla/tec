import { useRouter } from 'expo-router';
import { useState } from 'react';

import { useDialogs } from '@/components/ui';
import { useDb } from '@/db/provider';
import { saveLineup } from '@/db/repos/lineups';
import { onFieldIds } from '@/domain/gameSession';
import { countFeedback, successFeedback, warningFeedback } from '@/lib/haptics';

import type { GameSessionController } from './GameSessionController';
import { shortPlayersMessage } from './gameView';
import { afterOverlayCloses, errorMessage } from './overlays';

/**
 * How long the "took it back" note stays. Toasts sit at the top of the screen, clear of the
 * count button, so this only needs to be long enough to read at a glance - and short enough
 * that it is gone before the next undo.
 */
const UNDO_TOAST_MS = 2000;

/**
 * The game-wide actions behind the bottom bar and the menu: count, undo,
 * finish, reopen, and saving the players on the field as a lineup.
 */
export function useGameActions(controller: GameSessionController) {
  const db = useDb();
  const router = useRouter();
  const { confirm, prompt, toast } = useDialogs();
  const [busy, setBusy] = useState<'finish' | 'reopen' | null>(null);
  const gameId = controller.gameId;

  const count = () => {
    if (controller.countPlay()) countFeedback();
  };

  const undo = () => {
    const before = controller.getSnapshot().detail;
    if (!before || !controller.undo()) return;
    warningFeedback();
    toast({
      message: `Took back ${before.game.unitSingular} ${before.totalPlays}`,
      icon: 'arrow-undo',
      duration: UNDO_TOAST_MS,
    });
  };

  const viewSummary = () => {
    router.push({ pathname: '/game/[gameId]/summary', params: { gameId } });
  };

  /** End the game (after a warning if anyone is still short) and show its summary. */
  const finish = async () => {
    const current = controller.getSnapshot().detail;
    if (!current || busy) return;
    const warning = shortPlayersMessage(current.players, current.game.minPlays);
    if (warning) {
      const go = await confirm({
        title: 'Finish the game?',
        message: `${warning} Finish anyway?`,
        confirmLabel: 'Finish anyway',
        cancelLabel: 'Keep playing',
      });
      if (!go) return;
    }
    setBusy('finish');
    const done = await controller.finish();
    setBusy(null);
    // If it could not be saved the game stays open and the screen shows why.
    if (done) {
      successFeedback();
      router.replace({ pathname: '/game/[gameId]/summary', params: { gameId } });
    }
  };

  const reopen = async () => {
    if (busy) return;
    const go = await confirm({
      title: 'Reopen this game?',
      message: 'You can keep counting and fix mistakes. Finish the game again when you are done.',
      confirmLabel: 'Reopen game',
    });
    if (!go) return;
    setBusy('reopen');
    await controller.reopen();
    setBusy(null);
  };

  /** Remember the players who are on the field right now as a lineup the coach can re-use with one tap. */
  const saveFieldAsLineup = async () => {
    const current = controller.getSnapshot().detail;
    if (!current) return;
    const playerIds = onFieldIds(current);
    if (playerIds.length === 0) {
      toast({ message: "Check who's on the field first, then save them as a lineup." });
      return;
    }
    const name = await prompt({
      title: 'Save this lineup',
      message: `${
        playerIds.length === 1 ? '1 player is' : `${playerIds.length} players are`
      } on the field. Name this group and one tap will put them back on later.`,
      label: 'Lineup name',
      placeholder: 'e.g. Offense, Starters, Kickoff',
      maxLength: 30,
      autoCapitalize: 'words',
      confirmLabel: 'Save lineup',
    });
    if (!name) return;
    const existing = current.lineups.find((l) => l.name.trim().toLowerCase() === name.toLowerCase());
    if (existing) {
      await afterOverlayCloses();
      const replace = await confirm({
        title: `Replace "${existing.name}"?`,
        message: 'You already have a lineup with this name. Replace it with the players on the field now?',
        confirmLabel: 'Replace',
      });
      if (!replace) return;
    }
    try {
      const saved = await saveLineup(db, { id: existing?.id, teamId: current.team.id, name, playerIds });
      toast({ message: `Saved the lineup "${saved.name}"`, tone: 'success', icon: 'checkmark-circle' });
    } catch (error) {
      toast({ message: errorMessage(error), tone: 'danger', icon: 'alert-circle' });
    }
  };

  return { busy, count, undo, viewSummary, finish, reopen, saveFieldAsLineup };
}
