/**
 * Makes every store screenshot from the web build of the app.
 *
 * One-time setup (Playwright drives a browser; it is not one of the app's own packages):
 *   npm install --no-save playwright
 *   npx playwright install chromium
 *
 * Then, from the project folder:
 *   npx expo export --platform web --output-dir /tmp/minplay-web
 *   npx serve -s /tmp/minplay-web -l 8080      (the -s matters: every address must open the app)
 *   node store/tools/make-screenshots.js http://localhost:8080 store/screenshots
 *
 * Add set names to make only some of them, for example:
 *   node store/tools/make-screenshots.js http://localhost:8080 store/screenshots iphone-6.9 ipad-13
 *
 * For each store size it opens the app in a fresh browser window, creates an
 * invented team, plays part of a game, photographs six screens and puts each
 * one in a frame with a headline (see frame-screenshot.js).
 *
 * All names here are made up. Store rules: never use a real roster in screenshots.
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const { frame, layout } = require('./frame-screenshot');

const base = process.argv[2];
const outRoot = process.argv[3];
const only = process.argv.slice(4);
if (!base || !outRoot) {
  console.error('usage: node make-screenshots.js <url of the running web build> <output folder> [set name ...]');
  process.exit(1);
}

/** The pictures, in store order. "|" is a line break in the phone layout. */
const SCENES = [
  { id: 'count', headline: 'Count every play|with one tap', sub: "Check who's on the field, then tap after each play" },
  { id: 'needs', headline: 'See who still|needs to get in', sub: 'Everyone who is short of the minimum, at a glance' },
  { id: 'roster', headline: 'Scan your roster|or paste a list', sub: 'Check the names before anything is saved' },
  { id: 'rule', headline: 'Any sport,|any minimum', sub: 'Plays, innings, quarters, shifts: you set the rule' },
  { id: 'report', headline: 'A report for|your league', sub: 'Share or print it after the game' },
  { id: 'share', headline: 'Share the roster|with your coaches', sub: 'One code to scan. No accounts.' },
];

/**
 * One entry per store slot. `view` is the size of the app window that is photographed
 * (in points); its height is worked out so the picture fits the frame.
 */
const SETS = [
  { dir: 'iphone-6.9', width: 1320, height: 2868, kind: 'phone', viewWidth: 390, scale: 3 },
  { dir: 'iphone-6.3', width: 1206, height: 2622, kind: 'phone', viewWidth: 390, scale: 3 },
  { dir: 'ipad-13', width: 2064, height: 2752, kind: 'tablet', viewWidth: 820, scale: 2 },
  { dir: 'android-phone', width: 1080, height: 1920, kind: 'phone', viewWidth: 390, scale: 3 },
  { dir: 'android-tablet', width: 1600, height: 2560, kind: 'tablet', viewWidth: 800, scale: 2 },
  // Google's three foldable shapes: 1:1 and 4:3 (unfolded) and 10:16 (the outer screen).
  { dir: 'android-foldable', name: 'square', width: 2106, height: 2106, kind: 'tablet', viewWidth: 800, scale: 2, scenes: ['count', 'needs'] },
  { dir: 'android-foldable', name: 'wide', width: 2688, height: 2016, kind: 'tablet', viewWidth: 1000, scale: 2, scenes: ['count', 'report'] },
  { dir: 'android-foldable', name: 'outer', width: 1260, height: 2016, kind: 'phone', viewWidth: 390, scale: 3, scenes: ['count', 'needs'], noSub: true },
].filter((s) => only.length === 0 || only.includes(s.dir));

const ROSTER = [
  '2 Avery Brooks',
  '5 Mateo Alvarez',
  '7 Jordan Lee',
  '10 Sam Carter',
  '12 Riley Nguyen',
  '15 Chris Okafor',
  '21 Dakota Reyes',
  '24 Eli Thompson',
  '33 Noah Patel',
  '42 Jamie Sullivan',
  '50 Owen Fischer',
  "55 Kai O'Connor",
  '63 Luca Romano',
  '71 Peyton Wright',
  '80 Micah Johnson',
  '84 Rowan Hughes',
  '88 Taylor Kim',
  '99 Quinn Baker',
].join('\n');

/** Words for one scene in one set: tablets get the headline on one line. */
function wording(scene, set) {
  const headline = set.kind === 'tablet' ? scene.headline.replace(/\|/g, ' ') : scene.headline;
  return { headline, sub: set.noSub ? '' : scene.sub };
}

/** The window height that makes the photographed screen fit inside the frame. */
function viewHeight(set) {
  const worst = SCENES.reduce((room, scene) => {
    const l = layout({ width: set.width, height: set.height, kind: set.kind, ...wording(scene, set) });
    return Math.min(room, (l.imageRoom - 2 * l.u) / l.imageWidth);
  }, Infinity);
  const max = set.kind === 'tablet' ? 1180 : 844;
  return Math.max(560, Math.min(max, Math.floor(worst * set.viewWidth)));
}

async function capture(browser, set) {
  const view = { width: set.viewWidth, height: viewHeight(set) };
  const ctx = await browser.newContext({ viewport: view, deviceScaleFactor: set.scale, colorScheme: 'light' });
  const page = await ctx.newPage();
  const t = (id) => page.getByTestId(id);
  const shots = {};
  const snap = async (id) => {
    await page.waitForTimeout(500);
    shots[id] = await page.screenshot();
  };
  const count = async (n) => {
    for (let i = 0; i < n; i++) {
      await t('count-button').click();
      await page.waitForTimeout(430); // the app ignores taps closer together than 400 ms
    }
  };
  const teamUrl = (u) => /\/team\/(?!new$)[^/]+$/.test(u.pathname);

  // "Any sport, any minimum": the new-team form.
  await page.goto(base, { waitUntil: 'networkidle' });
  await t('home-new-team').click();
  await t('team-name').fill('Tigers 10U');
  await t('sport-football').click();
  await t('team-min-choice-10').click();
  await t('team-name').scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, -2000); // back to the top, where the sports are
  await snap('rule');
  await t('team-save').click();
  await page.waitForURL(teamUrl);
  const teamId = page.url().split('/team/')[1].split(/[/?#]/)[0];

  // "Scan your roster or paste a list": the review step.
  await t('team-import').first().click();
  await t('import-paste').click();
  await t('import-text').fill(ROSTER);
  await t('import-parse').click();
  await t('review-save').waitFor();
  await snap('roster');
  await t('review-save').click();
  await page.waitForURL(teamUrl);
  await t('player-row-0').waitFor();

  // Two saved lineups that overlap, so the counts differ from player to player.
  const saveLineup = async (name, from, to) => {
    await t('team-tabs-lineups').click();
    await t('team-new-lineup').first().click();
    await t('lineup-name').fill(name);
    for (let i = from; i < to; i++) await t(`lineup-player-${i}`).click();
    await t('lineup-save').click();
    await page.waitForURL(teamUrl);
    await page.waitForTimeout(300);
  };
  await saveLineup('Offense', 0, 11);
  await saveLineup('Defense', 6, 17);

  // Part of a game.
  await t('team-start-game').click();
  await t('game-opponent').fill('Hawks');
  await t('attendance-17').click(); // one player is away today
  await t('game-start').click();
  await page.waitForURL((u) => /\/game\/(?!new$)[^/]+$/.test(u.pathname));
  const gameId = page.url().split('/game/')[1].split(/[/?#]/)[0];
  await t('count-button').waitFor();
  await t('lineup-chip-0').click();
  await count(6);
  await t('lineup-chip-1').click();
  await count(4);
  await t('period-next').click();
  await t('lineup-chip-0').click();
  await count(3);
  await page.waitForTimeout(2600); // let the last "counted" message fade
  await snap('count');
  await t('filter-need').click();
  await snap('needs');
  await t('filter-all').click();

  // Finish the game for the report, with everyone over the minimum.
  await t('lineup-chip-1').click();
  await count(7);
  await t('period-next').click();
  await t('lineup-chip-0').click();
  await count(2);
  await t('game-finish').scrollIntoViewIfNeeded();
  await t('game-finish').click();
  await page.waitForTimeout(300);
  if (await t('confirm-ok').isVisible().catch(() => false)) await t('confirm-ok').click();
  await page.waitForURL(/\/summary/);
  await t('summary-headline').waitFor();
  await page.waitForTimeout(2600);
  await snap('report');

  await page.goto(`${base}/team/${teamId}/share`, { waitUntil: 'networkidle' });
  await t('share-qr').waitFor();
  await snap('share');

  await ctx.close();
  return { shots, gameId };
}

(async () => {
  const browser = await chromium.launch();
  for (const set of SETS) {
    const dir = path.join(outRoot, set.dir);
    fs.mkdirSync(dir, { recursive: true });
    const { shots } = await capture(browser, set);
    const scenes = SCENES.filter((s) => !set.scenes || set.scenes.includes(s.id));
    for (const scene of scenes) {
      const number = String(SCENES.indexOf(scene) + 1).padStart(2, '0');
      const file = path.join(dir, `${set.name ? `${set.name}-` : ''}${number}-${scene.id}.png`);
      await frame(browser, {
        input: shots[scene.id],
        output: file,
        width: set.width,
        height: set.height,
        kind: set.kind,
        ...wording(scene, set),
      });
      console.log('wrote', file);
    }
  }
  await browser.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
