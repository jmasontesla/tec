/**
 * Core domain types. These are plain data shapes shared by the database layer,
 * the pure domain logic and the UI. No React / Expo imports belong in here.
 */

export type ID = string;

/** How a team counts participation ("plays", "innings", "quarters", ...). */
export interface CountingRules {
  /** Singular noun for the thing being counted, lower case. e.g. "play" */
  unitSingular: string;
  /** Plural noun, lower case. e.g. "plays" */
  unitPlural: string;
  /** Minimum number of units every eligible player must reach in a game. */
  minPlays: number;
  /** How many players are on the field / court at once. null = don't check. */
  fieldSize: number | null;
  /** Name of a game segment, capitalised. e.g. "Quarter", "Inning", "Half" */
  periodName: string;
  /** How many segments a regulation game has. */
  periodCount: number;
}

export interface Team extends CountingRules {
  id: ID;
  name: string;
  /** Key of the sport preset this team was created from (see sports.ts). */
  sportKey: string;
  /** Accent colour (hex) used for the team badge. */
  color: string;
  createdAt: number;
  updatedAt: number;
}

/** A team plus the roll-up numbers shown on the home screen. */
export interface TeamSummary extends Team {
  playerCount: number;
  gameCount: number;
  /** The id of this team's unfinished game, if there is one. */
  liveGameId: ID | null;
}

export interface Player {
  id: ID;
  teamId: ID;
  name: string;
  /** Jersey number, kept as text so "00", "7A" or "" all work. */
  number: string;
  note: string;
  /** Set when a player with game history is removed from the roster. */
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

/** The fields a user supplies when adding or importing a player. */
export interface PlayerDraft {
  name: string;
  number: string;
  note?: string;
}

/** A saved group of players that can be put on the field with one tap. */
export interface Lineup {
  id: ID;
  teamId: ID;
  name: string;
  sortOrder: number;
  playerIds: ID[];
  createdAt: number;
  updatedAt: number;
}

export type GameStatus = 'live' | 'final';

export interface Game extends CountingRules {
  id: ID;
  teamId: ID;
  opponent: string;
  /** Local calendar date of the game, "YYYY-MM-DD". */
  gameDate: string;
  /** 1-based segment currently being played. */
  currentPeriod: number;
  status: GameStatus;
  notes: string;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
}

/** A game plus the roll-up numbers shown in game lists. */
export interface GameSummary extends Game {
  teamName: string;
  teamColor: string;
  totalPlays: number;
  /** Players who are expected to meet the minimum (status "active"). */
  eligibleCount: number;
  /** Eligible players who have reached the minimum. */
  metCount: number;
}

/**
 * - active: at the game and expected to reach the minimum
 * - absent: not at the game; excluded from the minimum
 * - exempt: at the game but excused (injury, illness, discipline ...); excluded
 */
export type GamePlayerStatus = 'active' | 'absent' | 'exempt';

/** One player's line in one game, including the running count. */
export interface GamePlayer {
  gameId: ID;
  playerId: ID;
  /** Name and number are copied when the game is created so that old reports
   *  do not change when the roster is edited later. */
  name: string;
  number: string;
  status: GamePlayerStatus;
  /** Free-text reason for an absent / exempt status. */
  statusNote: string;
  /** True while the player is checked as being on the field. */
  onField: boolean;
  /** Manual correction added to the counted plays (may be negative). */
  adjustment: number;
  /** Number of recorded plays this player was on the field for. */
  counted: number;
}

export interface Play {
  id: ID;
  gameId: ID;
  /** 1-based order of the play within the game. */
  seq: number;
  period: number;
  createdAt: number;
  playerIds: ID[];
}

/** Everything the game-day screen needs, loaded in one go. */
export interface GameDetail {
  game: Game;
  team: Team;
  players: GamePlayer[];
  /** Total number of recorded plays. */
  totalPlays: number;
  /** The most recent play, used for undo. */
  lastPlay: Play | null;
  lineups: Lineup[];
  /** counted plays per player per period: byPeriod[playerId][period] */
  byPeriod: Record<ID, Record<number, number>>;
}

export interface AppSettings {
  /** Vibrate on taps in the game screen. */
  haptics: boolean;
  /** Keep the screen on while a game is open. */
  keepAwake: boolean;
  /** Colour scheme preference. */
  theme: 'system' | 'light' | 'dark';
  /** How the game screen orders players. */
  gameSort: 'number' | 'name' | 'needs';
  /** Game screen layout. */
  gameLayout: 'grid' | 'list';
  /** Set once the user has dismissed the first-run tips. */
  onboarded: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  haptics: true,
  keepAwake: true,
  theme: 'system',
  gameSort: 'number',
  gameLayout: 'grid',
  onboarded: false,
};
