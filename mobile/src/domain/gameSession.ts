/**
 * Instant ("optimistic") versions of the game-day actions.
 *
 * On game day a coach taps quickly and cannot wait for the database, so the
 * screen applies each action to its in-memory copy of the game first and
 * saves it in the background. These pure functions are that in-memory half;
 * each mirrors the matching function in src/db/repos/games.ts exactly, and
 * the tests check that the two always agree.
 */
import type { GameDetail, GamePlayer, GamePlayerStatus, ID, Play } from './types';

/** Longest reason kept for an absent / excused player (same limit as the database). */
const MAX_NOTE_LENGTH = 80;

/** Cut a note to the limit without leaving half an emoji or a dangling space. */
function clampNote(text: string): string {
  if (text.length <= MAX_NOTE_LENGTH) return text;
  const cut = text.slice(0, MAX_NOTE_LENGTH);
  const last = cut.charCodeAt(cut.length - 1);
  return (last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut).trimEnd();
}

function mapPlayers(detail: GameDetail, fn: (p: GamePlayer) => GamePlayer): GameDetail {
  let changed = false;
  const players = detail.players.map((p) => {
    const next = fn(p);
    if (next !== p) changed = true;
    return next;
  });
  return changed ? { ...detail, players } : detail;
}

/** Ids of the players a play would be credited to right now. */
export function onFieldIds(detail: GameDetail): ID[] {
  return detail.players.filter((p) => p.onField && p.status !== 'absent').map((p) => p.playerId);
}

/** Check or uncheck players. Absent players cannot be checked, and a finished game is left alone. */
export function applySetOnField(detail: GameDetail, playerIds: readonly ID[], onField: boolean): GameDetail {
  if (detail.game.status !== 'live') return detail;
  const ids = new Set(playerIds);
  return mapPlayers(detail, (p) => {
    if (!ids.has(p.playerId) || p.onField === onField) return p;
    if (onField && p.status === 'absent') return p;
    return { ...p, onField };
  });
}

/** Flip one player on or off the field. */
export function applyToggle(detail: GameDetail, playerId: ID): GameDetail {
  const player = detail.players.find((p) => p.playerId === playerId);
  if (!player) return detail;
  return applySetOnField(detail, [playerId], !player.onField);
}

/** Put exactly these players on the field and take everyone else off. A finished game is left alone. */
export function applyReplaceOnField(detail: GameDetail, playerIds: readonly ID[]): GameDetail {
  if (detail.game.status !== 'live') return detail;
  const ids = new Set(playerIds);
  return mapPlayers(detail, (p) => {
    const onField = ids.has(p.playerId) && p.status !== 'absent';
    return p.onField === onField ? p : { ...p, onField };
  });
}

/**
 * Count one play for everyone on the field. Returns the same object when
 * nobody is on the field (nothing to count) or the game has ended.
 */
export function applyCountPlay(detail: GameDetail, playId: ID, now: number): GameDetail {
  if (detail.game.status !== 'live') return detail;
  const ids = onFieldIds(detail);
  if (ids.length === 0) return detail;
  const credited = new Set(ids);
  const period = detail.game.currentPeriod;
  const byPeriod = { ...detail.byPeriod };
  for (const id of ids) {
    const counts = byPeriod[id] ?? {};
    byPeriod[id] = { ...counts, [period]: (counts[period] ?? 0) + 1 };
  }
  const play: Play = {
    id: playId,
    gameId: detail.game.id,
    seq: detail.totalPlays + 1,
    period,
    createdAt: now,
    playerIds: ids,
  };
  return {
    ...detail,
    players: detail.players.map((p) => (credited.has(p.playerId) ? { ...p, counted: p.counted + 1 } : p)),
    totalPlays: detail.totalPlays + 1,
    lastPlay: play,
    byPeriod,
  };
}

/**
 * Take back the most recent play. Needs `detail.lastPlay`; afterwards
 * `lastPlay` is null until the game is next read from the database (the play
 * before it is not held in memory).
 */
export function applyUndo(detail: GameDetail): GameDetail {
  const play = detail.lastPlay;
  if (detail.game.status !== 'live' || !play) return detail;
  const credited = new Set(play.playerIds);
  const byPeriod = { ...detail.byPeriod };
  for (const id of play.playerIds) {
    const counts = { ...(byPeriod[id] ?? {}) };
    const left = (counts[play.period] ?? 0) - 1;
    if (left > 0) counts[play.period] = left;
    else delete counts[play.period];
    byPeriod[id] = counts;
  }
  return {
    ...detail,
    players: detail.players.map((p) => {
      const counted = credited.has(p.playerId) ? Math.max(0, p.counted - 1) : p.counted;
      // A negative correction can never be larger than the plays that are left.
      const adjustment = p.adjustment < 0 ? Math.max(p.adjustment, -counted) : p.adjustment;
      return counted === p.counted && adjustment === p.adjustment ? p : { ...p, counted, adjustment };
    }),
    totalPlays: Math.max(0, detail.totalPlays - 1),
    lastPlay: null,
    byPeriod,
  };
}

/** Nudge a player's total up or down; the total never goes below zero. */
export function applyAdjust(detail: GameDetail, playerId: ID, delta: number): GameDetail {
  if (detail.game.status !== 'live') return detail;
  return mapPlayers(detail, (p) => {
    if (p.playerId !== playerId) return p;
    // NaN and infinity are not corrections.
    const step = Number.isFinite(delta) ? Math.round(delta) : 0;
    // Start from the total the coach can see (which is never below zero).
    const current = Math.max(-p.counted, p.adjustment);
    const adjustment = Math.max(-p.counted, current + step);
    return adjustment === p.adjustment ? p : { ...p, adjustment };
  });
}

/** Mark a player present, absent or excused. Anyone not "active" comes off the field. */
export function applyStatus(detail: GameDetail, playerId: ID, status: GamePlayerStatus, note = ''): GameDetail {
  if (detail.game.status !== 'live') return detail;
  return mapPlayers(detail, (p) => {
    if (p.playerId !== playerId) return p;
    return {
      ...p,
      status,
      statusNote: status === 'active' ? '' : clampNote(note.trim()),
      onField: status === 'active' ? p.onField : false,
    };
  });
}

/** Move to another quarter / inning / half (clamped by the caller). */
export function applyPeriod(detail: GameDetail, period: number): GameDetail {
  if (detail.game.status !== 'live' || detail.game.currentPeriod === period) return detail;
  return { ...detail, game: { ...detail.game, currentPeriod: period } };
}
