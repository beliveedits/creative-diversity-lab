// End-to-end check: sample set, tags, Ads Manager CSV and the sensitivity slider.
// Serve the repo first:  python3 -m http.server 8000
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const URL = process.env.CDL_URL || 'http://localhost:8000/index.html';
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(URL);
  await page.click('#sample');
  await page.waitForSelector('#results:not([hidden])', { timeout: 30000 });
  const s = await page.evaluate(() => ({ n: CDL.state.ok.length, groups: CDL.state.groups.length, score: CDL.state.result.score }));
  console.log('sample set', s);
  if (s.n !== 8 || s.groups !== 6) errors.push('expected 8 creatives in 6 groups');
  await page.selectOption('#tagtable tbody tr:nth-child(1) select', 'Problem / pain');
  const csvPath = path.join(os.tmpdir(), 'cdl-ads.csv');
  fs.writeFileSync(csvPath, 'Ad name,Amount spent (USD)\nsample-01-problem-hand-copy,420.50\nsample-04-proof-numbers,60.25\n');
  await page.setInputFiles('#csvFile', csvPath);
  await page.waitForSelector('#csvOut .kpis');
  console.log('spend check', (await page.innerText('#csvOut .kpis')).replace(/\n/g, ' | '));
  await page.evaluate(() => { const r = document.getElementById('sens'); r.value = 90; r.dispatchEvent(new Event('input')); });
  await page.waitForTimeout(200);
  console.log('groups at 0.90:', await page.evaluate(() => CDL.state.groups.length));
  console.log('errors:', errors.length ? errors : 'none');
  await browser.close();
  process.exit(errors.length ? 1 : 0);
})();
