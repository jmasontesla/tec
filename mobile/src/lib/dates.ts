/** Helpers for the "YYYY-MM-DD" calendar dates used for games. */

const pad = (n: number) => String(n).padStart(2, '0');

/** Today's date in the device's own time zone, as "YYYY-MM-DD". */
export function todayISO(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Parse "YYYY-MM-DD" as a local date. Returns null if it is not a real date. */
export function parseISODate(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

export function isValidISODate(iso: string): boolean {
  return parseISODate(iso) !== null;
}

const GAME_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * True for a real calendar day written exactly as "YYYY-MM-DD" (so not "2026-02-30", "2026-13-01"
 * or " 2026-09-12"). The one test for a date that is about to be saved: a game's date when it is
 * typed in, and when it arrives in a backup file.
 */
export function isGameDate(value: string): boolean {
  const match = GAME_DATE_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth[month - 1];
}

/** Move a date by a number of days: shiftISODate("2026-09-30", 1) -> "2026-10-01". */
export function shiftISODate(iso: string, days: number): string {
  const date = parseISODate(iso) ?? new Date();
  date.setDate(date.getDate() + days);
  return todayISO(date);
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Sat, Sep 12, 2026" - short, unambiguous, and the same on every device. */
export function formatGameDate(iso: string): string {
  const date = parseISODate(iso);
  if (!date) return iso;
  return `${WEEKDAYS[date.getDay()]}, ${MONTHS[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`;
}

/** "Today", "Yesterday", "Tomorrow" or the short date. */
export function formatRelativeDate(iso: string, now: Date = new Date()): string {
  const today = todayISO(now);
  if (iso === today) return 'Today';
  if (iso === shiftISODate(today, -1)) return 'Yesterday';
  if (iso === shiftISODate(today, 1)) return 'Tomorrow';
  return formatGameDate(iso);
}

/** "3:42 PM" from a timestamp. */
export function formatClock(timestamp: number): string {
  const date = new Date(timestamp);
  const hours = date.getHours();
  const h12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${h12}:${pad(date.getMinutes())} ${hours < 12 ? 'AM' : 'PM'}`;
}
