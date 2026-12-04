/**
 * Small pure helpers shared by the roster screens (import, share, team code):
 * deciding whether an incoming player is already on a team, and turning a team
 * into the things that get shared.
 */
import type { AppDatabase } from '@/db/database';
import { cleanDraft, insertPlayerTx } from '@/db/repos/players';
import { insertTeamTx } from '@/db/repos/teams';
import { ROSTER_SHARE_PREFIX, type SharedRoster } from '@/domain/rosterShare';
import { getSportPreset } from '@/domain/sports';
import { formatCount } from '@/domain/stats';
import type { CountingRules, Player, PlayerDraft, Team } from '@/domain/types';

/** Jersey number as it is compared between players: tidy and case-blind ("7a" = "7A"). */
export function numberKey(number: string): string {
  return cleanDraft({ name: '', number }).number.toLowerCase();
}

/** Name as it is compared between players: tidy spacing, case-blind. */
export function nameKey(name: string): string {
  return cleanDraft({ name, number: '' }).name.toLowerCase();
}

/**
 * Two players are "the same player" when the name (ignoring case and extra
 * spaces) and the jersey number both match. Anything looser would silently
 * drop a real second "Sam" from a roster.
 */
export function playerKey(player: PlayerDraft): string {
  return `${nameKey(player.name)}|${numberKey(player.number)}`;
}

export interface NewPlayerSplit {
  /** Players that are not on the team yet, in their original order. */
  fresh: PlayerDraft[];
  /** How many incoming players were left out because they are already on the team. */
  already: number;
}

/** Separate an incoming roster into players to add and players the team already has. */
export function splitNewPlayers(incoming: readonly PlayerDraft[], existing: readonly PlayerDraft[]): NewPlayerSplit {
  const onTeam = new Set(existing.map(playerKey));
  const fresh: PlayerDraft[] = [];
  let already = 0;
  for (const player of incoming) {
    const clean = cleanDraft(player);
    // Rows with neither a name nor a number would be skipped when saving, so do not count them.
    if (!clean.name && !clean.number) continue;
    if (onTeam.has(playerKey(clean))) already += 1;
    else fresh.push({ name: clean.name, number: clean.number });
  }
  return { fresh, already };
}

/** Everything another phone needs to make its own copy of a team. */
export function teamToSharedRoster(team: Team, players: readonly Player[]): SharedRoster {
  return {
    teamName: team.name,
    sportKey: team.sportKey,
    color: team.color,
    unitSingular: team.unitSingular,
    unitPlural: team.unitPlural,
    minPlays: team.minPlays,
    fieldSize: team.fieldSize,
    periodName: team.periodName,
    periodCount: team.periodCount,
    players: players.map((p) => ({ number: p.number, name: p.name })),
  };
}

/** "#12 Sam Carter", or just the name for a player without a number. */
export function playerLine(player: PlayerDraft): string {
  const number = player.number.trim();
  return number ? `#${number} ${player.name}` : player.name;
}

/** The roster as plain text for a message or an email: the team name, then one player per line. */
export function rosterAsText(teamName: string, players: readonly PlayerDraft[]): string {
  return [teamName, ...players.map(playerLine)].join('\n');
}

/** The counting rule in a few words: "min 8 plays", or "no minimum" when none is set. */
export function describeRule(rules: Pick<CountingRules, 'minPlays' | 'unitSingular' | 'unitPlural'>): string {
  if (rules.minPlays <= 0) return 'no minimum';
  return `min ${formatCount(rules.minPlays, rules.unitSingular, rules.unitPlural)}`;
}

/** "🏈 Tackle football" - the sport a shared roster was set up for. */
export function sportLabel(sportKey: string): string {
  const preset = getSportPreset(sportKey);
  return `${preset.emoji} ${preset.name}`;
}

/**
 * Make a new team from a scanned or pasted team code. The team and its players
 * are saved together, so a failure half-way can never leave an empty team behind.
 */
export function createTeamFromShare(db: AppDatabase, roster: SharedRoster): Promise<{ team: Team; added: number }> {
  return db.write(['teams', 'players', 'games'], async (tx) => {
    const team = await insertTeamTx(tx, {
      name: roster.teamName,
      sportKey: roster.sportKey,
      color: roster.color,
      unitSingular: roster.unitSingular,
      unitPlural: roster.unitPlural,
      minPlays: roster.minPlays,
      fieldSize: roster.fieldSize,
      periodName: roster.periodName,
      periodCount: roster.periodCount,
    });
    let added = 0;
    for (const player of roster.players) {
      const clean = cleanDraft(player);
      if (!clean.name && !clean.number) continue;
      await insertPlayerTx(tx, team.id, clean);
      added += 1;
    }
    return { team, added };
  });
}

/**
 * Where the `{ ... }` that opens at or after `from` ends (the index just past
 * its closing brace), or -1 when the text does not hold one complete object
 * there. Braces inside quoted text - a team called "The {A} Team" - do not count.
 */
function endOfObject(text: string, from: number): number {
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') quoted = false;
    } else if (ch === '"') {
      if (depth === 0) return -1;
      quoted = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i + 1;
      if (depth < 0) return -1;
    } else if (depth === 0 && ch.trim() !== '') {
      // Something other than "{" follows the prefix: not a code.
      return -1;
    }
  }
  return -1;
}

/**
 * Pick the team code out of whatever was pasted. Coaches often paste the whole
 * message ("Here is the roster: MPT1:{...} see you Saturday :}"), so everything
 * before the code and after the brace that closes it is ignored - whatever the
 * rest of the message contains.
 */
export function extractTeamCode(text: string): string {
  const first = text.indexOf(ROSTER_SHARE_PREFIX);
  if (first < 0) return text.trim();
  // The prefix can also turn up in the message itself ("the code starts with MPT1: ..."),
  // so take the first place where a complete code follows it.
  for (let start = first; start >= 0; start = text.indexOf(ROSTER_SHARE_PREFIX, start + 1)) {
    const end = endOfObject(text, start + ROSTER_SHARE_PREFIX.length);
    if (end > 0) return text.slice(start, end);
  }
  // Cut short or damaged: hand over what there is, and the reader will turn it down.
  return text.slice(first).trim();
}
