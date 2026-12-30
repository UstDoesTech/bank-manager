const path = require('path');
const { chromium } = require(path.join(__dirname, '../../node_modules/playwright-core'));
// node tools/demo/art.js — the frame round the phone and the captions, drawn in the game's own type (run from the output folder)
const SX = 193, SY = 330, SW = 694, SH = 1500, R = 46;
const CAPS = {
  'a-title': null,
  'b-mood': 'Every customer shows how they feel',
  'c-tap': 'Tap anyone to see who they are',
  'd-id': 'Does the face match the ID photo?',
  'e-docs': 'Ask for documents and a payslip slides in',
  'f-approve': 'Approve, and they leave happy',
  'g-walkout': 'Take too long and the queue walks out',
  'h-struggle': 'A bad month shows in the hall',
  'i-visit': 'Customers come back to tell you how it went',
  'j-room': 'Worried advisers speak up',
};
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true });
  const page = await (await browser.newContext({ viewport: { width: 1080, height: 1920 } })).newPage();
  require('fs').mkdirSync('art', { recursive: true }); await page.goto('file://' + path.join(__dirname, 'art.html')); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(800);
  // the frame: background with a window cut out for the phone screen, and the phone's edge round it
  await page.evaluate(() => document.fonts.load('800 24px Archivo'));
  await page.evaluate(([SX, SY, SW, SH, R]) => {
    const c = document.createElement('canvas'); c.width = 1080; c.height = 1920; c.id = 'cv'; document.body.appendChild(c); const x = c.getContext('2d');
    const g = x.createRadialGradient(540, 760, 100, 540, 900, 1300); g.addColorStop(0, '#1f4a40'); g.addColorStop(1, '#0a1714'); x.fillStyle = g; x.fillRect(0, 0, 1080, 1920);
    for (let i = 0; i < 26000; i++){ x.fillStyle = `rgba(${Math.random() < 0.5 ? '255,240,210' : '0,0,0'},${Math.random() * 0.05})`; x.fillRect(Math.random() * 1080, Math.random() * 1920, 2, 2); }
    const rr = (a, b, w, h, r) => { x.beginPath(); x.moveTo(a + r, b); x.arcTo(a + w, b, a + w, b + h, r); x.arcTo(a + w, b + h, a, b + h, r); x.arcTo(a, b + h, a, b, r); x.arcTo(a, b, a + w, b, r); x.closePath(); };
    x.save(); x.shadowColor = 'rgba(0,0,0,.55)'; x.shadowBlur = 60; x.shadowOffsetY = 24; rr(SX - 18, SY - 18, SW + 36, SH + 36, R + 18); x.fillStyle = '#15110e'; x.fill(); x.restore();
    rr(SX - 18, SY - 18, SW + 36, SH + 36, R + 18); x.lineWidth = 3; x.strokeStyle = '#4a4038'; x.stroke();
    rr(SX - 7, SY - 7, SW + 14, SH + 14, R + 7); x.lineWidth = 2; x.strokeStyle = '#2a231e'; x.stroke();
    x.save(); rr(SX, SY, SW, SH, R); x.clip(); x.clearRect(0, 0, 1080, 1920); x.restore();
    x.fillStyle = 'rgba(217,171,79,.75)'; x.font = '800 24px Archivo'; x.textAlign = 'center'; x.letterSpacing = '6px'; x.fillText('BANK MANAGER', 540, 1890);
  }, [SX, SY, SW, SH, R]);
  require('fs').writeFileSync('art/frame.png', Buffer.from((await page.evaluate(() => document.getElementById('cv').toDataURL('image/png'))).split(',')[1], 'base64'));
  await page.evaluate(() => document.getElementById('cv').remove());
  for (const [k, h] of Object.entries(CAPS)){
    await page.evaluate(([k, h]) => { document.body.innerHTML = h ? `<div class="cap"><div class="k">New in Bank Manager</div><div class="h">${h}</div></div>` : `<div class="cap title"><div class="h">Bank Manager</div><div class="s">What's new in the next release</div></div>`; }, [k, h]);
    await page.screenshot({ path: `art/cap-${k}.png`, omitBackground: true });
  }
  await page.evaluate(() => { document.body.innerHTML = `<div class="end"><div class="h">Bank<br>Manager</div><div class="s">Coming in the next release</div></div>`; });
  await page.screenshot({ path: 'art/end.png', omitBackground: true });
  process.exit(0);
})();
