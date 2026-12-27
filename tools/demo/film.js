// node tools/demo/film.js preview|final — plays Bank Manager on a phone screen and films it, one video file per captioned
// scene (run from the output folder; tools/demo/make.sh does the whole job). The page runs on a stepped clock (vclock.js), so
// the film is smooth however slowly this machine draws, and the game is the same every time.
const path = require('path'), fs = require('fs'), { spawn } = require('child_process');
const { chromium } = require(path.join(__dirname, '../../node_modules/playwright-core'));
const url = 'file://' + path.resolve(__dirname, '../../Bank Manager.html');
const MODE = process.argv[2] || 'preview', FINAL = MODE === 'final', FPS = 30;
const OUT = path.resolve(FINAL ? 'scenes' : 'preview'); fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  // the game takes its seed from the clock when it starts: this offset makes it the game the film was planned on
  await ctx.addInitScript(() => { window.__D0 = Date.UTC(2026, 11, 27, 9, 0, 0) - 2400; });
  await ctx.addInitScript({ path: path.join(__dirname, 'vclock.js') }); await ctx.addInitScript(() => { try { localStorage.clear(); } catch (e) {} });
  // a finger mark where the screen is tapped, and a pulse to point at part of the screen
  await ctx.addInitScript(() => { addEventListener('DOMContentLoaded', () => {
    const st = document.createElement('style');
    st.textContent = `.__tap{position:fixed;z-index:99999;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;background:rgba(255,255,255,.55);border:3px solid rgba(255,255,255,.95);box-shadow:0 0 0 2px rgba(0,0,0,.25),0 4px 14px rgba(0,0,0,.35);pointer-events:none;animation:__tap .75s ease-out both}
      @keyframes __tap{0%{transform:scale(.55);opacity:0}18%{transform:scale(1);opacity:1}55%{transform:scale(.9);opacity:1}100%{transform:scale(1.5);opacity:0}}
      .__pulse{outline:3px solid #d9ab4f;outline-offset:3px;border-radius:10px;animation:__pulse 1s ease-in-out 4 both}
      @keyframes __pulse{0%,100%{outline-color:rgba(217,171,79,.25)}50%{outline-color:rgba(217,171,79,1)}}`;
    document.head.appendChild(st);
    window.__tapfx = (x, y) => { const d = document.createElement('div'); d.className = '__tap'; d.style.left = x + 'px'; d.style.top = y + 'px'; document.body.appendChild(d); setTimeout(() => d.remove(), 800); };
  }); });
  const page = await ctx.newPage(); const cdp = await ctx.newCDPSession(page);
  const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url, { waitUntil: 'domcontentloaded' });

  let ff = null, scene = null, frames = 0, total = 0;
  const grab = async () => (await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 92, clip: { x: 0, y: 0, width: 390, height: 844, scale: 2 } })).data;
  async function frame(){
    await page.evaluate(dt => __step(dt), 1000 / FPS);
    if (!scene) return;
    frames++; total++;
    if (FINAL){ const b = Buffer.from(await grab(), 'base64'); if (!ff.stdin.write(b)) await new Promise(r => ff.stdin.once('drain', r)); }
    else if (scene.stills.includes(frames)) fs.writeFileSync(`${OUT}/${scene.name}-${String(frames).padStart(4, '0')}.jpg`, Buffer.from(await grab(), 'base64'));
  }
  const wait = async s => { const n = Math.round(s * FPS); for (let i = 0; i < n; i++) await frame(); };
  function rec(name, stills = []){
    scene = { name, stills: stills.map(s => Math.max(1, Math.round(s * FPS))) }; frames = 0;
    if (FINAL){ ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-crf', '16', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-r', String(FPS), `${OUT}/${name}.tmp.mp4`], { stdio: ['pipe', 'inherit', 'inherit'] }); }
  }
  async function cut(){
    if (!scene) return; const name = scene.name, n = frames; scene = null;
    if (FINAL){ ff.stdin.end(); const code = await new Promise(r => ff.on('close', r)); if (code !== 0) throw new Error('ffmpeg failed on ' + name); fs.renameSync(`${OUT}/${name}.tmp.mp4`, `${OUT}/${name}.mp4`); ff = null; }
    else fs.writeFileSync(`${OUT}/${name}-end.jpg`, Buffer.from(await grab(), 'base64'));
    console.log('scene', name, (n / FPS).toFixed(2) + 's', 'elapsed', Math.round((Date.now() - T0) / 1000) + 's');
  }
  // tap: the finger mark comes down, then the click lands a moment later
  async function tapXY(x, y, after = 0){ await page.evaluate(([x, y]) => __tapfx(x, y), [x, y]); await wait(0.2); await page.mouse.click(x, y); await wait(after); }
  async function tap(sel, after = 0, fx = 0.5, fy = 0.5){ const b = await page.locator(sel).first().boundingBox(); if (!b) throw new Error('no ' + sel); await tapXY(b.x + b.width * fx, b.y + b.height * fy, after); }
  async function tapOpt(k, after = 0){ const i = await page.evaluate(k => { const c = counterQueue()[0]; return c.opts.findIndex(o => o.k === k); }, k); await tap(`#tray .act[data-i="${i}"]`, after); }
  async function scrollDocs(to, secs){ const from = await page.evaluate(() => $('#docs').scrollTop); const n = Math.round(secs * FPS); for (let i = 1; i <= n; i++){ const k = i / n, e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2; await page.evaluate(v => { $('#docs').scrollTop = v; }, from + (to - from) * e); await frame(); } }
  const personXY = sel => page.evaluate(sel => {
    const d = Scene.debug, P = [...d.people.values()], f = P.find(q => q.userData.front);
    if (sel === 'front') return d.screen(f, 0.86);
    const fx = d.screen(f, 0.6)[0], r = document.querySelector('#c').getBoundingClientRect();
    const fw = (d.screen(f, 0)[1] - d.screen(f, 1)[1]) * 0.17;
    const side = [...P, ...d.extras].filter(q => q !== f).map(q => [q, d.screen(q, 0.8)]).filter(([, s]) => s[0] > r.left + 14 && s[0] < r.right - 14 && s[1] > r.top + 30 && Math.abs(s[0] - fx) > fw).sort((a, b) => a[0].position.z - b[0].position.z)[0];
    return side[1];
  }, sel);
  const T0 = Date.now();

  // ---------------- the film ----------------
  await wait(1);                                                  // let the page settle (not filmed)
  rec('a-title', [1, 2.5]); await wait(2.2); await tap('#ovNew', 1.2); await cut();
  rec('b-mood', [2, 4.5]); await wait(5); await cut();
  rec('c-tap', [1.2, 3.5]);
  { const [x, y] = await personXY('front'); await tapXY(x, y, 2.3); }
  { const [x, y] = await personXY('side'); await tapXY(x, y, 2.4); }
  await cut();
  rec('d-id', [2, 4]); await page.evaluate(() => { const s = document.querySelector('.idstrip'); s.classList.add('__pulse'); }); await wait(4.4); await cut();
  await page.evaluate(() => document.querySelector('.idstrip').classList.remove('__pulse'));
  rec('e-docs', [0.8, 1.6, 3]); await tapOpt('docs', 3.6); await cut();
  // not filmed: the next customer, a mortgage, gets a smaller loan
  await tap('#nextBtn', 2.5); await tapOpt('less', 1.2); await tap('#nextBtn', 0.2);
  rec('f-approve', [1, 2.6, 3.6]); await wait(2.4); await tapOpt('low', 2.2); await cut();
  rec('g-walkout', [0.8, 2]); await wait(3.2); await cut();
  // not filmed: the week's inbox is answered and week 2 opens on a bad month, with rain (the bad month is staged for the demo)
  await tap('#nextBtn', 0.5);
  await page.evaluate(() => {
    for (const c of inboxActions().filter(x => !x.done)){ const o = c.opts.find(o => o.s === 'go') || c.opts[0]; dispatch({ type:'resolve', id:c.id, k:o.k }); }
    S.trust = 22; S.comp = 34; if (!S.board) S.board = { conf: 36, hist: [], low: 0, q: { perf: 0, shock: 0, div: 0, warn: 0 }, divM: [], seen: {} }; S.board.conf = 36;
    const sf = sceneFacts; window.sceneFacts = () => Object.assign(sf(), { weather: 'rain' });
    endWeek();
  });
  await wait(6);
  rec('h-struggle', [1, 3, 5, 6.5]); await wait(7); await cut();
  await page.evaluate(() => { const who = (S.queue.find(c => c.kind === 'personal' && c.done) || {}).who; Scene.visit([{ t: 'Paid off early', tone: 'good', who }]); });
  rec('i-visit', [2, 3.5, 5, 6.5]); await wait(7.5); await cut();
  await page.evaluate(() => teamScreen()); await wait(0.6);
  rec('j-room', [1, 3]); await wait(1.2); await page.evaluate(() => { const i = document.querySelector('.roomimg'); if (i) i.scrollIntoView({ block: 'center' }); }); fs.writeFileSync('roomimg.json', JSON.stringify(await page.evaluate(() => { const r = document.querySelector('.roomimg').getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; }))); await wait(3.6); await cut();
  if (FINAL) fs.writeFileSync(`${OUT}/last.jpg`, Buffer.from(await grab(), 'base64'));
  console.log('errors', errors.slice(0, 8)); console.log('frames', total); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
