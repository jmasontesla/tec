import { TEAM_COLORS } from '@/constants/theme';
import { SPORT_PRESETS, getSportPreset } from '@/domain/sports';

import {
  cleanTeamName,
  cleanUnitWord,
  hasUnsavedWork,
  isCustomPeriod,
  isCustomUnit,
  isValidTeamName,
  minimumLabel,
  newTeamDraft,
  periodWord,
  presetRules,
  presetSummary,
  ruleSummary,
  sameDraft,
  teamSubtitle,
} from '../teamDraft';

describe('team draft', () => {
  test('a new draft starts from the sport preset with no name', () => {
    const draft = newTeamDraft('baseball');
    const preset = getSportPreset('baseball');
    expect(draft).toMatchObject({ name: '', sportKey: 'baseball', color: TEAM_COLORS[0], ...presetRules(preset) });
  });

  test('every preset produces a rule that can be described', () => {
    for (const preset of SPORT_PRESETS) {
      const summary = ruleSummary(presetRules(preset));
      expect(summary.title.length).toBeGreaterThan(10);
      expect(summary.details).toContain('in a game');
      expect(presetSummary(preset)).not.toContain('undefined');
    }
  });

  test('a preset is described in one line, with the game length kept apart from the minimum', () => {
    expect(presetSummary(getSportPreset('soccer'))).toBe(
      'at least 2 quarters per player, 7 on the field, 4 quarters in a game'
    );
    expect(presetSummary(getSportPreset('other'))).toBe('at least 10 plays per player, 4 periods in a game');
  });

  test('names are trimmed and must not be blank', () => {
    expect(cleanTeamName('  Tigers   10U ')).toBe('Tigers 10U');
    expect(isValidTeamName('   ')).toBe(false);
    expect(isValidTeamName(' T ')).toBe(true);
  });

  test('sameDraft ignores surrounding spaces in the name only', () => {
    const a = { ...newTeamDraft(), name: 'Tigers' };
    expect(sameDraft(a, { ...a, name: ' Tigers ' })).toBe(true);
    expect(sameDraft(a, { ...a, minPlays: a.minPlays + 1 })).toBe(false);
    expect(sameDraft(a, { ...a, fieldSize: null })).toBe(false);
  });

  test('a new team is only "unsaved work" once it has a name or a changed rule', () => {
    const initial = newTeamDraft();
    expect(hasUnsavedWork(initial, initial, 'new')).toBe(false);
    // picking another sport or colour is not worth a "discard?" question
    expect(hasUnsavedWork(newTeamDraft('soccer', TEAM_COLORS[3]), initial, 'new')).toBe(false);
    expect(hasUnsavedWork({ ...initial, name: 'T' }, initial, 'new')).toBe(true);
    expect(hasUnsavedWork({ ...initial, minPlays: initial.minPlays + 1 }, initial, 'new')).toBe(true);
  });

  test('an existing team is "unsaved work" as soon as anything differs', () => {
    const saved = { ...newTeamDraft(), name: 'Tigers' };
    expect(hasUnsavedWork(saved, saved, 'edit')).toBe(false);
    expect(hasUnsavedWork({ ...saved, color: TEAM_COLORS[2] }, saved, 'edit')).toBe(true);
    expect(hasUnsavedWork({ ...saved, sportKey: 'soccer' }, saved, 'edit')).toBe(true);
  });
});

describe('rule wording', () => {
  test('units and periods', () => {
    expect(isCustomUnit('play')).toBe(false);
    expect(isCustomUnit('touch')).toBe(true);
    expect(cleanUnitWord('  Jam  Session ')).toBe('jam session');
    expect(isCustomPeriod('Quarter')).toBe(false);
    expect(isCustomPeriod('Round')).toBe(true);
    expect(periodWord('Quarter', 4)).toBe('Quarters');
    expect(periodWord('Half', 2)).toBe('Halves');
    expect(periodWord('Half', 1)).toBe('Half');
    expect(periodWord('', 3)).toBe('Periods');
  });

  test('minimum label and subtitle', () => {
    const rules = { minPlays: 8, unitSingular: 'play', unitPlural: 'plays' };
    expect(minimumLabel(rules)).toBe('min 8 plays');
    expect(minimumLabel({ ...rules, minPlays: 1 })).toBe('min 1 play');
    expect(minimumLabel({ ...rules, minPlays: 0 })).toBe('no minimum');
    expect(teamSubtitle({ ...rules, sportKey: 'football' })).toMatch(/Tackle football · min 8 plays$/);
  });

  test('a subtitle too long for its header puts the minimum first, where it cannot be cut off', () => {
    const team = { minPlays: 8, unitSingular: 'play', unitPlural: 'plays', sportKey: 'football' };
    const whole = teamSubtitle(team);
    const length = Array.from(whole).length;
    expect(teamSubtitle(team, length)).toBe(whole);
    expect(teamSubtitle(team, length - 1)).toMatch(/ min 8 plays · Tackle football$/);
    // same emoji in front either way
    expect(Array.from(teamSubtitle(team, 0))[0]).toBe(Array.from(whole)[0]);
  });

  test('rule summary reads as a sentence', () => {
    const base = { unitSingular: 'play', unitPlural: 'plays', periodName: 'Quarter', periodCount: 4 };
    expect(ruleSummary({ ...base, minPlays: 8, fieldSize: 11 })).toEqual({
      title: 'Every player at the game gets at least 8 plays.',
      details: '11 players on the field at once · 4 quarters in a game',
    });
    expect(ruleSummary({ ...base, minPlays: 0, fieldSize: null, periodCount: 1 })).toEqual({
      title: 'No minimum. MinPlay just counts plays for every player.',
      details: '1 quarter in a game',
    });
  });
});
