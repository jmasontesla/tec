/**
 * Turns a plain screenshot of the app into a store picture: brand background,
 * a headline, and the screenshot inside a simple device frame.
 *
 *   node frame-screenshot.js <screenshot.png> <out.png> <width> <height> "<headline>" ["<small line>"] [phone|tablet]
 *
 * Use "|" in the headline or the small line for a line break.
 * Needs Playwright (`npm install --no-save playwright`, then `npx playwright install chromium`, once)
 * and the Inter font (falls back to the system sans-serif). make-screenshots.js uses this file too.
 */
const fs = require('fs');

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const lines = (s) => (s ? s.split('|').length : 0);

/**
 * Where everything goes. All sizes are fractions of the picture width so one
 * layout serves every store size.
 */
function layout({ width, height, headline, sub = '', kind = 'phone' }) {
  const u = width / 100;
  const tablet = kind === 'tablet';
  const headSize = (tablet ? 4.6 : 7.4) * u;
  const subSize = (tablet ? 2.3 : 3.7) * u;
  const topPad = (tablet ? 5.5 : 9) * u;
  const frameWidth = (tablet ? 74 : 80) * u;
  const bezel = (tablet ? 1.5 : 2.2) * u;
  const radius = (tablet ? 3.4 : 9) * u;
  const subGap = 2.2 * u;
  const frameTop =
    topPad + headSize * 1.08 * lines(headline) + (sub ? subSize * 1.3 * lines(sub) + subGap : 0) + (tablet ? 4.5 : 7) * u;
  return {
    u,
    headSize,
    subSize,
    topPad,
    frameWidth,
    bezel,
    radius,
    subGap,
    frameTop,
    /** Width the screenshot is drawn at inside the frame. */
    imageWidth: frameWidth - 2 * bezel,
    /** Height available for the screenshot before it runs off the bottom of the picture. */
    imageRoom: height - frameTop - bezel,
  };
}

function html({ width, height, headline, sub = '', kind = 'phone', imageBase64 }) {
  const l = layout({ width, height, headline, sub, kind });
  const br = (s) => esc(s).replace(/\|/g, '<br/>');
  return `<html><body style="margin:0">
<div style="width:${width}px;height:${height}px;overflow:hidden;position:relative;background:linear-gradient(160deg,#2F6BFF 0%,#163FB0 100%);font-family:Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#fff;text-align:center">
  <div style="padding:${l.topPad}px ${6 * l.u}px 0">
    <div style="font-size:${l.headSize}px;font-weight:800;letter-spacing:${-0.035 * l.headSize}px;line-height:1.08">${br(headline)}</div>
    ${sub ? `<div style="font-size:${l.subSize}px;font-weight:500;line-height:1.3;margin-top:${l.subGap}px;opacity:.88">${br(sub)}</div>` : ''}
  </div>
  <div style="position:absolute;left:${(width - l.frameWidth) / 2}px;top:${l.frameTop}px;width:${l.frameWidth}px;box-sizing:border-box;background:#0B1220;border-radius:${l.radius}px;padding:${l.bezel}px;box-shadow:0 ${3 * l.u}px ${8 * l.u}px rgba(4,12,40,.45)">
    <img src="data:image/png;base64,${imageBase64}" style="display:block;width:100%;border-radius:${l.radius - l.bezel}px" />
  </div>
</div></body></html>`;
}

/** Draw one framed picture. `browser` is a Playwright browser; `input` a PNG path or Buffer. */
async function frame(browser, { input, output, width, height, headline, sub = '', kind = 'phone' }) {
  const data = Buffer.isBuffer(input) ? input : fs.readFileSync(input);
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await page.setContent(html({ width, height, headline, sub, kind, imageBase64: data.toString('base64') }));
  await page.waitForTimeout(300);
  // omitBackground stays false: store pictures must not have transparency.
  await page.screenshot({ path: output, clip: { x: 0, y: 0, width, height } });
  await page.close();
}

module.exports = { frame, layout };

if (require.main === module) {
  const [, , input, output, w, h, headline, sub = '', kind = 'phone'] = process.argv;
  if (!input || !output || !w || !h || !headline) {
    console.error(
      'usage: node frame-screenshot.js <screenshot.png> <out.png> <width> <height> "<headline>" ["<small line>"] [phone|tablet]',
    );
    process.exit(1);
  }
  (async () => {
    const { chromium } = require('playwright');
    const browser = await chromium.launch();
    await frame(browser, { input, output, width: Number(w), height: Number(h), headline, sub, kind });
    await browser.close();
    console.log('wrote', output);
  })();
}
