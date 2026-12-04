/**
 * The values behind the team form (New team / Edit team) and the plain-words
 * text that describes a team's rule. Pure functions - no React in here.
 */
import { APP_NAME } from '@/constants/app';
import { TEAM_COLORS } from '@/constants/theme';
import { MAX_LABEL_LENGTH, MAX_TEAM_NAME_LENGTH, type TeamInput } from '@/db/repos/teams';
import {
  DEFAULT_SPORT_KEY,
  PERIOD_CHOICES,
  UNIT_CHOICES,
  getSportPreset,
  pluralize,
  type SportPreset,
} from '@/domain/sports';
import { capitalize, formatCount } from '@/domain/stats';
import type { CountingRules, Team } from '@/domain/types';

/** What the form edits. Same shape as what the database stores, so it can be saved as it is. */
export type TeamDraft = TeamInput;

/** Limits of the steppers on the form. */
export const MIN_PLAYS_MAX = 99;
export const FIELD_SIZE_MAX = 30;
export const PERIOD_COUNT_MAX = 12;
/** Used when "players on the field" is switched on for a sport that has no usual number. */
export const FALLBACK_FIELD_SIZE = 11;

/** Just the rule part of a sport preset (what is counted, how many, game length). */
export function presetRules(preset: SportPreset): CountingRules {
  return {
    unitSingular: preset.unitSingular,
    unitPlural: preset.unitPlural,
    minPlays: preset.minPlays,
    fieldSize: preset.fieldSize,
    periodName: preset.periodName,
    periodCount: preset.periodCount,
  };
}

/** A blank team with the usual settings for a sport filled in. */
export function newTeamDraft(sportKey: string = DEFAULT_SPORT_KEY, color: string = TEAM_COLORS[0]): TeamDraft {
  const preset = getSportPreset(sportKey);
  return { name: '', sportKey: preset.key, color, ...presetRules(preset) };
}

export function draftFromTeam(team: Team): TeamDraft {
  return {
    name: team.name,
    sportKey: team.sportKey,
    color: team.color,
    unitSingular: team.unitSingular,
    unitPlural: team.unitPlural,
    minPlays: team.minPlays,
    fieldSize: team.fieldSize,
    periodName: team.periodName,
    periodCount: team.periodCount,
  };
}

/** The name as it will be saved. */
export function cleanTeamName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, MAX_TEAM_NAME_LENGTH);
}

export function isValidTeamName(name: string): boolean {
  return cleanTeamName(name).length > 0;
}

/** True when two drafts would save exactly the same team. */
export function sameDraft(a: TeamDraft, b: TeamDraft): boolean {
  return (
    cleanTeamName(a.name) === cleanTeamName(b.name) &&
    a.sportKey === b.sportKey &&
    a.color === b.color &&
    a.unitSingular === b.unitSingular &&
    a.unitPlural === b.unitPlural &&
    a.minPlays === b.minPlays &&
    a.fieldSize === b.fieldSize &&
    a.periodName === b.periodName &&
    a.periodCount === b.periodCount
  );
}

/**
 * Has the coach entered anything worth protecting from an accidental "back"?
 * - Editing: any difference from what is saved.
 * - New team: a name, or a rule changed away from the picked sport's usual
 *   settings. Only tapping a sport or a colour is not worth a "discard?" question.
 */
export function hasUnsavedWork(draft: TeamDraft, initial: TeamDraft, mode: 'new' | 'edit'): boolean {
  if (mode === 'edit') return !sameDraft(draft, initial);
  return !sameDraft(draft, newTeamDraft(draft.sportKey, draft.color));
}

/** True when the unit is not one of the quick picks (the coach typed their own word). */
export function isCustomUnit(unitSingular: string): boolean {
  const unit = unitSingular.trim().toLowerCase();
  return !UNIT_CHOICES.some((choice) => choice.singular === unit);
}

/** Tidy a unit word typed by the coach: lower case, single spaces, not too long. */
export function cleanUnitWord(word: string): string {
  return word.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, MAX_LABEL_LENGTH).trim();
}

/** True when the period name is not one of the quick picks (e.g. it came in with a shared team). */
export function isCustomPeriod(periodName: string): boolean {
  const name = periodName.trim().toLowerCase();
  return !PERIOD_CHOICES.some((choice) => choice.toLowerCase() === name);
}

export function samePeriodName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** "Quarter" for one, "Quarters" for several. */
export function periodWord(periodName: string, count: number): string {
  const name = periodName.trim() || 'Period';
  return count === 1 ? name : capitalize(pluralize(name));
}

/** "min 8 plays" / "no minimum" - the short form shown under a team's name. */
export function minimumLabel(rules: Pick<CountingRules, 'minPlays' | 'unitSingular' | 'unitPlural'>): string {
  return rules.minPlays > 0
    ? `min ${formatCount(rules.minPlays, rules.unitSingular, rules.unitPlural)}`
    : 'no minimum';
}

/**
 * "🏈 Tackle football · min 8 plays" - the line under the team's name.
 *
 * A header shows that line on one row and cuts off whatever does not fit.
 * `roomInCharacters` is roughly how many characters do fit: when the line is
 * longer, the minimum goes first ("🏈 min 8 plays · Tackle football"), so it
 * is the sport's name that gets cut short and never the number the coach
 * opened the team to check.
 */
export function teamSubtitle(
  team: Pick<Team, 'sportKey' | 'minPlays' | 'unitSingular' | 'unitPlural'>,
  roomInCharacters = Number.POSITIVE_INFINITY
): string {
  const sport = getSportPreset(team.sportKey);
  const minimum = minimumLabel(team);
  const line = `${sport.emoji} ${sport.name} · ${minimum}`;
  // Array.from counts an emoji as one character, like the eye does.
  return Array.from(line).length <= roomInCharacters ? line : `${sport.emoji} ${minimum} · ${sport.name}`;
}

/** The rule in one plain sentence plus the details, shown back to the coach under the form. */
export function ruleSummary(rules: CountingRules): { title: string; details: string } {
  const title =
    rules.minPlays > 0
      ? `Every player at the game gets at least ${formatCount(rules.minPlays, rules.unitSingular, rules.unitPlural)}.`
      : `No minimum. ${APP_NAME} just counts ${rules.unitPlural} for every player.`;
  const parts: string[] = [];
  if (rules.fieldSize != null) {
    parts.push(`${formatCount(rules.fieldSize, 'player', 'players')} on the field at once`);
  }
  parts.push(`${rules.periodCount} ${periodWord(rules.periodName, rules.periodCount).toLowerCase()} in a game`);
  return { title, details: capitalize(parts.join(' · ')) };
}

/** One line describing a sport's usual settings, for the "use the usual settings?" question. */
export function presetSummary(preset: SportPreset): string {
  const parts = [
    preset.minPlays > 0
      ? `at least ${formatCount(preset.minPlays, preset.unitSingular, preset.unitPlural)} per player`
      : `counting ${preset.unitPlural} with no minimum`,
  ];
  if (preset.fieldSize != null) parts.push(`${preset.fieldSize} on the field`);
  // "in a game" keeps the game length apart from the minimum when both are counted in quarters.
  parts.push(`${preset.periodCount} ${periodWord(preset.periodName, preset.periodCount).toLowerCase()} in a game`);
  return parts.join(', ');
}

/** Names for the swatches in `TEAM_COLORS`, in the same order (read out by screen readers). */
const COLOR_NAMES = ['Blue', 'Red', 'Green', 'Orange', 'Purple', 'Teal', 'Pink', 'Black', 'Brown', 'Olive', 'Navy', 'Gold'];

export function colorName(index: number): string {
  return COLOR_NAMES[index] ?? `Color ${index + 1}`;
}
