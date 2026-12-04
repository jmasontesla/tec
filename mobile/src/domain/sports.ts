/**
 * Sport presets. Picking a sport when creating a team fills in sensible
 * defaults for what is counted and how many are needed; every value can be
 * changed afterwards, because every league writes its own rules.
 *
 * The defaults come from published league rules where they exist (Pop Warner,
 * AYF, Little League, AYSO, NJB ...) and are only starting points. A preset's
 * `key` is stored with each team, so keys must never be renamed.
 */
import type { CountingRules } from './types';

export interface SportPreset extends CountingRules {
  key: string;
  name: string;
  /** Emoji shown next to the sport. */
  emoji: string;
  /** Minimums that leagues commonly use, offered as one-tap choices next to the minimum. */
  minChoices: readonly number[];
  /** One line of guidance shown under the picker. */
  tip: string;
}

export const SPORT_PRESETS: readonly SportPreset[] = [
  {
    key: 'football',
    name: 'Tackle football',
    emoji: '🏈',
    unitSingular: 'play',
    unitPlural: 'plays',
    minPlays: 15,
    minChoices: [6, 8, 10, 12, 15],
    fieldSize: 11,
    periodName: 'Quarter',
    periodCount: 4,
    tip: 'Tap once per snap. Leagues differ on whether kickoffs, extra points and replayed downs count, so check your rule.',
  },
  {
    key: 'flag-football',
    name: 'Flag football',
    emoji: '🚩',
    unitSingular: 'play',
    unitPlural: 'plays',
    minPlays: 8,
    minChoices: [6, 8, 10, 12],
    fieldSize: 5,
    periodName: 'Half',
    periodCount: 2,
    tip: 'Set "players on the field" to your format (5v5, 7v7 or 8v8). If your league says "half the game", switch the unit to quarters.',
  },
  {
    key: 'baseball',
    name: 'Baseball',
    emoji: '⚾',
    unitSingular: 'inning',
    unitPlural: 'innings',
    minPlays: 2,
    minChoices: [1, 2, 3],
    fieldSize: 9,
    periodName: 'Inning',
    periodCount: 6,
    tip: 'Check who is in the field and tap once per defensive inning. Two innings is six defensive outs.',
  },
  {
    key: 'softball',
    name: 'Softball',
    emoji: '🥎',
    unitSingular: 'inning',
    unitPlural: 'innings',
    minPlays: 2,
    minChoices: [1, 2, 3],
    fieldSize: 9,
    periodName: 'Inning',
    periodCount: 6,
    tip: 'Check who is in the field and tap once per defensive inning. Two innings is six defensive outs.',
  },
  {
    key: 'tball',
    name: 'T-ball / coach pitch',
    emoji: '🧢',
    unitSingular: 'inning',
    unitPlural: 'innings',
    minPlays: 1,
    minChoices: [1, 2],
    fieldSize: 10,
    periodName: 'Inning',
    periodCount: 3,
    tip: 'Everyone usually bats and fields, so use this to make sure each kid gets infield innings.',
  },
  {
    key: 'soccer',
    name: 'Soccer',
    emoji: '⚽',
    unitSingular: 'quarter',
    unitPlural: 'quarters',
    minPlays: 2,
    minChoices: [1, 2, 3],
    fieldSize: 7,
    periodName: 'Quarter',
    periodCount: 4,
    tip: 'Tap once per quarter for everyone who played it. Set "players on the field" to your format: 4, 7, 9 or 11.',
  },
  {
    key: 'basketball',
    name: 'Basketball',
    emoji: '🏀',
    unitSingular: 'quarter',
    unitPlural: 'quarters',
    minPlays: 2,
    minChoices: [1, 2, 3],
    fieldSize: 5,
    periodName: 'Quarter',
    periodCount: 4,
    tip: 'Tap at the end of each quarter for the five who played it. Leagues with shorter segments can change the number of periods.',
  },
  {
    key: 'volleyball',
    name: 'Volleyball',
    emoji: '🏐',
    unitSingular: 'set',
    unitPlural: 'sets',
    minPlays: 1,
    minChoices: [1, 2],
    fieldSize: 6,
    periodName: 'Set',
    periodCount: 3,
    tip: 'Tap once per set for everyone who took the court in it.',
  },
  {
    key: 'lacrosse',
    name: 'Lacrosse',
    emoji: '🥍',
    unitSingular: 'quarter',
    unitPlural: 'quarters',
    minPlays: 2,
    minChoices: [1, 2, 3],
    fieldSize: 10,
    periodName: 'Quarter',
    periodCount: 4,
    tip: 'Tap once per quarter, or switch the unit to shifts if your league counts line changes.',
  },
  {
    key: 'hockey',
    name: 'Hockey',
    emoji: '🏒',
    unitSingular: 'shift',
    unitPlural: 'shifts',
    minPlays: 8,
    minChoices: [6, 8, 10, 12],
    fieldSize: 6,
    periodName: 'Period',
    periodCount: 3,
    tip: 'Save each line as a lineup, then tap once every time a line change goes out.',
  },
  {
    key: 'rugby',
    name: 'Rugby',
    emoji: '🏉',
    unitSingular: 'half',
    unitPlural: 'halves',
    minPlays: 1,
    minChoices: [1, 2],
    fieldSize: 15,
    periodName: 'Half',
    periodCount: 2,
    tip: 'Half-game rule: tap once per half for everyone who played in it.',
  },
  {
    key: 'field-hockey',
    name: 'Field hockey',
    emoji: '🏑',
    unitSingular: 'quarter',
    unitPlural: 'quarters',
    minPlays: 2,
    minChoices: [1, 2, 3],
    fieldSize: 11,
    periodName: 'Quarter',
    periodCount: 4,
    tip: 'Tap at the end of each quarter for everyone who played it.',
  },
  {
    key: 'water-polo',
    name: 'Water polo',
    emoji: '🤽',
    unitSingular: 'quarter',
    unitPlural: 'quarters',
    minPlays: 2,
    minChoices: [1, 2, 3],
    fieldSize: 7,
    periodName: 'Quarter',
    periodCount: 4,
    tip: 'Tap at the end of each quarter for everyone who played it.',
  },
  {
    key: 'ultimate',
    name: 'Ultimate',
    emoji: '🥏',
    unitSingular: 'point',
    unitPlural: 'points',
    minPlays: 6,
    minChoices: [4, 6, 8, 10],
    fieldSize: 7,
    periodName: 'Half',
    periodCount: 2,
    tip: 'Check the line you send out and tap once per point.',
  },
  {
    key: 'kickball',
    name: 'Kickball',
    emoji: '🔴',
    unitSingular: 'inning',
    unitPlural: 'innings',
    minPlays: 2,
    minChoices: [1, 2, 3],
    fieldSize: 10,
    periodName: 'Inning',
    periodCount: 6,
    tip: 'Check who is in the field and tap once per defensive inning.',
  },
  {
    key: 'other',
    name: 'Other sport',
    emoji: '🏅',
    unitSingular: 'play',
    unitPlural: 'plays',
    minPlays: 10,
    minChoices: [],
    fieldSize: null,
    periodName: 'Period',
    periodCount: 4,
    tip: 'Name what you count (plays, shifts, rotations, minutes...) and set your own minimum.',
  },
];

export const DEFAULT_SPORT_KEY = 'football';

export function getSportPreset(key: string): SportPreset {
  return SPORT_PRESETS.find((s) => s.key === key) ?? SPORT_PRESETS[SPORT_PRESETS.length - 1];
}

/** "Tackle football" for a known key, "Other sport" otherwise. */
export function sportName(key: string): string {
  return getSportPreset(key).name;
}

/** Counting units offered as quick picks when customising a team. */
export const UNIT_CHOICES: readonly { singular: string; plural: string }[] = [
  { singular: 'play', plural: 'plays' },
  { singular: 'inning', plural: 'innings' },
  { singular: 'quarter', plural: 'quarters' },
  { singular: 'period', plural: 'periods' },
  { singular: 'half', plural: 'halves' },
  { singular: 'shift', plural: 'shifts' },
  { singular: 'set', plural: 'sets' },
  { singular: 'point', plural: 'points' },
  { singular: 'out', plural: 'outs' },
  { singular: 'at-bat', plural: 'at-bats' },
  { singular: 'rotation', plural: 'rotations' },
  { singular: 'minute', plural: 'minutes' },
];

/** Game segment names offered as quick picks. */
export const PERIOD_CHOICES: readonly string[] = ['Quarter', 'Half', 'Period', 'Inning', 'Set'];

/** Words that are spelled the same for one and for many ("two series"). */
const SAME_IN_PLURAL: ReadonlySet<string> = new Set(['series', 'species']);

/** Best-effort plural for a custom unit the user typed ("rep" -> "reps"). */
export function pluralize(singular: string): string {
  const s = singular.trim().toLowerCase();
  if (!s) return '';
  const known = UNIT_CHOICES.find((u) => u.singular === s);
  if (known) return known.plural;
  if (SAME_IN_PLURAL.has(s)) return s;
  if (/(s|x|z|ch|sh)$/.test(s)) return `${s}es`;
  if (/[^aeiou]y$/.test(s)) return `${s.slice(0, -1)}ies`;
  if (/(?:[^f]fe|[lr]f)$/.test(s)) return s.replace(/fe?$/, 'ves');
  return `${s}s`;
}
