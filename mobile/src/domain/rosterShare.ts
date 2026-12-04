/**
 * Phone-to-phone roster sharing. A team's roster and counting rules are packed
 * into a short text payload that fits in a QR code; another phone scans the
 * code and gets its own copy of the team. Nothing is sent over the internet.
 */
import type { CountingRules, PlayerDraft } from './types';

export interface SharedRoster extends CountingRules {
  teamName: string;
  sportKey: string;
  color: string;
  players: PlayerDraft[];
}

/** Every payload starts with this so that unrelated QR codes are rejected. */
export const ROSTER_SHARE_PREFIX = 'MPT1:';

/**
 * Largest payload we will put in a single QR code. Above this the code gets
 * too dense to scan reliably off a phone screen, and the app offers a file
 * share instead.
 */
export const MAX_QR_BYTES = 1700;

/** Payloads up to this size can afford the more robust error-correction level. */
export const QR_COMFORT_BYTES = 950;

interface Wire {
  /** team name */
  t: string;
  /** sport key */
  s: string;
  /** colour */
  c: string;
  /** [unitSingular, unitPlural] */
  u: [string, string];
  /** minimum */
  m: number;
  /** field size (0 = none) */
  f: number;
  /** [periodName, periodCount] */
  p: [string, number];
  /** players as [number, name] */
  r: [string, string][];
}

/** Escape non-ASCII characters so every QR scanner decodes the text identically. */
function toAscii(json: string): string {
  return json.replace(/[\u0080-\uffff]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

export function encodeRosterShare(roster: SharedRoster): string {
  const wire: Wire = {
    t: roster.teamName,
    s: roster.sportKey,
    c: roster.color,
    u: [roster.unitSingular, roster.unitPlural],
    m: roster.minPlays,
    f: roster.fieldSize ?? 0,
    p: [roster.periodName, roster.periodCount],
    r: roster.players.map((p) => [p.number, p.name]),
  };
  return ROSTER_SHARE_PREFIX + toAscii(JSON.stringify(wire));
}

/** Size of a payload in bytes (it is pure ASCII, so one byte per character). */
export function payloadBytes(payload: string): number {
  return payload.length;
}

export function fitsInQr(payload: string): boolean {
  return payloadBytes(payload) <= MAX_QR_BYTES;
}

const isString = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const isInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/**
 * Read a scanned payload. Returns null if the text is not a roster from this
 * app or is malformed in any way - scanned data is never trusted.
 */
export function decodeRosterShare(payload: string): SharedRoster | null {
  const text = payload.trim();
  if (!text.startsWith(ROSTER_SHARE_PREFIX) || text.length > 20_000) return null;
  let data: unknown;
  try {
    data = JSON.parse(text.slice(ROSTER_SHARE_PREFIX.length));
  } catch {
    return null;
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null;
  const w = data as Partial<Record<keyof Wire, unknown>>;
  if (!isString(w.t, 80) || w.t.trim() === '') return null;
  if (!isString(w.s, 40)) return null;
  if (!isString(w.c, 9) || !/^#[0-9a-fA-F]{6}$/.test(w.c)) return null;
  if (!Array.isArray(w.u) || w.u.length !== 2 || !isString(w.u[0], 30) || !isString(w.u[1], 30)) return null;
  if (!isInt(w.m, 0, 999)) return null;
  if (!isInt(w.f, 0, 99)) return null;
  if (!Array.isArray(w.p) || w.p.length !== 2 || !isString(w.p[0], 30) || !isInt(w.p[1], 1, 20)) return null;
  if (!Array.isArray(w.r) || w.r.length > 200) return null;
  const players: PlayerDraft[] = [];
  for (const row of w.r) {
    if (!Array.isArray(row) || row.length !== 2 || !isString(row[0], 8) || !isString(row[1], 80)) return null;
    players.push({ number: row[0], name: row[1] });
  }
  return {
    teamName: w.t.trim(),
    sportKey: w.s,
    color: w.c,
    unitSingular: w.u[0],
    unitPlural: w.u[1],
    minPlays: w.m,
    fieldSize: w.f === 0 ? null : w.f,
    periodName: w.p[0],
    periodCount: w.p[1],
    players,
  };
}
