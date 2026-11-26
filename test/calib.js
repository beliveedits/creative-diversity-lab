// Calibrates the frame-similarity weights with synthetic creatives and smoke-tests the sample run.
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto('http://localhost:8000/index.html');

  const out = await page.evaluate(() => {
    const mk = (draw, w = 540, h = 540) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); return c; };
    const base = (x, w, h, o = {}) => {
      x.fillStyle = o.bg || '#16202e'; x.fillRect(0, 0, w, h);
      x.fillStyle = o.accent || '#ff6b3d'; x.fillRect(40, 60, 12, 220);
      x.fillStyle = '#fff'; x.font = '700 54px Arial'; x.fillText(o.l1 || 'Still copying leads', 76, 130); x.fillText(o.l2 || 'by hand every week?', 76, 200);
      x.fillStyle = 'rgba(255,255,255,.12)'; x.fillRect(40, 330, w - 80, 150);
      x.fillStyle = o.accent || '#ff6b3d'; x.fillRect(60, 350, 150, 110);
      x.fillStyle = 'rgba(255,255,255,.35)'; x.fillRect(230, 360, 250, 22); x.fillRect(230, 400, 200, 22); x.fillRect(230, 440, 140, 22);
    };
    const A = mk((x, w, h) => base(x, w, h));
    const identical = mk((x, w, h) => base(x, w, h));
    const textChange = mk((x, w, h) => base(x, w, h, { l1: 'Still copying leads', l2: 'manually each week?' }));
    const overlay = mk((x, w, h) => { base(x, w, h); x.fillStyle = '#fff'; x.beginPath(); x.arc(w - 70, 70, 28, 0, 6.3); x.fill(); x.fillStyle = '#000'; x.font = '700 40px Arial'; x.fillText('NEW', 60, 520); });
    const shifted = mk((x, w, h) => { x.translate(24, 18); base(x, w, h); });
    const hue = mk((x, w, h) => base(x, w, h, { bg: '#1d2a1f', accent: '#6fcf7a' }));
    const lightProof = mk((x, w, h) => { x.fillStyle = '#f7f3ea'; x.fillRect(0, 0, w, h); [['#1b6fd6'], ['#d6481b'], ['#1b8a4a']].forEach((s, i) => { x.fillStyle = s[0]; x.fillRect(40 + i * 165, 150, 150, 260); }); });
    const darkOther = mk((x, w, h) => { x.fillStyle = '#16202e'; x.fillRect(0, 0, w, h); x.fillStyle = '#ff6b3d'; x.beginPath(); x.arc(w / 2, h / 2, 170, 0, 6.3); x.fill(); x.fillStyle = 'rgba(255,255,255,.3)'; x.fillRect(40, 440, 460, 30); });
    const darkUi = mk((x, w, h) => { x.fillStyle = '#16202e'; x.fillRect(0, 0, w, h); for (let i = 0; i < 6; i++) { x.fillStyle = 'rgba(255,255,255,' + (0.08 + i * 0.04) + ')'; x.fillRect(40, 40 + i * 78, 460, 56); } x.fillStyle = '#ff6b3d'; x.fillRect(420, 460, 80, 50); });
    const offer = mk((x, w, h) => { x.fillStyle = '#ffd400'; x.fillRect(0, 0, w, h); x.fillStyle = '#111'; x.beginPath(); x.moveTo(0, h); x.lineTo(w, h * 0.45); x.lineTo(w, h); x.closePath(); x.fill(); });
    const d = c => CDL.describeCanvas(c);
    const pairs = {
      'identical': [A, identical], 'text change': [A, textChange], 'text+logo overlay': [A, overlay], 'shifted 24/18 px': [A, shifted],
      'hue shifted': [A, hue], 'diff layout, same palette (circle)': [A, darkOther], 'diff layout, same palette (list UI)': [A, darkUi],
      'light proof vs dark': [A, lightProof], 'offer vs dark': [A, offer], 'proof vs offer': [lightProof, offer]
    };
    const r = {};
    for (const k in pairs) { const [p, q] = pairs[k]; r[k] = +CDL.frameSim(d(p), d(q)).toFixed(3); }
    return r;
  });
  console.log(JSON.stringify(out, null, 1));
  console.log('errors:', errors.length ? errors : 'none');
  await browser.close();
})();
