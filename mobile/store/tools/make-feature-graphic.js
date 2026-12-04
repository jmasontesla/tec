// Renders the Google Play "feature graphic" (1024 x 500) with headless Chromium.
const { chromium } = require('playwright');
const out = process.argv[2];
const mark = `
  <mask id="cut" maskUnits="userSpaceOnUse" x="-400" y="-400" width="800" height="800"><rect x="-400" y="-400" width="800" height="800" fill="#fff"/><circle cx="205" cy="215" r="158" fill="#000"/></mask>
  <g stroke="#FFFFFF" stroke-width="62" stroke-linecap="round" fill="none" mask="url(#cut)">
    ${[-165, -55, 55, 165].map((x) => `<line x1="${x - 20}" y1="-215" x2="${x - 20}" y2="165" />`).join('')}
    <line x1="-285" y1="105" x2="245" y2="-155" />
  </g>
  <circle cx="205" cy="215" r="122" fill="#22C55E" />
  <path d="M146 217 L190 261 L266 175" fill="none" stroke="#FFFFFF" stroke-width="40" stroke-linecap="round" stroke-linejoin="round" />`;
const html = `<html><body style="margin:0">
<div style="width:1024px;height:500px;background:linear-gradient(135deg,#2F6BFF 0%,#163FB0 100%);display:flex;align-items:center;font-family:Inter,sans-serif;color:#fff;overflow:hidden;position:relative">
  <svg width="330" height="330" viewBox="-400 -400 800 800" style="margin-left:56px;flex:none"><g transform="translate(-20 -58)">${mark}</g></svg>
  <div style="margin-left:36px">
    <div style="font-size:92px;font-weight:800;letter-spacing:-3px;line-height:1">MinPlay</div>
    <div style="font-size:33px;font-weight:600;margin-top:18px;line-height:1.25;opacity:.96">Count every play.<br/>Every kid gets in the game.</div>
    <div style="font-size:21px;font-weight:500;margin-top:20px;opacity:.8">Minimum play tracker for youth sports</div>
  </div>
</div></body></html>`;
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1024, height: 500 }, deviceScaleFactor: 1 });
  await page.setContent(html);
  await page.waitForTimeout(300);
  await page.screenshot({ path: out, clip: { x: 0, y: 0, width: 1024, height: 500 } });
  await browser.close();
})();
