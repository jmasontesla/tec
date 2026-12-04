/**
 * Tests for the roster import parser, organised by behaviour:
 * row formats, extra columns, jersey-number choice, list numbering, non-player
 * rows, names, column-major text, OCR geometry, split first/last cells, OCR
 * digit confusions, duplicates, robustness, tidyName, and realistic fixtures.
 */
import {
  groupLinesIntoRows,
  parseRosterLines,
  parseRosterText,
  tidyName,
  type OcrLine,
  type OcrPoint,
  type ParsedPlayer,
  type RosterParseResult,
} from '../rosterParser';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** [number, name] of every player, in order. */
const pairs = (result: RosterParseResult): [string, string][] => result.players.map((p) => [p.number, p.name]);

/** Parses text that must yield exactly one player and returns it. */
function single(text: string): ParsedPlayer {
  const result = parseRosterText(text);
  expect(result.players).toHaveLength(1);
  return result.players[0];
}

const LINE_HEIGHT = 24;
const ROW_PITCH = 34;
const CHAR_WIDTH = 13;
const PAGE_CENTRE: OcrPoint = { x: 400, y: 500 };

/** One upright OCR line (a table cell) with its box and corner points. */
function ocrCell(text: string, x: number, y: number, height = LINE_HEIGHT): OcrLine {
  const width = Math.max(14, text.length * CHAR_WIDTH);
  return {
    text,
    box: { x, y, width, height },
    corners: [
      { x, y },
      { x: x + width, y },
      { x: x + width, y: y + height },
      { x, y: y + height },
    ],
  };
}

/** OCR lines for a table, row by row; `columnX` gives the left edge of each column. */
function ocrTable(rows: readonly (readonly string[])[], columnX: readonly number[], top = 100): OcrLine[] {
  return rows.flatMap((cells, r) => cells.map((text, c) => ocrCell(text, columnX[c], top + r * ROW_PITCH)));
}

function rotatePoint(p: OcrPoint, degrees: number, centre: OcrPoint): OcrPoint {
  const a = (degrees * Math.PI) / 180;
  const dx = p.x - centre.x;
  const dy = p.y - centre.y;
  return { x: centre.x + dx * Math.cos(a) - dy * Math.sin(a), y: centre.y + dx * Math.sin(a) + dy * Math.cos(a) };
}

/**
 * Simulates a photo taken at an angle: every corner is rotated about the page
 * centre and the box becomes the axis-aligned bounding box of the rotated
 * corners (which is what OCR engines report). `keepCorners: false` mimics an
 * engine that only returns boxes.
 */
function tilt(lines: readonly OcrLine[], degrees: number, keepCorners = true): OcrLine[] {
  return lines.map((line) => {
    const corners = (line.corners ?? []).map((p) => rotatePoint(p, degrees, PAGE_CENTRE));
    const xs = corners.map((p) => p.x);
    const ys = corners.map((p) => p.y);
    const box = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
    return keepCorners ? { text: line.text, box, corners } : { text: line.text, box };
  });
}

/** Reorders row-major table lines the way OCR engines often emit them: column by column. */
function columnMajor(lines: readonly OcrLine[], columns: number): OcrLine[] {
  return Array.from({ length: columns }, (_, c) => lines.filter((_line, i) => i % columns === c)).flat();
}

// ---------------------------------------------------------------------------
// 1. Row formats
// ---------------------------------------------------------------------------

describe('row formats', () => {
  it.each([
    '12 John Smith',
    '#12 John Smith',
    '12. John Smith',
    '12) John Smith',
    '12 - John Smith',
    '12: John Smith',
    'John Smith 12',
    'John Smith #12',
    'John Smith - 12',
    'Smith, John 12',
    '12 Smith, John',
    '12\tJohn\tSmith',
    'John,Smith,12',
    '12,John Smith',
    '| 12 | John Smith | QB |',
    'No. 12 John Smith',
    '12 JOHN SMITH',
    '12 john smith',
    'John Smith (12)',
    '12-John Smith',
    '12;John Smith;QB',
    '"Smith, John",12,QB',
    '   12   John   Smith   ',
  ])('reads %j as #12 John Smith', (row) => {
    const player = single(row);
    expect(player).toMatchObject({ number: '12', name: 'John Smith', confidence: 'high' });
  });

  it('keeps the original row text as the source', () => {
    expect(single('  #12   John   Smith  ').source).toBe('#12 John Smith');
    expect(single('12\tJohn\tSmith').source).toBe('12 John Smith');
  });

  it('reads one player per line', () => {
    const result = parseRosterText('12 John Smith\n7 Mike Jones\n22 Sam Lee');
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
      ['22', 'Sam Lee'],
    ]);
    expect(result.skipped).toEqual([]);
    expect(result.numbersLookSequential).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 1b. Extra columns
// ---------------------------------------------------------------------------

describe('extra columns are ignored', () => {
  it.each([
    ['position', '12 John Smith QB'],
    ['position before the number', 'QB 12 John Smith'],
    ['position before the name', 'QB John Smith 12'],
    ['two positions', '12 John Smith QB/LB'],
    ['baseball position', '12 John Smith 2B'],
    ['slashed baseball positions', '12 John Smith P/1B'],
    ['single-letter position', '12 John Smith C'],
    ['ordinal grade', '12 John Smith 5th'],
    ['"Gr 5"', '12 John Smith Gr 5'],
    ['"Grade 5"', '12 John Smith Grade 5'],
    ['age group 10U', '12 John Smith 10U'],
    ['age group U12', '12 John Smith U12'],
    ['weight with unit', '12 John Smith 95 lbs'],
    ['bare weight', '12 John Smith 110'],
    ['height in feet and inches', '12 John Smith 4\'11"'],
    ['height as 5-2', '12 John Smith 5-2'],
    ['US birth date', '12 John Smith 3/14/2015'],
    ['ISO birth date', '12 John Smith 2015-03-14'],
    ['labelled birth date', '12 John Smith DOB 3/14/2015'],
    ['birth year', '12 John Smith 2014'],
    ['phone number', '12 John Smith (555) 123-4567'],
    ['dotted phone number', '12 John Smith 555.123.4567'],
    ['e-mail address', '12 John Smith jsmith.mom@example.com'],
    ['youth shirt size', '12 John Smith YM'],
    ['adult shirt size', '12 John Smith AL'],
    ['XL', '12 John Smith XL'],
    ['yes', '12 John Smith Yes'],
    ['no', '12 John Smith no'],
    ['paid', '12 John Smith Paid'],
    ['x', '12 John Smith x'],
    ['check mark', '12 John Smith \u2713'],
    ['age and grade words', '12 John Smith age 10 grade 5'],
  ])('%s: %j', (_label, row) => {
    expect(single(row)).toMatchObject({ number: '12', name: 'John Smith', confidence: 'high' });
  });

  it('copes with every kind of column at once', () => {
    const everything = '12 John Smith QB 5th 95 lbs 4\'11" 3/14/2015 555-123-4567 mom@example.com YM Yes';
    expect(single(everything)).toMatchObject({ number: '12', name: 'John Smith', confidence: 'high' });
    const more = '7 Mike Jones RB Gr 5 U12 110 5-2 2015-03-14 2014 (555) 123-4567 paid x \u2713';
    expect(single(more)).toMatchObject({ number: '7', name: 'Mike Jones', confidence: 'high' });
  });

  it('ignores extra cells of a table row', () => {
    expect(single('12\tJohn Smith\tQB\t5th\t95\tjsmith@example.com')).toMatchObject({ number: '12', name: 'John Smith' });
    expect(single('| 12 | John Smith | K | 10U | YL |')).toMatchObject({ number: '12', name: 'John Smith' });
  });

  it('does not mistake a jersey number for a measurement', () => {
    // "12 LB" is jersey 12 + linebacker, "12 AM" is jersey 12 + adult medium.
    expect(single('John Smith 12 LB')).toMatchObject({ number: '12', name: 'John Smith' });
    expect(single('John Smith 12 AM')).toMatchObject({ number: '12', name: 'John Smith' });
    expect(single('12 In Kim')).toMatchObject({ number: '12', name: 'In Kim' });
    expect(single('12 Yo Murphy')).toMatchObject({ number: '12', name: 'Yo Murphy' });
    expect(single('12 St. John Smith')).toMatchObject({ number: '12', name: 'St. John Smith' });
  });

  it('keeps a row whose e-mail contains a keyword', () => {
    expect(single('12 John Smith coach.bob@soccer.example.com')).toMatchObject({ number: '12', name: 'John Smith' });
  });
});

// ---------------------------------------------------------------------------
// 1c. Choosing the jersey number
// ---------------------------------------------------------------------------

describe('jersey numbers', () => {
  it('keeps leading zeros and accepts 0 and 00', () => {
    expect(single('0 John Smith').number).toBe('0');
    expect(single('00 John Smith').number).toBe('00');
    expect(single('07 John Smith').number).toBe('07');
    expect(single('#07 John Smith').number).toBe('07');
  });

  it('never takes a number of three or more digits', () => {
    expect(single('123 John Smith')).toMatchObject({ number: '', name: 'John Smith', confidence: 'low' });
    expect(single('John Smith 2014')).toMatchObject({ number: '', name: 'John Smith', confidence: 'low' });
    expect(single('007 John Smith').number).toBe('');
  });

  it('prefers a number marked with # or No.', () => {
    expect(single('John Smith 10 #12').number).toBe('12');
    expect(single('10 John Smith No. 12').number).toBe('12');
    expect(single('5 John Smith Jersey 12').number).toBe('12');
  });

  it('prefers the number at the start of the row over an age or grade column', () => {
    expect(single('12 John Smith 10').number).toBe('12');
    expect(single('12 John Smith 10 5').number).toBe('12');
    expect(single('12\tJohn Smith\t10\t5').number).toBe('12');
  });

  it('otherwise takes the number next to the name', () => {
    expect(single('John Smith 12 5th').number).toBe('12');
    expect(single('5th John Smith 12').number).toBe('12');
    expect(single('John Smith QB 12').number).toBe('12');
  });

  it('strips the # and list punctuation from the number', () => {
    expect(single('#7 Mike Jones').number).toBe('7');
    expect(single('7.) Mike Jones').number).toBe('7');
    expect(single('No.7 Mike Jones').number).toBe('7');
  });

  it('marks a player without a number as low confidence', () => {
    expect(single('John Smith')).toMatchObject({ number: '', name: 'John Smith', confidence: 'low' });
  });
});

// ---------------------------------------------------------------------------
// 2. List numbering
// ---------------------------------------------------------------------------

describe('list numbering', () => {
  it('drops a leading list index when rows carry two numbers', () => {
    const result = parseRosterText('1. 12 John Smith\n2. 7 Mike Jones');
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
    ]);
    expect(result.numbersLookSequential).toBe(false);
  });

  it('drops the index when the jersey number follows the name', () => {
    const result = parseRosterText('1. John Smith 12\n2. Mike Jones 7\n3. Sam Lee 22');
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
      ['22', 'Sam Lee'],
    ]);
  });

  it('treats the index of a row with no jersey number as an index too', () => {
    const result = parseRosterText('1. 12 John Smith\n2. 7 Mike Jones\n3. Sam Lee\n4. 3 Al Green');
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
      ['', 'Sam Lee'],
      ['3', 'Al Green'],
    ]);
    expect(result.players[2].confidence).toBe('low');
  });

  it('does not drop real jersey numbers followed by an age column', () => {
    const result = parseRosterText('12 John Smith 10\n7 Mike Jones 11\n22 Sam Lee 10');
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
      ['22', 'Sam Lee'],
    ]);
  });

  it('keeps single numbers that run 1..N but flags them as sequential', () => {
    const result = parseRosterText('1. John Smith\n2. Mike Jones\n3. Sam Lee\n4. Al Green\n5. Bo Jackson');
    expect(pairs(result).map(([number]) => number)).toEqual(['1', '2', '3', '4', '5']);
    expect(result.numbersLookSequential).toBe(true);
  });

  it('needs at least four rows to call numbers sequential', () => {
    expect(parseRosterText('1 John Smith\n2 Mike Jones\n3 Sam Lee').numbersLookSequential).toBe(false);
  });

  it('does not flag numbers that are out of order or have gaps', () => {
    expect(parseRosterText('1 John Smith\n3 Mike Jones\n2 Sam Lee\n4 Al Green').numbersLookSequential).toBe(false);
    expect(parseRosterText('1 John Smith\n2 Mike Jones\n4 Sam Lee\n5 Al Green').numbersLookSequential).toBe(false);
    expect(parseRosterText('2 John Smith\n3 Mike Jones\n4 Sam Lee\n5 Al Green').numbersLookSequential).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 3. Non-player rows
// ---------------------------------------------------------------------------

describe('non-player rows', () => {
  it.each([
    '#  Name  Pos  Grade',
    'Player Name',
    'Jersey Number',
    'No. Name',
    'First Last #',
    'Last Name, First Name',
    'Bulldogs 10U Roster',
    '2026 Fall Season',
    'Fall 2026',
    'Team: Bulldogs',
    'Head Coach: Bob Jones',
    'Coach Smith',
    'Asst. Coach Jim Brown',
    'Team Mom Jane Doe',
    'Manager',
    'Page 1 of 2',
    '3/14/2026',
    'March 14, 2026',
    'Saturday March 14',
    'Updated 9/1/2026',
    'www.bulldogs.example.org',
    'https://example.com/roster?id=7',
    'Signature ____',
    'Date: ________',
    '-----',
    '***',
    '|___|___|',
    '2014',
    'QB',
    '5th',
    'Yes',
    'Please arrive 15 minutes early for all of the games this year',
    'Game 1: vs Tigers 9am',
    'Practice Tuesdays 5pm',
    'Total players: 14',
    'Parent: Mary Smith',
    'Phone: 555-123-4567',
    'Hi all,',
    'Thanks!',
    'Best regards,',
  ])('skips %j', (row) => {
    const result = parseRosterText(row);
    expect(result.players).toEqual([]);
    expect(result.skipped).toEqual([row.replace(/\s+/g, ' ')]);
  });

  it('reports skipped rows in document order and ignores blank lines', () => {
    const result = parseRosterText('Bulldogs Roster\n\n# Name\n12 John Smith\n\n   \nCoach Bob\n7 Mike Jones\nPage 1 of 1');
    expect(result.skipped).toEqual(['Bulldogs Roster', '# Name', 'Coach Bob', 'Page 1 of 1']);
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
    ]);
  });

  it('does not blindly skip a line that is only a jersey number', () => {
    const result = parseRosterText('12');
    expect(result.skipped).toEqual([]);
    expect(result.players).toEqual([{ number: '12', name: '', confidence: 'low', source: '12' }]);
    expect(pairs(parseRosterText('#7'))).toEqual([['7', '']]);
  });

  it('keeps names that merely resemble keywords', () => {
    expect(single('12 Summer Smith').name).toBe('Summer Smith');
    expect(single('12 Paige Turner').name).toBe('Paige Turner');
    expect(single('12 Chase Field').name).toBe('Chase Field');
    expect(single('7 April').name).toBe('April');
    expect(single('Best, George 7').name).toBe('George Best');
    expect(single('9 Gary Player').name).toBe('Gary Player');
    expect(single('3 Jersey Mike').name).toBe('Jersey Mike');
  });

  it('reads through labels on form-style rosters', () => {
    expect(single('Name: John Smith  Jersey: 12  Grade: 5')).toMatchObject({ number: '12', name: 'John Smith' });
    expect(single('Player 12: John Smith')).toMatchObject({ number: '12', name: 'John Smith' });
    const blocks = parseRosterText('Name: John Smith\nNumber: 12\nParent: Mary Smith\n\nName: Mike Jones\nNumber: 7\nParent: Bob Jones');
    expect(pairs(blocks)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
    ]);
    expect(blocks.skipped).toEqual(['Parent: Mary Smith', 'Parent: Bob Jones']);
  });

  it('copes with a roster pasted from an e-mail', () => {
    const email = "Hi all,\n\nHere's our roster for Saturday:\n\nJohn Smith - 12\nMike Jones - 7\nSam Lee - 22\n\nThanks,\nCoach Bob";
    const result = parseRosterText(email);
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
      ['22', 'Sam Lee'],
    ]);
    expect(result.skipped).toEqual(['Hi all,', "Here's our roster for Saturday:", 'Thanks,', 'Coach Bob']);
  });

  it('keeps an unknown line as a low-confidence player rather than dropping it', () => {
    const result = parseRosterText('Westside Bulldogs');
    expect(result.players).toEqual([{ number: '', name: 'Westside Bulldogs', confidence: 'low', source: 'Westside Bulldogs' }]);
  });
});

// ---------------------------------------------------------------------------
// 4. Names
// ---------------------------------------------------------------------------

describe('names', () => {
  it.each([
    ['00 José Nuñez', 'José Nuñez'],
    ['0 Zoë O\'Neil', 'Zoë O\'Neil'],
    ['7 D\'Angelo Smith-Jones', 'D\'Angelo Smith-Jones'],
    ['3 Mary Ann de la Cruz', 'Mary Ann de la Cruz'],
    ['4 Hans Van Der Berg', 'Hans Van Der Berg'],
    ['5 James St. John', 'James St. John'],
    ['9 Neymar', 'Neymar'],
    ['4 T.J. Watt', 'T.J. Watt'],
    ['5 AJ Brown', 'AJ Brown'],
    ['8 John Smith Jr.', 'John Smith Jr.'],
    ['8 John Smith III', 'John Smith III'],
    ['8 JOHN SMITH III', 'John Smith III'],
    ['6 Liam K', 'Liam K'],
    ['6 Aiden M.', 'Aiden M.'],
    ['2 Nguyễn Văn An', 'Nguyễn Văn An'],
    ['2 Björn Müller', 'Björn Müller'],
    ['2 Łukasz Żak', 'Łukasz Żak'],
    ['2 Иван Петров', 'Иван Петров'],
    ['2 王小明', '王小明'],
    ['12 Ka\'imi Kealoha', 'Ka\'imi Kealoha'],
    ['12 MARIA DE LA CRUZ', 'Maria De La Cruz'],
    ['12 JOSÉ NUÑEZ', 'José Nuñez'],
    ['12 o\'brien, pat', 'Pat O\'Brien'],
    ['12 Van Der Berg, Hans', 'Hans Van Der Berg'],
    ['12 de la Cruz, María José', 'María José de la Cruz'],
    ['12 Smith Jr., John', 'John Smith Jr.'],
    ['12 MCDONALD, RONALD', 'Ronald McDonald'],
  ])('%j -> %j', (row, name) => {
    expect(single(row)).toMatchObject({ name, confidence: 'high' });
  });

  it('needs at least two letters for a name', () => {
    expect(parseRosterText('A').players).toEqual([]);
    expect(pairs(parseRosterText('12 J'))).toEqual([['12', '']]);
    expect(single('12 Jo').name).toBe('Jo');
  });

  it('strips stray OCR punctuation and glyphs around the name', () => {
    expect(single('\u2610 12 John Smith').name).toBe('John Smith');
    expect(single('\u2611 12 John Smith \u2713').name).toBe('John Smith');
    expect(single('\u25A1 12 John Smith').name).toBe('John Smith');
    expect(single('\u2022 12 John Smith |').name).toBe('John Smith');
    expect(single('* 12 John Smith.').name).toBe('John Smith');
    expect(single('12 John Smith ____').name).toBe('John Smith');
    expect(single('12 _John Smith:').name).toBe('John Smith');
    expect(single('| 12 John Smith |').name).toBe('John Smith');
  });

  it('collapses whitespace inside names', () => {
    expect(single('12   Mary    Ann     Smith').name).toBe('Mary Ann Smith');
  });

  it('caps very long names at about 60 characters', () => {
    const long = `12 ${'Maximiliano '.repeat(5)}Featherstonehaugh`;
    const player = single(long);
    expect(player.name.length).toBeLessThanOrEqual(60);
    expect(player.name.startsWith('Maximiliano Maximiliano')).toBe(true);
  });

  it('keeps a word with a misread letter whole instead of inventing a number', () => {
    expect(single('12 J0hn Smith')).toMatchObject({ number: '12', name: 'J0hn Smith' });
  });

  it('only treats a single trailing letter as a position after a full name', () => {
    expect(single('12 John Smith K').name).toBe('John Smith');
    expect(single('12 Liam K').name).toBe('Liam K');
  });

  it('leaves code-like words alone when they are written like names', () => {
    expect(single('12 Al Smith').name).toBe('Al Smith');
    expect(single('12 Li Te').name).toBe('Li Te');
    expect(single('12 Ed De Leon').name).toBe('Ed De Leon');
  });

  // "AL" is a shirt size and "CAM" a soccer position, but both are first names too.
  it.each([
    ['GREEN, AL 22', '22', 'Al Green'],
    ['12 NEWTON, CAM', '12', 'Cam Newton'],
    ['12 GREEN, AL QB', '12', 'Al Green'],
    ['12 green, al', '12', 'Al Green'],
    ['12 AL GREEN', '12', 'Al Green'],
    ['12 CAM NEWTON QB', '12', 'Cam Newton'],
    ['12 SMITH AL', '12', 'Smith Al'],
  ])('keeps a name-like code as the first name in an all-capitals row: %j', (row, number, name) => {
    expect(single(row)).toMatchObject({ number, name });
  });

  it('still reads a name-like code as a column value after a full name or when its case stands out', () => {
    expect(single('12 JOHN SMITH AL').name).toBe('John Smith');
    expect(single('12 JOHN SMITH QB AL').name).toBe('John Smith');
    expect(single('12 John Smith AL').name).toBe('John Smith');
    expect(single('12 Smith, John CAM').name).toBe('John Smith');
  });

  it('keeps a name-like code in its own cell next to a one-word name', () => {
    expect(pairs(parseRosterText('SMITH\tAL\t12\nJONES\tMIKE\t7'))).toEqual([
      ['12', 'Smith Al'],
      ['7', 'Jones Mike'],
    ]);
    expect(pairs(parseRosterText('Last\tFirst\t#\nSMITH\tAL\t12\nJONES\tMIKE\t7'))).toEqual([
      ['12', 'Al Smith'],
      ['7', 'Mike Jones'],
    ]);
  });
});

// ---------------------------------------------------------------------------
// 5. Column-major text
// ---------------------------------------------------------------------------

describe('column-major text', () => {
  it('zips a block of numbers followed by a block of names', () => {
    const result = parseRosterText('12\n7\n22\nJohn Smith\nMike Jones\nSam Lee');
    expect(result.players).toEqual([
      { number: '12', name: 'John Smith', confidence: 'high', source: '12 John Smith' },
      { number: '7', name: 'Mike Jones', confidence: 'high', source: '7 Mike Jones' },
      { number: '22', name: 'Sam Lee', confidence: 'high', source: '22 Sam Lee' },
    ]);
  });

  it('zips a block of names followed by a block of numbers', () => {
    const result = parseRosterText('John Smith\nMike Jones\nSam Lee\n#12\n#7\n#22');
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
      ['22', 'Sam Lee'],
    ]);
  });

  it('zips blocks of two', () => {
    expect(pairs(parseRosterText('12\n7\nJohn Smith\nMike Jones'))).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
    ]);
  });

  it('sees through headers and other noise columns', () => {
    const result = parseRosterText('#\n12\n7\n22\nName\nJohn Smith\nMike Jones\nSam Lee\nPos\nQB\nRB\nWR\nGrade\n5th\n5th\n4th');
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
      ['22', 'Sam Lee'],
    ]);
    expect(result.skipped).toEqual(['#', 'Name', 'Pos', 'QB', 'RB', 'WR', 'Grade', '5th', '5th', '4th']);
  });

  it('pairs alternating number / name lines', () => {
    expect(pairs(parseRosterText('12\nJohn Smith\n7\nMike Jones\n22\nSam Lee'))).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
      ['22', 'Sam Lee'],
    ]);
    expect(pairs(parseRosterText('John Smith\n12\nMike Jones\n7'))).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
    ]);
  });

  it('does not guess when the counts differ', () => {
    const result = parseRosterText('12\n7\n22\nJohn Smith\nMike Jones');
    expect(result.players).toEqual([
      { number: '12', name: '', confidence: 'low', source: '12' },
      { number: '7', name: '', confidence: 'low', source: '7' },
      { number: '22', name: '', confidence: 'low', source: '22' },
      { number: '', name: 'John Smith', confidence: 'low', source: 'John Smith' },
      { number: '', name: 'Mike Jones', confidence: 'low', source: 'Mike Jones' },
    ]);
    expect(result.skipped).toEqual([]);
  });

  it('leaves a single number line and a single name line unpaired', () => {
    expect(pairs(parseRosterText('12\nJohn Smith'))).toEqual([
      ['12', ''],
      ['', 'John Smith'],
    ]);
  });

  it('zips each block pair of a longer document separately', () => {
    const result = parseRosterText('12\n7\nJohn Smith\nMike Jones\n30 Tom Hanks\n22\n3\n9\nSam Lee\nAl Green\nBo Jackson');
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
      ['30', 'Tom Hanks'],
      ['22', 'Sam Lee'],
      ['3', 'Al Green'],
      ['9', 'Bo Jackson'],
    ]);
  });

  it('reads a misread digit inside the number block', () => {
    const result = parseRosterText('12\nO\nl\n22\nJohn Smith\nMike Jones\nSam Lee\nBo Jackson');
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['0', 'Mike Jones'],
      ['1', 'Sam Lee'],
      ['22', 'Bo Jackson'],
    ]);
    expect(result.players.map((p) => p.confidence)).toEqual(['high', 'low', 'low', 'high']);
  });
});

// ---------------------------------------------------------------------------
// 6. OCR geometry
// ---------------------------------------------------------------------------

const GRADE_TABLE: readonly (readonly string[])[] = [
  ['#', 'Name', 'Grade'],
  ['12', 'John Smith', '5th'],
  ['7', 'Mike Jones', '4th'],
  ['22', 'Sam Lee', '5th'],
  ['3', "Pat O'Brien", '4th'],
  ['00', 'José Nuñez', '5th'],
  ['15', 'Mary Ann de la Cruz', '4th'],
  ['9', 'Al Green', '5th'],
  ['41', 'Bo Jackson', '5th'],
];
const GRADE_COLUMNS = [60, 140, 520];
const GRADE_PLAYERS: [string, string][] = GRADE_TABLE.slice(1).map(([number, name]) => [number, name]);

describe('groupLinesIntoRows', () => {
  const upright = ocrTable(GRADE_TABLE, GRADE_COLUMNS);
  const asRows = GRADE_TABLE.map((row) => [...row]);

  it('rebuilds table rows from separately recognised cells', () => {
    expect(groupLinesIntoRows(upright)).toEqual(asRows);
  });

  it('does not depend on the order the engine returned the lines in', () => {
    expect(groupLinesIntoRows(columnMajor(upright, 3))).toEqual(asRows);
    expect(groupLinesIntoRows([...upright].reverse())).toEqual(asRows);
  });

  it('orders cells left to right and rows top to bottom', () => {
    const rows = groupLinesIntoRows([ocrCell('b2', 300, 200), ocrCell('a2', 50, 203), ocrCell('b1', 300, 98), ocrCell('a1', 50, 100)]);
    expect(rows).toEqual([
      ['a1', 'b1'],
      ['a2', 'b2'],
    ]);
  });

  it('tolerates cells that sit a little higher or lower than their neighbours', () => {
    const rows = groupLinesIntoRows([ocrCell('12', 60, 100), ocrCell('John Smith', 140, 108), ocrCell('7', 60, 134), ocrCell('Mike Jones', 140, 127)]);
    expect(rows).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
    ]);
  });

  it.each([5, -5, 8, -8, 2])('groups a photo tilted by %d degrees using corner points', (degrees) => {
    // At 5 degrees the right-hand column sits about 40px lower than the left one - more than a whole row.
    expect(groupLinesIntoRows(tilt(columnMajor(upright, 3), degrees))).toEqual(asRows);
  });

  it.each([5, -5, 8, -8])('groups a photo tilted by %d degrees from boxes alone', (degrees) => {
    expect(groupLinesIntoRows(tilt(columnMajor(upright, 3), degrees, false))).toEqual(asRows);
  });

  it('uses corner points even when no box is given', () => {
    const cornersOnly = tilt(upright, 5).map(({ text, corners }) => ({ text, corners }));
    expect(groupLinesIntoRows(cornersOnly)).toEqual(asRows);
  });

  it('does not let a cell spanning two rows merge them', () => {
    // "Notes" is a tall merged cell covering the rows of #7 and #22.
    const spanning = ocrCell('Notes', 640, 100 + 2 * ROW_PITCH, LINE_HEIGHT + ROW_PITCH);
    const rows = groupLinesIntoRows([...upright, spanning]);
    expect(rows).toHaveLength(GRADE_TABLE.length);
    expect(rows[2].slice(0, 3)).toEqual(['7', 'Mike Jones', '4th']);
    expect(rows[3].slice(0, 3)).toEqual(['22', 'Sam Lee', '5th']);
    expect(rows.flat().filter((text) => text === 'Notes')).toHaveLength(1);
  });

  it('keeps a large title as a row of its own', () => {
    const title = ocrCell('BULLDOGS', 60, 20, 60);
    expect(groupLinesIntoRows([title, ...upright])).toEqual([['BULLDOGS'], ...asRows]);
  });

  it('gives every line its own row when there is no geometry', () => {
    expect(groupLinesIntoRows([{ text: '12' }, { text: 'John Smith' }, { text: ' ' }, { text: '7' }])).toEqual([['12'], ['John Smith'], ['7']]);
  });

  it('slots lines without a box in after their neighbours, in the original order', () => {
    const lines: OcrLine[] = [
      { text: 'Bulldogs Roster' },
      ...upright.slice(0, 6),
      { text: 'Coach Bob' },
      ...upright.slice(6, 12),
      { text: 'Page 1 of 1' },
    ];
    expect(groupLinesIntoRows(lines)).toEqual([
      ['Bulldogs Roster'],
      ['#', 'Name', 'Grade'],
      ['12', 'John Smith', '5th'],
      ['Coach Bob'],
      ['7', 'Mike Jones', '4th'],
      ['22', 'Sam Lee', '5th'],
      ['Page 1 of 1'],
    ]);
  });

  it('survives malformed input', () => {
    const broken = [
      null,
      { text: 5 },
      { text: 'x', box: { x: Number.NaN, y: 1, width: 1, height: 1 } },
      { text: 'y', corners: [{ x: 1, y: 1 }] },
    ] as unknown as OcrLine[];
    expect(groupLinesIntoRows(broken)).toEqual([['x'], ['y']]);
    expect(groupLinesIntoRows([])).toEqual([]);
    expect(groupLinesIntoRows(undefined as unknown as OcrLine[])).toEqual([]);
  });
});

describe('parseRosterLines', () => {
  const upright = ocrTable(GRADE_TABLE, GRADE_COLUMNS);

  it('parses a table whose cells were recognised separately', () => {
    const result = parseRosterLines(columnMajor(upright, 3));
    expect(pairs(result)).toEqual(GRADE_PLAYERS);
    expect(result.players.every((p) => p.confidence === 'high')).toBe(true);
    expect(result.skipped).toEqual(['# Name Grade']);
    expect(result.players[0].source).toBe('12 John Smith 5th');
  });

  it('parses the same table photographed at a 5 degree tilt', () => {
    expect(pairs(parseRosterLines(tilt(columnMajor(upright, 3), 5)))).toEqual(GRADE_PLAYERS);
    expect(pairs(parseRosterLines(tilt(columnMajor(upright, 3), -5)))).toEqual(GRADE_PLAYERS);
    expect(pairs(parseRosterLines(tilt(columnMajor(upright, 3), 5, false)))).toEqual(GRADE_PLAYERS);
  });

  it('falls back to text order when no line has a box', () => {
    const lines: OcrLine[] = ['12', '7', 'John Smith', 'Mike Jones'].map((text) => ({ text }));
    expect(parseRosterLines(lines)).toEqual(parseRosterText('12\n7\nJohn Smith\nMike Jones'));
    expect(pairs(parseRosterLines(lines))).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
    ]);
  });

  it('handles lines that already contain a whole row', () => {
    const lines = [ocrCell('#12 John Smith QB', 60, 100), ocrCell('#7 Mike Jones RB', 60, 134), ocrCell('Coach: Bob', 60, 168)];
    const result = parseRosterLines(lines);
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
    ]);
    expect(result.skipped).toEqual(['Coach: Bob']);
  });

  it('copes with a mix of boxed and unboxed lines', () => {
    const lines: OcrLine[] = [{ text: 'Bulldogs Roster' }, ...upright.slice(0, 9), { text: '30 Tom Hanks' }];
    const result = parseRosterLines(lines);
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
      ['30', 'Tom Hanks'],
    ]);
    expect(result.skipped).toEqual(['Bulldogs Roster', '# Name Grade']);
  });

  it('splits two players printed side by side on one row', () => {
    const twoColumns = ocrTable(
      [
        ['12', 'John Smith', '7', 'Mike Jones'],
        ['22', 'Sam Lee', '3', 'Al Green'],
        ['9', 'Bo Jackson', '41', 'Tom Hanks'],
        ['5', 'Ed Reed'],
      ],
      [60, 120, 420, 480],
    );
    expect(pairs(parseRosterLines(tilt(twoColumns, 3)))).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
      ['22', 'Sam Lee'],
      ['3', 'Al Green'],
      ['9', 'Bo Jackson'],
      ['41', 'Tom Hanks'],
      ['5', 'Ed Reed'],
    ]);
  });

  it('never throws on bad input', () => {
    expect(parseRosterLines([])).toEqual({ players: [], skipped: [], numbersLookSequential: false });
    expect(parseRosterLines(undefined as unknown as OcrLine[])).toEqual({ players: [], skipped: [], numbersLookSequential: false });
    expect(parseRosterLines([null, { text: 12 }] as unknown as OcrLine[]).players).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 7. First and last name in separate cells
// ---------------------------------------------------------------------------

describe('first and last name in separate cells', () => {
  it('joins them in the order found when there is no header', () => {
    expect(single('12 | John | Smith').name).toBe('John Smith');
    expect(single('12\tJohn\tSmith\tQB').name).toBe('John Smith');
    expect(single('John,Smith,12,QB').name).toBe('John Smith');
  });

  it('flips them when the header says Last then First', () => {
    const result = parseRosterText('#\tLast\tFirst\n12\tSmith\tJohn\n7\tde la Cruz\tMaria\n3\tO\'BRIEN\tPAT');
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Maria de la Cruz'],
      ['3', 'Pat O\'Brien'],
    ]);
  });

  it('flips space-separated names under a "# Last First" header', () => {
    const result = parseRosterText('# Last First\n12 Smith John\n7 Jones Mike\n3 Van Der Berg Hans\n4 Lee, Sam');
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
      ['3', 'Hans Van Der Berg'],
      ['4', 'Sam Lee'],
    ]);
    expect(result.skipped).toEqual(['# Last First']);
  });

  it('does not flip twice under a "Last Name, First Name" header', () => {
    const result = parseRosterText('Last Name, First Name\nSmith, John 12\nJones, Mike 7');
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
    ]);
  });

  it('keeps First Last order under a First / Last header', () => {
    const result = parseRosterText('No.,First Name,Last Name\n12,John,Smith\n7,Mary Ann,Jones');
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mary Ann Jones'],
    ]);
  });

  it('joins a two-word first name with its last name in a first/last table', () => {
    const result = parseRosterText('12\tJohn\tSmith\tQB\n7\tMary Ann\tJones\tRB\n3\tSam\tLee\tWR');
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mary Ann Jones'],
      ['3', 'Sam Lee'],
    ]);
  });

  it('does not glue a parent column onto the player name', () => {
    const result = parseRosterText('12\tJohn Smith\tMary Smith\t555-1234\n7\tMike Jones\tBob Jones\t555-9876\n9\tNeymar\tJane Doe\t555-0000');
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
      ['9', 'Neymar'],
    ]);
  });

  it('works for cells rebuilt from OCR geometry', () => {
    const lines = ocrTable(
      [
        ['No.', 'Last', 'First'],
        ['12', 'Smith', 'John'],
        ['7', 'Jones', 'Mike'],
      ],
      [60, 140, 320],
    );
    expect(pairs(parseRosterLines(lines))).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
    ]);
  });

  it('uses the header to find the number column, never an age or grade column', () => {
    const result = parseRosterText('Name,Age,Grade\nJohn Smith,10,5\nMike Jones,11,5');
    expect(result.players).toEqual([
      { number: '', name: 'John Smith', confidence: 'low', source: 'John Smith,10,5' },
      { number: '', name: 'Mike Jones', confidence: 'low', source: 'Mike Jones,11,5' },
    ]);
    const withNumber = parseRosterText('Name,Age,Jersey #\nJohn Smith,10,12\nMike Jones,11,7');
    expect(pairs(withNumber)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
    ]);
  });
});

// ---------------------------------------------------------------------------
// 8. OCR digit confusions
// ---------------------------------------------------------------------------

describe('OCR digit confusions', () => {
  const numbered = '12 John Smith\n7 Mike Jones\n22 Si Woo Kim\n9 Io Garcia\n44 So Yeon Kim\n5 Ed Reed';

  it.each([
    ['l Sam Lee', '1'],
    ['I Sam Lee', '1'],
    ['| Sam Lee', '1'],
    ['O Sam Lee', '0'],
    ['o Sam Lee', '0'],
    ['S Sam Lee', '5'],
    ['B Sam Lee', '8'],
    ['Z Sam Lee', '2'],
    ['lO Sam Lee', '10'],
    ['OO Sam Lee', '00'],
    ['ll Sam Lee', '11'],
    ['SB Sam Lee', '58'],
  ])('repairs %j at the start of a row when the other rows start with digits', (row, number) => {
    const result = parseRosterText(`${numbered}\n${row}`);
    const fixed = result.players[result.players.length - 1];
    expect(fixed).toMatchObject({ number, name: 'Sam Lee', confidence: 'low', source: row });
    expect(pairs(result).slice(0, 6)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
      ['22', 'Si Woo Kim'],
      ['9', 'Io Garcia'],
      ['44', 'So Yeon Kim'],
      ['5', 'Ed Reed'],
    ]);
  });

  it.each([
    ['O7 Sam Lee', '07'],
    ['l5 Sam Lee', '15'],
    ['1O Sam Lee', '10'],
    ['2Z Sam Lee', '22'],
    ['#O7 Sam Lee', '07'],
    ['Sam Lee l5', '15'],
  ])('repairs a digit glued to a look-alike in %j', (row, number) => {
    expect(single(row)).toMatchObject({ number, name: 'Sam Lee', confidence: 'low' });
  });

  it('repairs a 1-2 character cell in the number column of a table', () => {
    const result = parseRosterText('John Smith\t12\tQB\nMike Jones\tl\tRB\nSam Lee\tO\tWR\nAl Green\t22\tTE\nBo Jackson\tB\tK\nEd Reed\t5\tSS');
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['1', 'Mike Jones'],
      ['0', 'Sam Lee'],
      ['22', 'Al Green'],
      ['8', 'Bo Jackson'],
      ['5', 'Ed Reed'],
    ]);
  });

  it('repairs number cells rebuilt from OCR geometry', () => {
    const lines = ocrTable(
      [
        ['12', 'John Smith'],
        ['7', 'Mike Jones'],
        ['l', 'Sam Lee'],
        ['O', 'Al Green'],
        ['22', 'Bo Jackson'],
        ['B', 'Tom Hanks'],
        ['33', 'Si Woo Kim'],
        ['5', 'Io Garcia'],
      ],
      [60, 140],
    );
    const result = parseRosterLines(lines);
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
      ['1', 'Sam Lee'],
      ['0', 'Al Green'],
      ['22', 'Bo Jackson'],
      ['8', 'Tom Hanks'],
      ['33', 'Si Woo Kim'],
      ['5', 'Io Garcia'],
    ]);
    expect(result.players.map((p) => p.confidence)).toEqual(['high', 'high', 'low', 'low', 'high', 'low', 'high', 'high']);
  });

  it('never touches names when the roster has no number column', () => {
    const roster = 'Al Smith\nBo Jackson\nSi Woo\nIo Garcia\nSo Yeon\nZ Smith\nI Lee\nO Brien\nB Russell\nS Curry\nlO Jones';
    expect(pairs(parseRosterText(roster))).toEqual([
      ['', 'Al Smith'],
      ['', 'Bo Jackson'],
      ['', 'Si Woo'],
      ['', 'Io Garcia'],
      ['', 'So Yeon'],
      ['', 'Z Smith'],
      ['', 'I Lee'],
      ['', 'O Brien'],
      ['', 'B Russell'],
      ['', 'S Curry'],
      ['', 'lO Jones'],
    ]);
  });

  it('never touches names when numbers follow the names', () => {
    const roster = 'Al Smith 12\nBo Jackson 7\nSi Woo 22\nIo Garcia 3\nS Curry 30\nB Russell 6';
    expect(pairs(parseRosterText(roster))).toEqual([
      ['12', 'Al Smith'],
      ['7', 'Bo Jackson'],
      ['22', 'Si Woo'],
      ['3', 'Io Garcia'],
      ['30', 'S Curry'],
      ['6', 'B Russell'],
    ]);
  });

  it('keeps name-shaped words even when the other rows start with digits', () => {
    const result = parseRosterText('12 John Smith\n7 Mike Jones\n22 Sam Lee\nBo Jackson\nAl Green\nSi Woo\nIo Garcia');
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
      ['22', 'Sam Lee'],
      ['', 'Bo Jackson'],
      ['', 'Al Green'],
      ['', 'Si Woo'],
      ['', 'Io Garcia'],
    ]);
  });

  it('does not repair a lone letter that has no name after it', () => {
    const result = parseRosterText('12 John Smith\n7 Mike Jones\n22 Sam Lee\nO');
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
      ['22', 'Sam Lee'],
    ]);
    expect(result.skipped).toEqual(['O']);
  });

  it('treats a leading "|" as a table border when other rows show it is one', () => {
    const result = parseRosterText('| 12 John Smith\n| 7 Mike Jones\n| Sam Lee\n| 22 Al Green');
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
      ['', 'Sam Lee'],
      ['22', 'Al Green'],
    ]);
  });

  it('leaves baseball positions 1B / 2B / 3B alone', () => {
    expect(single('John Smith 12 1B')).toMatchObject({ number: '12', name: 'John Smith', confidence: 'high' });
  });
});

// ---------------------------------------------------------------------------
// 9. Duplicates and order
// ---------------------------------------------------------------------------

describe('duplicates and order', () => {
  it('returns identical (number, name) pairs once, ignoring case', () => {
    const result = parseRosterText('12 John Smith\n12 JOHN SMITH\n#12 john smith\n7 Mike Jones\n7 Mike Jones');
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
    ]);
  });

  it('keeps different names that share a number, and the same name with different numbers', () => {
    const result = parseRosterText('12 John Smith\n12 Jane Doe\n7 John Smith\n07 John Smith');
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['12', 'Jane Doe'],
      ['7', 'John Smith'],
      ['07', 'John Smith'],
    ]);
  });

  it('returns players in document order', () => {
    const result = parseRosterText('99 Zed Zulu\n1 Abe Alpha\n50 Mid Mike');
    expect(pairs(result)).toEqual([
      ['99', 'Zed Zulu'],
      ['1', 'Abe Alpha'],
      ['50', 'Mid Mike'],
    ]);
  });
});

// ---------------------------------------------------------------------------
// 10. Robustness
// ---------------------------------------------------------------------------

describe('robustness', () => {
  const EMPTY: RosterParseResult = { players: [], skipped: [], numbersLookSequential: false };

  it.each(['', '   ', '\n\n\n', ' \t \r\n '])('returns an empty result for %j', (text) => {
    expect(parseRosterText(text)).toEqual(EMPTY);
  });

  it('never throws on values that are not strings', () => {
    expect(parseRosterText(undefined as unknown as string)).toEqual(EMPTY);
    expect(parseRosterText(null as unknown as string)).toEqual(EMPTY);
    expect(parseRosterText(42 as unknown as string)).toEqual(EMPTY);
    expect(tidyName(undefined as unknown as string)).toBe('');
  });

  it('handles Windows and old Mac line endings', () => {
    const expected = [
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
    ];
    expect(pairs(parseRosterText('12 John Smith\r\n7 Mike Jones\r\n'))).toEqual(expected);
    expect(pairs(parseRosterText('12 John Smith\r7 Mike Jones'))).toEqual(expected);
  });

  it('handles non-breaking and other exotic spaces', () => {
    expect(single('12\u00A0John\u00A0Smith')).toMatchObject({ number: '12', name: 'John Smith' });
    expect(single('12\u2003John\u2009Smith\u200B')).toMatchObject({ number: '12', name: 'John Smith' });
  });

  it('handles full-width digits and letters', () => {
    expect(single('\uFF11\uFF12 John Smith')).toMatchObject({ number: '12', name: 'John Smith' });
    expect(single('\uFF11\uFF12\u3000\uFF2A\uFF4F\uFF48\uFF4E\u3000\uFF33\uFF4D\uFF49\uFF54\uFF48')).toMatchObject({ number: '12', name: 'John Smith' });
  });

  it('handles smart quotes and dash variants', () => {
    expect(single('12 Pat O\u2019Brien').name).toBe("Pat O'Brien");
    expect(single('12 \u2013 John Smith\u2014Jones').name).toBe('John Smith-Jones');
    expect(single('12 John Smith 4\u201911\u201D')).toMatchObject({ number: '12', name: 'John Smith' });
    expect(single('\u201C12\u201D,\u201CSmith, John\u201D,\u201CQB\u201D')).toMatchObject({ number: '12', name: 'John Smith' });
  });

  it('composes decomposed accents', () => {
    expect(single('12 Jose\u0301 Nun\u0303ez').name).toBe('José Nuñez');
  });

  it('caps the number of rows at 500', () => {
    const letters = 'abcdefghijklmnopqrstuvwxyz';
    const lines = Array.from({ length: 700 }, (_, i) => `${i % 100} Player${letters[i % 26]}${letters[Math.floor(i / 26) % 26]} Smith`);
    const result = parseRosterText(lines.join('\n'));
    expect(result.players).toHaveLength(500);
    expect(result.players[499].source).toBe(lines[499]);
  });

  it('caps the input at 20,000 characters without leaving half a row', () => {
    const line = '12 Bartholomew Featherstonehaugh';
    const lines = Array.from({ length: 2000 }, (_, i) => `${line} ${'abcdefghij'[i % 10]}${'abcdefghij'[Math.floor(i / 10) % 10]}${'abcdefghij'[Math.floor(i / 100) % 10]}`);
    const text = lines.join('\n');
    expect(text.length).toBeGreaterThan(20_000);
    const result = parseRosterText(text);
    expect(result.players.length).toBeGreaterThan(100);
    expect(result.players.length).toBeLessThanOrEqual(500);
    expect(result.players.every((p) => lines.includes(p.source))).toBe(true);
  });

  it('stays fast on pathological input', () => {
    const started = Date.now();
    expect(() => {
      parseRosterText('x'.repeat(100_000));
      parseRosterText('-'.repeat(100_000));
      parseRosterText('a.'.repeat(50_000));
      parseRosterText('1 '.repeat(50_000));
      parseRosterText('a@'.repeat(50_000));
      parseRosterText(',"'.repeat(50_000));
      parseRosterText('\n'.repeat(100_000));
    }).not.toThrow();
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('handles thousands of OCR lines', () => {
    const letters = 'abcdefghijklmnopqrstuvwxyz';
    const rows = Array.from({ length: 1200 }, (_, i) => [`${i % 100}`, `Kid${letters[i % 26]}${letters[Math.floor(i / 26) % 26]} Smith`]);
    const result = parseRosterLines(tilt(ocrTable(rows, [60, 140]), 3, false));
    expect(result.players).toHaveLength(500);
    expect(result.players[0]).toMatchObject({ number: '0', name: 'Kidaa Smith' });
    expect(result.players[499]).toMatchObject({ number: '99', name: 'Kidft Smith' });
  });

  it('is deterministic', () => {
    const text = 'Bulldogs Roster\n1. 12 John Smith\n2. 7 Mike Jones\nO7 Sam Lee\n22\n3\nAl Green\nBo Jackson';
    expect(parseRosterText(text)).toEqual(parseRosterText(text));
    const lines = tilt(ocrTable(GRADE_TABLE, GRADE_COLUMNS), 5, false);
    expect(parseRosterLines(lines)).toEqual(parseRosterLines(lines));
  });

  it('does not modify its input', () => {
    const lines = ocrTable(GRADE_TABLE, GRADE_COLUMNS);
    const snapshot = JSON.stringify(lines);
    parseRosterLines(lines);
    groupLinesIntoRows(lines);
    expect(JSON.stringify(lines)).toBe(snapshot);
  });
});

// ---------------------------------------------------------------------------
// tidyName
// ---------------------------------------------------------------------------

describe('tidyName', () => {
  it.each([
    ['JOHN SMITH', 'John Smith'],
    ['john smith', 'John Smith'],
    ['  john   smith ', 'John Smith'],
    ["O'BRIEN", "O'Brien"],
    ["o'brien", "O'Brien"],
    ["D'ANGELO RUSSELL", "D'Angelo Russell"],
    ['SMITH-JONES', 'Smith-Jones'],
    ['MCDONALD', 'McDonald'],
    ['mcdonald', 'McDonald'],
    ['JOHN SMITH JR', 'John Smith Jr.'],
    ['john smith jr.', 'John Smith Jr.'],
    ['JOHN SMITH SR', 'John Smith Sr.'],
    ['JOHN SMITH II', 'John Smith II'],
    ['john smith iii', 'John Smith III'],
    ['JOHN SMITH IV', 'John Smith IV'],
    ['Smith, John', 'John Smith'],
    ['SMITH, JOHN', 'John Smith'],
    ['smith,john', 'John Smith'],
    ['Smith Jr., John', 'John Smith Jr.'],
    ['John Smith, Jr.', 'John Smith Jr.'],
    ['Smith, John, III', 'John Smith III'],
    ['de la Cruz, Maria', 'Maria de la Cruz'],
    ['AJ BROWN', 'AJ Brown'],
    ['tj watt', 'TJ Watt'],
    ['T.J. WATT', 'T.J. Watt'],
    ['t.j. watt', 'T.J. Watt'],
    ['BO JACKSON', 'Bo Jackson'],
    ['LI NG', 'Li Ng'],
    ['ST. JOHN', 'St. John'],
    ['MARY ANN DE LA CRUZ', 'Mary Ann De La Cruz'],
    ['JOSÉ NUÑEZ', 'José Nuñez'],
    ['zoë', 'Zoë'],
    ['NEYMAR', 'Neymar'],
  ])('%j -> %j', (raw, tidy) => {
    expect(tidyName(raw)).toBe(tidy);
  });

  it.each(['DeShawn McCoy', 'van Dijk', 'LeBron James', 'Mary-Kate O\'Neil', 'AJ Brown', 'Maria de la Cruz', 'John Smith III', 'JoJo Siwa'])(
    'leaves mixed-case %j as typed',
    (name) => {
      expect(tidyName(name)).toBe(name);
    },
  );

  it.each([
    ['SMITH, John', 'John Smith'],
    ['LEE, Min-jun', 'Min-jun Lee'],
    ["Sean O'BRIEN", "Sean O'Brien"],
    ['Ronald MCDONALD', 'Ronald McDonald'],
    ['LeBron JAMES', 'LeBron James'],
    ['John SMITH III', 'John Smith III'],
    ['GARCIA-LOPEZ, Ana', 'Ana Garcia-Lopez'],
    ['Li NG', 'Li Ng'],
  ])('calms a shouted word inside a mixed-case name: %j -> %j', (raw, tidy) => {
    expect(tidyName(raw)).toBe(tidy);
  });

  it.each(['AJ Brown', 'DJ Moore', 'JRR Tolkien', 'John F Kennedy', 'CJ McCollum'])(
    'keeps initials in a mixed-case name: %j',
    (name) => {
      expect(tidyName(name)).toBe(name);
    },
  );

  it('copes with absurdly long input', () => {
    expect(tidyName(`a${' '.repeat(5_000)}b`)).toBe('A B');
    expect(tidyName(`${'-'.repeat(30_000)}a`)).toBe('');
  });

  it('strips stray punctuation at the ends but keeps meaningful dots', () => {
    expect(tidyName('| John Smith _')).toBe('John Smith');
    expect(tidyName('\u2610 John Smith.')).toBe('John Smith');
    expect(tidyName('* John Smith :')).toBe('John Smith');
    expect(tidyName('\u2022 John Smith')).toBe('John Smith');
    expect(tidyName('Aiden M.')).toBe('Aiden M.');
    expect(tidyName('John Smith Jr.')).toBe('John Smith Jr.');
    expect(tidyName('T.J.')).toBe('T.J.');
  });

  it('normalises quotes, spaces and full-width letters', () => {
    expect(tidyName('Pat\u00A0O\u2019Brien')).toBe("Pat O'Brien");
    expect(tidyName('\uFF2A\uFF2F\uFF28\uFF2E')).toBe('John');
  });

  it('returns an empty string for nothing', () => {
    expect(tidyName('')).toBe('');
    expect(tidyName('   ')).toBe('');
    expect(tidyName('___')).toBe('');
  });

  it('caps the length at 60 characters, cutting at a word boundary', () => {
    const tidy = tidyName('Jean-Luc Picard The Second Of His Name And Many More Words That Go Past Sixty Characters');
    expect(tidy).toBe('Jean-Luc Picard The Second Of His Name And Many More Words');
    expect(tidyName('x'.repeat(100))).toHaveLength(60);
  });
});

// ---------------------------------------------------------------------------
// Realistic fixtures
// ---------------------------------------------------------------------------

describe('fixture: typed football roster', () => {
  const ROSTER = `
Bulldogs 10U Roster
2026 Fall Season
Head Coach: Bob Jones
Asst. Coach: Jim Brown  (555) 010-2030

#   Name                Pos   Grade
1   Aiden Carter        QB    5th
2   Liam O'Connor       RB    5th
3   Noah Smith-Jones    WR    4th
5   Mason de la Cruz    WR    5th
7   Ethan McDonald      TE    5th
10  Lucas Nguyen        OL    4th
11  Elijah Johnson Jr.  OL    5th
12  James St. John      OL    5th
15  Benjamin Lee        OL    4th
20  Henry Van Der Berg  OL    5th
21  José Nuñez          DL    5th
22  Zoë Martinez        DL    4th
24  T.J. Watt           DL    5th
30  AJ Brown            LB    5th
33  Oliver D'Angelo     LB    4th
40  Jack Wilson III     LB    5th
42  Levi Anderson       CB    5th
44  Mateo Garcia        CB    4th
50  Daniel Kim          FS    5th
55  Mary Ann Thompson   SS    5th
88  Neymar              WR    4th
00  Samuel Okafor       K     5th

Team Mom: Sarah Carter
Page 1 of 1
`;
  const result = parseRosterText(ROSTER);

  it('finds all 22 players in order', () => {
    expect(pairs(result)).toEqual([
      ['1', 'Aiden Carter'],
      ['2', "Liam O'Connor"],
      ['3', 'Noah Smith-Jones'],
      ['5', 'Mason de la Cruz'],
      ['7', 'Ethan McDonald'],
      ['10', 'Lucas Nguyen'],
      ['11', 'Elijah Johnson Jr.'],
      ['12', 'James St. John'],
      ['15', 'Benjamin Lee'],
      ['20', 'Henry Van Der Berg'],
      ['21', 'José Nuñez'],
      ['22', 'Zoë Martinez'],
      ['24', 'T.J. Watt'],
      ['30', 'AJ Brown'],
      ['33', "Oliver D'Angelo"],
      ['40', 'Jack Wilson III'],
      ['42', 'Levi Anderson'],
      ['44', 'Mateo Garcia'],
      ['50', 'Daniel Kim'],
      ['55', 'Mary Ann Thompson'],
      ['88', 'Neymar'],
      ['00', 'Samuel Okafor'],
    ]);
  });

  it('is confident about every one of them', () => {
    expect(result.players.every((p) => p.confidence === 'high')).toBe(true);
  });

  it('skips the title, coaches, header and page furniture', () => {
    expect(result.skipped).toEqual([
      'Bulldogs 10U Roster',
      '2026 Fall Season',
      'Head Coach: Bob Jones',
      'Asst. Coach: Jim Brown (555) 010-2030',
      '# Name Pos Grade',
      'Team Mom: Sarah Carter',
      'Page 1 of 1',
    ]);
  });

  it('does not mistake real jersey numbers for list numbering', () => {
    expect(result.numbersLookSequential).toBe(false);
  });

  it('gives the same players for the ALL-CAPS version of the roster', () => {
    const shouted = parseRosterText(ROSTER.toUpperCase());
    expect(shouted.players).toHaveLength(22);
    expect(pairs(shouted).slice(0, 5)).toEqual([
      ['1', 'Aiden Carter'],
      ['2', "Liam O'Connor"],
      ['3', 'Noah Smith-Jones'],
      ['5', 'Mason De La Cruz'],
      ['7', 'Ethan McDonald'],
    ]);
  });
});

describe('fixture: baseball roster as CSV', () => {
  const CSV = [
    'First,Last,Number,Pos',
    'Jackson,Reyes,2,SS',
    'Owen,Fitzgerald,4,2B',
    'María José,Hernández,7,CF',
    'Caleb,O\'Neil,9,3B',
    'Wyatt,Smith-Jones,11,1B',
    'Ken,"Griffey, Jr.",24,RF',
    'Isaac,Van Der Berg,13,LF',
    'Bo,Bichette,00,DH',
    'Al,Kaline,6,P',
    'TJ,Friedl,29,C',
    'Shohei,,17,P',
    ',Altuve,27,2B',
  ].join('\r\n');
  const result = parseRosterText(CSV);

  it('combines the first and last name columns and picks the number column', () => {
    expect(pairs(result)).toEqual([
      ['2', 'Jackson Reyes'],
      ['4', 'Owen Fitzgerald'],
      ['7', 'María José Hernández'],
      ['9', "Caleb O'Neil"],
      ['11', 'Wyatt Smith-Jones'],
      ['24', 'Ken Griffey Jr.'],
      ['13', 'Isaac Van Der Berg'],
      ['00', 'Bo Bichette'],
      ['6', 'Al Kaline'],
      ['29', 'TJ Friedl'],
      ['17', 'Shohei'],
      ['27', 'Altuve'],
    ]);
    expect(result.players.every((p) => p.confidence === 'high')).toBe(true);
  });

  it('skips only the header row', () => {
    expect(result.skipped).toEqual(['First,Last,Number,Pos']);
    expect(result.numbersLookSequential).toBe(false);
  });

  it('reads the same data without a header, in the order found', () => {
    const headless = parseRosterText(CSV.split('\r\n').slice(1, 6).join('\n'));
    expect(pairs(headless)).toEqual([
      ['2', 'Jackson Reyes'],
      ['4', 'Owen Fitzgerald'],
      ['7', 'María José Hernández'],
      ['9', "Caleb O'Neil"],
      ['11', 'Wyatt Smith-Jones'],
    ]);
  });

  it('follows a Last,First header', () => {
    const lastFirst = parseRosterText('Last,First,Number,Pos\nReyes,Jackson,2,SS\nde la Cruz,Elly,44,SS\nGRIFFEY,KEN,24,RF');
    expect(pairs(lastFirst)).toEqual([
      ['2', 'Jackson Reyes'],
      ['44', 'Elly de la Cruz'],
      ['24', 'Ken Griffey'],
    ]);
  });

  it('reads the tab-separated version the same way', () => {
    expect(pairs(parseRosterText(CSV.replace(/,(?! Jr)/g, '\t').replace(/"/g, '')))).toEqual(pairs(result));
  });
});

describe('fixture: photographed 3-column table', () => {
  const TABLE: readonly (readonly string[])[] = [
    ['No.', 'Player', 'Grade'],
    ['1', 'Aiden Carter', '5th'],
    ['4', "Liam O'Connor", '5th'],
    ['l0', 'Noah Smith-Jones', '4th'],
    ['12', 'MASON DE LA CRUZ', '5th'],
    ['15', 'Ethan McDonald', 'Gr 5'],
    ['21', 'José Nuñez', '5th'],
    ['23', 'Zoë Martinez', '4th'],
    ['30', 'AJ Brown', '5th'],
    ['O', 'Mary Ann Thompson', '5th'],
    ['45', 'Neymar', '4th'],
    ['51', 'Jack Wilson III', '5th'],
    ['99', 'Bo Jackson', '4th'],
  ];
  const EXPECTED: [string, string][] = [
    ['1', 'Aiden Carter'],
    ['4', "Liam O'Connor"],
    ['10', 'Noah Smith-Jones'],
    ['12', 'Mason De La Cruz'],
    ['15', 'Ethan McDonald'],
    ['21', 'José Nuñez'],
    ['23', 'Zoë Martinez'],
    ['30', 'AJ Brown'],
    ['0', 'Mary Ann Thompson'],
    ['45', 'Neymar'],
    ['51', 'Jack Wilson III'],
    ['99', 'Bo Jackson'],
  ];
  const title = ocrCell('Bulldogs 10U Roster', 150, 30, 40);
  const footer = ocrCell('Head Coach: Bob Jones', 60, 100 + TABLE.length * ROW_PITCH + 20);
  const page = [title, ...columnMajor(ocrTable(TABLE, [60, 140, 520]), 3), footer];

  it.each([0, 5, -5])('reads the table at a tilt of %d degrees', (degrees) => {
    const result = parseRosterLines(tilt(page, degrees));
    expect(pairs(result)).toEqual(EXPECTED);
    expect(result.skipped).toEqual(['Bulldogs 10U Roster', 'No. Player Grade', 'Head Coach: Bob Jones']);
    expect(result.numbersLookSequential).toBe(false);
  });

  it('reads the tilted table when the engine gives boxes but no corner points', () => {
    expect(pairs(parseRosterLines(tilt(page, 5, false)))).toEqual(EXPECTED);
    expect(pairs(parseRosterLines(tilt(page, -5, false)))).toEqual(EXPECTED);
  });

  it('flags only the rows whose number had to be repaired', () => {
    const result = parseRosterLines(tilt(page, 5));
    const low = result.players.filter((p) => p.confidence === 'low').map((p) => p.name);
    expect(low).toEqual(['Noah Smith-Jones', 'Mary Ann Thompson']);
  });

  it('shows the rebuilt row as the source', () => {
    const result = parseRosterLines(tilt(page, 5));
    expect(result.players[0].source).toBe('1 Aiden Carter 5th');
    expect(result.players[2].source).toBe('l0 Noah Smith-Jones 4th');
  });
});

describe('fixture: column-major text', () => {
  const TEXT = [
    'Tigers Roster',
    'No.',
    '2',
    '5',
    '8',
    '13',
    '21',
    '34',
    'Name',
    'Olivia Bennett',
    'Sofia Ramírez',
    'Harper Lee',
    'Mia O\'Sullivan',
    'CHARLOTTE DUBOIS',
    'Ava',
    'Grade',
    '3rd',
    '3rd',
    '4th',
    '3rd',
    '4th',
    '4th',
  ].join('\n');
  const result = parseRosterText(TEXT);

  it('pairs every number with its name', () => {
    expect(pairs(result)).toEqual([
      ['2', 'Olivia Bennett'],
      ['5', 'Sofia Ramírez'],
      ['8', 'Harper Lee'],
      ['13', "Mia O'Sullivan"],
      ['21', 'Charlotte Dubois'],
      ['34', 'Ava'],
    ]);
    expect(result.players.every((p) => p.confidence === 'high')).toBe(true);
  });

  it('skips the title, the column headings and the grade column', () => {
    expect(result.skipped).toEqual(['Tigers Roster', 'No.', 'Name', 'Grade', '3rd', '3rd', '4th', '3rd', '4th', '4th']);
  });

  it('gives the same players when OCR returns the lines without boxes', () => {
    expect(parseRosterLines(TEXT.split('\n').map((text) => ({ text })))).toEqual(result);
  });

  it('keeps everything, unpaired, when a name is missing', () => {
    const missing = parseRosterText(TEXT.replace('Harper Lee\n', ''));
    expect(missing.players).toHaveLength(11);
    expect(missing.players.every((p) => p.confidence === 'low')).toBe(true);
    expect(pairs(missing).filter(([number]) => number !== '')).toHaveLength(6);
    expect(pairs(missing).filter(([, name]) => name !== '')).toHaveLength(5);
  });
});

describe('fixture: indexed list', () => {
  const TEXT = [
    'Hawks - Spring Season',
    '1. 23 Michael Jordan',
    '2. 33 Scottie Pippen',
    '3. 91 Dennis Rodman',
    '4. 7 Toni Kukoč',
    '5. 25 Steve Kerr',
    '6. 9 Ron Harper',
    '7. 13 Luc Longley',
    '8. Randy Brown',
    '9. 00 Robert Parish',
    '10. 35 Jason Caffey',
  ].join('\n');
  const result = parseRosterText(TEXT);

  it('drops the list index and keeps the jersey numbers', () => {
    expect(pairs(result)).toEqual([
      ['23', 'Michael Jordan'],
      ['33', 'Scottie Pippen'],
      ['91', 'Dennis Rodman'],
      ['7', 'Toni Kukoč'],
      ['25', 'Steve Kerr'],
      ['9', 'Ron Harper'],
      ['13', 'Luc Longley'],
      ['', 'Randy Brown'],
      ['00', 'Robert Parish'],
      ['35', 'Jason Caffey'],
    ]);
    expect(result.numbersLookSequential).toBe(false);
    expect(result.skipped).toEqual(['Hawks - Spring Season']);
  });

  it('flags the player whose jersey number is missing', () => {
    expect(result.players.filter((p) => p.confidence === 'low').map((p) => p.name)).toEqual(['Randy Brown']);
  });

  it('offers to remove the numbers when the list has no jersey numbers at all', () => {
    const namesOnly = parseRosterText(TEXT.replace(/^(\d+\.) \d+ /gm, '$1 '));
    expect(namesOnly.numbersLookSequential).toBe(true);
    expect(pairs(namesOnly).slice(0, 3)).toEqual([
      ['1', 'Michael Jordan'],
      ['2', 'Scottie Pippen'],
      ['3', 'Dennis Rodman'],
    ]);
    expect(namesOnly.players).toHaveLength(10);
  });
});

describe('fixture: messy OCR', () => {
  const TEXT = [
    '  BULLDOGS  ROSTER  ',
    '|___|______________|',
    '\u2610 12 JOHN SMITH ___',
    '\u2022 #7 mike o\u2019brien |',
    '* 22. Sam Lee-Jones.',
    '\u25A1 3 \u2013 José Nuñez :',
    '\u2611 15 D\u2019Angelo Russell Jr \u2713',
    '1O Tom Hanks',
    '\u201808\u2019 Al Green',
    '|  41 | Bo Jackson | 5th |',
    '. . . . .',
    '9 _Mary  Ann   de la Cruz_',
    '(30)  T.J. Watt   QB/LB   110 lbs',
    'coach: bob jones 555-123-4567',
    '~~ page 1 ~~',
  ].join('\n');
  const result = parseRosterText(TEXT);

  it('cleans every player row', () => {
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['7', "Mike O'Brien"],
      ['22', 'Sam Lee-Jones'],
      ['3', 'José Nuñez'],
      ['15', "D'Angelo Russell Jr"],
      ['10', 'Tom Hanks'],
      ['08', 'Al Green'],
      ['41', 'Bo Jackson'],
      ['9', 'Mary Ann de la Cruz'],
      ['30', 'T.J. Watt'],
    ]);
  });

  it('is unsure only about the repaired number', () => {
    expect(result.players.filter((p) => p.confidence === 'low').map((p) => p.source)).toEqual(['1O Tom Hanks']);
  });

  it('skips the junk', () => {
    expect(result.skipped).toEqual(['BULLDOGS ROSTER', '|___|______________|', '. . . . .', 'coach: bob jones 555-123-4567', '~~ page 1 ~~']);
  });
});

describe('fixture: roster printed in two columns', () => {
  it('finds both players on each line', () => {
    const result = parseRosterText('12 John Smith      7 Mike Jones\n22 Sam Lee         3 Al Green\n9 Bo Jackson      41 Tom Hanks\n5 Ed Reed');
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
      ['22', 'Sam Lee'],
      ['3', 'Al Green'],
      ['9', 'Bo Jackson'],
      ['41', 'Tom Hanks'],
      ['5', 'Ed Reed'],
    ]);
  });

  it('does not split rows whose second "name" is a repeated column value', () => {
    const result = parseRosterText('12 John Smith 5 Lincoln\n7 Mike Jones 5 Lincoln\n22 Sam Lee 4 Washington\n3 Al Green 4 Lincoln');
    expect(pairs(result)).toEqual([
      ['12', 'John Smith'],
      ['7', 'Mike Jones'],
      ['22', 'Sam Lee'],
      ['3', 'Al Green'],
    ]);
  });
});
