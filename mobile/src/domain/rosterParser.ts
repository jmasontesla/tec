/**
 * Roster import parser: turns pasted text or on-device OCR output into a list
 * of `{ number, name }` players for the coach to review before saving.
 *
 * Pure TypeScript - no React / React Native / Expo imports belong in here.
 *
 * Pipeline (each step is a small function further down this file):
 *
 *   text / OCR lines
 *     -> rows of cells           splitIntoCells / groupLinesIntoRows
 *     -> tokens per row          lexCell (numbers, name words, "noise" columns)
 *     -> non-player rows removed classifyRow (headers, titles, staff, page furniture)
 *     -> document-wide fixes     repairMisreadDigits, dropListIndex, header layout
 *     -> one entry per row       interpretRow (pick the name and the jersey number)
 *     -> column-major zipping    zipColumnMajor (all numbers, then all names)
 *     -> players                 de-duplicated, with a confidence flag
 *
 * Guiding rule: never silently drop a row that might be a player. When unsure
 * the row is kept and marked `confidence: 'low'` so the coach can fix it.
 */

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface OcrPoint {
  x: number;
  y: number;
}

export interface OcrLine {
  text: string;
  /** Axis-aligned bounding box in image pixels. */
  box?: { x: number; y: number; width: number; height: number };
  /** Corner points in order top-left, top-right, bottom-right, bottom-left (if the engine provides them). */
  corners?: OcrPoint[];
}

export interface ParsedPlayer {
  /** Jersey number as text ('' if none found). Leading '#' removed. Keep leading zeros ("00", "07" stay as typed). */
  number: string;
  /** Display name, "First Last" order, tidy capitalisation. '' if no name found. */
  name: string;
  /** 'high' when both a plausible jersey number and a plausible name were found, else 'low'. */
  confidence: 'high' | 'low';
  /** The original row text this player came from (for showing to the user). */
  source: string;
}

export interface RosterParseResult {
  players: ParsedPlayer[];
  /** Row texts that were recognised as not being players (headers, titles, coach lines...). */
  skipped: string[];
  /**
   * True when the numbers found look like list numbering (1, 2, 3 ... in order)
   * rather than jersey numbers. The UI then offers "remove numbers".
   */
  numbersLookSequential: boolean;
}

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

const MAX_CHARS = 20_000;
const MAX_ROWS = 500;
const MAX_OCR_LINES = 3_000;
const MAX_NAME_LENGTH = 60;
/** No roster row / cell is longer than this; the rest of an over-long one is ignored. */
const MAX_LINE_CHARS = 1_000;
const MAX_CELL_CHARS = 400;
/** A "name" with more words than this is treated as a sentence, not a person. */
const MAX_NAME_WORDS = 6;
/** Names with more words than this are kept but flagged low confidence. */
const MAX_CONFIDENT_NAME_WORDS = 5;

// ---------------------------------------------------------------------------
// Letters and regex helpers
// ---------------------------------------------------------------------------

/**
 * Character-class body for "a letter in any script" (plus combining accents).
 * Built at runtime so that an engine without `\p{L}` support falls back to
 * Latin / Greek / Cyrillic ranges instead of failing to load the module.
 */
const LETTER_SET = ((): string => {
  try {
    new RegExp('\\p{L}', 'u');
    return '\\p{L}\\p{M}';
  } catch {
    return 'A-Za-z\\u00AA\\u00B5\\u00BA\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02AF\\u0300-\\u052F\\u1E00-\\u1FFF';
  }
})();

/** Builds a unicode-aware regex; `{L}` in the source expands to LETTER_SET (use it inside `[...]`). */
function rx(source: string, flags = ''): RegExp {
  return new RegExp(source.replace(/\{L\}/g, LETTER_SET), flags + 'u');
}

/** `(?:a|b|c)` from a list of alternatives, so long keyword lists can be wrapped and read. */
function anyOf(alternatives: readonly string[]): string {
  return `(?:${alternatives.join('|')})`;
}

/** Case-insensitive "contains any of these as a whole word". */
function keywordRe(alternatives: readonly string[]): RegExp {
  return new RegExp(`\\b${anyOf(alternatives)}\\b`, 'i');
}

const NON_LETTERS_RE = rx('[^{L}]', 'g');
const LETTER_OR_DIGIT_RE = rx('[{L}\\d]');

/** Number of letters, counting a letter outside the basic plane (two UTF-16 units) once. */
function countLetters(text: string): number {
  return Array.from(text.replace(NON_LETTERS_RE, '')).length;
}

function isAllCaps(text: string): boolean {
  return text !== text.toLowerCase() && text === text.toUpperCase();
}

function isAllLower(text: string): boolean {
  return text !== text.toUpperCase() && text === text.toLowerCase();
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// ---------------------------------------------------------------------------
// Text normalisation
// ---------------------------------------------------------------------------

/**
 * Makes look-alike characters uniform so later rules only deal with one form:
 * line endings -> "\n", full-width digits/letters -> ASCII, exotic spaces ->
 * " ", smart quotes -> ' and ", dash variants -> "-". Also applies the length cap.
 */
function normaliseText(raw: string): string {
  let text = raw;
  if (text.length > MAX_CHARS) {
    // Cut at a line end so the cap never leaves half a row behind.
    const lineEnd = text.lastIndexOf('\n', MAX_CHARS);
    text = text.slice(0, lineEnd > 0 ? lineEnd : MAX_CHARS);
  }
  text = text
    .replace(/\r\n?|[\u2028\u2029\v\f]/g, '\n')
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g, ' ')
    .replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, '')
    .replace(/[\u0000-\u0008\u000E-\u001F\u007F]/g, ' ')
    .replace(/[\u2018\u2019\u201A\u201B\u2032\u02BC`\u00B4]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-');
  try {
    text = text.normalize('NFC'); // compose "e" + combining accent into one letter
  } catch {
    // Engines without normalize(): the text still works, accents just stay decomposed.
  }
  return text;
}

function collapseSpaces(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------------------
// tidyName
// ---------------------------------------------------------------------------

const NAME_SUFFIXES = new Map<string, string>([
  ['jr', 'Jr.'],
  ['sr', 'Sr.'],
  ['ii', 'II'],
  ['iii', 'III'],
  ['iv', 'IV'],
]);

/** Two-letter words without a vowel that are real words, not initials like "TJ". */
const NOT_INITIALS = new Set(['ng', 'st', 'dr', 'mr', 'ms', 'mc']);

/** Surname particles, used when a "Last First" header tells us to flip unpunctuated names. */
const SURNAME_PARTICLES = new Set([
  'de', 'del', 'della', 'la', 'las', 'los', 'le', 'van', 'von', 'der', 'den', 'da', 'das', 'do',
  'dos', 'di', 'du', 'st', 'st.', 'san', 'santa', 'bin', 'ibn', 'al', 'el', 'ter', 'ten',
]);

const LEADING_JUNK_RE = rx('^[^{L}\\d]+');
const TRAILING_JUNK_RE = rx('[^{L}\\d]+$');
/** A trailing "." that belongs to the name: an initial ("Aiden M.", "T.J.") or "Jr." / "Sr.". */
const MEANINGFUL_FINAL_DOT_RE = rx("(?:^|[\\s.'-])(?:[{L}]|[JjSs][Rr])\\.[^{L}\\d]*$");

function suffixKey(word: string): string {
  return word.replace(/[.,]+$/, '').toLowerCase();
}

/** Removes stray OCR punctuation, bullets and checkbox glyphs from both ends. */
function stripEdgeJunk(text: string): string {
  const trimmed = text.replace(LEADING_JUNK_RE, '');
  const keepFinalDot = MEANINGFUL_FINAL_DOT_RE.test(trimmed);
  const core = trimmed.replace(TRAILING_JUNK_RE, '');
  return keepFinalDot ? `${core}.` : core;
}

/** "Smith, John" -> "John Smith"; "Smith Jr., John" and "John Smith, Jr." -> "John Smith Jr.". */
function flipLastFirst(text: string): string {
  if (!text.includes(',')) return text;
  const parts = text.split(',').map((part) => part.trim()).filter(Boolean);
  const suffixes = parts.filter((part, i) => i > 0 && NAME_SUFFIXES.has(suffixKey(part)));
  const names = parts.filter((part, i) => i === 0 || !NAME_SUFFIXES.has(suffixKey(part)));
  if (names.length === 0) return '';
  let last = names[0];
  const lastWords = last.split(' ');
  // A suffix written with the surname ("Smith Jr., John") moves to the very end.
  if (names.length > 1 && lastWords.length > 1 && NAME_SUFFIXES.has(suffixKey(lastWords[lastWords.length - 1]))) {
    suffixes.unshift(lastWords[lastWords.length - 1]);
    last = lastWords.slice(0, -1).join(' ');
  }
  return [...names.slice(1), last, ...suffixes].join(' ');
}

function capitalise(piece: string): string {
  const lower = piece.toLowerCase();
  if (lower.length >= 4 && lower.startsWith('mc')) {
    return `Mc${lower.charAt(2).toUpperCase()}${lower.slice(3)}`; // MCDONALD -> McDonald
  }
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/** Title-cases one word of a name that was typed in a single case. */
function titleCaseWord(word: string, canBeSuffix: boolean): string {
  const key = suffixKey(word);
  const suffix = canBeSuffix ? NAME_SUFFIXES.get(key) : undefined;
  if (suffix) return suffix;
  // Two-letter initials used as a first name stay upper case: "AJ", "TJ", "JD" (but "Al", "Bo", "Ng").
  if (/^[a-z]{2}$/.test(key) && !NOT_INITIALS.has(key) && (key.endsWith('j') || !/[aeiouy]/.test(key))) {
    return word.toUpperCase();
  }
  return word
    .split('-') // SMITH-JONES -> Smith-Jones
    .map((part) =>
      part
        .split("'") // O'BRIEN -> O'Brien, D'ANGELO -> D'Angelo; a long prefix keeps the rest lower: Kahu'ola
        .map((piece, i, pieces) => {
          const dotted = piece.split('.').map(capitalise).join('.'); // t.j. -> T.J.
          return i > 0 && (pieces[i - 1].length > 2 || piece.length < 2) ? dotted.toLowerCase() : dotted;
        })
        .join("'"),
    )
    .join('-');
}

/** A whole word in capitals that reads as a word, not as initials: "SMITH", "LEE", "O'BRIEN" - but not "JRR". */
function isShoutedWord(word: string): boolean {
  const letters = word.replace(NON_LETTERS_RE, '');
  if (letters.length < 2 || letters !== letters.toUpperCase() || letters === letters.toLowerCase()) return false;
  return letters.length === 2 || /[AEIOUY\u00C0-\u00DC]/.test(letters);
}

function clampName(name: string): string {
  if (name.length <= MAX_NAME_LENGTH) return name;
  const cut = name.lastIndexOf(' ', MAX_NAME_LENGTH);
  return name.slice(0, cut > 0 ? cut : MAX_NAME_LENGTH).trim();
}

/**
 * Tidy a person's name: collapse spaces, strip stray edge punctuation, flip
 * "Last, First" to "First Last", and convert ALL-CAPS or all-lowercase input
 * to Title Case (O'BRIEN -> O'Brien, SMITH-JONES -> Smith-Jones, MCDONALD ->
 * McDonald, JR/SR/II/III/IV -> Jr./Sr./II/III/IV). Mixed-case words are left
 * as typed, because the person who typed "DeShawn" or "van Dijk" knew best;
 * only whole shouted words in an otherwise mixed-case name are calmed down
 * ("SMITH, John" -> "John Smith").
 */
export function tidyName(raw: string): string {
  try {
    let text = collapseSpaces(normaliseText(typeof raw === 'string' ? raw : '')).slice(0, MAX_CELL_CHARS);
    text = collapseSpaces(flipLastFirst(stripEdgeJunk(text)));
    const letters = text.replace(NON_LETTERS_RE, '');
    const isMixedCase = letters !== letters.toUpperCase() && letters !== letters.toLowerCase();
    if (!isMixedCase) {
      text = text
        .split(' ')
        .map((word, i) => titleCaseWord(word, i > 0))
        .join(' ');
    } else {
      // Rosters often shout only the surname ("SMITH, John"). Calm those words down and leave the rest alone.
      text = text
        .split(' ')
        .map((word, i) => (isShoutedWord(word) ? titleCaseWord(word, i > 0) : word))
        .join(' ');
    }
    return clampName(text);
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------------------
// Rows and cells
// ---------------------------------------------------------------------------

/** One visual row of the roster: the text shown to the user plus its table cells. */
interface RawRow {
  source: string;
  cells: string[];
}

const NAME_COMMA_RE = rx('[{L}.]\\s*,\\s+[{L}]');
const MONTH = anyOf([
  'jan(?:uary)?', 'feb(?:ruary)?', 'mar(?:ch)?', 'apr(?:il)?', 'may', 'june?', 'july?', 'aug(?:ust)?',
  'sep(?:t(?:ember)?)?', 'oct(?:ober)?', 'nov(?:ember)?', 'dec(?:ember)?',
]);
const DATE_WITH_COMMA_RE = new RegExp(`\\b${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,\\s*(?:19|20)\\d{2}\\b`, 'gi');
const DATE_COMMA_GUARD = '\u0001';

/** "Smith, John 12": a single comma between two words is a "Last, First" comma, not a CSV delimiter. */
function isLastFirstComma(line: string): boolean {
  return line.split(',').length === 2 && NAME_COMMA_RE.test(line);
}

/** Pipes separate cells when there are several, or one with content on both sides ("12 | John Smith"). */
function isPipeTable(line: string): boolean {
  const parts = line.split('|');
  if (parts.length > 2) return true;
  return parts.length === 2 && LETTER_OR_DIGIT_RE.test(parts[0]) && LETTER_OR_DIGIT_RE.test(parts[1]);
}

/** CSV-style split that honours "quoted, cells" (a quote only counts at the start of a cell). */
function splitDelimited(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (line[i + 1] === '"') cell += line[++i];
      else quoted = false;
    } else if (ch === '"' && cell.trim() === '') {
      quoted = true;
    } else if (ch === delimiter) {
      cells.push(cell);
      cell = '';
    } else {
      cell += ch;
    }
  }
  cells.push(cell);
  return cells;
}

/** Splits one line into table cells: tabs, then pipes, then commas / semicolons; else one cell. */
function splitIntoCells(rawLine: string): string[] {
  // The comma inside "March 14, 2026" is not a delimiter: hide it while splitting.
  const line = rawLine.replace(DATE_WITH_COMMA_RE, (date) => date.replace(',', DATE_COMMA_GUARD));
  let cells: string[];
  if (line.includes('\t')) {
    cells = line.split('\t');
  } else if (isPipeTable(line)) {
    cells = line.split('|');
    // Outer table borders ("| 12 | John |") leave empty cells at both ends.
    if (cells[0].trim() === '') cells.shift();
    if (cells.length > 0 && cells[cells.length - 1].trim() === '') cells.pop();
  } else if (/[,;]/.test(line) && !isLastFirstComma(line)) {
    cells = splitDelimited(line, line.includes(',') ? ',' : ';');
  } else {
    cells = [line];
  }
  return cells.map((cell) => collapseSpaces(cell.split(DATE_COMMA_GUARD).join(',')));
}

function textToRows(text: string): RawRow[] {
  const rows: RawRow[] = [];
  for (const fullLine of normaliseText(text).split('\n')) {
    const line = fullLine.slice(0, MAX_LINE_CHARS);
    const source = collapseSpaces(line);
    if (source === '') continue; // blank lines carry no information
    rows.push({ source, cells: splitIntoCells(line) });
    if (rows.length >= MAX_ROWS) break;
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Lexer: cell text -> tokens
// ---------------------------------------------------------------------------

/**
 * `number` - a possible jersey number (1-2 digits).
 * `word`   - a possible part of a name (may later turn out to be a code like "QB").
 * `comma`  - kept because "Last, First" needs it.
 * `noise`  - a recognised non-name column (grade, date, phone, weight ...). It
 *            is kept as a token because it separates the name from what follows.
 */
type TokenKind = 'number' | 'word' | 'comma' | 'noise';

interface Token {
  kind: TokenKind;
  text: string;
  /** Index of the cell this token came from. */
  cell: number;
  /** Number introduced by "#" or "No." - certainly a jersey number. */
  marked: boolean;
  /** Number that needed an OCR look-alike fix ("O7" -> "07"). */
  repaired: boolean;
}

const isNumber = (t: Token | undefined): t is Token => t !== undefined && t.kind === 'number';
const isWord = (t: Token | undefined): t is Token => t !== undefined && t.kind === 'word';

/** Letters OCR engines commonly produce in place of digits. */
const DIGIT_LOOKALIKES: Record<string, string> = { O: '0', o: '0', I: '1', l: '1', '|': '1', S: '5', B: '8', Z: '2' };

function lookalikesToDigits(text: string): string {
  return text.replace(/[OoIl|SBZ]/g, (ch) => DIGIT_LOOKALIKES[ch] ?? ch);
}

/**
 * Columns that are never a name or a jersey number. Order matters: longer,
 * more specific patterns first. Unit words must touch their number where a
 * space would make them ambiguous ("12 LB" is jersey 12 + linebacker, not a
 * weight; "12 In Kim" is not a height; "12 AM" is jersey 12 + adult medium).
 */
const NOISE_RULES: RegExp[] = [
  /^[^\s@,;|]+@[^\s@,;|]+\.[^\s@,;|]+/u, // e-mail
  /^(?:https?:\/\/|www\.)\S+/iu, // URL
  rx('^[\\w-]+(?:\\.[\\w-]+)*\\.(?:com|org|net|edu|gov|info|us|io)(?:\\/\\S*)?(?![{L}\\d])', 'i'), // bare domain
  /^(?:\+1[\s.-]?|1-)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)/u, // phone (555) 123-4567
  /^\d{3}[\s.-]\d{4}(?!\d)/u, // phone 555-1234
  /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}(?!\d)/u, // date 3/14/2015
  /^\d{4}[/.-]\d{1,2}[/.-]\d{1,2}(?!\d)/u, // date 2015-03-14
  /^\d{1,2}\/\d{1,2}(?![\d/])/u, // date 3/14
  rx(`^${MONTH}\\.?\\s+\\d{1,2}(?:(?:st|nd|rd|th),?|,)\\s*(?:19|20)\\d{2}(?!\\d)`, 'i'), // March 14, 2015
  rx(`^${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)(?![{L}\\d])`, 'i'), // March 14th
  rx('^\\d{1,2}:\\d{2}(?:\\s?[ap]\\.?m\\.?)?(?![{L}\\d])', 'i'), // time 5:30 pm
  rx('^\\d\'\\s?(?:\\d{1,2})?(?:"|\'\')?(?![{L}\\d])'), // height 4'11"
  rx('^\\d\\s?(?:ft|feet)\\.?(?:\\s?\\d{1,2}\\s?(?:in|inches)?\\.?)?(?![{L}\\d])', 'i'), // height 5 ft 2 in
  rx('^\\d{2}(?:in\\.?|"|\\s?inches)(?![{L}\\d])', 'i'), // height 54in
  rx('^\\d{2,3}(?:\\s?lbs\\.?|lb\\.?|\\s?pounds|\\s?kgs?)(?![{L}\\d])', 'i'), // weight 95 lbs
  rx('^(?:grade|gr|grd|age)\\.?\\s*:?\\s*(?:\\d{1,2}(?:st|nd|rd|th)?|k)(?![{L}\\d])', 'i'), // Gr 5, Grade 5, Age 10
  rx('^\\d{1,2}(?:st|nd|rd|th)(?:\\s+(?:grade|grader|gr))?\\.?(?![{L}\\d])', 'i'), // 5th, 5th grade
  rx('^\\d{1,2}(?:yo|y\\/o|\\s?yrs?\\.?|\\s?years?)(?:\\s?old)?(?![{L}\\d])', 'i'), // 10yo, 10 yrs
  rx('^(?:pre-?k|kindergarten)(?![{L}\\d])', 'i'),
  rx('^\\d{1,2}u(?![{L}\\d])', 'i'), // age group 10U
  rx('^u-?\\d{1,2}(?![{L}\\d])', 'i'), // age group U12
  rx('^\\d{1,2}\\s?(?:&|and)\\s?(?:under|u)(?![{L}\\d])', 'i'), // 10 & under
  rx('^[123]b(?![{L}\\d])', 'i'), // baseball positions 1B 2B 3B
  rx('^[2-5]x[ls]?(?![{L}\\d])', 'i'), // shirt sizes 2XL 3X
  rx('^n\\/a(?![{L}\\d])', 'i'),
  /^#\s*\d{3,}/u, // "#1234" is an id, not a jersey
];

/** Height written as feet-inches ("5-2", "4-11"); only at the start of a chunk so "12-5" is untouched. */
const DASH_HEIGHT_RE = rx('^[3-7]-(?:1[01]|\\d)(?![{L}\\d/.-])');
/** "#12", "# 12", "No. 12", "No 12", "Num 12", "Jersey 12". */
const MARKED_NUMBER_RE = /^(?:#|\u2116|n[o\u00B0\u00BA]\.?|num\.?|number|nbr\.?|jersey)\s*[:#]?\s*(\d{1,2})(?!\d)[.):]?/iu;
/** "#O7", "#l2": after a "#" even letter look-alikes can only be a number. */
const MARKED_LOOKALIKE_RE = rx('^#([0-9OoIlSBZ]{1,2})(?![{L}\\d])[.):]?');
/** A digit glued to a look-alike ("O7", "l5", "1O") cannot be a name. Digit+"B" is left alone: 1B/2B/3B are positions. */
const MIXED_LOOKALIKE_RE = rx('^(?:[OoIlSZ|]\\d|\\d[OoIlSZ|]|B\\d)(?![{L}\\d|])[.):]?');
const PLAIN_NUMBER_RE = /^\d+(?:\.\d+)?/u;
/** "7A": a digit with a single letter suffix is some code we do not understand. */
const NUMBER_WITH_LETTER_RE = rx('^\\d+[{L}](?![{L}\\d])');
const SLASHED_CODES_RE = rx('^[A-Za-z0-9]{1,4}(?:\\/[A-Za-z0-9]{1,4})+(?![{L}\\d])');
/** A name word: letters with inner apostrophes, hyphens and dots (O'Brien, Smith-Jones, T.J., Jr.). */
const WORD_RE = rx("^[{L}]+(?:['.-][{L}]+)*\\.?");
/** A misread letter inside a word ("J0hn"): keep the word whole rather than mistake the digit for a jersey number. */
const WORD_WITH_INNER_DIGIT_RE = rx('^[{L}]+(?:\\d{1,2}[{L}]+)+');

function token(kind: TokenKind, text: string, cell: number, flags: Partial<Token> = {}): Token {
  return { kind, text, cell, marked: false, repaired: false, ...flags };
}

/** Finds the non-name column (if any) starting at the beginning of `rest`. */
function matchNoise(rest: string, atChunkStart: boolean): string | null {
  for (const rule of NOISE_RULES) {
    const m = rule.exec(rest);
    if (m) return m[0];
  }
  if (atChunkStart) {
    const height = DASH_HEIGHT_RE.exec(rest);
    if (height) return height[0];
  }
  const slashed = SLASHED_CODES_RE.exec(rest);
  if (slashed && slashed[0].split('/').every((part) => codeKind(part) !== null || /^[123]b$/i.test(part))) {
    return slashed[0]; // "QB/LB", "P/1B", "M/F"
  }
  return null;
}

/** Appends the tokens found in one cell to `out`. */
function lexCell(fullCell: string, cellIndex: number, out: Token[]): void {
  const cell = fullCell.slice(0, MAX_CELL_CHARS);
  let pos = 0;
  while (pos < cell.length) {
    if (cell[pos] === ' ') {
      pos++;
      continue;
    }
    const rest = cell.slice(pos);
    const atChunkStart = pos === 0 || /[\s(,;|]/.test(cell[pos - 1]);
    let m: RegExpExecArray | null;

    const noise = matchNoise(rest, atChunkStart);
    if (noise !== null) {
      out.push(token('noise', noise, cellIndex));
      pos += noise.length;
    } else if ((m = MARKED_NUMBER_RE.exec(rest))) {
      out.push(token('number', m[1], cellIndex, { marked: true }));
      pos += m[0].length;
    } else if ((m = MARKED_LOOKALIKE_RE.exec(rest))) {
      out.push(token('number', lookalikesToDigits(m[1]), cellIndex, { marked: true, repaired: true }));
      pos += m[0].length;
    } else if (atChunkStart && (m = MIXED_LOOKALIKE_RE.exec(rest))) {
      out.push(token('number', lookalikesToDigits(m[0].replace(/[.):]$/, '')), cellIndex, { repaired: true }));
      pos += m[0].length;
    } else if ((m = NUMBER_WITH_LETTER_RE.exec(rest))) {
      out.push(token('noise', m[0], cellIndex));
      pos += m[0].length;
    } else if ((m = PLAIN_NUMBER_RE.exec(rest))) {
      // Jersey numbers are 0-99; anything longer (year, weight, id) or decimal is noise.
      const isJersey = /^\d{1,2}$/.test(m[0]);
      out.push(token(isJersey ? 'number' : 'noise', m[0], cellIndex));
      pos += m[0].length;
      if (isJersey && /[.):]/.test(cell[pos] ?? '')) pos++; // "12." "12)" "12:"
    } else if ((m = WORD_WITH_INNER_DIGIT_RE.exec(rest)) || (m = WORD_RE.exec(rest))) {
      out.push(token('word', m[0], cellIndex));
      pos += m[0].length;
    } else {
      if (cell[pos] === ',') out.push(token('comma', ',', cellIndex));
      pos++; // any other punctuation, bullet or checkbox glyph is dropped
    }
  }
}

function lexCells(cells: readonly string[]): Token[] {
  const tokens: Token[] = [];
  cells.forEach((cell, i) => lexCell(cell, i, tokens));
  return tokens;
}

// ---------------------------------------------------------------------------
// Codes that share a row with a name (position, shirt size, yes/no ...)
// ---------------------------------------------------------------------------

const POSITION_CODES = new Set([
  // football
  'qb', 'rb', 'fb', 'hb', 'tb', 'wr', 'te', 'ol', 'dl', 'lb', 'cb', 'db', 'de', 'dt', 'nt', 'og', 'ot',
  'lt', 'rt', 'lg', 'rg', 'fs', 'ss', 'mlb', 'olb', 'ilb', 'ls', 'kr', 'pr', 'ath',
  // basketball
  'pg', 'sg', 'sf', 'pf',
  // baseball / softball
  'lf', 'cf', 'rf', 'dh', 'of', 'inf', 'util', 'rhp', 'lhp', 'sp', 'rp',
  // soccer / hockey / lacrosse
  'gk', 'mf', 'cm', 'cdm', 'cam', 'lw', 'rw', 'st', 'fw', 'fwd', 'def', 'mid',
]);
const SIZE_CODES = new Set([
  'yxs', 'ys', 'ym', 'yl', 'yxl', 'as', 'am', 'al', 'axl', 'xs', 'sm', 'md', 'med', 'lg', 'xl', 'xxl', 'xxxl',
]);
/**
 * Plain English column values ("Yes", "Paid") and in-row labels ("DOB 3/14/2015",
 * "Class of 2031"); unlike codes they are recognised in any letter case.
 */
const FLAG_WORDS = new Set([
  'yes', 'no', 'paid', 'unpaid', 'tbd', 'true', 'false', 'pending', 'confirmed',
  'dob', 'born', 'age', 'grade', 'ht', 'wt', 'height', 'weight', 'phone', 'tel', 'email', 'e-mail', 'parent',
  'parents', 'guardian', 'school', 'pos', 'position', 'class', 'of',
]);
/** Labels written in front of a value on form-style rosters: "Name: John Smith", "Player 12: John Smith". */
const LEADING_LABELS = new Set(['name', 'player']);
/** Single letters used as a position (C G T K P F D M), a size (S M L) or a tick box (X Y N). */
const SINGLE_LETTER_CODES = new Set(['c', 'g', 't', 'k', 'p', 'f', 'd', 'm', 's', 'l', 'x', 'y', 'n']);
/** Codes that are also everyday first names ("AL" = adult large, "CAM" = attacking midfielder). */
const NAME_LIKE_CODES = new Set(['al', 'cam']);

type CodeKind = 'flag' | 'letter' | 'code';

/** What kind of non-name code this word could be (null: none - it is a name word). */
function codeKind(text: string): CodeKind | null {
  const lower = text.toLowerCase();
  if (lower.length === 1) return SINGLE_LETTER_CODES.has(lower) ? 'letter' : null;
  if (lower.length === 2 && lower.endsWith('.')) return null; // "M." is an initial, not a size
  const key = lower.replace(/\.$/, '');
  if (FLAG_WORDS.has(key)) return 'flag';
  if (POSITION_CODES.has(key) || SIZE_CODES.has(key)) return 'code';
  return null;
}

// ---------------------------------------------------------------------------
// Row classification: headers, titles, staff lines, page furniture
// ---------------------------------------------------------------------------

/** Words that only appear in column headings. */
const HEADER_WORDS = new Set([
  'name', 'names', 'player', 'players', 'first', 'last', 'fname', 'lname', 'surname', 'given', 'family', 'middle',
  'full', 'nickname', 'athlete', 'participant', 'child', 'jersey', 'number', 'num', 'no', 'nbr', 'uniform', 'pos',
  'position', 'positions', 'grade', 'gr', 'age', 'ages', 'ht', 'height', 'wt', 'weight', 'dob', 'birthdate',
  'birthday', 'birth', 'phone', 'cell', 'mobile', 'email', 'e-mail', 'parent', 'parents', 'guardian', 'guardians',
  'school', 'size', 'shirt', 't-shirt', 'year', 'yr', 'class', 'notes', 'note', 'bats', 'throws', 'contact',
  'address', 'city', 'state', 'zip', 'emergency', 'date', 'id', 'status', 'gender', 'allergies', 'medical',
  'comments', 'paid', 'fee', 'fees', 'registered',
]);
const HEADER_FILLER = new Set(['of', 'the', 'and', 'or']);

/** Staff lines: "Head Coach: Bob Stone", "Team Mom - Ann Lee". */
const STAFF_RE = keywordRe([
  'coach(?:es|ing)?', 'asst', 'assistant', 'managers?', 'mgr', 'trainers?', 'director', 'coordinator',
  'commissioner', 'volunteers?', 'staff', 'team\\s+(?:mom|dad|parent|rep)',
]);
/** Title lines: "Tigers 10U Roster", "Spring League", "Wildcats vs Bears". */
const TITLE_RE = keywordRe([
  'rosters?', 'season', 'league', 'division', 'schedule', 'tournament', 'playoffs?', 'scrimmage', 'teams?',
  'games?', 'practices?', 'vs', 'versus', 'football', 'baseball', 'basketball', 'softball', 'soccer', 'hockey',
  'lacrosse', 'volleyball', 't-?ball', 'varsity',
]);
/** "Fall 2026" / "2026 Fall": a season next to a year (so "12 Summer Smith" stays a player). */
const SEASON_YEAR_RE = ((): RegExp => {
  const season = '(?:spring|summer|fall|autumn|winter)';
  const year = '(?:19|20)\\d{2}';
  return new RegExp(`^\\W*(?:${season}\\s+${year}|${year}\\s+${season})\\b`, 'i');
})();
/** Form labels that start a non-player line when followed by ":", "#" or "-". */
const LABEL_WORDS = [
  'date', 'time', 'phone', 'tel', 'fax', 'e-?mail', 'contact', 'address', 'location', 'field', 'notes?', 'website',
  'parents?', 'guardians?', 'mom', 'dad', 'mother', 'father', 'emergency(?:\\s+contact)?', 'school', 'allergies',
  'medical',
];
const FURNITURE_RES: RegExp[] = [
  /^\W*(?:page|pg\.?)\s*\d+(?:\s*(?:of|\/)\s*\d+)?\W*$/i, // Page 1 of 2
  /^\W*\d+\s*(?:of|\/)\s*\d+\W*$/i, // 1 of 2
  /^\s*-\s*\d+\s*-\s*$/, // - 2 -
  keywordRe([
    'signature', 'signed', 'sign here', 'confidential', 'copyright', 'all rights reserved', 'printed', 'updated',
    'revised', 'generated', 'last modified', 'as of',
  ]),
  /\u00A9/, // the copyright sign
  new RegExp(`^\\W*${anyOf(LABEL_WORDS)}\\s*[:#-]`, 'i'), // "Date: ____", "Parent: Mary Smith"
  /^\W*total\b/i, // "Total players: 14"
  /\b(?:(?:mon|tues|wednes|thurs|fri|satur|sun)days?|january|february|september|october|november|december)\b/i,
  // Greetings and sign-offs of a pasted e-mail: "Hi all,", "Thanks!", "Best regards,".
  /^\W*(?:hi|hello|hey|dear|thanks|thank you|regards|sincerely|cheers)\b(?:\s+[a-z']+){0,3}\s*[,!:.]+\s*$/i,
  /^\W*(?:thanks|thank you|(?:best |kind )?regards|sincerely|cheers)\W*$/i,
];

type ColumnRole = 'number' | 'first' | 'last' | 'name' | 'other' | 'unknown';

/** What a header row tells us about the rows below it. */
interface HeaderLayout {
  /** One role per header cell; only trusted for rows with the same number of cells. */
  roles: ColumnRole[];
  /** The header lists the last name before the first name. */
  lastFirst: boolean;
}

interface Row extends RawRow {
  tokens: Token[];
  /** Recognised as not being a player. */
  skip: boolean;
  /** The header row in force for this row, if one was seen above it. */
  layout: HeaderLayout | null;
}

type RowKind = 'player' | 'header' | 'other';

function headerKey(word: string): string {
  return word.toLowerCase().replace(/\.$/, '');
}

/** E-mail addresses and URLs, removed before keyword checks ("coach.bob@example.com" in a player's row). */
const ADDRESS_RE = /\S+@\S+|(?:https?:\/\/|www\.)\S+/gi;

/** Decides whether a row can be a player at all. */
function classifyRow(row: Row): RowKind {
  const { tokens } = row;
  if (!LETTER_OR_DIGIT_RE.test(row.source)) return 'other'; // "-----", "|___|", lone bullets
  const source = row.source.replace(ADDRESS_RE, ' ');
  if (FURNITURE_RES.some((re) => re.test(source))) return 'other';
  if (STAFF_RE.test(source) || TITLE_RE.test(source) || SEASON_YEAR_RE.test(source)) return 'other';

  const words = tokens.filter(isWord).map((t) => headerKey(t.text));
  // A column-heading row: every word is heading vocabulary ("# Name Pos Grade", "Jersey Number").
  const isHeading = (w: string): boolean => HEADER_WORDS.has(w);
  if (words.some(isHeading) && words.every((w) => isHeading(w) || HEADER_FILLER.has(w))) return 'header';
  // A long run of words in one cell is a sentence ("Please arrive 15 minutes early ...").
  if (row.cells.some((_, i) => tokens.filter((t) => t.cell === i && t.kind === 'word').length > MAX_NAME_WORDS + 1)) {
    return 'other';
  }
  return 'player';
}

const HEADER_ROLE_RES: [ColumnRole, RegExp][] = [
  ['number', /^(?:#|no|num|number|nbr|uni|(?:jersey|uniform|player)\s*(?:#|no|num|number)|jersey|uniform)$/],
  ['first', /^(?:first|first\s*name|fname|given|given\s*name)$/],
  ['last', /^(?:last|last\s*name|lname|surname|family|family\s*name)$/],
  ['name', /^(?:name|names|players?|athlete|participant|child|(?:player|full|athlete|child)\s*name)$/],
];

function roleOfHeaderCell(cell: string): ColumnRole {
  const key = collapseSpaces(cell.toLowerCase().replace(/[^a-z0-9# ]/g, ''));
  if (key === '') return 'unknown';
  return HEADER_ROLE_RES.find(([, re]) => re.test(key))?.[0] ?? 'other';
}

function readHeaderLayout(row: Row): HeaderLayout {
  const words = row.tokens.filter(isWord).map((t) => headerKey(t.text));
  const firstAt = words.findIndex((w) => w === 'first' || w === 'fname' || w === 'given');
  const lastAt = words.findIndex((w) => w === 'last' || w === 'lname' || w === 'surname' || w === 'family');
  return {
    roles: row.cells.map(roleOfHeaderCell),
    lastFirst: firstAt >= 0 && lastAt >= 0 && lastAt < firstAt,
  };
}

// ---------------------------------------------------------------------------
// Document-wide fixes
// ---------------------------------------------------------------------------

const hasName = (row: Row): boolean => row.tokens.some((t) => t.kind === 'word' && countLetters(t.text) >= 2);

/** The first whitespace-separated chunk of the row, when it is 1-2 digit look-alike characters. */
function leadingLookalike(row: Row): { cell: number; chunk: string; rest: string } | null {
  const cell = row.cells.findIndex((c) => c !== '');
  if (cell < 0) return null;
  const m = /^([OoIlSBZ|]{1,2})[.):]?(?=\s|$)(.*)$/.exec(row.cells[cell]);
  return m ? { cell, chunk: m[1], rest: m[2] } : null;
}

/** "Bo", "So", "Zo", "Io" are given names; a misread "80" would come out as "BO", so these are never touched. */
const NAME_SHAPED_RE = /^[BSZI]o$/;

function replaceCell(row: Row, cell: number, text: string): void {
  row.cells = row.cells.map((c, i) => (i === cell ? text : c));
  row.tokens = lexCells(row.cells);
  const fixed = row.tokens.find((t) => t.cell === cell && t.kind === 'number');
  if (fixed) fixed.repaired = true;
}

/**
 * OCR digit confusions (O->0, I/l/|->1, S->5, B->8, Z->2), applied ONLY where a
 * jersey number is clearly expected:
 *  1. a 1-2 character token at the very start of a row that is followed by a
 *     name, when most other rows start with real digits;
 *  2. a 1-2 character cell in a table column where most rows hold a number.
 * Name text is never touched, and a roster without a number column is left alone.
 */
function repairMisreadDigits(rows: Row[]): void {
  const named = rows.filter(hasName);

  // 1. Start of the row. "Most other rows": the rows that do not themselves start with a look-alike.
  const digitLed = named.filter((r) => isNumber(r.tokens[0]) && !r.tokens[0].repaired).length;
  const others = named.filter((r) => {
    const lead = leadingLookalike(r);
    return !lead || NAME_SHAPED_RE.test(lead.chunk);
  }).length;
  if (digitLed >= 2 && digitLed >= others * 0.6) {
    // A doc whose rows read "| 12 John" uses "|" as a table border, not as a misread 1.
    const pipeIsBorder = named.some((r) => {
      const lead = leadingLookalike(r);
      return lead !== null && countLetters(lead.chunk) === 0 && isNumber(r.tokens[0]);
    });
    for (const row of named) {
      const lead = leadingLookalike(row);
      if (!lead || isNumber(row.tokens[0]) || NAME_SHAPED_RE.test(lead.chunk)) continue;
      const lettersInChunk = countLetters(lead.chunk);
      if (lettersInChunk === 0 && pipeIsBorder) continue;
      // "followed by a name": a real name word must remain once the chunk is taken away.
      const nameWords = row.tokens.filter((t) => t.kind === 'word' && countLetters(t.text) >= 2).length;
      const nameWordsAfter = nameWords - (lettersInChunk >= 2 ? 1 : 0);
      if (nameWordsAfter < 1) continue;
      replaceCell(row, lead.cell, lookalikesToDigits(lead.chunk) + lead.rest);
    }
  }

  // 2. A number column elsewhere in the table (for example "John Smith | 12").
  const table = named.filter((r) => r.cells.length >= 2);
  const width = mostCommon(table.map((r) => r.cells.length));
  const aligned = table.filter((r) => r.cells.length === width);
  if (aligned.length < 3) return;
  for (let col = 1; col < (width ?? 0); col++) {
    const misread = aligned.filter((r) => /^[OoIlSBZ|]{1,2}$/.test(r.cells[col]) && !NAME_SHAPED_RE.test(r.cells[col]));
    const numeric = aligned.filter((r) => /^#?\s*\d{1,2}[.):]?$/.test(r.cells[col])).length;
    if (numeric < 2 || numeric < (aligned.length - misread.length) * 0.6) continue;
    for (const row of misread) replaceCell(row, col, lookalikesToDigits(row.cells[col]));
  }
}

function mostCommon(values: readonly number[]): number | undefined {
  const counts = new Map<number, number>();
  let best: number | undefined;
  for (const v of values) {
    const n = (counts.get(v) ?? 0) + 1;
    counts.set(v, n);
    if (best === undefined || n > (counts.get(best) ?? 0)) best = v;
  }
  return best;
}

/**
 * Leading list numbering: "1. 12 John Smith", "2. 7 Mike Jones". When most rows
 * carry TWO number candidates and the leading ones count up 1, 2, 3 ..., the
 * leading number is a list index, so it is removed and the other one wins.
 * (Rows with a single counting number are handled by `numbersLookSequential`.)
 */
function dropListIndex(rows: Row[]): void {
  const named = rows.filter(hasName);
  const led = named.filter((r) => isNumber(r.tokens[0]) && !r.tokens[0].marked);
  const twoNumbers = (r: Row): boolean => r.tokens.filter(isNumber).length >= 2;
  const withTwo = led.filter(twoNumbers).length;
  if (withTwo < 2 || withTwo * 2 <= named.length) return;

  const index = led.map((r) => Number(r.tokens[0].text));
  const follows = (i: number): boolean => i > 0 && index[i] === index[i - 1] + 1;
  const steps = index.filter((_, i) => follows(i)).length;
  const pairs = index.length - 1;
  // Two rows only count when they start at 1; a rare misread index is tolerated in longer lists.
  if ((index[0] !== 1 && pairs < 2) || steps < pairs * 0.8) return;

  led.forEach((row, i) => {
    const inSequence = follows(i) || (i + 1 < index.length && index[i + 1] === index[i] + 1);
    if (twoNumbers(row) || inSequence) row.tokens = row.tokens.slice(1);
  });
}

// ---------------------------------------------------------------------------
// Row interpretation: which words are the name, which number is the jersey
// ---------------------------------------------------------------------------

/** A run of consecutive name tokens: token indexes `start..end` inclusive. */
interface Run {
  start: number;
  end: number;
}

function nameRuns(tokens: readonly Token[]): Run[] {
  const runs: Run[] = [];
  let start = -1;
  tokens.forEach((t, i) => {
    const inRun = t.kind === 'word' || (t.kind === 'comma' && start >= 0);
    if (inRun && start < 0) start = i;
    if (!inRun && start >= 0) {
      runs.push({ start, end: i - 1 });
      start = -1;
    }
  });
  if (start >= 0) runs.push({ start, end: tokens.length - 1 });
  return runs;
}

/**
 * Splits a run into its cells after peeling off codes that are not part of the
 * name. Returns [] when nothing name-like is left.
 *
 * - Codes ("QB", "YM") must be written like codes: ALL CAPS, or lower case in
 *   a lower-case row or alone in a cell. "Al Smith" and "Li Te" are untouched.
 * - A single letter is only a code after two or more name words, so the last
 *   initial in "Liam K" survives while "John Smith C" loses its position.
 */
function nameSegments(row: Row, run: Run): Token[][] {
  const tokens = row.tokens.slice(run.start, run.end + 1);
  const rowIsLower = isAllLower(row.tokens.filter(isWord).map((t) => t.text).join(''));
  const aloneInCell = (t: Token): boolean =>
    row.cells.length > 1 && row.tokens.filter((o) => o.cell === t.cell && o.kind === 'word').length === 1;
  const writtenAsCode = (t: Token): boolean => {
    const kind = codeKind(t.text);
    if (kind === null) return false;
    if (kind !== 'code') return true;
    return isAllCaps(t.text) || (isAllLower(t.text) && (rowIsLower || aloneInCell(t)));
  };

  // "GREEN, AL" / "NEWTON | CAM": where the writer's case tells nothing (everything in capitals, or
  // everything in lower case) a name-like code is kept as the first name unless a full name precedes it.
  const mayBeFirstName = (t: Token, wordsBefore: number): boolean => {
    if (!NAME_LIKE_CODES.has(t.text.toLowerCase())) return false;
    const others = tokens.filter((o) => o !== t && isWord(o)).map((o) => o.text).join('');
    const sameCase = isAllCaps(t.text) ? isAllCaps(others) : isAllLower(t.text) && isAllLower(others);
    return sameCase && (wordsBefore < 2 || tokens[tokens.indexOf(t) - 1]?.kind === 'comma');
  };

  // Trailing codes: "John Smith QB YM Yes".
  while (tokens.length > 0) {
    const last = tokens[tokens.length - 1];
    const wordsBefore = tokens.filter(isWord).length - 1;
    const isCode = writtenAsCode(last) && !mayBeFirstName(last, wordsBefore);
    if (last.kind === 'comma') tokens.pop();
    else if (isCode && wordsBefore >= (codeKind(last.text) === 'letter' ? 2 : 1)) tokens.pop();
    else break;
  }
  // A leading label ("Name: John Smith"), or a leading position in a mixed-case row ("QB John Smith").
  const isLabel = (t: Token): boolean => LEADING_LABELS.has(headerKey(t.text));
  // Re-evaluated on every call: `tokens` shrinks as leading labels are peeled off below.
  const runIsAllCaps = (): boolean => isAllCaps(tokens.filter(isWord).map((w) => w.text).join(''));
  const isLeadingPosition = (t: Token): boolean =>
    POSITION_CODES.has(t.text.toLowerCase()) && isAllCaps(t.text) && !runIsAllCaps();
  while (tokens.filter(isWord).length >= 2 && isWord(tokens[0]) && (isLabel(tokens[0]) || isLeadingPosition(tokens[0]))) {
    tokens.shift();
  }
  // Nothing but codes and labels ("QB", "Yes", "X", "Player") is not a name.
  if (tokens.filter(isWord).every((t) => writtenAsCode(t) || isLabel(t))) return [];

  const segments: Token[][] = [];
  for (const t of tokens) {
    const current = segments[segments.length - 1];
    if (current && current[0].cell === t.cell) current.push(t);
    else segments.push([t]);
  }
  return segments;
}

function wordsToText(tokens: readonly Token[]): string {
  return tokens.reduce((text, t) => (t.kind === 'comma' ? `${text},` : `${text} ${t.text}`), '').trim();
}

/** "Smith John" -> "John Smith", keeping surname particles together: "Van Der Berg John" -> "John Van Der Berg". */
function lastFirstToFirstLast(words: readonly string[]): string {
  const suffixes: string[] = [];
  const core = [...words];
  while (core.length > 2 && NAME_SUFFIXES.has(suffixKey(core[core.length - 1]))) suffixes.unshift(core.pop() as string);
  let surnameWords = 1;
  while (surnameWords < core.length - 1 && SURNAME_PARTICLES.has(core[surnameWords - 1].toLowerCase())) surnameWords++;
  if (core.length < 2) return words.join(' ');
  return [...core.slice(surnameWords), ...core.slice(0, surnameWords), ...suffixes].join(' ');
}

function plausibleName(text: string): string {
  const name = tidyName(text);
  return countLetters(name) >= 2 ? name : '';
}

/**
 * Builds the display name from a run of name tokens.
 * - First and last name in separate cells are joined ("John" | "Smith").
 * - A cell that already holds a full name stands alone, so a following
 *   parent / school column is ignored (decided per document by `joinSplitNames`).
 * - A "Last First" header flips the order; "Last, First" commas are flipped by tidyName.
 */
function nameFromRun(row: Row, run: Run, joinSplitNames: boolean): string {
  const segments = nameSegments(row, run);
  if (segments.length === 0) return '';
  const first = segments[0];
  const hasComma = first.some((t) => t.kind === 'comma');
  const parts = segments.length > 1 && !hasComma && joinSplitNames ? segments.slice(0, 2) : [first];
  if (row.layout?.lastFirst && !hasComma) {
    return plausibleName(
      parts.length === 2
        ? `${wordsToText(parts[1])} ${wordsToText(parts[0])}`
        : lastFirstToFirstLast(first.map((t) => t.text)),
    );
  }
  return plausibleName(parts.map(wordsToText).join(' '));
}

/**
 * Do first and last names sit in separate cells in this document? Voted across
 * all rows so that "Mary Ann" | "Smith" is joined in a first/last table, while
 * "John Smith" | "Mary Smith" (player, parent) is not.
 */
function voteJoinSplitNames(rows: readonly Row[]): boolean {
  let oneWord = 0;
  let manyWords = 0;
  for (const row of rows) {
    const segments = nameRuns(row.tokens).map((run) => nameSegments(row, run)).find((s) => s.length > 0);
    if (!segments || segments.length < 2) continue;
    if (segments[0].filter(isWord).length === 1) oneWord++;
    else manyWords++;
  }
  return oneWord >= manyWords;
}

/**
 * Chooses the jersey number among the 1-2 digit candidates of a row:
 * one marked with "#" / "No." wins; else the number that starts the row; else
 * the number right before the name, then right after it; else the first one.
 * This keeps a trailing age or grade column from beating the jersey number.
 */
function pickNumber(tokens: readonly Token[], name: Run | null): Token | undefined {
  const numbers = tokens.filter(isNumber);
  const marked = numbers.find((t) => t.marked);
  if (marked) return marked;
  if (isNumber(tokens[0])) return tokens[0];
  if (name) {
    const before = tokens[name.start - 1];
    if (isNumber(before)) return before;
    const after = tokens[name.end + 1];
    if (isNumber(after)) return after;
  }
  return numbers[0];
}

interface Reading {
  name: string;
  number: Token | undefined;
}

/** Reads a row using the column roles of the header above it (only when the cell counts match). */
function readWithHeader(row: Row): Reading | null {
  const roles = row.layout?.roles;
  if (!roles || roles.length < 2 || roles.length !== row.cells.length) return null;
  const inRole = (role: ColumnRole): Token[] => row.tokens.filter((t) => roles[t.cell] === role);
  const split = [...inRole('first'), ...inRole('last')];
  const nameTokens = (split.length > 0 ? split : inRole('name')).filter((t) => t.kind !== 'number' && t.kind !== 'noise');
  const name = plausibleName(wordsToText(nameTokens));
  if (name === '') return null; // the header does not fit this row; read it free-form instead
  // Without a number heading only unlabelled columns may hold the jersey (never "Age" or "Grade").
  const numbers = inRole(roles.includes('number') ? 'number' : 'unknown').filter(isNumber);
  return { name, number: numbers.find((t) => t.marked) ?? numbers[0] };
}

function readFreeform(row: Row, joinSplitNames: boolean): Reading {
  for (const run of nameRuns(row.tokens)) {
    const name = nameFromRun(row, run, joinSplitNames);
    if (name !== '') return { name, number: pickNumber(row.tokens, run) };
  }
  return { name: '', number: pickNumber(row.tokens, null) };
}

/** Token indexes where a "number name" (or "name number") group starts within a row. */
function groupStarts(tokens: readonly Token[]): number[] {
  const numberFirst = isNumber(tokens[0]);
  const starts = [0];
  for (let i = 1; i < tokens.length; i++) {
    const begins = numberFirst
      ? isNumber(tokens[i]) && isWord(tokens[i + 1]) && !isNumber(tokens[i - 1])
      : isWord(tokens[i]) && isNumber(tokens[i - 1]);
    if (begins) starts.push(i);
  }
  return starts;
}

/**
 * Rosters printed in two columns put two players on one visual row:
 * "12 John Smith   7 Mike Jones". When most rows repeat the number + name
 * pattern, and the repeated names differ from row to row (a school or position
 * column would repeat), each group becomes a row of its own so that the second
 * player is not lost.
 */
function splitSideBySide(rows: readonly Row[]): Map<Row, Row[]> {
  const isComplete = (row: Row): boolean => {
    const reading = readFreeform(row, true);
    return reading.name !== '' && reading.number !== undefined;
  };
  const partsOf = (row: Row): Row[] => {
    const starts = groupStarts(row.tokens);
    // The header's column roles describe the whole row, not one half of it.
    const layout = row.layout && { roles: [], lastFirst: row.layout.lastFirst };
    return starts.map((start, i) => ({ ...row, layout, tokens: row.tokens.slice(start, starts[i + 1]) }));
  };
  const split = new Map<Row, Row[]>();
  for (const row of rows) {
    const parts = partsOf(row);
    if (parts.length >= 2 && parts.every(isComplete)) split.set(row, parts);
  }
  const extraNames = [...split.values()].flatMap((parts) =>
    parts.slice(1).map((part) => readFreeform(part, true).name.toLowerCase()),
  );
  const isLayout = split.size >= 2 && split.size >= rows.filter(isComplete).length * 0.6;
  const namesDiffer = new Set(extraNames).size >= extraNames.length * 0.8;
  return isLayout && namesDiffer ? split : new Map();
}

/** A row's contribution before pairing: a full player, a name alone or a number alone. */
interface Entry {
  number: string;
  name: string;
  source: string;
  /** The number came from an OCR look-alike fix, so the user should double-check it. */
  repaired: boolean;
}

function interpretRow(row: Row, joinSplitNames: boolean): Entry | null {
  const { name, number } = readWithHeader(row) ?? readFreeform(row, joinSplitNames);
  if (name === '' && !number) return null; // only noise columns: a stray "5th", a date, "QB"
  return { number: number?.text ?? '', name, source: row.source, repaired: number?.repaired ?? false };
}

// ---------------------------------------------------------------------------
// Column-major input: all the numbers, then all the names
// ---------------------------------------------------------------------------

const isNumberOnly = (e: Entry | null | undefined): e is Entry => !!e && e.name === '' && e.number !== '';
const isNameOnly = (e: Entry | null | undefined): e is Entry => !!e && e.name !== '' && e.number === '';

interface Slot {
  row: Row;
  entry: Entry | null;
}

/**
 * A lone "O", "l" or "S" line sitting in a block of number-only lines is a
 * misread jersey number. A single character is promoted next to one number
 * line; two letters (which could be a short name) need a number line on both sides.
 */
function promoteLoneLookalikes(slots: Slot[]): void {
  for (let pass = 0; pass < 2; pass++) {
    slots.forEach((slot, i) => {
      const text = slot.row.source.replace(/[.):]$/, '');
      if (!/^[OoIlSBZ|]{1,2}$/.test(text) || isNumberOnly(slot.entry)) return;
      const before = isNumberOnly(slots[i - 1]?.entry);
      const after = isNumberOnly(slots[i + 1]?.entry);
      if (text.length === 1 ? before || after : before && after) {
        slot.entry = { number: lookalikesToDigits(text), name: '', source: slot.row.source, repaired: true };
      }
    });
  }
}

/**
 * OCR without geometry (and spreadsheet pastes) often read a table column by
 * column: K jersey numbers, then K names (or the other way round). Equal-sized
 * neighbouring blocks (K >= 2) are zipped in order; so are strictly alternating
 * number / name lines when the pattern repeats. Anything else is left as
 * separate low-confidence entries rather than guessing a pairing.
 */
function zipColumnMajor(entries: readonly Entry[]): Entry[] {
  const kindOf = (e: Entry | undefined): 'number' | 'name' | null => (isNumberOnly(e) ? 'number' : isNameOnly(e) ? 'name' : null);
  const pair = (a: Entry, b: Entry): Entry => {
    const [num, nam] = isNumberOnly(a) ? [a, b] : [b, a];
    return { number: num.number, name: nam.name, source: `${a.source} ${b.source}`, repaired: num.repaired };
  };
  const out: Entry[] = [];
  let i = 0;
  while (i < entries.length) {
    const kind = kindOf(entries[i]);
    if (kind === null) {
      out.push(entries[i++]);
      continue;
    }
    const other = kind === 'number' ? 'name' : 'number';
    let mid = i;
    while (kindOf(entries[mid]) === kind) mid++;
    let end = mid;
    while (kindOf(entries[end]) === other) end++;
    const size = mid - i;

    if (size >= 2 && end - mid === size) {
      for (let k = 0; k < size; k++) out.push(pair(entries[i + k], entries[mid + k]));
      i = end;
    } else if (size === 1) {
      // One cell per line, row by row: 12 / John Smith / 7 / Mike Jones ...
      let pairs = 0;
      while (kindOf(entries[i + 2 * pairs]) === kind && kindOf(entries[i + 2 * pairs + 1]) === other) pairs++;
      if (pairs >= 2) {
        for (let k = 0; k < pairs; k++) out.push(pair(entries[i + 2 * k], entries[i + 2 * k + 1]));
        i += 2 * pairs;
      } else {
        out.push(entries[i++]);
      }
    } else {
      for (let k = i; k < mid; k++) out.push(entries[k]);
      i = mid;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Rows -> result
// ---------------------------------------------------------------------------

function toPlayer(entry: Entry): ParsedPlayer {
  const words = entry.name === '' ? 0 : entry.name.split(' ').length;
  const confident = entry.number !== '' && words >= 1 && words <= MAX_CONFIDENT_NAME_WORDS && !entry.repaired;
  return { number: entry.number, name: entry.name, confidence: confident ? 'high' : 'low', source: entry.source };
}

/** Identical (number, name) pairs are reported once; the first occurrence keeps its place. */
function dedupe(players: readonly ParsedPlayer[]): ParsedPlayer[] {
  const seen = new Set<string>();
  return players.filter((p) => {
    const key = `${p.number}\u0000${p.name.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Numbers that run exactly 1..N in document order (N >= 4) are list numbering, not jerseys. */
function looksLikeListNumbering(players: readonly ParsedPlayer[]): boolean {
  const numbers = players.filter((p) => p.number !== '').map((p) => Number(p.number));
  return numbers.length >= 4 && numbers.every((n, i) => n === i + 1);
}

function emptyResult(): RosterParseResult {
  return { players: [], skipped: [], numbersLookSequential: false };
}

function parseRows(rawRows: readonly RawRow[]): RosterParseResult {
  const rows: Row[] = rawRows
    .slice(0, MAX_ROWS)
    .map((raw) => ({ ...raw, tokens: lexCells(raw.cells), skip: false, layout: null }));

  let layout: HeaderLayout | null = null;
  for (const row of rows) {
    const kind = classifyRow(row);
    if (kind === 'header') layout = readHeaderLayout(row);
    row.skip = kind !== 'player';
    row.layout = layout;
  }

  const candidates = rows.filter((row) => !row.skip);
  repairMisreadDigits(candidates);
  dropListIndex(candidates);
  const sideBySide = splitSideBySide(candidates);
  const expanded = rows.flatMap((row) => sideBySide.get(row) ?? [row]);
  const joinSplitNames = voteJoinSplitNames(expanded.filter((row) => !row.skip));

  const slots: Slot[] = expanded.map((row) => ({ row, entry: row.skip ? null : interpretRow(row, joinSplitNames) }));
  promoteLoneLookalikes(slots);

  const entries = zipColumnMajor(slots.flatMap((slot) => (slot.entry ? [slot.entry] : [])));
  const players = dedupe(entries.map(toPlayer));
  return {
    players,
    skipped: slots.filter((slot) => !slot.entry).map((slot) => slot.row.source),
    numbersLookSequential: looksLikeListNumbering(players),
  };
}

/** Parse pasted / typed text: one player per line (also handles CSV / TSV / pipe tables and column-major pastes). */
export function parseRosterText(text: string): RosterParseResult {
  try {
    return parseRows(textToRows(typeof text === 'string' ? text : ''));
  } catch {
    return emptyResult();
  }
}

// ---------------------------------------------------------------------------
// OCR geometry: rebuilding visual rows from recognised lines
// ---------------------------------------------------------------------------

/** An OCR line reduced to what row-building needs. */
interface PlacedLine {
  text: string;
  /** Position in the input array. */
  order: number;
  cx: number;
  cy: number;
  width: number;
  height: number;
  /** Reading direction (radians, y down) from the corner points; null when only a box is known. */
  angle: number | null;
}

interface UprightLine {
  text: string;
  order: number;
  /** Centre after removing the page rotation. */
  x: number;
  y: number;
  height: number;
}

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isPoint = (p: unknown): p is OcrPoint => !!p && isFiniteNumber((p as OcrPoint).x) && isFiniteNumber((p as OcrPoint).y);
const distance = (a: OcrPoint, b: OcrPoint): number => Math.hypot(a.x - b.x, a.y - b.y);
const DEGREE = Math.PI / 180;

/** Measures a line from its corner points when present (they survive rotation), else from its box. */
function placeLine(line: OcrLine, text: string, order: number): PlacedLine | null {
  const corners = Array.isArray(line.corners) ? line.corners.filter(isPoint) : [];
  if (corners.length >= 4) {
    const [tl, tr, br, bl] = corners;
    return {
      text,
      order,
      cx: (tl.x + tr.x + br.x + bl.x) / 4,
      cy: (tl.y + tr.y + br.y + bl.y) / 4,
      width: (distance(tl, tr) + distance(bl, br)) / 2,
      height: (distance(tl, bl) + distance(tr, br)) / 2,
      angle: Math.atan2(tr.y - tl.y, tr.x - tl.x),
    };
  }
  const box = line.box;
  if (box && isFiniteNumber(box.x) && isFiniteNumber(box.y) && isFiniteNumber(box.width) && isFiniteNumber(box.height)) {
    const width = Math.abs(box.width);
    const height = Math.abs(box.height);
    return { text, order, cx: box.x + box.width / 2, cy: box.y + box.height / 2, width, height, angle: null };
  }
  return null;
}

/** How well the lines fall into shared rows when the page is turned back by `theta`: 1 point per aligned pair. */
function rowAlignment(lines: readonly PlacedLine[], theta: number, reach: number): number {
  const sin = Math.sin(theta);
  const cos = Math.cos(theta);
  const ys = lines.map((l) => -l.cx * sin + l.cy * cos).sort((a, b) => a - b);
  let score = 0;
  for (let i = 0; i < ys.length; i++) {
    for (let j = i + 1; j < ys.length && ys[j] - ys[i] < reach; j++) score += 1 - (ys[j] - ys[i]) / reach;
  }
  return score;
}

/**
 * Estimates the tilt of a photo from axis-aligned boxes alone.
 * 1. Size: the box around tilted text grows taller with its width
 *    (box height = text height + box width * tan|tilt|), so the robust slope of
 *    height against width gives the size of the tilt.
 * 2. Sign and fine value: among angles up to that size, pick the one that lines
 *    the box centres up into rows best. Zero is kept unless a tilt is clearly better.
 */
function estimateSkewFromBoxes(lines: readonly PlacedLine[]): number {
  const sample = lines.slice(0, 300);
  if (sample.length < 6) return 0;
  const minWidthGap = median(sample.map((l) => l.width)) * 0.25;
  const slopes: number[] = [];
  for (let i = 0; i < sample.length; i++) {
    for (let j = i + 1; j < sample.length; j++) {
      const dw = sample[j].width - sample[i].width;
      if (Math.abs(dw) > minWidthGap) slopes.push((sample[j].height - sample[i].height) / dw);
    }
  }
  const slope = median(slopes);
  if (slopes.length < 5 || slope < Math.tan(0.75 * DEGREE)) return 0;

  const limit = Math.min(Math.atan(slope) + 2 * DEGREE, 15 * DEGREE);
  const boxHeight = median(sample.map((l) => l.height));
  const textHeight = Math.max(median(sample.map((l) => l.height - slope * l.width)), boxHeight * 0.25);
  const reach = textHeight * 0.5;
  const flat = rowAlignment(sample, 0, reach);
  let best = 0;
  let bestScore = flat;
  const step = 0.25 * DEGREE;
  for (let k = 1; k * step <= limit; k++) {
    for (const theta of [k * step, -k * step]) {
      const score = rowAlignment(sample, theta, reach);
      if (score > bestScore) {
        best = theta;
        bestScore = score;
      }
    }
  }
  return bestScore > flat * 1.1 + 0.5 ? best : 0;
}

/**
 * Page rotation in radians. Corner points give it directly: the median
 * direction of the lines' top edges (long lines only - short ones are noisy).
 */
function estimateRotation(lines: readonly PlacedLine[]): number {
  const angled = lines.filter((l) => l.angle !== null && l.width > 0);
  if (angled.length === 0) return estimateSkewFromBoxes(lines);
  const typicalWidth = median(angled.map((l) => l.width));
  const reliable = angled.filter((l) => l.width >= typicalWidth);
  // Average direction first, then the median deviation from it, so angles near +/-180 degrees do not cancel out.
  const mean = Math.atan2(
    reliable.reduce((sum, l) => sum + Math.sin(l.angle as number), 0),
    reliable.reduce((sum, l) => sum + Math.cos(l.angle as number), 0),
  );
  const deviations = reliable.map((l) => {
    const d = (l.angle as number) - mean;
    return Math.atan2(Math.sin(d), Math.cos(d));
  });
  return mean + median(deviations);
}

/** Turns a line back by the page rotation; a box measured around tilted text is shrunk to the text's own height. */
function makeUpright(line: PlacedLine, theta: number): UprightLine {
  const sin = Math.sin(theta);
  const cos = Math.cos(theta);
  let height = line.height;
  if (line.angle === null && theta !== 0) {
    const s = Math.abs(sin);
    const c = Math.abs(cos);
    const spread = c * c - s * s;
    const textHeight = Math.abs(spread) > 0.2 ? (line.height * c - line.width * s) / spread : line.height;
    height = textHeight > 0 ? Math.min(textHeight, Math.max(line.height, line.width)) : Math.min(line.height, line.width);
  }
  return { text: line.text, order: line.order, x: line.cx * cos + line.cy * sin, y: -line.cx * sin + line.cy * cos, height };
}

/**
 * Groups upright lines into rows: lines whose centres are within 0.6 of the
 * median line height of the row's average centre share a row. Cells much
 * taller than a line (a merged cell spanning two rows, a big title) are placed
 * afterwards into the nearest row, so they can never glue two rows together.
 */
function clusterIntoRows(lines: readonly UprightLine[]): UprightLine[][] {
  const lineHeight = median(lines.map((l) => l.height));
  const tolerance = Math.max(lineHeight * 0.6, Number.EPSILON);
  const isTall = (l: UprightLine): boolean => l.height > lineHeight * 1.7;
  const centre = (row: readonly UprightLine[]): number => row.reduce((sum, l) => sum + l.y, 0) / row.length;

  const rows: UprightLine[][] = [];
  for (const line of lines.filter((l) => !isTall(l)).sort((a, b) => a.y - b.y || a.order - b.order)) {
    const current = rows[rows.length - 1];
    if (current && Math.abs(line.y - centre(current)) <= tolerance) current.push(line);
    else rows.push([line]);
  }
  const centres = rows.map(centre);
  for (const tall of lines.filter(isTall).sort((a, b) => a.y - b.y || a.order - b.order)) {
    let nearest = -1;
    centres.forEach((c, i) => {
      if (nearest < 0 || Math.abs(c - tall.y) < Math.abs(centres[nearest] - tall.y)) nearest = i;
    });
    if (nearest >= 0 && Math.abs(centres[nearest] - tall.y) <= tall.height / 2) {
      rows[nearest].push(tall);
    } else {
      rows.push([tall]);
      centres.push(tall.y);
    }
  }
  return rows
    .map((row) => row.sort((a, b) => a.x - b.x || a.order - b.order))
    .sort((a, b) => centre(a) - centre(b) || a[0].order - b[0].order);
}

function buildVisualRows(lines: readonly OcrLine[]): string[][] {
  const placed: PlacedLine[] = [];
  const unplaced: { text: string; order: number }[] = [];
  (Array.isArray(lines) ? lines.slice(0, MAX_OCR_LINES) : []).forEach((line, order) => {
    if (!line || typeof line.text !== 'string') return;
    const text = collapseSpaces(normaliseText(line.text).slice(0, MAX_LINE_CHARS));
    if (text === '') return;
    const place = placeLine(line, text, order);
    if (place) placed.push(place);
    else unplaced.push({ text, order });
  });

  const theta = estimateRotation(placed);
  const rows = clusterIntoRows(placed.map((line) => makeUpright(line, theta)));

  // Lines without geometry become rows of their own, slotted in after the row
  // that holds the nearest earlier line (so the engine's reading order is kept).
  const rowOfOrder = new Map<number, number>();
  rows.forEach((row, i) => row.forEach((line) => rowOfOrder.set(line.order, i)));
  const keyed: { anchor: number; order: number; cells: string[] }[] = rows.map((row, i) => ({
    anchor: i,
    order: -1,
    cells: row.map((l) => l.text),
  }));
  let anchor = -1;
  let next = 0;
  for (let order = 0; next < unplaced.length; order++) {
    anchor = rowOfOrder.get(order) ?? anchor;
    if (unplaced[next].order === order) keyed.push({ anchor, order, cells: [unplaced[next++].text] });
  }
  return keyed.sort((a, b) => a.anchor - b.anchor || a.order - b.order).map((row) => row.cells);
}

/**
 * Rebuild visual rows from OCR lines: returns rows top-to-bottom, each row's
 * cells left-to-right. Lines without a box or corners become rows of their own.
 */
export function groupLinesIntoRows(lines: readonly OcrLine[]): string[][] {
  try {
    return buildVisualRows(lines);
  } catch {
    // Geometry we could not make sense of: fall back to one row per line, in the order given.
    const safe = Array.isArray(lines) ? lines : [];
    return safe.filter((l) => !!l && typeof l.text === 'string' && l.text.trim() !== '').map((l) => [l.text.trim()]);
  }
}

/**
 * Parse OCR output. Uses geometry (when boxes are present) to rebuild table rows
 * whose cells were recognised as separate lines, tolerating a slightly rotated
 * photo; falls back to text order otherwise.
 */
export function parseRosterLines(lines: readonly OcrLine[]): RosterParseResult {
  try {
    const usable = (Array.isArray(lines) ? lines : []).filter((l): l is OcrLine => !!l && typeof l.text === 'string');
    if (!usable.some((l) => placeLine(l, '', 0) !== null)) {
      return parseRosterText(usable.map((l) => l.text).join('\n'));
    }
    const rows = groupLinesIntoRows(usable).map((cells) => ({ source: cells.join(' '), cells: cells.flatMap(splitIntoCells) }));
    return parseRows(rows);
  } catch {
    return emptyResult();
  }
}
