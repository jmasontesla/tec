// Renders the app icon set from one SVG drawing with headless Chromium.
const { chromium } = require('playwright');
const path = require('path');
const out = process.argv[2];

// The mark: five tally strokes (counting) with a green "done" check badge.
// Drawn in a 700x700 box centred on 0,0.
function mark({ stroke = '#FFFFFF', badge = '#22C55E', ring = '#1B4FD8', check = '#FFFFFF', mono = false, cutout = false }) {
  const bars = [-165, -55, 55, 165]
    .map((x) => `<line x1="${x - 20}" y1="-215" x2="${x - 20}" y2="165" />`)
    .join('');
  // In single-colour versions the strokes are cut away around the badge so the two never merge.
  const cut = mono || cutout
    ? `<mask id="cut" maskUnits="userSpaceOnUse" x="-400" y="-400" width="800" height="800"><rect x="-400" y="-400" width="800" height="800" fill="#fff"/><circle cx="205" cy="215" r="158" fill="#000"/></mask>`
    : '';
  const tally = `${cut}<g stroke="${stroke}" stroke-width="62" stroke-linecap="round" fill="none"${mono || cutout ? ' mask="url(#cut)"' : ''}>${bars}<line x1="-285" y1="105" x2="245" y2="-155" /></g>`;
  const badgeSvg = mono
    ? `<circle cx="205" cy="215" r="118" fill="none" stroke="${stroke}" stroke-width="34" />
       <path d="M150 217 L190 257 L262 177" fill="none" stroke="${stroke}" stroke-width="36" stroke-linecap="round" stroke-linejoin="round" />`
    : `${cutout ? '' : `<circle cx="205" cy="215" r="150" fill="${ring}" />`}
       <circle cx="205" cy="215" r="122" fill="${badge}" />
       <path d="M146 217 L190 261 L266 175" fill="none" stroke="${check}" stroke-width="40" stroke-linecap="round" stroke-linejoin="round" />`;
  return tally + badgeSvg;
}

function svg({ size = 1024, bg, scale = 1, markOpts = {} }) {
  const defs = `<defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2F6BFF"/><stop offset="1" stop-color="#163FB0"/></linearGradient>
    <linearGradient id="d" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1B2436"/><stop offset="1" stop-color="#0B1220"/></linearGradient>
  </defs>`;
  const background = bg ? `<rect width="1024" height="1024" fill="${bg}" />` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">${defs}${background}
    <g transform="translate(512 512) scale(${scale}) translate(-20 -58)">${mark(markOpts)}</g></svg>`;
}

const files = [
  // iOS / default icon: opaque, full bleed (the system rounds the corners).
  { name: 'icon.png', size: 1024, transparent: false, svg: svg({ bg: 'url(#g)', scale: 1.02 }) },
  // iOS dark: artwork on a dark background.
  { name: 'icon-dark.png', size: 1024, transparent: false, svg: svg({ bg: 'url(#d)', scale: 1.02, markOpts: { stroke: '#8FB4FF', ring: '#111A2B', badge: '#22C55E' } }) },
  // iOS tinted: greyscale artwork; the system applies the user's tint.
  { name: 'icon-tinted.png', size: 1024, transparent: false, svg: svg({ bg: '#000000', scale: 1.02, markOpts: { stroke: '#FFFFFF', mono: true } }) },
  // Android adaptive icon foreground: transparent, artwork inside the centre safe zone.
  { name: 'android-icon-foreground.png', size: 1024, transparent: true, svg: svg({ scale: 0.8, markOpts: { ring: '#1B4FD8' } }) },
  // Android themed icon: single colour silhouette.
  { name: 'android-icon-monochrome.png', size: 1024, transparent: true, svg: svg({ scale: 0.8, markOpts: { stroke: '#000000', mono: true } }) },
  // Launch screen mark: white on the brand colour set in app.json.
  { name: 'splash-icon.png', size: 1024, transparent: true, svg: svg({ scale: 1.15, markOpts: { cutout: true, badge: '#22C55E' } }) },
  { name: 'favicon.png', size: 64, transparent: false, svg: svg({ size: 64, bg: 'url(#g)', scale: 1.05 }) },
  // Google Play listing icon (512, opaque).
  { name: 'play-store-icon-512.png', size: 512, transparent: false, svg: svg({ size: 512, bg: 'url(#g)', scale: 0.86 }) },
];

(async () => {
  const browser = await chromium.launch();
  for (const f of files) {
    const page = await browser.newPage({ viewport: { width: f.size, height: f.size }, deviceScaleFactor: 1 });
    await page.setContent(`<html><body style="margin:0;background:transparent">${f.svg}</body></html>`);
    await page.screenshot({ path: path.join(out, f.name), omitBackground: f.transparent, clip: { x: 0, y: 0, width: f.size, height: f.size } });
    await page.close();
    console.log('wrote', f.name);
  }
  await browser.close();
})();
