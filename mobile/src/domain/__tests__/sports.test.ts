/**
 * Sport presets: every preset must be something a team can really be created
 * from, and the helpers around them must behave for any input.
 */
import { normalizeRules } from '@/db/repos/teams';

import {
  DEFAULT_SPORT_KEY,
  PERIOD_CHOICES,
  SPORT_PRESETS,
  UNIT_CHOICES,
  getSportPreset,
  pluralize,
  sportName,
} from '../sports';
import { shortPeriodLabel } from '../stats';

describe('SPORT_PRESETS', () => {
  it('offers a choice of sports, each with its own key and name', () => {
    expect(SPORT_PRESETS.length).toBeGreaterThanOrEqual(5);
    const keys = SPORT_PRESETS.map((s) => s.key);
    const names = SPORT_PRESETS.map((s) => s.name);
    expect(new Set(keys).size).toBe(keys.length);
    expect(new Set(names).size).toBe(names.length);
  });

  it('ends with the catch-all "other" preset, which is what unknown keys fall back to', () => {
    expect(SPORT_PRESETS[SPORT_PRESETS.length - 1].key).toBe('other');
    expect(SPORT_PRESETS.filter((s) => s.key === 'other')).toHaveLength(1);
  });

  it('has a default sport that exists', () => {
    expect(SPORT_PRESETS.some((s) => s.key === DEFAULT_SPORT_KEY)).toBe(true);
  });

  describe.each(SPORT_PRESETS.map((preset) => [preset.key, preset] as const))('%s', (_key, preset) => {
    it('has a simple key that is safe in a link or a QR code', () => {
      expect(preset.key).toMatch(/^[a-z][a-z0-9-]*$/);
      expect(preset.key.length).toBeLessThanOrEqual(40);
    });

    it('has a name, an emoji and a tip to show', () => {
      expect(preset.name.trim()).toBe(preset.name);
      expect(preset.name.length).toBeGreaterThan(0);
      expect(preset.emoji.trim().length).toBeGreaterThan(0);
      // Exactly one emoji (one visible character), so the picker lines up.
      expect(Array.from(new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(preset.emoji))).toHaveLength(1);
      expect(preset.tip.trim()).toBe(preset.tip);
      expect(preset.tip.length).toBeGreaterThan(20);
      expect(preset.tip).toMatch(/[.!?]$/);
    });

    it('has lower-case words for what is counted', () => {
      expect(preset.unitSingular).toMatch(/^[a-z][a-z -]*$/);
      expect(preset.unitPlural).toMatch(/^[a-z][a-z -]*$/);
      expect(preset.unitPlural).not.toBe(preset.unitSingular);
      // The plural is the one the app itself would suggest for that word.
      expect(pluralize(preset.unitSingular)).toBe(preset.unitPlural);
    });

    it('has a minimum of at least one', () => {
      expect(Number.isInteger(preset.minPlays)).toBe(true);
      expect(preset.minPlays).toBeGreaterThanOrEqual(1);
      expect(preset.minPlays).toBeLessThanOrEqual(999);
    });

    it('has a field size that is either unknown or a positive whole number', () => {
      if (preset.fieldSize !== null) {
        expect(Number.isInteger(preset.fieldSize)).toBe(true);
        expect(preset.fieldSize).toBeGreaterThanOrEqual(1);
        expect(preset.fieldSize).toBeLessThanOrEqual(99);
      }
      expect(preset.fieldSize === null || typeof preset.fieldSize === 'number').toBe(true);
    });

    it('has a capitalised period name and at least one period', () => {
      expect(preset.periodName).toMatch(/^[A-Z][A-Za-z -]*$/);
      expect(preset.periodName.trim()).toBe(preset.periodName);
      expect(Number.isInteger(preset.periodCount)).toBe(true);
      expect(preset.periodCount).toBeGreaterThanOrEqual(1);
      expect(preset.periodCount).toBeLessThanOrEqual(20);
    });

    it('offers one-tap minimums that are sensible and include its own default', () => {
      const choices = preset.minChoices;
      for (const choice of choices) {
        expect(Number.isInteger(choice)).toBe(true);
        expect(choice).toBeGreaterThanOrEqual(1);
        expect(choice).toBeLessThanOrEqual(999);
      }
      // Smallest first, no repeats.
      expect([...choices]).toEqual([...new Set(choices)].sort((a, b) => a - b));
      if (choices.length > 0) expect(choices).toContain(preset.minPlays);
    });

    it('has a minimum that can be reached in a regulation game when it counts whole periods', () => {
      // e.g. baseball counts innings and a game has 6 of them, so a minimum of 2 innings is reachable.
      if (preset.unitSingular === preset.periodName.toLowerCase()) {
        expect(preset.minPlays).toBeLessThanOrEqual(preset.periodCount);
      }
    });

    it('already fits the limits the database applies to a team', () => {
      expect(normalizeRules(preset)).toEqual(preset);
    });
  });

  it('has keys that differ by more than upper / lower case', () => {
    const keys = SPORT_PRESETS.map((s) => s.key.toLowerCase());
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('getSportPreset', () => {
  it('finds every preset by its key', () => {
    for (const preset of SPORT_PRESETS) expect(getSportPreset(preset.key)).toBe(preset);
  });

  it('falls back to "other" for a key it does not know', () => {
    const other = SPORT_PRESETS[SPORT_PRESETS.length - 1];
    expect(getSportPreset('quidditch')).toBe(other);
    expect(getSportPreset('')).toBe(other);
    expect(getSportPreset('Football')).toBe(other); // keys are case-sensitive
    expect(getSportPreset(' football ')).toBe(other);
    expect(getSportPreset('__proto__')).toBe(other);
    expect(getSportPreset('constructor')).toBe(other);
  });

  it('never returns nothing', () => {
    for (const key of ['', 'x', 'toString', 'football', 'other']) {
      expect(getSportPreset(key)).toEqual(expect.objectContaining({ unitSingular: expect.any(String) }));
    }
  });
});

describe('sportName', () => {
  it('names known sports and calls the rest "Other sport"', () => {
    for (const preset of SPORT_PRESETS) expect(sportName(preset.key)).toBe(preset.name);
    expect(sportName('other')).toBe('Other sport');
    expect(sportName('curling')).toBe('Other sport');
    expect(sportName('')).toBe('Other sport');
  });
});

describe('UNIT_CHOICES and PERIOD_CHOICES', () => {
  it('offer each unit once, in lower case, with a different plural', () => {
    const singulars = UNIT_CHOICES.map((u) => u.singular);
    expect(new Set(singulars).size).toBe(singulars.length);
    for (const unit of UNIT_CHOICES) {
      expect(unit.singular).toMatch(/^[a-z][a-z-]*$/);
      expect(unit.plural).toMatch(/^[a-z][a-z-]*$/);
      expect(unit.plural).not.toBe(unit.singular);
      expect(unit.singular.length).toBeLessThanOrEqual(20);
      expect(unit.plural.length).toBeLessThanOrEqual(20);
    }
  });

  it('offer each period name once, capitalised', () => {
    expect(new Set(PERIOD_CHOICES).size).toBe(PERIOD_CHOICES.length);
    for (const name of PERIOD_CHOICES) {
      expect(name).toMatch(/^[A-Z][A-Za-z -]*$/);
      expect(name.length).toBeLessThanOrEqual(20);
    }
  });

  it('give every period name a distinct short label', () => {
    const labels = PERIOD_CHOICES.map((name) => shortPeriodLabel(name, 1));
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe('pluralize', () => {
  it('returns nothing for nothing', () => {
    expect(pluralize('')).toBe('');
    expect(pluralize('   ')).toBe('');
  });

  it('uses the listed plural for every quick-pick unit', () => {
    for (const unit of UNIT_CHOICES) expect(pluralize(unit.singular)).toBe(unit.plural);
    expect(pluralize('half')).toBe('halves');
    expect(pluralize('at-bat')).toBe('at-bats');
  });

  it('trims and lower-cases what was typed', () => {
    expect(pluralize('  Rep ')).toBe('reps');
    expect(pluralize('PLAY')).toBe('plays');
    expect(pluralize('Shift')).toBe('shifts');
  });

  it.each([
    ['rep', 'reps'],
    ['snap', 'snaps'],
    ['down', 'downs'],
    ['drive', 'drives'],
    ['possession', 'possessions'],
    ['lap', 'laps'],
    ['heat', 'heats'],
    ['race', 'races'],
    ['game', 'games'],
    ['half inning', 'half innings'],
  ])('adds an "s" to an ordinary word: %s -> %s', (singular, plural) => {
    expect(pluralize(singular)).toBe(plural);
  });

  it.each([
    ['pass', 'passes'],
    ['box', 'boxes'],
    ['buzz', 'buzzes'],
    ['pitch', 'pitches'],
    ['match', 'matches'],
    ['touch', 'touches'],
    ['dash', 'dashes'],
    ['rush', 'rushes'],
  ])('adds "es" after s, x, z, ch and sh: %s -> %s', (singular, plural) => {
    expect(pluralize(singular)).toBe(plural);
  });

  it.each([
    ['rally', 'rallies'],
    ['entry', 'entries'],
    ['relay', 'relays'],
    ['play', 'plays'],
    ['day', 'days'],
    ['key', 'keys'],
  ])('turns a consonant + y into "ies" but leaves a vowel + y alone: %s -> %s', (singular, plural) => {
    expect(pluralize(singular)).toBe(plural);
  });

  it.each([
    ['shelf', 'shelves'],
    ['wolf', 'wolves'],
    ['scarf', 'scarves'],
    ['knife', 'knives'],
    ['life', 'lives'],
    ['kickoff', 'kickoffs'],
    ['cliff', 'cliffs'],
    ['roof', 'roofs'],
  ])('handles words that end in f / fe: %s -> %s', (singular, plural) => {
    expect(pluralize(singular)).toBe(plural);
  });

  it('never returns an empty or shorter word for something that was typed', () => {
    for (const word of ['a', 'x', 'y', 'f', 'fe', 'ski', 'bus', 'at bat', 'time-out']) {
      expect(pluralize(word).length).toBeGreaterThanOrEqual(word.length);
    }
  });

  // "Series" is a common thing to count in youth football ("every player gets two series").
  it('leaves "series" alone, because one series and two series are spelled the same', () => {
    expect(pluralize('series')).toBe('series');
  });
});
