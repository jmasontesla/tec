/**
 * The engine behind the game-day screen.
 *
 * It keeps an in-memory copy of the game that changes the instant the coach
 * taps (so the screen never lags), saves every action to the database in the
 * order it happened, and re-reads the saved game whenever things go quiet so
 * that memory and disk can never drift apart. If a save fails, the next
 * re-read puts the screen back to what is really stored and `error` says why.
 *
 * Plain TypeScript with no React in it, so it can be tested against a real
 * database; `useGameSession` connects it to a screen.
 */
import type { AppDatabase } from '@/db/database';
import {
  adjustPlayer,
  finishGame,
  getGameDetail,
  recordPlay,
  reopenGame,
  replaceOnField,
  setOnField,
  setPeriod,
  setPlayerStatus,
  undoLastPlay,
  updateGame,
  type GamePatch,
} from '@/db/repos/games';
import {
  applyAdjust,
  applyCountPlay,
  applyPeriod,
  applyReplaceOnField,
  applySetOnField,
  applyStatus,
  applyToggle,
  applyUndo,
  onFieldIds,
} from '@/domain/gameSession';
import { MAX_EXTRA_PERIODS } from '@/domain/stats';
import type { GameDetail, GamePlayerStatus, ID } from '@/domain/types';

export interface GameSessionState {
  /** The game as the screen should show it. Null while loading and when the game does not exist. */
  detail: GameDetail | null;
  /** 'loading' until the first read finishes; 'missing' if the game was deleted. */
  phase: 'loading' | 'ready' | 'missing';
  /** Message from the most recent failed save, until `clearError()` or the next successful action. */
  error: string | null;
  /** True while there are actions still being saved. */
  saving: boolean;
}

/** Two "count" taps closer together than this are treated as one (an accidental double tap). */
export const DOUBLE_TAP_GUARD_MS = 400;

type Updater = (detail: GameDetail) => GameDetail;

function messageOf(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'Something went wrong while saving.';
}

export class GameSessionController {
  private state: GameSessionState = { detail: null, phase: 'loading', error: null, saving: false };
  private readonly listeners = new Set<() => void>();
  /** Bumped by every action; a re-read that started before the latest action is thrown away. */
  private version = 0;
  private pending = 0;
  private started = false;
  private unsubscribeDb: (() => void) | null = null;
  private lastCountAt = -Infinity;
  private tempId = 0;
  private settled: (() => void)[] = [];
  private reading = false;
  private readAgain = false;

  constructor(
    private readonly db: AppDatabase,
    readonly gameId: ID,
    private readonly clock: () => number = Date.now
  ) {}

  // -- React glue -----------------------------------------------------------

  readonly getSnapshot = (): GameSessionState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Begin loading and start listening for changes made elsewhere in the app. Safe to call again after `dispose`. */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.unsubscribeDb = this.db.subscribe((topics) => {
      if (topics.has('games') || topics.has('players') || topics.has('lineups') || topics.has('teams')) {
        this.refresh();
      }
    });
    this.refresh();
  }

  dispose(): void {
    this.started = false;
    this.unsubscribeDb?.();
    this.unsubscribeDb = null;
  }

  // -- Internals ------------------------------------------------------------

  private setState(patch: Partial<GameSessionState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of [...this.listeners]) listener();
  }

  /** Re-read the game from the database, unless actions are still being saved (their completion re-reads). */
  private refresh(): void {
    if (this.pending > 0) return;
    if (this.reading) {
      this.readAgain = true;
      return;
    }
    this.reading = true;
    const version = this.version;
    getGameDetail(this.db, this.gameId)
      .then(
        (detail) => {
          // Ignore the result if the coach has tapped since this read began.
          if (version !== this.version || this.pending > 0) return;
          this.setState({ detail, phase: detail ? 'ready' : 'missing', saving: false });
        },
        (error: unknown) => {
          if (version !== this.version || this.pending > 0) return;
          this.setState({ error: messageOf(error), phase: this.state.detail ? 'ready' : 'missing', saving: false });
        }
      )
      .finally(() => {
        this.reading = false;
        if (this.readAgain || version !== this.version) {
          this.readAgain = false;
          this.refresh();
        } else if (this.pending === 0) {
          const waiting = this.settled;
          this.settled = [];
          for (const resolve of waiting) resolve();
        }
      });
  }

  /**
   * Apply an action to the in-memory game right away (when `apply` is given)
   * and save it. Saves run strictly in the order they were requested.
   */
  private run<T>(apply: Updater | null, save: () => Promise<T>): Promise<T | undefined> {
    this.version++;
    this.pending++;
    const detail = this.state.detail;
    const next = apply && detail ? apply(detail) : detail;
    this.setState({ detail: next, saving: true });
    return save()
      .then(
        (value) => {
          if (this.state.error) this.setState({ error: null });
          return value;
        },
        (error: unknown) => {
          this.setState({ error: messageOf(error) });
          return undefined;
        }
      )
      .finally(() => {
        this.pending--;
        if (this.pending === 0) this.refresh();
      });
  }

  private get live(): GameDetail | null {
    const detail = this.state.detail;
    return detail && detail.game.status === 'live' ? detail : null;
  }

  // -- Actions --------------------------------------------------------------

  /** Check / uncheck one player as being on the field. */
  toggle(playerId: ID): void {
    const detail = this.live;
    const player = detail?.players.find((p) => p.playerId === playerId);
    if (!detail || !player || (player.status === 'absent' && !player.onField)) return;
    const onField = !player.onField;
    void this.run(
      (d) => applyToggle(d, playerId),
      () => setOnField(this.db, this.gameId, [playerId], onField)
    );
  }

  /** Check or uncheck several players at once. */
  setOnField(playerIds: readonly ID[], onField: boolean): void {
    if (!this.live || playerIds.length === 0) return;
    void this.run(
      (d) => applySetOnField(d, playerIds, onField),
      () => setOnField(this.db, this.gameId, playerIds, onField)
    );
  }

  /** Put exactly these players on the field (used by saved lineups and "clear"). */
  replaceOnField(playerIds: readonly ID[]): void {
    if (!this.live) return;
    void this.run(
      (d) => applyReplaceOnField(d, playerIds),
      () => replaceOnField(this.db, this.gameId, playerIds)
    );
  }

  /**
   * Count one play for everyone on the field.
   * Returns false (and does nothing) when nobody is on the field, the game has
   * ended, or this is an accidental double tap.
   */
  countPlay(): boolean {
    const detail = this.live;
    if (!detail) return false;
    const ids = onFieldIds(detail);
    if (ids.length === 0) return false;
    const now = this.clock();
    if (now - this.lastCountAt < DOUBLE_TAP_GUARD_MS) return false;
    this.lastCountAt = now;
    const playId = `pending-${++this.tempId}`;
    void this.run(
      (d) => applyCountPlay(d, playId, now),
      () => recordPlay(this.db, this.gameId, ids)
    );
    return true;
  }

  /** Take back the most recent play. Returns false when there is nothing to undo. */
  undo(): boolean {
    const detail = this.live;
    if (!detail || detail.totalPlays === 0) return false;
    // Without the last play in memory the screen simply waits for the database (a few milliseconds).
    void this.run(detail.lastPlay ? applyUndo : null, () => undoLastPlay(this.db, this.gameId));
    return true;
  }

  /** Move to another quarter / inning / half. */
  setPeriod(period: number): void {
    const detail = this.live;
    if (!detail) return;
    const max = detail.game.periodCount + MAX_EXTRA_PERIODS;
    const next = Math.min(max, Math.max(1, Math.round(period)));
    if (next === detail.game.currentPeriod) return;
    void this.run(
      (d) => applyPeriod(d, next),
      () => setPeriod(this.db, this.gameId, next)
    );
  }

  /** Mark a player present ("active"), absent or excused ("exempt") for this game. */
  setStatus(playerId: ID, status: GamePlayerStatus, note = ''): void {
    if (!this.live) return;
    void this.run(
      (d) => applyStatus(d, playerId, status, note),
      () => setPlayerStatus(this.db, this.gameId, playerId, status, note)
    );
  }

  /** Correct a player's total by +1 / -1 (or any whole number). */
  adjust(playerId: ID, delta: number): void {
    if (!this.live || !Number.isFinite(delta) || Math.round(delta) === 0) return;
    void this.run(
      (d) => applyAdjust(d, playerId, delta),
      () => adjustPlayer(this.db, this.gameId, playerId, delta)
    );
  }

  /** Change the opponent, date, minimum, field size or notes. Resolves true when saved. */
  async update(patch: GamePatch): Promise<boolean> {
    const saved = await this.run(null, () => updateGame(this.db, this.gameId, patch));
    return saved !== undefined;
  }

  /** End the game. Waits for every earlier tap to be saved first. Resolves true when done. */
  async finish(): Promise<boolean> {
    const done = await this.run(null, () => finishGame(this.db, this.gameId).then(() => true));
    await this.whenSettled();
    return done === true;
  }

  /** Unlock a finished game. Resolves true when done. */
  async reopen(): Promise<boolean> {
    const done = await this.run(null, () => reopenGame(this.db, this.gameId).then(() => true));
    await this.whenSettled();
    return done === true;
  }

  clearError(): void {
    if (this.state.error) this.setState({ error: null });
  }

  /** Resolves once every action has been saved and the screen shows what is stored. */
  whenSettled(): Promise<void> {
    if (this.pending === 0 && !this.reading && this.state.phase !== 'loading') return Promise.resolve();
    return new Promise((resolve) => {
      this.settled.push(resolve);
      // Make sure something is on its way that will resolve us.
      if (this.pending === 0 && !this.reading) this.refresh();
    });
  }
}
