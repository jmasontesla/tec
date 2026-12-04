/**
 * Turns a plain screenshot of the app into a store picture: brand background,
 * a headline, and the screenshot inside a simple device frame.
 *
 *   node frame-screenshot.js <screenshot.png> <out.png> <width> <height> "<headline>" ["<small line>"] [phone|tablet]
 *
 * Needs Playwright (`npx playwright install chromium` once) and the Inter font
 * (falls back to the system sans-serif).
 */
const { chromium } = require('playwright');
const fs = require('fs');

const [, , input, output, w, h, headline, sub = '', kind = 'phone'] = process.argv;
if (!input || !output || !w || !h || !headline) {
  console.error('usage: node frame-screenshot.js <screenshot.png> <out.png> <width> <height> "<headline>" ["<small line>"] [phone|tablet]');
  process.exit(1);
}
const width = Number(w);
const height = Number(h);
const data = fs.readFileSync(input).toString('base64');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// All sizes are fractions of the picture width so one layout serves every store size.
const u = width / 100;
const tablet = kind === 'tablet';
const headSize = tablet ? 4.6 * u : 7.4 * u;
const subSize = tablet ? 2.3 * u : 3.7 * u;
const topPad = tablet ? 5.5 * u : 9 * u;
const frameWidth = tablet ? 74 * u : 80 * u;
const bezel = tablet ? 1.5 * u : 2.2 * u;
const radius = tablet ? 3.4 * u : 9 * u;

const html = `<html><body style="margin:0">
<div style="width:${width}px;height:${height}px;overflow:hidden;position:relative;background:linear-gradient(160deg,#2F6BFF 0%,#163FB0 100%);font-family:Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#fff;text-align:center">
  <div style="padding:${topPad}px ${6 * u}px 0">
    <div style="font-size:${headSize}px;font-weight:800;letter-spacing:${-0.035 * headSize}px;line-height:1.08">${esc(headline).replace(/\|/g, '<br/>')}</div>
    ${sub ? `<div style="font-size:${subSize}px;font-weight:500;line-height:1.3;margin-top:${2.2 * u}px;opacity:.88">${esc(sub).replace(/\|/g, '<br/>')}</div>` : ''}
  </div>
  <div style="position:absolute;left:${(width - frameWidth) / 2}px;top:${topPad + headSize * 1.08 * (headline.split('|').length) + (sub ? subSize * 1.3 * sub.split('|').length + 2.2 * u : 0) + (tablet ? 4.5 : 7) * u}px;width:${frameWidth}px;box-sizing:border-box;background:#0B1220;border-radius:${radius}px;padding:${bezel}px;box-shadow:0 ${3 * u}px ${8 * u}px rgba(4,12,40,.45)">
    <img src="data:image/png;base64,${data}" style="display:block;width:100%;border-radius:${radius - bezel}px" />
  </div>
</div></body></html>`;

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await page.setContent(html);
  await page.waitForTimeout(400);
  await page.screenshot({ path: output, clip: { x: 0, y: 0, width, height } });
  await browser.close();
  console.log('wrote', output);
})();
