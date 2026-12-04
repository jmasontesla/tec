/**
 * The game report: the view model behind the summary screen, the plain-text
 * version for a message, and the printable HTML sheet. Every fixture is built
 * through the real repositories on a real SQLite database, so the reports are
 * tested against exactly the data the app produces.
 */
import {
  adjustPlayer,
  createGame,
  finishGame,
  getGameDetail,
  recordPlay,
  setPeriod,
  setPlayerStatus,
  updateGame,
} from '@/db/repos/games';
import { addPlayers } from '@/db/repos/players';
import { createTeam, type TeamInput } from '@/db/repos/teams';
import type { GameDetail, PlayerDraft } from '@/domain/types';

import { createTestDb, type TestDb } from '../../../test-utils/nodeSqlite';
import { buildGameReport, escapeHtml, reportFileName, reportHtml, reportText, type ReportRow } from '../report';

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
  name: 'Sluggers',
  sportKey: 'baseball',
  color: '#15803D',
  unitSingular: 'inning',
  unitPlural: 'innings',
  minPlays: 2,
  fieldSize: 9,
  periodName: 'Inning',
  periodCount: 6,
};

const ROSTER: PlayerDraft[] = [
  { number: '10', name: 'Ava Adams' },
  { number: '2', name: 'Ben Brown' },
  { number: '33', name: 'Cal Cole' },
  { number: '7', name: 'Dee Diaz' },
  { number: '1', name: 'Eve Evans' },
  { number: '21', name: 'Finn Ford' },
  { number: '99', name: 'Gus Gray' },
  { number: '', name: 'Hal Hill' },
];

const open: TestDb[] = [];

afterEach(() => {
  for (const t of open.splice(0)) t.driver.close();
});

interface Fixture {
  t: TestDb;
  gameId: string;
  /** Player ids by first name, lower case: `f.id.ava`. */
  id: Record<string, string>;
  detail: () => Promise<GameDetail>;
}

async function startGame(
  rules: TeamInput,
  roster: PlayerDraft[],
  game: { opponent?: string; gameDate?: string; minPlays?: number; notes?: string; absent?: string[] } = {}
): Promise<Fixture> {
  const t = await createTestDb();
  open.push(t);
  const team = await createTeam(t.db, rules);
  const players = await addPlayers(t.db, team.id, roster);
  const id: Record<string, string> = {};
  players.forEach((p, index) => {
    id[p.name.split(' ')[0].toLowerCase()] = p.id;
    id[`p${index}`] = p.id;
  });
  const created = await createGame(t.db, {
    teamId: team.id,
    opponent: game.opponent ?? 'Tigers',
    gameDate: game.gameDate ?? '2026-09-12',
    minPlays: game.minPlays,
    notes: game.notes,
    absentPlayerIds: (game.absent ?? []).map((name) => id[name]),
  });
  const detail = async () => {
    const d = await getGameDetail(t.db, created.id);
    if (!d) throw new Error('game not found');
    return d;
  };
  return { t, gameId: created.id, id, detail };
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

/**
 * A game with a bit of everything: three players who met the minimum, two who
 * are short (one only thanks to a manual correction), an excused player who
 * had already played, two absent players (one with a reason), a play in
 * overtime and a note. Still in progress when returned.
 */
async function mixedGame(): Promise<Fixture> {
  const f = await startGame(FOOTBALL, ROSTER, { absent: ['cal'], notes: '  Rain delay in the second quarter. ' });
  const { db } = f.t;
  await setPlayerStatus(db, f.gameId, f.id.hal, 'absent', 'Sick');
  await count(f, ['ava', 'ben'], 2);
  await count(f, ['ava', 'dee']);
  await setPeriod(db, f.gameId, 2);
  await count(f, ['ava', 'eve']);
  await setPlayerStatus(db, f.gameId, f.id.dee, 'exempt', 'Sore ankle');
  await setPeriod(db, f.gameId, 4);
  await count(f, ['ava', 'finn'], 3);
  await setPeriod(db, f.gameId, 5);
  await count(f, ['ben']);
  await adjustPlayer(db, f.gameId, f.id.eve, 1);
  return f;
}

const rowOf = (rows: ReportRow[], name: string) => {
  const row = rows.find((r) => r.name === name);
  if (!row) throw new Error(`no row for ${name}`);
  return row;
};

describe('buildGameReport', () => {
  it('summarises a mixed game', async () => {
    const f = await mixedGame();
    const report = buildGameReport(await f.detail());
    expect(report).toMatchObject({
      title: 'Bulldogs vs Tigers',
      dateLabel: 'Sat, Sep 12, 2026',
      sportUnitPlural: 'plays',
      minPlays: 3,
      totalPlays: 8,
      eligible: 5,
      met: 3,
      short: 2,
      absent: 2,
      exempt: 1,
      allMet: false,
      isFinal: false,
      notes: 'Rain delay in the second quarter.',
    });
    expect(report.headline).toBe('3 of 5 players met the minimum of 3 plays. 2 are short.');
  });

  it('lists the players by jersey number, with players who have no number last', async () => {
    const f = await mixedGame();
    const report = buildGameReport(await f.detail());
    expect(report.rows.map((r) => `${r.number}:${r.name}`)).toEqual([
      '1:Eve Evans',
      '2:Ben Brown',
      '7:Dee Diaz',
      '10:Ava Adams',
      '21:Finn Ford',
      '33:Cal Cole',
      '99:Gus Gray',
      ':Hal Hill',
    ]);
    expect(report.rows.map((r) => r.playerId)).toEqual(
      ['eve', 'ben', 'dee', 'ava', 'finn', 'cal', 'gus', 'hal'].map((name) => f.id[name])
    );
  });

  it('orders "0" before "00" and numbers before letters', async () => {
    const f = await startGame(FOOTBALL, [
      { number: '00', name: 'Double Zero' },
      { number: '7A', name: 'Seven A' },
      { number: '0', name: 'Zero' },
      { number: '12', name: 'Twelve' },
      { number: '', name: 'Zed NoNumber' },
      { number: '', name: 'Abe NoNumber' },
    ]);
    const report = buildGameReport(await f.detail());
    expect(report.rows.map((r) => r.name)).toEqual([
      'Zero',
      'Double Zero',
      'Twelve',
      'Seven A',
      'Abe NoNumber',
      'Zed NoNumber',
    ]);
  });

  it('gives every player the right status, total and shortfall', async () => {
    const f = await mixedGame();
    const { rows } = buildGameReport(await f.detail());

    expect(rowOf(rows, 'Ava Adams')).toMatchObject({ status: 'met', statusLabel: 'Met', total: 7, remaining: 0, note: '' });
    expect(rowOf(rows, 'Ben Brown')).toMatchObject({ status: 'met', statusLabel: 'Met', total: 3, remaining: 0 });
    expect(rowOf(rows, 'Finn Ford')).toMatchObject({ status: 'met', total: 3, remaining: 0 });
    // One counted play plus a manual correction of +1.
    expect(rowOf(rows, 'Eve Evans')).toMatchObject({
      status: 'short',
      statusLabel: 'Short by 1',
      adjustment: 1,
      total: 2,
      remaining: 1,
    });
    expect(rowOf(rows, 'Gus Gray')).toMatchObject({ status: 'short', statusLabel: 'Short by 3', total: 0, remaining: 3 });
    // Excused after already playing once: the play is kept, nothing is owed.
    expect(rowOf(rows, 'Dee Diaz')).toMatchObject({
      status: 'exempt',
      statusLabel: 'Excused',
      note: 'Sore ankle',
      total: 1,
      remaining: 0,
    });
    expect(rowOf(rows, 'Cal Cole')).toMatchObject({ status: 'absent', statusLabel: 'Absent', note: '', total: 0, remaining: 0 });
    expect(rowOf(rows, 'Hal Hill')).toMatchObject({ status: 'absent', statusLabel: 'Absent', note: 'Sick', total: 0 });
  });

  it('has a column for every period played, including overtime', async () => {
    const f = await mixedGame();
    const report = buildGameReport(await f.detail());
    expect(report.periods).toEqual([1, 2, 3, 4, 5]);
    expect(report.periodLabels).toEqual(['Q1', 'Q2', 'Q3', 'Q4', 'OT']);
    expect(rowOf(report.rows, 'Ava Adams').perPeriod).toEqual([3, 1, 0, 3, 0]);
    expect(rowOf(report.rows, 'Ben Brown').perPeriod).toEqual([2, 0, 0, 0, 1]);
    expect(rowOf(report.rows, 'Dee Diaz').perPeriod).toEqual([1, 0, 0, 0, 0]);
    expect(rowOf(report.rows, 'Eve Evans').perPeriod).toEqual([0, 1, 0, 0, 0]);
    expect(rowOf(report.rows, 'Finn Ford').perPeriod).toEqual([0, 0, 0, 3, 0]);
    expect(rowOf(report.rows, 'Gus Gray').perPeriod).toEqual([0, 0, 0, 0, 0]);
    // Every row has exactly one number per column, and the columns add up to the plays counted.
    for (const row of report.rows) {
      expect(row.perPeriod).toHaveLength(report.periods.length);
      expect(row.perPeriod.reduce((a, b) => a + b, 0) + row.adjustment).toBe(row.total);
    }
  });

  it('shows the regulation periods of a game that has only just started', async () => {
    const f = await startGame(FOOTBALL, ROSTER);
    const report = buildGameReport(await f.detail());
    expect(report.periodLabels).toEqual(['Q1', 'Q2', 'Q3', 'Q4']);
    expect(report.totalPlays).toBe(0);
    expect(report.rows.every((r) => r.perPeriod.join() === '0,0,0,0')).toBe(true);
  });

  it('adds a column for an overtime that was reached, and a second overtime is "OT2"', async () => {
    const f = await startGame(FOOTBALL, ROSTER);
    await setPeriod(f.t.db, f.gameId, 6);
    let report = buildGameReport(await f.detail());
    expect(report.periodLabels).toEqual(['Q1', 'Q2', 'Q3', 'Q4', 'OT', 'OT2']);

    // Going back to regulation without counting anything in overtime removes the empty columns again.
    await setPeriod(f.t.db, f.gameId, 3);
    report = buildGameReport(await f.detail());
    expect(report.periodLabels).toEqual(['Q1', 'Q2', 'Q3', 'Q4']);

    // ... but a play that was counted in overtime keeps its column.
    await setPeriod(f.t.db, f.gameId, 5);
    await count(f, ['ava']);
    await setPeriod(f.t.db, f.gameId, 2);
    report = buildGameReport(await f.detail());
    expect(report.periodLabels).toEqual(['Q1', 'Q2', 'Q3', 'Q4', 'OT']);
    expect(rowOf(report.rows, 'Ava Adams').perPeriod).toEqual([0, 0, 0, 0, 1]);
  });

  it('keeps numbering extra innings instead of calling them overtime', async () => {
    const f = await startGame(BASEBALL, ROSTER.slice(0, 3));
    await count(f, ['ava', 'ben', 'cal'], 2);
    await setPeriod(f.t.db, f.gameId, 7);
    await count(f, ['ava']);
    const report = buildGameReport(await f.detail());
    expect(report.periodLabels).toEqual(['Inn 1', 'Inn 2', 'Inn 3', 'Inn 4', 'Inn 5', 'Inn 6', 'Inn 7']);
    expect(rowOf(report.rows, 'Ava Adams').perPeriod).toEqual([2, 0, 0, 0, 0, 0, 1]);
    expect(report.sportUnitPlural).toBe('innings');
  });

  it('says so when every counted player met the minimum, in the team’s own words', async () => {
    const f = await startGame(BASEBALL, ROSTER.slice(0, 3));
    await count(f, ['ava', 'ben', 'cal'], 2);
    await finishGame(f.t.db, f.gameId);
    const report = buildGameReport(await f.detail());
    expect(report.headline).toBe('All 3 players met the minimum of 2 innings.');
    expect(report).toMatchObject({ allMet: true, eligible: 3, met: 3, short: 0, isFinal: true, title: 'Sluggers vs Tigers' });
  });

  it('ignores absent and excused players when deciding whether everyone met the minimum', async () => {
    const f = await startGame(FOOTBALL, ROSTER.slice(0, 4), { absent: ['cal'] });
    await setPlayerStatus(f.t.db, f.gameId, f.id.dee, 'exempt', 'Injured');
    await count(f, ['ava', 'ben'], 3);
    const report = buildGameReport(await f.detail());
    expect(report.headline).toBe('All 2 players met the minimum of 3 plays.');
    expect(report).toMatchObject({ allMet: true, eligible: 2, absent: 1, exempt: 1 });
  });

  it('uses the singular for one short player and for a minimum of one', async () => {
    const f = await startGame(FOOTBALL, ROSTER.slice(0, 3), { minPlays: 1 });
    await count(f, ['ava', 'ben']);
    const report = buildGameReport(await f.detail());
    expect(report.headline).toBe('2 of 3 players met the minimum of 1 play. 1 is short.');
    expect(rowOf(report.rows, 'Cal Cole').statusLabel).toBe('Short by 1');
  });

  it('reports nobody eligible when every player is absent or excused', async () => {
    const f = await startGame(FOOTBALL, ROSTER.slice(0, 2), { absent: ['ava'] });
    await setPlayerStatus(f.t.db, f.gameId, f.id.ben, 'exempt', 'Suspended');
    const report = buildGameReport(await f.detail());
    expect(report.headline).toBe('No players were counted in this game.');
    expect(report).toMatchObject({ eligible: 0, met: 0, short: 0, absent: 1, exempt: 1, allMet: false });
  });

  it('reports nobody eligible for a game with no players at all', async () => {
    const f = await startGame(FOOTBALL, []);
    const report = buildGameReport(await f.detail());
    expect(report.rows).toEqual([]);
    expect(report.headline).toBe('No players were counted in this game.');
    expect(report.allMet).toBe(false);
  });

  it('treats a minimum of zero as met by everyone', async () => {
    const f = await startGame(FOOTBALL, ROSTER.slice(0, 2), { minPlays: 0 });
    const report = buildGameReport(await f.detail());
    expect(report).toMatchObject({ allMet: true, met: 2, short: 0, minPlays: 0 });
    expect(report.rows.every((r) => r.status === 'met' && r.remaining === 0)).toBe(true);
  });

  it('counts a manual correction toward the minimum', async () => {
    const f = await startGame(FOOTBALL, ROSTER.slice(0, 2));
    await count(f, ['ava', 'ben'], 2);
    await adjustPlayer(f.t.db, f.gameId, f.id.ava, 1);
    await adjustPlayer(f.t.db, f.gameId, f.id.ben, -1);
    const { rows, headline } = buildGameReport(await f.detail());
    expect(rowOf(rows, 'Ava Adams')).toMatchObject({ status: 'met', adjustment: 1, total: 3, perPeriod: [2, 0, 0, 0] });
    expect(rowOf(rows, 'Ben Brown')).toMatchObject({ status: 'short', adjustment: -1, total: 1, remaining: 2 });
    expect(headline).toBe('1 of 2 players met the minimum of 3 plays. 1 is short.');
  });

  it('uses just the team name when no opponent was entered, and follows later edits', async () => {
    const f = await startGame(FOOTBALL, ROSTER.slice(0, 2), { opponent: '   ' });
    let report = buildGameReport(await f.detail());
    expect(report.title).toBe('Bulldogs');
    expect(report.notes).toBe('');

    await updateGame(f.t.db, f.gameId, { opponent: 'Rockets', gameDate: '2026-10-03', minPlays: 5, notes: 'Makeup game' });
    report = buildGameReport(await f.detail());
    expect(report).toMatchObject({
      title: 'Bulldogs vs Rockets',
      dateLabel: 'Sat, Oct 3, 2026',
      minPlays: 5,
      notes: 'Makeup game',
    });
  });

  it('knows whether the game has ended', async () => {
    const f = await startGame(FOOTBALL, ROSTER.slice(0, 2));
    expect(buildGameReport(await f.detail()).isFinal).toBe(false);
    await finishGame(f.t.db, f.gameId);
    expect(buildGameReport(await f.detail()).isFinal).toBe(true);
  });

  it('reads naturally when only one player was counted', async () => {
    const f = await startGame(FOOTBALL, ROSTER.slice(0, 1));
    expect(buildGameReport(await f.detail()).headline).toBe('0 of 1 player met the minimum of 3 plays. 1 is short.');
    await count(f, ['ava'], 3);
    const report = buildGameReport(await f.detail());
    expect(report.allMet).toBe(true);
    expect(report.headline).toBe('The one player counted met the minimum of 3 plays.');
  });

  it('says there was no minimum instead of "met the minimum of 0 plays"', async () => {
    const f = await startGame(FOOTBALL, ROSTER.slice(0, 2), { minPlays: 0 });
    await count(f, ['ava'], 2);
    const detail = await f.detail();
    const report = buildGameReport(detail);
    expect(report.headline).toBe('No minimum was set for this game.');
    expect(report.headlineTone).toBe('info');
    const text = reportText(detail);
    expect(text).toContain('Minimum: none | Plays counted: 2');
    expect(text).toContain('\nPLAYERS\n');
    expect(text).not.toContain('MET THE MINIMUM');
    const html = reportHtml(detail);
    expect(html).toContain('<p class="headline info">No minimum was set for this game.</p>');
    expect(html).toContain('Minimum: <b>none</b>');
  });

  it('gives the headline a tone: ok, warn, or info when there is nothing to judge', async () => {
    const f = await startGame(FOOTBALL, ROSTER.slice(0, 2));
    expect(buildGameReport(await f.detail()).headlineTone).toBe('warn');
    await count(f, ['ava', 'ben'], 3);
    expect(buildGameReport(await f.detail()).headlineTone).toBe('ok');
    await setPlayerStatus(f.t.db, f.gameId, f.id.ava, 'absent', '');
    await setPlayerStatus(f.t.db, f.gameId, f.id.ben, 'exempt', '');
    const detail = await f.detail();
    expect(buildGameReport(detail).headlineTone).toBe('info');
    // "Nobody was counted" is not good news, so it is not shown in green.
    expect(reportHtml(detail)).toContain('<p class="headline info">No players were counted in this game.</p>');
  });
});

describe('reportText', () => {
  it('writes the whole report for a finished mixed game', async () => {
    const f = await mixedGame();
    await finishGame(f.t.db, f.gameId);
    expect(reportText(await f.detail())).toBe(
      [
        'Bulldogs vs Tigers - Sat, Sep 12, 2026',
        'Minimum: 3 plays | Plays counted: 8',
        '3 of 5 players met the minimum of 3 plays. 2 are short.',
        '',
        'BELOW THE MINIMUM',
        '#99 Gus Gray: 0 of 3 (short by 3)',
        '#1 Eve Evans: 2 of 3 (short by 1)',
        '',
        'MET THE MINIMUM',
        '#2 Ben Brown: 3',
        '#10 Ava Adams: 7',
        '#21 Finn Ford: 3',
        '',
        'NOT COUNTED',
        '#7 Dee Diaz: excused (Sore ankle), played 1',
        '#33 Cal Cole: absent',
        'Hal Hill: absent (Sick)',
        '',
        'Notes: Rain delay in the second quarter.',
        '',
        'Tracked with MinPlay',
      ].join('\n')
    );
  });

  it('marks a game that is still being played', async () => {
    const f = await mixedGame();
    const live = reportText(await f.detail());
    expect(live.split('\n')[1]).toBe('Minimum: 3 plays | Plays counted: 8 (game in progress)');
    await finishGame(f.t.db, f.gameId);
    expect(reportText(await f.detail())).not.toContain('in progress');
  });

  it('lists the players furthest from the minimum first', async () => {
    const f = await startGame(FOOTBALL, ROSTER.slice(0, 4), { minPlays: 4 });
    await count(f, ['ava', 'ben', 'cal']);
    await count(f, ['ava', 'ben']);
    await count(f, ['ava']);
    // Ava 3 (short 1), Ben 2 (short 2), Cal 1 (short 3), Dee 0 (short 4)
    const text = reportText(await f.detail());
    const section = text.slice(text.indexOf('BELOW THE MINIMUM')).split('\n').slice(1, 5);
    expect(section).toEqual([
      '#7 Dee Diaz: 0 of 4 (short by 4)',
      '#33 Cal Cole: 1 of 4 (short by 3)',
      '#2 Ben Brown: 2 of 4 (short by 2)',
      '#10 Ava Adams: 3 of 4 (short by 1)',
    ]);
  });

  it('leaves out the sections that have nobody in them', async () => {
    const f = await startGame(BASEBALL, ROSTER.slice(0, 3));
    await count(f, ['ava', 'ben', 'cal'], 2);
    await finishGame(f.t.db, f.gameId);
    const text = reportText(await f.detail());
    expect(text).toBe(
      [
        'Sluggers vs Tigers - Sat, Sep 12, 2026',
        'Minimum: 2 innings | Innings counted: 2',
        'All 3 players met the minimum of 2 innings.',
        '',
        'MET THE MINIMUM',
        '#2 Ben Brown: 2',
        '#10 Ava Adams: 2',
        '#33 Cal Cole: 2',
        '',
        'Tracked with MinPlay',
      ].join('\n')
    );
    expect(text).not.toContain('BELOW THE MINIMUM');
    expect(text).not.toContain('NOT COUNTED');
    expect(text).not.toContain('Notes:');
  });

  it('has only a "not counted" section when nobody was eligible', async () => {
    const f = await startGame(FOOTBALL, ROSTER.slice(0, 2), { absent: ['ava'], opponent: '' });
    await setPlayerStatus(f.t.db, f.gameId, f.id.ben, 'exempt');
    const text = reportText(await f.detail());
    expect(text).toBe(
      [
        'Bulldogs - Sat, Sep 12, 2026',
        'Minimum: 3 plays | Plays counted: 0 (game in progress)',
        'No players were counted in this game.',
        '',
        'NOT COUNTED',
        '#2 Ben Brown: excused',
        '#10 Ava Adams: absent',
        '',
        'Tracked with MinPlay',
      ].join('\n')
    );
  });

  it('only has a "below the minimum" section when nobody has played yet', async () => {
    const f = await startGame(FOOTBALL, ROSTER.slice(0, 2));
    const text = reportText(await f.detail());
    expect(text).toContain('BELOW THE MINIMUM');
    expect(text).not.toContain('MET THE MINIMUM');
    expect(text).not.toContain('NOT COUNTED');
    expect(text).toContain('0 of 2 players met the minimum of 3 plays. 2 are short.');
  });

  it('includes multi-line notes as written', async () => {
    const f = await startGame(FOOTBALL, ROSTER.slice(0, 1), { notes: 'Field 3.\nShortened to 3 quarters.' });
    expect(reportText(await f.detail())).toContain('\n\nNotes: Field 3.\nShortened to 3 quarters.\n\nTracked with MinPlay');
  });
});

describe('reportHtml', () => {
  /** Tag names that the report template itself uses. Anything else came from user data. */
  const TEMPLATE_TAGS = new Set([
    'html',
    'head',
    'meta',
    'title',
    'style',
    'body',
    'div',
    'h1',
    'p',
    'table',
    'thead',
    'tbody',
    'tr',
    'th',
    'td',
    'b',
    'br',
    'span',
  ]);

  const tagNames = (html: string) =>
    new Set(Array.from(html.matchAll(/<\/?([a-zA-Z][\w-]*)/g), (match) => match[1].toLowerCase()));

  it('is a complete page with the result, a table of players and a place to sign', async () => {
    const f = await mixedGame();
    await finishGame(f.t.db, f.gameId);
    const html = reportHtml(await f.detail());
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<title>Bulldogs vs Tigers - Sat, Sep 12, 2026</title>');
    expect(html).toContain('<h1>Bulldogs vs Tigers</h1>');
    expect(html).toContain('<p class="headline warn">3 of 5 players met the minimum of 3 plays. 2 are short.</p>');
    expect(html).toContain('Minimum: <b>3 plays</b>');
    expect(html).toContain('Plays counted: <b>8</b>');
    expect(html).toContain('Players counted: <b>5</b>');
    expect(html).toContain('Absent: <b>2</b>');
    expect(html).toContain('Excused: <b>1</b>');
    expect(html).toContain('<b>Notes:</b> Rain delay in the second quarter.');
    expect(html).toContain('Coach signature');
    expect(html).toContain('Tracked with MinPlay');
    // The team colour is used for the accent bar.
    expect(html).toContain('background: #2563EB');
    // One table row per player, in jersey order.
    const names = Array.from(html.matchAll(/<td class="left name">([^<]*)<\/td>/g), (match) => match[1]);
    expect(names).toEqual([
      'Eve Evans',
      'Ben Brown',
      'Dee Diaz',
      'Ava Adams',
      'Finn Ford',
      'Cal Cole',
      'Gus Gray',
      'Hal Hill',
    ]);
    expect(Array.from(tagNames(html)).every((tag) => TEMPLATE_TAGS.has(tag))).toBe(true);
  });

  it('shows each player’s result, with the reason for an absence', async () => {
    const f = await mixedGame();
    const html = reportHtml(await f.detail());
    expect(html).toContain('<td class="left result met">Met</td>');
    expect(html).toContain('<td class="left result short">Short by 3</td>');
    expect(html).toContain('<td class="left result exempt">Excused <span class="note">(Sore ankle)</span></td>');
    expect(html).toContain('<td class="left result absent">Absent <span class="note">(Sick)</span></td>');
    expect(html).toContain('<td class="left result absent">Absent</td>');
    // An absent player's total is left blank rather than shown as 0.
    const cal = html.split('\n').find((line) => line.includes('Cal Cole'));
    expect(cal).toContain('<td class="total"></td>');
    const gus = html.split('\n').find((line) => line.includes('Gus Gray'));
    expect(gus).toContain('<td class="total">0</td>');
  });

  it('shows the total of a player who was counted before being marked absent', async () => {
    const f = await startGame(FOOTBALL, ROSTER.slice(0, 2));
    await count(f, ['ava', 'ben'], 2);
    await setPlayerStatus(f.t.db, f.gameId, f.id.ava, 'absent', 'Left early');
    const detail = await f.detail();
    const ava = reportHtml(detail)
      .split('\n')
      .find((line) => line.includes('Ava Adams'));
    expect(ava).toContain('<td class="total">2</td>');
    expect(reportText(detail)).toContain('#10 Ava Adams: absent (Left early), played 2');
  });

  it('has three places to sign and says whose count it is', async () => {
    const f = await startGame(FOOTBALL, ROSTER.slice(0, 2));
    const html = reportHtml(await f.detail());
    expect(html).toContain('<div>Coach signature</div>');
    expect(html).toContain('<div>Opposing coach</div>');
    expect(html).toContain('<div>League official</div>');
    expect(html).toContain('This sheet is the team&#39;s own count.');
    // No time is printed unless the caller says when the sheet was made.
    expect(html).not.toContain('Report made');
  });

  it('prints when the sheet was made, when told', async () => {
    const f = await startGame(FOOTBALL, ROSTER.slice(0, 2));
    const createdAt = new Date(2026, 8, 12, 15, 42).getTime();
    const html = reportHtml(await f.detail(), { createdAt });
    expect(html).toContain('Tracked with MinPlay &middot; Report made Sat, Sep 12, 2026 at 3:42 PM<br />');
  });

  it('has a column per period, including overtime, and leaves zeros blank', async () => {
    const f = await mixedGame();
    const html = reportHtml(await f.detail());
    expect(html).toContain('<th>Q1</th><th>Q2</th><th>Q3</th><th>Q4</th><th>OT</th>');
    const ben = html.split('\n').find((line) => line.includes('Ben Brown'));
    expect(ben).toBe(
      '<tr><td class="num">2</td><td class="left name">Ben Brown</td>' +
        '<td>2</td><td></td><td></td><td></td><td>1</td>' +
        '<td></td><td class="total">3</td><td class="left result met">Met</td></tr>'
    );
  });

  it('shows the adjustment column only when a correction was made', async () => {
    const f = await startGame(FOOTBALL, ROSTER.slice(0, 2));
    await count(f, ['ava', 'ben'], 2);
    let html = reportHtml(await f.detail());
    expect(html).not.toContain('Adj.');
    const plain = html.split('\n').find((line) => line.includes('Ava Adams'));
    expect(plain).toBe(
      '<tr><td class="num">10</td><td class="left name">Ava Adams</td>' +
        '<td>2</td><td></td><td></td><td></td>' +
        '<td class="total">2</td><td class="left result short">Short by 1</td></tr>'
    );

    await adjustPlayer(f.t.db, f.gameId, f.id.ava, 2);
    await adjustPlayer(f.t.db, f.gameId, f.id.ben, -1);
    html = reportHtml(await f.detail());
    expect(html).toContain('<th>Adj.</th><th>Total</th>');
    expect(html.split('\n').find((line) => line.includes('Ava Adams'))).toContain('<td>+2</td><td class="total">4</td>');
    expect(html.split('\n').find((line) => line.includes('Ben Brown'))).toContain('<td>-1</td><td class="total">1</td>');

    // A correction that is taken back hides the column again.
    await adjustPlayer(f.t.db, f.gameId, f.id.ava, -2);
    await adjustPlayer(f.t.db, f.gameId, f.id.ben, 1);
    expect(reportHtml(await f.detail())).not.toContain('Adj.');
  });

  it('marks a game that is still in progress, and stops once it has ended', async () => {
    const f = await startGame(FOOTBALL, ROSTER.slice(0, 2));
    expect(reportHtml(await f.detail())).toContain('Game in progress');
    await finishGame(f.t.db, f.gameId);
    expect(reportHtml(await f.detail())).not.toContain('Game in progress');
  });

  it('colours the headline green only when nobody is short', async () => {
    const f = await startGame(FOOTBALL, ROSTER.slice(0, 2));
    expect(reportHtml(await f.detail())).toContain('<p class="headline warn">');
    await count(f, ['ava', 'ben'], 3);
    expect(reportHtml(await f.detail())).toContain(
      '<p class="headline ok">All 2 players met the minimum of 3 plays.</p>'
    );
  });

  it('leaves out the absent / excused facts and the notes when there are none', async () => {
    const f = await startGame(FOOTBALL, ROSTER.slice(0, 2));
    const html = reportHtml(await f.detail());
    expect(html).not.toContain('Absent:');
    expect(html).not.toContain('Excused:');
    expect(html).not.toContain('class="notes"');
  });

  it('has no period columns for a game with a single period', async () => {
    const f = await startGame({ ...FOOTBALL, periodName: 'Game', periodCount: 1 }, ROSTER.slice(0, 2));
    await count(f, ['ava', 'ben']);
    const html = reportHtml(await f.detail());
    expect(html).toContain('<th class="left">Player</th><th>Total</th>');
    expect(html.split('\n').find((line) => line.includes('Ava Adams'))).toBe(
      '<tr><td class="num">10</td><td class="left name">Ava Adams</td>' +
        '<td class="total">1</td><td class="left result short">Short by 2</td></tr>'
    );
  });

  it('escapes everything a user typed, so names can never run as code', async () => {
    const script = '<script>alert(1)</script>';
    const f = await startGame(
      { ...FOOTBALL, name: script, unitSingular: 'pl<y', unitPlural: 'pl<ys', periodName: '<Q>' },
      [
        { number: '<1>', name: script },
        { number: '2', name: 'O\'Neil <img src=x onerror=alert(1)>' },
        { number: '3', name: 'Tom & "Jerry"' },
      ],
      { opponent: 'Rock & "Roll" <b>bold</b>', notes: '</p><script>alert("notes")</script> & more' }
    );
    await setPlayerStatus(f.t.db, f.gameId, f.id.p2, 'exempt', '<i>hurt</i> & "sore"');
    await count(f, ['p0', 'p1']);
    const detail = await f.detail();
    // The fixture really does carry the hostile text.
    expect(detail.team.name).toBe(script);
    expect(detail.players.map((p) => p.name)).toContain(script);

    const html = reportHtml(detail);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<i>');
    expect(html).not.toContain('<b>bold');
    expect(html).not.toContain('<Q>');
    expect(html).not.toContain('pl<y');
    expect(html).not.toContain('"Jerry"');
    expect(html).not.toContain('"Roll"');
    expect(html).not.toContain('"sore"');
    expect(html).not.toContain("O'Neil");
    expect(html).not.toContain('& more');
    expect(Array.from(tagNames(html)).every((tag) => TEMPLATE_TAGS.has(tag))).toBe(true);

    // ... and the text is all still there, escaped.
    expect(html).toContain('<h1>&lt;script&gt;alert(1)&lt;/script&gt; vs Rock &amp; &quot;Roll&quot; &lt;b&gt;bold&lt;/b&gt;</h1>');
    expect(html).toContain('<td class="num">&lt;1&gt;</td><td class="left name">&lt;script&gt;alert(1)&lt;/script&gt;</td>');
    expect(html).toContain('O&#39;Neil &lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('Tom &amp; &quot;Jerry&quot;');
    expect(html).toContain('(&lt;i&gt;hurt&lt;/i&gt; &amp; &quot;sore&quot;)');
    expect(html).toContain('&lt;/p&gt;&lt;script&gt;alert(&quot;notes&quot;)&lt;/script&gt; &amp; more');
    expect(html).toContain('Minimum: <b>3 pl&lt;ys</b>');
    expect(html).toContain('<th>&lt;1</th>');
    expect(html).toContain('<title>&lt;script&gt;');
  });

  it('never puts an unexpected team colour into the page', async () => {
    const f = await startGame({ ...FOOTBALL, color: 'red;}</style><script>alert(2)</script>' }, ROSTER.slice(0, 1));
    const detail = await f.detail();
    expect(detail.team.color).toContain('<script>');
    const html = reportHtml(detail);
    expect(html).not.toContain('alert(2)');
    expect(html).not.toContain('<script');
    expect(html).toContain('background: #1F6FEB');
  });
});

describe('escapeHtml', () => {
  it('escapes the five characters that matter in HTML', () => {
    expect(escapeHtml(`<a href="x" title='y'>Tom & Jerry</a>`)).toBe(
      '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;Tom &amp; Jerry&lt;/a&gt;'
    );
  });

  it('does not double-escape, and leaves ordinary text alone', () => {
    expect(escapeHtml('&lt;')).toBe('&amp;lt;');
    expect(escapeHtml('José Ñandú #12 – 3/4')).toBe('José Ñandú #12 – 3/4');
    expect(escapeHtml('')).toBe('');
  });
});

describe('reportFileName', () => {
  it('names the file after the teams and the date', async () => {
    const f = await startGame(FOOTBALL, ROSTER.slice(0, 1));
    expect(reportFileName(await f.detail())).toBe('Bulldogs vs Tigers 2026-09-12');
  });

  it('leaves the opponent out when there is none', async () => {
    const f = await startGame(FOOTBALL, ROSTER.slice(0, 1), { opponent: '  ', gameDate: '2026-11-01' });
    expect(reportFileName(await f.detail())).toBe('Bulldogs 2026-11-01');
  });

  it('follows a renamed opponent and a changed date', async () => {
    const f = await startGame(FOOTBALL, ROSTER.slice(0, 1));
    await updateGame(f.t.db, f.gameId, { opponent: 'North Side Rockets', gameDate: '2026-10-03' });
    expect(reportFileName(await f.detail())).toBe('Bulldogs vs North Side Rockets 2026-10-03');
  });
});
