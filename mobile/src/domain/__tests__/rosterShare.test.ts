/**
 * Phone-to-phone roster sharing: what goes into the QR code must come back out
 * exactly, and anything that is not a roster from this app must be refused.
 */
import {
  MAX_QR_BYTES,
  QR_COMFORT_BYTES,
  ROSTER_SHARE_PREFIX,
  decodeRosterShare,
  encodeRosterShare,
  fitsInQr,
  payloadBytes,
  type SharedRoster,
} from '../rosterShare';

const TIGERS: SharedRoster = {
  teamName: 'Tigers',
  sportKey: 'football',
  color: '#1B4FD8',
  unitSingular: 'play',
  unitPlural: 'plays',
  minPlays: 8,
  fieldSize: 11,
  periodName: 'Quarter',
  periodCount: 4,
  players: [
    { number: '2', name: 'Avery Brooks' },
    { number: '10', name: 'Sam Carter' },
    { number: '', name: 'Jordan Lee' },
  ],
};

/** The wire format, for building payloads that the encoder itself would never produce. */
interface Wire {
  t: unknown;
  s: unknown;
  c: unknown;
  u: unknown;
  m: unknown;
  f: unknown;
  p: unknown;
  r: unknown;
}

const VALID_WIRE: Wire = {
  t: 'Tigers',
  s: 'football',
  c: '#1B4FD8',
  u: ['play', 'plays'],
  m: 8,
  f: 11,
  p: ['Quarter', 4],
  r: [
    ['2', 'Avery Brooks'],
    ['', 'Jordan Lee'],
  ],
};

const payloadOf = (wire: Partial<Wire> | unknown) => ROSTER_SHARE_PREFIX + JSON.stringify(wire);
const withWire = (patch: Partial<Wire>) => payloadOf({ ...VALID_WIRE, ...patch });

/** A realistic roster of `count` players with two-part names and one- or two-digit numbers. */
function rosterOf(count: number): SharedRoster {
  const first = ['Avery', 'Mateo', 'Jordan', 'Samantha', 'Riley', 'Christopher', 'Dakota', 'Eli', 'Noah', 'Jamie'];
  const last = ['Brooks', 'Alvarez', 'Lee', 'Carter', 'Nguyen', 'Okafor', 'Reyes', 'Thompson', 'Patel', 'Sullivan-Wright'];
  return {
    ...TIGERS,
    teamName: 'Westside Junior Tigers 10U',
    players: Array.from({ length: count }, (_, i) => ({
      number: String(i + 1),
      name: `${first[i % first.length]} ${last[(i * 7 + 3) % last.length]}`,
    })),
  };
}

describe('encodeRosterShare / decodeRosterShare', () => {
  it('round-trips a team and its roster', () => {
    const payload = encodeRosterShare(TIGERS);
    expect(payload.startsWith(ROSTER_SHARE_PREFIX)).toBe(true);
    expect(decodeRosterShare(payload)).toEqual(TIGERS);
  });

  it('round-trips accents, other alphabets, quotes and emoji', () => {
    const roster: SharedRoster = {
      ...TIGERS,
      teamName: 'Les Élans de Montréal ⚡',
      unitSingular: 'entrée',
      unitPlural: 'entrées',
      periodName: 'Période',
      players: [
        { number: '1', name: 'José Ñandú' },
        { number: '2', name: 'Zoë Brontë-Müller' },
        { number: '3', name: '李小龙' },
        { number: '4', name: 'Даша Иванова' },
        { number: '5', name: 'Dwayne "The Rock" Johnson' },
        { number: '6', name: "Kai O'Connor" },
        { number: '7', name: 'Sam 🏈 Carter' },
        { number: '8', name: 'Family 👨‍👩‍👧‍👦 Name' },
        { number: '9', name: 'Back\\slash / slash' },
        { number: '00', name: 'Tab\tand\nnewline' },
      ],
    };
    const payload = encodeRosterShare(roster);
    expect(decodeRosterShare(payload)).toEqual(roster);
  });

  it('produces plain ASCII, so every QR scanner reads the same text', () => {
    const payload = encodeRosterShare({
      ...TIGERS,
      teamName: 'Élans ⚡',
      players: [{ number: '7', name: 'Sam 🏈 José 李' }],
    });
    expect(payload).toMatch(/^[\x20-\x7e]*$/);
    expect(payloadBytes(payload)).toBe(payload.length);
    expect(payloadBytes(payload)).toBe(Buffer.byteLength(payload, 'utf8'));
  });

  it('keeps empty jersey numbers and numbers like "00" and "7A" as text', () => {
    const roster: SharedRoster = {
      ...TIGERS,
      players: [
        { number: '', name: 'No Number' },
        { number: '00', name: 'Double Zero' },
        { number: '0', name: 'Zero' },
        { number: '7A', name: 'Seven A' },
      ],
    };
    expect(decodeRosterShare(encodeRosterShare(roster))?.players).toEqual(roster.players);
  });

  it('round-trips "no field size" as null', () => {
    const roster: SharedRoster = { ...TIGERS, fieldSize: null };
    const payload = encodeRosterShare(roster);
    expect(payload).toContain('"f":0');
    expect(decodeRosterShare(payload)).toEqual(roster);
    expect(decodeRosterShare(payload)?.fieldSize).toBeNull();
  });

  it('round-trips a team with no players and a minimum of zero', () => {
    const roster: SharedRoster = { ...TIGERS, minPlays: 0, players: [] };
    expect(decodeRosterShare(encodeRosterShare(roster))).toEqual(roster);
  });

  it('does not carry player notes (only numbers and names are shared)', () => {
    const payload = encodeRosterShare({
      ...TIGERS,
      players: [{ number: '4', name: 'Eli Thompson', note: 'Asthma - inhaler in bag' }],
    });
    expect(payload).not.toContain('Asthma');
    expect(decodeRosterShare(payload)?.players).toEqual([{ number: '4', name: 'Eli Thompson' }]);
  });

  it('tolerates the blank space and line breaks a scanner or a paste may add', () => {
    const payload = encodeRosterShare(TIGERS);
    expect(decodeRosterShare(`  ${payload}\n`)).toEqual(TIGERS);
    expect(decodeRosterShare(`\r\n\t${payload}\r\n`)).toEqual(TIGERS);
  });

  it('trims the team name', () => {
    expect(decodeRosterShare(withWire({ t: '  Tigers  ' }))?.teamName).toBe('Tigers');
  });
});

describe('decodeRosterShare refuses anything that is not a roster', () => {
  it('accepts the reference payload (so the rejections below are for the reason given)', () => {
    expect(decodeRosterShare(payloadOf(VALID_WIRE))).toEqual({
      teamName: 'Tigers',
      sportKey: 'football',
      color: '#1B4FD8',
      unitSingular: 'play',
      unitPlural: 'plays',
      minPlays: 8,
      fieldSize: 11,
      periodName: 'Quarter',
      periodCount: 4,
      players: [
        { number: '2', name: 'Avery Brooks' },
        { number: '', name: 'Jordan Lee' },
      ],
    });
  });

  it.each([
    ['an empty string', ''],
    ['blank space', '   \n'],
    ['ordinary text', 'hello world'],
    ['a web address', 'https://example.com/?q=MPT1:'],
    ['a wifi QR code', 'WIFI:T:WPA;S:HomeNet;P:secret;;'],
    ['JSON without the prefix', JSON.stringify(VALID_WIRE)],
    ['the prefix alone', ROSTER_SHARE_PREFIX],
    ['the prefix followed by junk', `${ROSTER_SHARE_PREFIX}not json at all`],
  ])('returns null for %s', (_label, text) => {
    expect(decodeRosterShare(text)).toBeNull();
  });

  it('returns null for the wrong prefix', () => {
    const body = JSON.stringify(VALID_WIRE);
    expect(decodeRosterShare(`MPT2:${body}`)).toBeNull();
    expect(decodeRosterShare(`mpt1:${body}`)).toBeNull();
    expect(decodeRosterShare(`XMPT1:${body}`)).toBeNull();
    expect(decodeRosterShare(`MPT1${body}`)).toBeNull();
  });

  it('returns null for truncated JSON, wherever it was cut', () => {
    const payload = encodeRosterShare(rosterOf(12));
    for (const keep of [payload.length - 1, payload.length - 2, payload.length - 20, Math.floor(payload.length / 2), 12]) {
      expect(decodeRosterShare(payload.slice(0, keep))).toBeNull();
    }
  });

  it.each([
    ['null', null],
    ['a number', 42],
    ['a string', 'Tigers'],
    ['a list', [VALID_WIRE]],
    ['an empty object', {}],
  ])('returns null when the JSON is %s', (_label, value) => {
    expect(decodeRosterShare(payloadOf(value))).toBeNull();
  });

  it.each<[string, Partial<Wire>]>([
    ['a numeric team name', { t: 42 }],
    ['an empty team name', { t: '' }],
    ['a blank team name', { t: '   ' }],
    ['a team name over 80 characters', { t: 'T'.repeat(81) }],
    ['a missing sport key', { s: undefined }],
    ['a numeric sport key', { s: 7 }],
    ['a sport key over 40 characters', { s: 's'.repeat(41) }],
    ['a colour that is not a hex code', { c: 'red' }],
    ['a short hex colour', { c: '#FFF' }],
    ['a colour with extra text', { c: '#1B4FD8;' }],
    ['a numeric colour', { c: 123456 }],
    ['units that are not a pair', { u: 'plays' }],
    ['a single unit', { u: ['play'] }],
    ['three units', { u: ['play', 'plays', 'played'] }],
    ['a numeric unit', { u: ['play', 5] }],
    ['a unit over 30 characters', { u: ['p'.repeat(31), 'plays'] }],
    ['a negative minimum', { m: -1 }],
    ['a fractional minimum', { m: 2.5 }],
    ['a minimum over 999', { m: 1000 }],
    ['a minimum written as text', { m: '8' }],
    ['a missing minimum', { m: undefined }],
    ['a negative field size', { f: -1 }],
    ['a field size over 99', { f: 100 }],
    ['a field size of null', { f: null }],
    ['a period that is not a pair', { p: 'Quarter' }],
    ['a period with no count', { p: ['Quarter'] }],
    ['a period count of zero', { p: ['Quarter', 0] }],
    ['a period count over 20', { p: ['Quarter', 21] }],
    ['a fractional period count', { p: ['Quarter', 4.5] }],
    ['a numeric period name', { p: [4, 4] }],
    ['a period name over 30 characters', { p: ['Q'.repeat(31), 4] }],
    ['players that are not a list', { r: 'Avery' }],
    ['a missing player list', { r: undefined }],
    ['a player that is not a pair', { r: [['2', 'Avery Brooks'], 'Jordan Lee'] }],
    ['a player with three fields', { r: [['2', 'Avery Brooks', 'note']] }],
    ['a player with only a number', { r: [['2']] }],
    ['a player written as an object', { r: [{ number: '2', name: 'Avery Brooks' }] }],
    ['a numeric jersey number', { r: [[2, 'Avery Brooks']] }],
    ['a numeric player name', { r: [['2', 2]] }],
    ['a jersey number over 8 characters', { r: [['123456789', 'Avery Brooks']] }],
    ['a player name over 80 characters', { r: [['2', 'A'.repeat(81)]] }],
    ['more than 200 players', { r: Array.from({ length: 201 }, (_, i) => [String(i), `Player ${i}`]) }],
  ])('returns null for %s', (_label, patch) => {
    expect(decodeRosterShare(withWire(patch))).toBeNull();
  });

  it('accepts values exactly at the limits', () => {
    const decoded = decodeRosterShare(
      withWire({
        t: 'T'.repeat(80),
        s: 's'.repeat(40),
        u: ['u'.repeat(30), 'v'.repeat(30)],
        m: 999,
        f: 99,
        p: ['P'.repeat(30), 20],
        r: Array.from({ length: 200 }, (_, i) => ['12345678', `${'N'.repeat(76)}${String(i).padStart(4, '0')}`]),
      })
    );
    expect(decoded).not.toBeNull();
    expect(decoded?.players).toHaveLength(200);
    expect(decoded).toMatchObject({ minPlays: 999, fieldSize: 99, periodCount: 20 });
  });

  it('returns null for oversized input, even if it is otherwise valid', () => {
    const body = JSON.stringify(VALID_WIRE);
    // Blank space inside JSON is legal, so only the size check can refuse these.
    const padded = (spaces: number) => `${ROSTER_SHARE_PREFIX}{${' '.repeat(spaces)}${body.slice(1)}`;
    const fits = padded(20_000 - ROSTER_SHARE_PREFIX.length - body.length);
    expect(fits).toHaveLength(20_000);
    expect(decodeRosterShare(fits)).not.toBeNull();
    expect(decodeRosterShare(padded(20_001 - ROSTER_SHARE_PREFIX.length - body.length))).toBeNull();
    expect(decodeRosterShare(padded(500_000))).toBeNull();
  });

  it('ignores unknown extra fields rather than failing', () => {
    expect(decodeRosterShare(payloadOf({ ...VALID_WIRE, x: 'future field' }))).toEqual(
      decodeRosterShare(payloadOf(VALID_WIRE))
    );
    // A "__proto__" key in scanned JSON is just another unknown field: it changes nothing.
    const sneaky = payloadOf(VALID_WIRE).replace(/}$/, ',"__proto__":{"t":"Evil","m":0}}');
    expect(sneaky).toContain('__proto__');
    expect(decodeRosterShare(sneaky)).toEqual(decodeRosterShare(payloadOf(VALID_WIRE)));
    expect(({} as { t?: string }).t).toBeUndefined();
  });

  it('only ever returns the documented fields', () => {
    const decoded = decodeRosterShare(payloadOf({ ...VALID_WIRE, extra: 1 }));
    expect(Object.keys(decoded ?? {}).sort()).toEqual(
      [
        'color',
        'fieldSize',
        'minPlays',
        'periodCount',
        'periodName',
        'players',
        'sportKey',
        'teamName',
        'unitPlural',
        'unitSingular',
      ].sort()
    );
    expect(decoded?.players.every((p) => Object.keys(p).sort().join() === 'name,number')).toBe(true);
  });
});

describe('fitsInQr', () => {
  it('allows payloads up to MAX_QR_BYTES and refuses anything longer', () => {
    expect(fitsInQr('')).toBe(true);
    expect(fitsInQr('x'.repeat(MAX_QR_BYTES - 1))).toBe(true);
    expect(fitsInQr('x'.repeat(MAX_QR_BYTES))).toBe(true);
    expect(fitsInQr('x'.repeat(MAX_QR_BYTES + 1))).toBe(false);
    expect(fitsInQr('x'.repeat(MAX_QR_BYTES * 2))).toBe(false);
  });

  it('has a comfort threshold below the hard limit', () => {
    expect(QR_COMFORT_BYTES).toBeGreaterThan(0);
    expect(QR_COMFORT_BYTES).toBeLessThan(MAX_QR_BYTES);
  });

  it('keeps a 40-player roster under MAX_QR_BYTES', () => {
    const roster = rosterOf(40);
    const payload = encodeRosterShare(roster);
    expect(payloadBytes(payload)).toBeLessThanOrEqual(MAX_QR_BYTES);
    expect(fitsInQr(payload)).toBe(true);
    expect(decodeRosterShare(payload)).toEqual(roster);
  });

  it('keeps a typical 15-player roster within the comfortable size', () => {
    expect(payloadBytes(encodeRosterShare(rosterOf(15)))).toBeLessThanOrEqual(QR_COMFORT_BYTES);
  });

  it('says no for a roster that is too big for one code, which still decodes from a file', () => {
    const roster: SharedRoster = {
      ...TIGERS,
      players: Array.from({ length: 150 }, (_, i) => ({ number: String(i), name: `Player Number ${i} Longname` })),
    };
    const payload = encodeRosterShare(roster);
    expect(fitsInQr(payload)).toBe(false);
    expect(decodeRosterShare(payload)).toEqual(roster);
  });

  it('counts escaped characters at their real cost', () => {
    // Non-ASCII characters are written as \\uXXXX escapes: six bytes each.
    const ascii = encodeRosterShare({ ...TIGERS, players: [{ number: '1', name: 'aaaa' }] });
    const accented = encodeRosterShare({ ...TIGERS, players: [{ number: '1', name: 'éééé' }] });
    expect(payloadBytes(accented) - payloadBytes(ascii)).toBe(4 * 5);
  });
});
