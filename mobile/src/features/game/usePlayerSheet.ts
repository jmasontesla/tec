import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { Platform, type GestureResponderEvent } from 'react-native';

import { useDialogs } from '@/components/ui';
import type { GamePlayer, GamePlayerStatus, ID } from '@/domain/types';
import { tapFeedback } from '@/lib/haptics';

import type { GameSessionController } from './GameSessionController';
import { firstName } from './gameView';
import { afterOverlayCloses } from './overlays';

/**
 * In a browser on a touch screen, lifting the finger after pressing and holding also sends a "click"
 * to whatever is under the finger by then: the sheet that has just opened, or the dimmed area around
 * it. Without a guard the sheet would close the moment it appeared, or the button that happened to
 * appear under the finger (add one, absent...) would be pressed. Anything the sheet is asked to do
 * this soon after a finger lifted off a player is that stray click, not the coach. (The real app on a
 * phone or tablet does not send it, and neither does a mouse.)
 */
const STRAY_CLICK_MS = 250;

interface SheetState {
  playerId: ID;
  visible: boolean;
}

/**
 * State and actions for the player sheet (opened by pressing and holding a
 * player): correcting the count, marking the player absent or excused with an
 * optional reason, and jumping to the roster to fix a name or number.
 */
export function usePlayerSheet(controller: GameSessionController) {
  const router = useRouter();
  const { prompt } = useDialogs();
  // The player stays set while the sheet is hidden, so it can come back after the "why?" question.
  const [sheet, setSheet] = useState<SheetState | null>(null);

  const find = (playerId: ID): GamePlayer | null =>
    controller.getSnapshot().detail?.players.find((p) => p.playerId === playerId) ?? null;

  // When a finger last lifted off a player in the browser build; only ever read inside the sheet's actions.
  const touchEndedAt = useRef(0);

  const open = (playerId: ID) => setSheet({ playerId, visible: true });

  /** The press on a player ended. Only a finger on a browser's touch screen is followed by a stray click. */
  const released = (event: GestureResponderEvent) => {
    if (Platform.OS !== 'web') return;
    // The browser build passes the page's own event along, which says what ended the press.
    const kind: unknown = (event?.nativeEvent as { type?: unknown } | undefined)?.type;
    if (typeof kind === 'string' && kind.startsWith('touch')) touchEndedAt.current = Date.now();
  };

  const isStrayClick = () => Platform.OS === 'web' && Date.now() - touchEndedAt.current < STRAY_CLICK_MS;

  const close = () => {
    if (isStrayClick()) return;
    setSheet((current) => (current ? { ...current, visible: false } : current));
  };

  const adjust = (delta: 1 | -1) => {
    if (!sheet || isStrayClick()) return;
    controller.adjust(sheet.playerId, delta);
    tapFeedback();
  };

  /**
   * Ask why a player is absent or excused. The player sheet steps aside first:
   * iOS cannot show a second panel on top of one that is already open.
   */
  const askReason = async (playerId: ID, status: Exclude<GamePlayerStatus, 'active'>) => {
    const player = find(playerId);
    if (!player) return;
    setSheet({ playerId, visible: false });
    await afterOverlayCloses();
    const who = firstName(player.name) || 'this player';
    const note = await prompt({
      title: status === 'absent' ? `Why is ${who} absent?` : `Why is ${who} excused?`,
      message: 'Optional. The reason is shown on the game report.',
      label: 'Reason',
      placeholder: status === 'absent' ? 'e.g. Sick, family trip' : 'e.g. Sore ankle',
      initialValue: player.statusNote,
      maxLength: 80,
      allowEmpty: true,
      confirmLabel: 'Save',
    });
    // Cancel leaves things as they are: the player is already marked, just without a new reason.
    if (note !== null) {
      const current = find(playerId);
      // Saving a status always takes the player off the field. When only the reason of an excused
      // player is being changed, someone who is playing right now must stay on.
      const keepOnField = status === 'exempt' && current?.status === 'exempt' && current.onField;
      controller.setStatus(playerId, status, note);
      if (keepOnField) controller.setOnField([playerId], true);
    }
    await afterOverlayCloses();
    setSheet((current) => (current && current.playerId === playerId ? { playerId, visible: true } : current));
  };

  const changeStatus = (status: GamePlayerStatus) => {
    if (!sheet || isStrayClick()) return;
    const player = find(sheet.playerId);
    if (!player || player.status === status) return;
    // Saved straight away, so the choice sticks even if the coach skips the question that follows.
    controller.setStatus(sheet.playerId, status, status === 'active' ? '' : player.statusNote);
    if (status !== 'active') void askReason(sheet.playerId, status);
  };

  const editReason = () => {
    if (isStrayClick()) return;
    const player = sheet ? find(sheet.playerId) : null;
    if (player && player.status !== 'active') void askReason(player.playerId, player.status);
  };

  const editPlayer = () => {
    const teamId = controller.getSnapshot().detail?.team.id;
    if (!sheet || !teamId || isStrayClick()) return;
    setSheet({ ...sheet, visible: false });
    router.push({ pathname: '/team/[teamId]/player/[playerId]', params: { teamId, playerId: sheet.playerId } });
  };

  return {
    playerId: sheet?.playerId ?? null,
    visible: sheet?.visible ?? false,
    open,
    released,
    close,
    adjust,
    changeStatus,
    editReason,
    editPlayer,
  };
}
