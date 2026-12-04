/**
 * The questions Settings > Restore asks, driven through the real hook with the real data layer.
 * Only the screen parts (dialogs, the file chooser, navigation) are stand-ins.
 */
import type { ConfirmOptions, ChooseOptions } from '@/components/ui';
import type { AppDatabase } from '@/db/database';
import { exportBackup } from '@/db/repos/backup';
import { createGame, finishGame, getGameDetail, recordPlay } from '@/db/repos/games';
import { countData } from '@/db/repos/maintenance';
import { addPlayers, listPlayers } from '@/db/repos/players';
import { createTeam, listTeams, type TeamInput } from '@/db/repos/teams';
import type { BackupFile } from '@/domain/backup';
import { pickTextFile } from '@/lib/files';

import { createTestDb, type TestDb } from '../../../../test-utils/nodeSqlite';
import { useDataActions } from '../useDataActions';

const mockDialogs = {
  alert: jest.fn<Promise<void>, [string, string?]>(async () => {}),
  choose: jest.fn<Promise<string | null>, [ChooseOptions<string>]>(async () => null),
  confirm: jest.fn<Promise<boolean>, [ConfirmOptions]>(async () => false),
  prompt: jest.fn(async () => null),
  toast: jest.fn(),
};
const mockDb: { current: AppDatabase | null } = { current: null };

// The hook is called once, outside a component: its state and refs only have to hold a value.
jest.mock('react', () => ({
  ...jest.requireActual<typeof import('react')>('react'),
  useRef: <T,>(value: T) => ({ current: value }),
  useState: <T,>(value: T) => [value, () => {}],
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ dismissTo: jest.fn() }) }));
jest.mock('@/components/ui', () => ({ useDialogs: () => mockDialogs }));
jest.mock('@/db/provider', () => ({ useDb: () => mockDb.current }));
jest.mock('@/lib/files', () => ({
  canShareFiles: true,
  clearTempFiles: jest.fn(),
  pickTextFile: jest.fn(),
  shareTextFile: jest.fn(),
}));
jest.mock('../thisDevice', () => ({ DEVICE_WORD: 'phone' }));

const FOOTBALL: TeamInput = {
  name: 'Bulldogs',
  sportKey: 'football',
  color: '#1B4FD8',
  unitSingular: 'play',
  unitPlural: 'plays',
  minPlays: 3,
  fieldSize: 11,
  periodName: 'Quarter',
  periodCount: 4,
};

const open: TestDb[] = [];

async function phone(prefix: string): Promise<TestDb> {
  const t = await createTestDb();
  let n = 0;
  t.env.newId = () => `${prefix}-${++n}`;
  open.push(t);
  return t;
}

/** Another coach's phone: one team with three players, a lineup-free roster and one finished game. */
async function otherCoach() {
  const other = await phone('other');
  const team = await createTeam(other.db, { ...FOOTBALL, name: 'Sample Tigers' });
  const players = await addPlayers(other.db, team.id, [
    { name: 'Ava', number: '1' },
    { name: 'Ben', number: '2' },
    { name: 'Cal', number: '3' },
  ]);
  const game = await createGame(other.db, { teamId: team.id, opponent: 'Lions', gameDate: '2026-09-05' });
  await recordPlay(other.db, game.id, [players[0].id]);
  await finishGame(other.db, game.id);
  return { other, team };
}

/** This phone: two teams of its own and a finished game with a play counted. */
async function thisPhone() {
  const mine = await phone('mine');
  const bulldogs = await createTeam(mine.db, FOOTBALL);
  const [dee] = await addPlayers(mine.db, bulldogs.id, [{ name: 'Dee', number: '4' }, { name: 'Eli', number: '5' }]);
  await createTeam(mine.db, { ...FOOTBALL, name: 'Rockets' });
  const game = await createGame(mine.db, { teamId: bulldogs.id, opponent: 'Bears', gameDate: '2026-09-12' });
  await recordPlay(mine.db, game.id, [dee.id]);
  await finishGame(mine.db, game.id);
  mockDb.current = mine.db;
  return { mine, bulldogs, game };
}

const picks = (file: BackupFile, name: string) =>
  jest.mocked(pickTextFile).mockResolvedValue({ name, text: JSON.stringify(file) });

beforeEach(() => {
  jest.clearAllMocks();
  mockDialogs.choose.mockResolvedValue(null);
  mockDialogs.confirm.mockResolvedValue(false);
});

afterEach(() => {
  for (const t of open.splice(0)) t.driver.close();
  mockDb.current = null;
});

describe('restoring a team file another coach sent', () => {
  it('asks one harmless question, never offers to replace everything, and adds the team', async () => {
    const { other, team } = await otherCoach();
    const { mine, game } = await thisPhone();
    picks(await exportBackup(other.db, { teamId: team.id, rosterOnly: true }), 'Sample-Tigers-team.json');
    mockDialogs.confirm.mockResolvedValue(true);

    await useDataActions().restore();

    // No "which way?" sheet at all - so no "Replace everything" to tap by mistake.
    expect(mockDialogs.choose).not.toHaveBeenCalled();
    expect(mockDialogs.confirm).toHaveBeenCalledTimes(1);
    const question = mockDialogs.confirm.mock.calls[0][0];
    expect(question.title).toBe('Add this team?');
    expect(question.message).toContain('Sample Tigers · 3 players');
    expect(question.confirmLabel).toBe('Add team');
    expect(question.destructive).toBeFalsy();
    expect(`${question.title} ${question.message}`).not.toMatch(/replace|backup/i);

    // Everything that was on the phone is still there, and the team has arrived.
    expect((await listTeams(mine.db)).map((t) => t.name)).toEqual(['Bulldogs', 'Rockets', 'Sample Tigers']);
    expect(await countData(mine.db)).toEqual({ teams: 3, players: 5, games: 1 });
    expect((await getGameDetail(mine.db, game.id))!.totalPlays).toBe(1);
    expect((await listPlayers(mine.db, team.id)).map((p) => p.name)).toEqual(['Ava', 'Ben', 'Cal']);
    expect(mockDialogs.toast).toHaveBeenCalledWith(expect.objectContaining({ message: 'Added 1 team, 3 players' }));
    expect(mockDialogs.alert).not.toHaveBeenCalled();
  });

  it('changes nothing when the coach says no', async () => {
    const { other, team } = await otherCoach();
    const { mine } = await thisPhone();
    picks(await exportBackup(other.db, { teamId: team.id, rosterOnly: true }), 'Sample-Tigers-team.json');

    await useDataActions().restore();

    expect(mockDialogs.confirm).toHaveBeenCalledTimes(1);
    expect(await countData(mine.db)).toEqual({ teams: 2, players: 2, games: 1 });
    expect(mockDialogs.toast).not.toHaveBeenCalled();
  });

  it('treats a team file that carries games the same way', async () => {
    const { other, team } = await otherCoach();
    const { mine } = await thisPhone();
    picks(await exportBackup(other.db, { teamId: team.id }), 'Sample-Tigers-team.json');
    mockDialogs.confirm.mockResolvedValue(true);

    await useDataActions().restore();

    expect(mockDialogs.choose).not.toHaveBeenCalled();
    expect(mockDialogs.confirm.mock.calls[0][0].message).toContain('Sample Tigers · 3 players · 1 game');
    expect(await countData(mine.db)).toEqual({ teams: 3, players: 5, games: 2 });
    expect(mockDialogs.toast).toHaveBeenCalledWith(expect.objectContaining({ message: 'Added 1 team, 3 players, 1 game' }));
  });
});

describe('restoring a backup', () => {
  it('offers both ways, and tells the truth about what "add" does', async () => {
    const { other } = await otherCoach();
    const { mine } = await thisPhone();
    picks(await exportBackup(other.db), 'minplay-backup-2026-09-12.json');
    mockDialogs.choose.mockResolvedValue('merge');

    await useDataActions().restore();

    const sheet = mockDialogs.choose.mock.calls[0][0];
    expect(sheet.title).toBe('Restore this backup?');
    expect(sheet.options.map((o) => o.value)).toEqual(['merge', 'replace']);
    expect(sheet.options[0].description).toBe(
      'Keeps everything you have now and adds what is missing. If a team, player or game is in both, the newer one is kept.'
    );
    // Adding needs no second question.
    expect(mockDialogs.confirm).not.toHaveBeenCalled();
    expect(await countData(mine.db)).toEqual({ teams: 3, players: 5, games: 2 });
    expect(mockDialogs.toast).toHaveBeenCalledWith(expect.objectContaining({ message: 'Restored 1 team, 3 players, 1 game' }));
  });

  it('replaces everything only after a second, clearly worded question', async () => {
    const { other } = await otherCoach();
    const { mine } = await thisPhone();
    picks(await exportBackup(other.db), 'minplay-backup-2026-09-12.json');
    mockDialogs.choose.mockResolvedValue('replace');

    await useDataActions().restore();
    expect(mockDialogs.confirm).toHaveBeenCalledTimes(1);
    expect(mockDialogs.confirm.mock.calls[0][0]).toMatchObject({ confirmLabel: 'Replace', destructive: true });
    // "Cancel" there leaves everything alone ...
    expect(await countData(mine.db)).toEqual({ teams: 2, players: 2, games: 1 });

    // ... and "Replace" does what it says.
    mockDialogs.confirm.mockResolvedValue(true);
    await useDataActions().restore();
    expect((await listTeams(mine.db)).map((t) => t.name)).toEqual(['Sample Tigers']);
  });

  it('is still a backup when it has no games yet', async () => {
    const other = await phone('other');
    await createTeam(other.db, { ...FOOTBALL, name: 'New Team' });
    await thisPhone();
    picks(await exportBackup(other.db), 'minplay-backup-2026-09-12.json');

    await useDataActions().restore();

    expect(mockDialogs.choose).toHaveBeenCalledTimes(1);
    expect(mockDialogs.choose.mock.calls[0][0].options.map((o) => o.value)).toEqual(['merge', 'replace']);
  });

  it('says why a file was refused and changes nothing', async () => {
    const { mine } = await thisPhone();
    jest.mocked(pickTextFile).mockResolvedValue({ name: 'holiday.json', text: '{"photos":[]}' });

    await useDataActions().restore();

    expect(mockDialogs.alert).toHaveBeenCalledWith('That file can’t be restored', 'That file is not a backup from this app.');
    expect(mockDialogs.choose).not.toHaveBeenCalled();
    expect(mockDialogs.confirm).not.toHaveBeenCalled();
    expect(await countData(mine.db)).toEqual({ teams: 2, players: 2, games: 1 });
  });
});
