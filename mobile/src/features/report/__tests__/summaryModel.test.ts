/**
 * The wording of the on-screen game summary. Reports are built from games
 * played through the real repositories, as the screen does.
 */
import {
  adjustPlayer,
  createGame,
  finishGame,
  getGameDetail,
  recordPlay,
  setPeriod,
  setPlayerStatus,
} from '@/db/repos/games';
import { addPlayers } from '@/db/repos/players';
import { createTeam, type TeamInput } from '@/db/repos/teams';
import { buildGameReport, type GameReport, type ReportRow } from '@/domain/report';
import type { Game } from '@/domain/types';

import { createTestDb, type TestDb } from '../../../../test-utils/nodeSqlite';
import { isCancellation, messageOf } from '../shareErrors';
import {
  breakdownLine,
  correctionSentence,
  groupRows,
  hasNoMinimum,
  metListTitle,
  resultSentence,
  rowBadge,
  rowSubtitle,
  signed,
  verdictFor,
} from '../summaryModel';

const FOOTBALL: TeamInput = {
  name: 'Bulldogs',
  sportKey: 'football',
  color: '#2563EB',
  unitSingular: 'play',
  unitPlural: 'plays',
  minPlays: 3,
  fieldSize: 2,
  periodName: 'Quarter',
  periodCount: 4,
};

const BASEBALL: TeamInput = {
  ...FOOTBALL,
  name: 'Sluggers',
  sportKey: 'baseball',
  unitSingular: 'inning',
  unitPlural: 'innings',
  minPlays: 2,
  periodName: 'Inning',
  periodCount: 6,
};

const NAMES = ['Ava', 'Ben', 'Cal', 'Dee', 'Eve'];

const open: TestDb[] = [];

afterEach(() => {
  for (const t of open.splice(0)) t.driver.close();
});

interface Fixture {
  t: TestDb;
  gameId: string;
  id: Record<string, string>;
  /** The report and the game it was built from, as the screen has them. */
  read: () => Promise<{ report: GameReport; game: Game; row: (name: string) => ReportRow }>;
}

async function start(rules: TeamInput = FOOTBALL, playerCount = 5, absent: string[] = []): Promise<Fixture> {
  const t = await createTestDb();
  open.push(t);
  const team = await createTeam(t.db, rules);
  const players = await addPlayers(
    t.db,
    team.id,
    NAMES.slice(0, playerCount).map((name, i) => ({ name, number: String(i + 1) }))
  );
  const id = Object.fromEntries(players.map((p) => [p.name.toLowerCase(), p.id]));
  const game = await createGame(t.db, {
    teamId: team.id,
    opponent: 'Tigers',
    gameDate: '2026-09-12',
    absentPlayerIds: absent.map((name) => id[name]),
  });
  const read = async () => {
    const detail = await getGameDetail(t.db, game.id);
    if (!detail) throw new Error('game not found');
    const report = buildGameReport(detail);
    const row = (name: string) => {
      const found = report.rows.find((r) => r.name.toLowerCase() === name);
      if (!found) throw new Error(`no row for ${name}`);
      return found;
    };
    return { report, game: detail.game, row };
  };
  return { t, gameId: game.id, id, read };
}

async function count(f: Fixture, names: string[], times = 1): Promise<void> {
  for (let i = 0; i < times; i++) {
    await recordPlay(
      f.t.db,
      f.gameId,
      names.map((name) => f.id[name])
    );
  }
}

describe('verdictFor', () => {
  it('celebrates a finished game in which everyone met the minimum', async () => {
    const f = await start();
    await count(f, NAMES.map((n) => n.toLowerCase()), 3);
    await finishGame(f.t.db, f.gameId);
    const { report, game } = await f.read();
    expect(verdictFor(report, game)).toEqual({
      tone: 'success',
      icon: 'checkmark-circle',
      title: 'All 5 players met the minimum',
      detail: 'Every player got at least 3 plays.',
    });
  });

  it('says how many are short in a finished game', async () => {
    const f = await start();
    await count(f, ['ava', 'ben', 'cal'], 3);
    await finishGame(f.t.db, f.gameId);
    const { report, game } = await f.read();
    expect(verdictFor(report, game)).toEqual({
      tone: 'danger',
      icon: 'alert-circle',
      title: '3 of 5 players met the minimum',
      detail: '2 players are short',
    });
  });

  it('uses the singular for one short player', async () => {
    const f = await start();
    await count(f, ['ava', 'ben', 'cal', 'dee'], 3);
    await finishGame(f.t.db, f.gameId);
    const { report, game } = await f.read();
    expect(verdictFor(report, game)).toMatchObject({ title: '4 of 5 players met the minimum', detail: '1 player is short' });
  });

  it('is worded as "so far", in a softer colour, while the game is still being played', async () => {
    const f = await start(BASEBALL);
    await count(f, ['ava'], 2);
    let { report, game } = await f.read();
    expect(verdictFor(report, game)).toEqual({
      tone: 'warning',
      icon: 'time-outline',
      title: '1 of 5 players has met the minimum',
      detail: '4 players still need more innings',
    });

    await count(f, ['ben', 'cal', 'dee'], 2);
    ({ report, game } = await f.read());
    expect(verdictFor(report, game)).toMatchObject({
      tone: 'warning',
      title: '4 of 5 players have met the minimum',
      detail: '1 player still needs more innings',
    });

    await count(f, ['eve'], 2);
    ({ report, game } = await f.read());
    expect(verdictFor(report, game)).toEqual({
      tone: 'success',
      icon: 'checkmark-circle',
      title: 'All 5 players have met the minimum',
      detail: 'Every player has at least 2 innings.',
    });
  });

  it('reads naturally with a single counted player', async () => {
    const f = await start(FOOTBALL, 1);
    let { report, game } = await f.read();
    expect(verdictFor(report, game)).toMatchObject({
      title: '0 of 1 player has met the minimum',
      detail: '1 player still needs more plays',
    });
    await count(f, ['ava'], 3);
    await finishGame(f.t.db, f.gameId);
    ({ report, game } = await f.read());
    expect(verdictFor(report, game)).toMatchObject({
      tone: 'success',
      title: 'The 1 player counted met the minimum',
      detail: 'They got at least 3 plays.',
    });
  });

  it('explains a game in which nobody was counted', async () => {
    const f = await start(FOOTBALL, 2, ['ava', 'ben']);
    const { report, game } = await f.read();
    expect(verdictFor(report, game)).toEqual({
      tone: 'neutral',
      icon: 'people-outline',
      title: 'No players were counted',
      detail: 'Everyone in this game was marked absent or excused.',
    });
  });

  it('explains a game with no players at all', async () => {
    const f = await start(FOOTBALL, 0);
    const { report, game } = await f.read();
    expect(verdictFor(report, game)).toMatchObject({
      tone: 'neutral',
      title: 'No players were counted',
      detail: 'There are no players in this game.',
    });
  });

  it('does not celebrate "meeting" a minimum that was never set', async () => {
    const f = await start({ ...BASEBALL, minPlays: 0 });
    let { report, game } = await f.read();
    expect(hasNoMinimum(report)).toBe(true);
    expect(verdictFor(report, game)).toEqual({
      tone: 'primary',
      icon: 'information-circle',
      title: 'No minimum for this game',
      detail: 'Each player’s innings are listed below.',
    });
    // The same once the game has ended.
    await finishGame(f.t.db, f.gameId);
    ({ report, game } = await f.read());
    expect(verdictFor(report, game)).toMatchObject({ tone: 'primary', title: 'No minimum for this game' });
  });

  it('still says so when nobody was counted in a game without a minimum', async () => {
    const f = await start({ ...FOOTBALL, minPlays: 0 }, 2, ['ava', 'ben']);
    const { report, game } = await f.read();
    expect(verdictFor(report, game)).toMatchObject({ tone: 'neutral', title: 'No players were counted' });
  });
});

describe('metListTitle', () => {
  it('names the list of players who are not short', async () => {
    const withMinimum = await (await start()).read();
    expect(hasNoMinimum(withMinimum.report)).toBe(false);
    expect(metListTitle(withMinimum.report)).toBe('Met the minimum');
    const without = await (await start({ ...FOOTBALL, minPlays: 0 })).read();
    expect(metListTitle(without.report)).toBe('Players');
  });
});

describe('groupRows', () => {
  it('splits the players into short, met and not counted', async () => {
    const f = await start(FOOTBALL, 5, ['eve']);
    await count(f, ['ava'], 3);
    await count(f, ['cal'], 2);
    await count(f, ['dee'], 1);
    await setPlayerStatus(f.t.db, f.gameId, f.id.dee, 'exempt', 'Hurt');
    const { report } = await f.read();
    const groups = groupRows(report);
    expect(groups.met.map((r) => r.name)).toEqual(['Ava']);
    expect(groups.notCounted.map((r) => r.name)).toEqual(['Dee', 'Eve']);
    // Most plays missing first: Ben needs 3, Cal needs 1.
    expect(groups.short.map((r) => r.name)).toEqual(['Ben', 'Cal']);
    expect(groups.short.length + groups.met.length + groups.notCounted.length).toBe(report.rows.length);
  });

  it('puts the player furthest from the minimum first, and equals in jersey order', async () => {
    const f = await start({ ...FOOTBALL, minPlays: 4 });
    await count(f, ['ava', 'ben'], 1); // #1 and #2 need 3
    await count(f, ['dee'], 3); // #4 needs 1
    // #3 Cal and #5 Eve need 4
    const { report } = await f.read();
    expect(groupRows(report).short.map((r) => `${r.name} ${r.remaining}`)).toEqual([
      'Cal 4',
      'Eve 4',
      'Ava 3',
      'Ben 3',
      'Dee 1',
    ]);
  });

  it('does not reorder the report itself', async () => {
    const f = await start();
    await count(f, ['eve'], 2);
    const { report } = await f.read();
    const before = report.rows.map((r) => r.name);
    groupRows(report);
    expect(report.rows.map((r) => r.name)).toEqual(before);
  });

  it('gives empty lists for a game with no players', async () => {
    const f = await start(FOOTBALL, 0);
    const { report } = await f.read();
    expect(groupRows(report)).toEqual({ short: [], met: [], notCounted: [] });
  });
});

describe('breakdownLine and rowSubtitle', () => {
  it('shows how many plays came from each quarter, leaving out quarters not played', async () => {
    const f = await start();
    await count(f, ['ava'], 3);
    await setPeriod(f.t.db, f.gameId, 2);
    await count(f, ['ava', 'ben'], 2);
    await setPeriod(f.t.db, f.gameId, 4);
    await count(f, ['ava']);
    const { report, game, row } = await f.read();
    expect(breakdownLine(report, row('ava'))).toBe('Q1 3 · Q2 2 · Q4 1');
    expect(rowSubtitle(report, row('ava'), game)).toBe('6 plays\nQ1 3 · Q2 2 · Q4 1');
    expect(rowSubtitle(report, row('ben'), game)).toBe('2 of 3 plays\nQ2 2');
    // Nothing counted: just the shortfall.
    expect(breakdownLine(report, row('cal'))).toBe('');
    expect(rowSubtitle(report, row('cal'), game)).toBe('0 of 3 plays');
  });

  it('labels overtime', async () => {
    const f = await start();
    await count(f, ['ava'], 2);
    await setPeriod(f.t.db, f.gameId, 5);
    await count(f, ['ava'], 2);
    const { report, row } = await f.read();
    expect(breakdownLine(report, row('ava'))).toBe('Q1 2 · OT 2');
  });

  it('just lists the innings when a player has at most one in each', async () => {
    const f = await start(BASEBALL);
    await count(f, ['ava', 'ben']);
    await setPeriod(f.t.db, f.gameId, 2);
    await count(f, ['ava']);
    await setPeriod(f.t.db, f.gameId, 4);
    await count(f, ['ava']);
    const { report, game, row } = await f.read();
    expect(rowSubtitle(report, row('ava'), game)).toBe('3 innings\nInn 1 · Inn 2 · Inn 4');
    expect(rowSubtitle(report, row('ben'), game)).toBe('1 of 2 innings\nInn 1');
  });

  it('shortens three or more innings in a row to a range, so a full game fits on a small phone', async () => {
    const f = await start(BASEBALL);
    // Ava plays all of innings 1-8 (two extra innings); Ben 1-3 and 5-6; Cal 2-3 and 6-8.
    const playing: Record<number, string[]> = {
      1: ['ava', 'ben'],
      2: ['ava', 'ben', 'cal'],
      3: ['ava', 'ben', 'cal'],
      4: ['ava'],
      5: ['ava', 'ben'],
      6: ['ava', 'ben', 'cal'],
      7: ['ava', 'cal'],
      8: ['ava', 'cal'],
    };
    for (const [inning, names] of Object.entries(playing)) {
      await setPeriod(f.t.db, f.gameId, Number(inning));
      await count(f, names);
    }
    const { report, game, row } = await f.read();
    expect(breakdownLine(report, row('ava'))).toBe('Inn 1–8');
    expect(breakdownLine(report, row('ben'))).toBe('Inn 1–3 · Inn 5 · Inn 6');
    expect(breakdownLine(report, row('cal'))).toBe('Inn 2 · Inn 3 · Inn 6–8');
    expect(rowSubtitle(report, row('ava'), game)).toBe('8 innings\nInn 1–8');
  });

  it('writes a range across regulation and overtime with both labels', async () => {
    const f = await start({ ...FOOTBALL, minPlays: 1 });
    for (const quarter of [1, 2, 3, 4, 5]) {
      await setPeriod(f.t.db, f.gameId, quarter);
      await count(f, quarter >= 3 ? ['ava', 'ben'] : ['ava']);
    }
    const { report, row } = await f.read();
    expect(breakdownLine(report, row('ava'))).toBe('Q1–OT');
    expect(breakdownLine(report, row('ben'))).toBe('Q3–OT');
  });

  it('uses a colon when the label itself ends in a number', async () => {
    const f = await start(BASEBALL);
    await count(f, ['ava'], 2);
    await setPeriod(f.t.db, f.gameId, 3);
    await count(f, ['ava']);
    const { report, row } = await f.read();
    expect(breakdownLine(report, row('ava'))).toBe('Inn 1: 2 · Inn 3: 1');
  });

  it('mentions a manual correction', async () => {
    const f = await start();
    await count(f, ['ava', 'ben'], 2);
    await adjustPlayer(f.t.db, f.gameId, f.id.ava, 2);
    await adjustPlayer(f.t.db, f.gameId, f.id.ben, -1);
    await adjustPlayer(f.t.db, f.gameId, f.id.cal, 3);
    const { report, game, row } = await f.read();
    // The correction is on the first line, where the three-line limit of a list row cannot cut it off.
    expect(rowSubtitle(report, row('ava'), game)).toBe('4 plays (correction\u00A0+2)\nQ1 2');
    expect(rowSubtitle(report, row('ben'), game)).toBe('1 of 3 plays (correction\u00A0-1)\nQ1 2');
    // Only a correction, no counted plays.
    expect(rowSubtitle(report, row('cal'), game)).toBe('3 plays (correction\u00A0+3)');
    // The breakdown itself is only about the segments.
    expect(breakdownLine(report, row('ava'))).toBe('Q1 2');
    expect(breakdownLine(report, row('cal'))).toBe('');
  });

  it('mentions a correction in a game with a single period too', async () => {
    const f = await start({ ...FOOTBALL, periodName: 'Game', periodCount: 1 });
    await count(f, ['ava'], 3);
    await adjustPlayer(f.t.db, f.gameId, f.id.ava, -1);
    const { report, game, row } = await f.read();
    expect(rowSubtitle(report, row('ava'), game)).toBe('2 of 3 plays (correction\u00A0-1)');
  });

  it('has no breakdown for a game with a single period', async () => {
    const f = await start({ ...FOOTBALL, periodName: 'Game', periodCount: 1 });
    await count(f, ['ava'], 3);
    const { report, game, row } = await f.read();
    expect(breakdownLine(report, row('ava'))).toBe('');
    expect(rowSubtitle(report, row('ava'), game)).toBe('3 plays');
  });

  it('uses the singular for a single play', async () => {
    const f = await start({ ...FOOTBALL, minPlays: 1 });
    await count(f, ['ava']);
    const { report, game, row } = await f.read();
    expect(rowSubtitle(report, row('ava'), game)).toBe('1 play\nQ1');
    expect(rowSubtitle(report, row('ben'), game)).toBe('0 of 1 play');
  });

  it('gives the reason for absent and excused players, and what they did play', async () => {
    const f = await start(FOOTBALL, 5, ['ava']);
    await setPlayerStatus(f.t.db, f.gameId, f.id.ben, 'absent', 'Sick');
    await setPlayerStatus(f.t.db, f.gameId, f.id.cal, 'exempt');
    await count(f, ['dee'], 2);
    await setPlayerStatus(f.t.db, f.gameId, f.id.dee, 'exempt', 'Sore ankle');
    const { report, game, row } = await f.read();
    expect(rowSubtitle(report, row('ava'), game)).toBe('Not at the game');
    // With a reason, the status is spelled out as well: the row's pill is not read by screen readers.
    expect(rowSubtitle(report, row('ben'), game)).toBe('Absent: Sick');
    expect(rowSubtitle(report, row('cal'), game)).toBe('Excused from the minimum for this game');
    expect(rowSubtitle(report, row('dee'), game)).toBe('Excused: Sore ankle\nWas in for 2 plays');
  });

  it('does not say "not at the game" about an absent player who had played', async () => {
    const f = await start();
    await count(f, ['ava', 'ben']);
    await setPlayerStatus(f.t.db, f.gameId, f.id.ava, 'absent');
    await setPlayerStatus(f.t.db, f.gameId, f.id.ben, 'exempt');
    const { report, game, row } = await f.read();
    expect(rowSubtitle(report, row('ava'), game)).toBe('Marked absent\nWas in for 1 play');
    expect(rowSubtitle(report, row('ben'), game)).toBe('Excused from the minimum for this game\nWas in for 1 play');
  });
});

describe('rowBadge', () => {
  it('labels each kind of row', async () => {
    const f = await start(FOOTBALL, 5, ['eve']);
    await count(f, ['ava'], 3);
    await count(f, ['ben']);
    await setPlayerStatus(f.t.db, f.gameId, f.id.dee, 'exempt', 'Hurt');
    const { report, row } = await f.read();
    expect(rowBadge(report, row('ava'))).toEqual({ label: 'Met', tone: 'success', icon: 'checkmark-circle' });
    expect(rowBadge(report, row('ben'))).toEqual({ label: 'Short 2', tone: 'danger' });
    expect(rowBadge(report, row('cal'))).toEqual({ label: 'Short 3', tone: 'danger' });
    expect(rowBadge(report, row('dee'))).toEqual({ label: 'Excused', tone: 'neutral' });
    expect(rowBadge(report, row('eve'))).toEqual({ label: 'Absent', tone: 'neutral' });
  });

  it('has no "Met" pill in a game without a minimum, but still marks absent and excused players', async () => {
    const f = await start({ ...FOOTBALL, minPlays: 0 }, 3, ['cal']);
    await count(f, ['ava'], 2);
    const { report, row } = await f.read();
    expect(rowBadge(report, row('ava'))).toBeNull();
    expect(rowBadge(report, row('ben'))).toBeNull();
    expect(rowBadge(report, row('cal'))).toEqual({ label: 'Absent', tone: 'neutral' });
  });
});

describe('resultSentence and correctionSentence', () => {
  it('describes each result in a sentence', async () => {
    const f = await start(FOOTBALL, 5, ['eve']);
    await count(f, ['ava'], 3);
    await count(f, ['ben'], 2);
    await setPlayerStatus(f.t.db, f.gameId, f.id.dee, 'exempt', 'Hurt');
    const { report, game, row } = await f.read();
    expect(resultSentence(report, row('ava'), game)).toBe('Met the minimum of 3 plays.');
    expect(resultSentence(report, row('ben'), game)).toBe('1 play short of the minimum of 3 plays.');
    expect(resultSentence(report, row('cal'), game)).toBe('3 plays short of the minimum of 3 plays.');
    expect(resultSentence(report, row('dee'), game)).toBe('Excused, so not counted toward the minimum.');
    expect(resultSentence(report, row('eve'), game)).toBe('Absent, so not counted toward the minimum.');
  });

  it('says when no minimum was set', async () => {
    const f = await start({ ...FOOTBALL, minPlays: 0 });
    const { report, game, row } = await f.read();
    expect(resultSentence(report, row('ava'), game)).toBe('No minimum was set for this game.');
  });

  it('puts a correction into plain words', async () => {
    const f = await start(BASEBALL);
    await count(f, ['ava', 'ben'], 2);
    await adjustPlayer(f.t.db, f.gameId, f.id.ava, 1);
    await adjustPlayer(f.t.db, f.gameId, f.id.ben, -2);
    const { game, row } = await f.read();
    expect(correctionSentence(row('ava'), game)).toBe('1 inning added by hand as a correction.');
    expect(correctionSentence(row('ben'), game)).toBe('2 innings taken off by hand as a correction.');
    expect(correctionSentence(row('cal'), game)).toBe('');
  });
});

describe('signed', () => {
  it('shows the sign of a correction', () => {
    expect(signed(2)).toBe('+2');
    expect(signed(-1)).toBe('-1');
    expect(signed(0)).toBe('0');
  });
});

describe('isCancellation', () => {
  it('recognises a closed print dialog or share sheet', () => {
    // iOS, when the print dialog is closed without printing.
    expect(isCancellation(Object.assign(new Error('Printing did not complete'), { code: 'ERR_PRINT_INCOMPLETE' }))).toBe(true);
    expect(isCancellation(new Error('Printing did not complete'))).toBe(true);
    // Browsers, when the share sheet is dismissed.
    expect(isCancellation(Object.assign(new Error('Share canceled'), { name: 'AbortError' }))).toBe(true);
    expect(isCancellation({ name: 'AbortError' })).toBe(true);
    expect(isCancellation(new Error('User cancelled the request'))).toBe(true);
    expect(isCancellation(new Error('The share sheet was dismissed'))).toBe(true);
  });

  it('treats everything else as a real failure', () => {
    expect(isCancellation(new Error('Another print request is already in progress'))).toBe(false);
    expect(isCancellation(new Error('Failed to share the file: no such file'))).toBe(false);
    expect(isCancellation(new TypeError('undefined is not a function'))).toBe(false);
    expect(isCancellation('cancelled')).toBe(false);
    expect(isCancellation(null)).toBe(false);
    expect(isCancellation(undefined)).toBe(false);
    expect(isCancellation({})).toBe(false);
  });
});

describe('messageOf', () => {
  it('uses the message of an error, or the fallback when there is none', () => {
    expect(messageOf(new Error('That game no longer exists.'), 'fallback')).toBe('That game no longer exists.');
    expect(messageOf(new Error(''), 'fallback')).toBe('fallback');
    expect(messageOf(new Error('   '), 'fallback')).toBe('fallback');
    expect(messageOf('a string', 'fallback')).toBe('fallback');
    expect(messageOf(undefined, 'fallback')).toBe('fallback');
  });
});
