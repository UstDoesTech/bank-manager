/* ================= SCENE ================= */
const $ = s => document.querySelector(s);
// less motion: the device's setting, or the game's own (Display in ui.js sets this and tells the scene)
let reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

const Scene = (() => {
  const stub = { brand(){}, boardroom(){ return null; }, sync(){}, setCard(){}, react(){}, monthTurn(){}, boards(){}, setView(){}, setPaused(){}, isPaused: false, snapshot(){ return null; }, visit(){}, portrait(){ return null; }, trainer(){ return null; } };
  if (!window.THREE) return stub;
  const T = THREE, canvas = $('#c'), stage = $('#stage');
  let renderer;
  try { renderer = new T.WebGLRenderer({ canvas, antialias:true }); } catch (e) { return stub; }
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.outputEncoding = T.sRGBEncoding;
  renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.2;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap;
  const scene = new T.Scene();
  scene.background = new T.Color(0x0c211d); scene.fog = new T.Fog(0x0c211d, 15, 32);
  const cam = new T.PerspectiveCamera(45, 1, 0.1, 80);
  const target = new T.Vector3(0, 1.0, -1.5);

  const lin = h => new T.Color(h).convertSRGBToLinear();
  let modelOn = false;      // true once the Blender hall has replaced the drawn one
  const M = (color, o = {}) => { if (o.emissive != null) o.emissive = lin(o.emissive); return new T.MeshStandardMaterial(Object.assign({ roughness:0.8, metalness:0 }, o, { color: lin(color) })); };
  const brass = M(0xc99a3e, { roughness:0.35, metalness:0.55, emissive:0x2a1c05 });
  const steel = M(0x8c9e98, { roughness:0.4, metalness:0.5 });
  const walnut = M(0x3b2a1f, { roughness:0.6 });
  // Everything these helpers make is the drawn hall: it stands in until the Blender models (web/models.js) are parsed, then hides.
  const mesh = (g, m, x = 0, y = 0, z = 0, cast = true) => { const o = new T.Mesh(g, m); o.position.set(x, y, z); o.castShadow = cast; o.receiveShadow = true; o.userData.legacy = true; scene.add(o); return o; };

  // floor
  const fc = document.createElement('canvas'); fc.width = fc.height = 256; const fx = fc.getContext('2d');
  for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++){ fx.fillStyle = (i + j) % 2 ? '#1a3b34' : '#24493f'; fx.fillRect(i * 32, j * 32, 32, 32); }
  fx.strokeStyle = 'rgba(217,171,79,.18)'; fx.lineWidth = 1; for (let i = 0; i <= 8; i++){ fx.beginPath(); fx.moveTo(i * 32, 0); fx.lineTo(i * 32, 256); fx.moveTo(0, i * 32); fx.lineTo(256, i * 32); fx.stroke(); }
  const ft = new T.CanvasTexture(fc); ft.wrapS = ft.wrapT = T.RepeatWrapping; ft.repeat.set(4, 4); ft.encoding = T.sRGBEncoding;
  const floor = mesh(new T.PlaneGeometry(32, 32), M(0xffffff, { map:ft, roughness:0.55 }), 0, 0, 0, false); floor.rotation.x = -Math.PI / 2;
  const rug = mesh(new T.PlaneGeometry(2.4, 9), M(0x5a2430, { roughness:0.95 }), 0, 0.01, 3.2, false); rug.rotation.x = -Math.PI / 2;
  const rugEdge = mesh(new T.PlaneGeometry(2.7, 9.2), brass, 0, 0.005, 3.2, false); rugEdge.rotation.x = -Math.PI / 2;

  // back wall
  const wallMat = M(0x15372f), wallMats = [wallMat];
  // materials the colour scheme repaints, by their names in the Blender hall; each remembers its own colour for the heritage scheme
  const PAINT = { Dado: [], Stone: [], Brass: [], Brass_d: [], Frame: [], Rope: [], Velvet_d: [], RoomWall: [] };
  const PAINT_BY = { Dado: 'dado', Stone: 'stone', Brass: 'metal', Brass_d: 'metal', Frame: 'metal', Rope: 'rope', Velvet_d: 'rope', RoomWall: 'room' };
  brass.userData.c0 = brass.color.clone(); PAINT.Brass.push(brass);
  function paintWalls(){ const L = look(); for (const wm of wallMats) wm.color.copy(lin(typeof owned === 'function' && S && owned('refurb') ? L.wallUp : L.wall)); }
  // the marble floor: its own green for the heritage scheme, otherwise the same marble in grey, tinted to suit the scheme
  let floorMat = null, floorGrey = null;
  function paintFloor(L){
    if (!floorMat || !floorMat.userData.map0) return;
    const m0 = floorMat.userData.map0;
    if (L.floor == null){ if (floorMat.map !== m0){ floorMat.map = m0; floorMat.color.setRGB(1, 1, 1); floorMat.needsUpdate = true; } return; }
    if (!floorGrey){ try {
      const img = m0.image, w = img.width, h = img.height, cv = document.createElement('canvas'); cv.width = w; cv.height = h; const x = cv.getContext('2d'); x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, w, h), p = d.data; let sum = 0; for (let i = 0; i < p.length; i += 4) sum += 0.3 * p[i] + 0.59 * p[i + 1] + 0.11 * p[i + 2];
      const k = 150 / Math.max(1, sum / (p.length / 4));          // brighter, so the tint decides the colour
      for (let i = 0; i < p.length; i += 4){ const v = Math.min(255, (0.3 * p[i] + 0.59 * p[i + 1] + 0.11 * p[i + 2]) * k); p[i] = p[i + 1] = p[i + 2] = v; }
      x.putImageData(d, 0, 0); floorGrey = new T.CanvasTexture(cv);
      for (const key of ['wrapS', 'wrapT', 'flipY', 'encoding', 'anisotropy', 'magFilter', 'minFilter']) floorGrey[key] = m0[key];
      floorGrey.repeat.copy(m0.repeat); floorGrey.offset.copy(m0.offset); floorGrey.needsUpdate = true;
    } catch (e) { return; } }
    floorMat.map = floorGrey; floorMat.color.copy(lin(L.floor)); floorMat.needsUpdate = true;
  }
  function paintHall(){
    const L = look(); paintWalls(); paintFloor(L);
    for (const [n, ms] of Object.entries(PAINT)) for (const m of ms){ const v = L[PAINT_BY[n]]; if (v == null) m.color.copy(m.userData.c0); else m.color.copy(lin(v)); }
  }
  mesh(new T.BoxGeometry(32, 10, 0.4), wallMat, 0, 5, -6.2, false);
  mesh(new T.BoxGeometry(32, 1.3, 0.12), M(0x0e2823), 0, 0.65, -5.95, false);
  mesh(new T.BoxGeometry(32, 0.08, 0.16), brass, 0, 1.32, -5.93, false);
  mesh(new T.BoxGeometry(32, 0.12, 0.2), brass, 0, 6.6, -5.93, false);

  // vault
  const vault = new T.Group(); vault.position.set(0, 2.55, -5.85); vault.userData.legacy = true; scene.add(vault);
  const ring = new T.Mesh(new T.TorusGeometry(2.0, 0.22, 12, 48), brass); vault.add(ring);
  let doorPivot = new T.Group(); doorPivot.position.x = -1.85; vault.add(doorPivot);
  const door = new T.Mesh(new T.CylinderGeometry(1.84, 1.84, 0.34, 48), steel); door.rotation.x = Math.PI / 2; door.position.set(1.85, 0, 0.12); door.castShadow = true; doorPivot.add(door);
  let wheel = new T.Group(); wheel.position.set(1.85, 0, 0.36); doorPivot.add(wheel);
  wheel.add(new T.Mesh(new T.TorusGeometry(0.62, 0.07, 8, 28), brass));
  for (let i = 0; i < 3; i++){ const s = new T.Mesh(new T.BoxGeometry(1.24, 0.08, 0.08), brass); s.rotation.z = i * Math.PI / 3; wheel.add(s); }
  wheel.add(new T.Mesh(new T.CylinderGeometry(0.16, 0.16, 0.14, 16), brass).rotateX(Math.PI / 2));
  for (let i = 0; i < 12; i++){ const a = i / 12 * Math.PI * 2; const b = new T.Mesh(new T.CylinderGeometry(0.07, 0.07, 0.1, 10), brass); b.rotation.x = Math.PI / 2; b.position.set(1.85 + Math.cos(a) * 1.5, Math.sin(a) * 1.5, 0.3); doorPivot.add(b); }

  // boards (canvas textures)
  function board(w, h, x, y){
    const c = document.createElement('canvas'); c.width = 512; c.height = Math.round(512 * h / w);
    const t = new T.CanvasTexture(c); t.encoding = T.sRGBEncoding; t.anisotropy = 4;
    const m = mesh(new T.PlaneGeometry(w, h), M(0xffffff, { map:t, roughness:0.7, emissive:0xffffff, emissiveMap:t, emissiveIntensity:0.35 }), x, y, -5.98, false);
    mesh(new T.BoxGeometry(w + 0.16, h + 0.16, 0.06), brass, x, y, -6.02, false);
    return { c, t, ctx: c.getContext('2d') };
  }
  const bCal = board(2.8, 1.6, -4.7, 3.15), bRate = board(2.8, 1.6, 4.7, 3.15), bSign = board(7.2, 0.9, 0, 5.75);
  function drawBoard(b, top, mid, foot){
    const { ctx, c } = b; ctx.fillStyle = '#0d1f1b'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = '#d9ab4f'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = '800 46px Archivo, Arial Narrow, sans-serif'; ctx.fillText(top, c.width / 2, c.height * 0.2);
    ctx.fillStyle = '#e8efe9'; ctx.font = '600 118px "IBM Plex Mono", monospace'; ctx.fillText(mid, c.width / 2, c.height * 0.55);
    ctx.fillStyle = '#94aea5'; ctx.font = '500 36px "IBM Plex Mono", monospace'; ctx.fillText(foot, c.width / 2, c.height * 0.87);
    b.t.needsUpdate = true;
  }
  // the bank's brand as the player chose it (Brand in web/brand.js): its name over the door and its colours through the hall
  let brandNow = { name: 'Counting House', scheme: 'heritage' };
  const look = () => (typeof Brand !== 'undefined' ? Brand.look(brandNow.scheme) : { wall: 0x15372f, wallUp: 0x1f5246, sign: '#0d1f1b', ink: '#d9ab4f', sub: '#9fc7b6', top: 0x22324f, legs: 0x1b2433, tie: 0xc99a3e });
  function drawSign(){
    const { ctx, c } = bSign, L = look(); ctx.fillStyle = L.sign; ctx.fillRect(0, 0, c.width, c.height); ctx.fillStyle = L.ink; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const f = S ? sceneFacts() : null, net = f && f.network ? `${f.branches} BRANCH${f.branches === 1 ? '' : 'ES'} · ${f.hubs} HUB${f.hubs === 1 ? '' : 'S'}` : '';
    // letter-spaced capitals, shrunk to fit a long name
    const words = brandNow.name.toLocaleUpperCase('en-GB').split(' '), spaced = words.map(w => [...w].join(' ')).join('   ');
    let px = 38; ctx.font = `800 ${px}px Archivo, Arial Narrow, sans-serif`; let text = spaced;
    if (ctx.measureText(text).width > c.width * 0.92){ text = words.map(w => [...w].join('\u2009')).join('  '); }
    while (px > 18 && ctx.measureText(text).width > c.width * 0.92){ px -= 2; ctx.font = `800 ${px}px Archivo, Arial Narrow, sans-serif`; }
    ctx.fillText(text, c.width / 2, c.height / 2 + (net ? -10 : 2));
    if (net){ ctx.fillStyle = L.sub; ctx.font = '600 20px Archivo, Arial Narrow, sans-serif'; ctx.fillText(net, c.width / 2, c.height / 2 + 28); } bSign.t.needsUpdate = true; }

  // counter
  mesh(new T.BoxGeometry(11, 1.05, 0.9), walnut, 0, 0.525, -1.75);
  mesh(new T.BoxGeometry(11.3, 0.07, 1.08), M(0x5a3d2a, { roughness:0.45 }), 0, 1.085, -1.75);
  mesh(new T.BoxGeometry(11.3, 0.035, 0.04), brass, 0, 1.12, -1.21); mesh(new T.BoxGeometry(11.3, 0.035, 0.04), brass, 0, 1.12, -2.29);
  for (let x = -4.5; x <= 4.5; x += 1.5) mesh(new T.BoxGeometry(1.2, 0.7, 0.04), M(0x2d2018), x, 0.52, -1.29, false);
  const glass = new T.MeshStandardMaterial({ color:lin(0xa9dccd), transparent:true, opacity:0.13, roughness:0.1, metalness:0.1 });
  for (const x of [-5.4, -1.8, 1.8, 5.4]) mesh(new T.CylinderGeometry(0.045, 0.045, 1.5, 8), brass, x, 1.85, -1.75);
  for (const x of [-3.6, 3.6]) mesh(new T.BoxGeometry(3.5, 1.3, 0.03), glass, x, 1.8, -1.75, false);
  mesh(new T.BoxGeometry(3.5, 0.75, 0.03), glass, 0, 2.2, -1.75, false);
  mesh(new T.BoxGeometry(11, 0.06, 0.12), brass, 0, 2.6, -1.75);
  // monitor + beacon
  mesh(new T.BoxGeometry(0.62, 0.42, 0.05), M(0x111a18), 1.1, 1.42, -1.95);
  const screenMat = M(0x1d3a33, { emissive:0x1f4a40, emissiveIntensity:0.6 });
  mesh(new T.PlaneGeometry(0.54, 0.34), screenMat, 1.1, 1.42, -1.92, false);
  const beaconMat = M(0x5a1a14, { emissive:0xff3a2a, emissiveIntensity:0 });
  mesh(new T.SphereGeometry(0.14, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), beaconMat, -1.1, 1.13, -1.95);
  const alarm = new T.PointLight(0xff3a2a, 0, 7); alarm.position.set(-1.1, 1.6, -1.4); scene.add(alarm);

  // columns
  for (const x of [-8.6, 8.6]) for (const z of [-4.6, 1.2]){ mesh(new T.CylinderGeometry(0.42, 0.42, 7, 20), M(0x234a41), x, 3.5, z); mesh(new T.CylinderGeometry(0.52, 0.52, 0.25, 20), brass, x, 0.12, z); mesh(new T.CylinderGeometry(0.52, 0.52, 0.25, 20), brass, x, 6.9, z); }

  // lamps
  for (const x of [-7.4, 7.4]){
    mesh(new T.BoxGeometry(0.5, 0.12, 0.2), brass, x * 0.62, 4.45, -5.9, false);
    mesh(new T.SphereGeometry(0.16, 12, 8), M(0xfff1d0, { emissive:0xffd890, emissiveIntensity:1.6 }), x * 0.62, 4.62, -5.8, false);
  }

  // tables
  mesh(new T.BoxGeometry(3.2, 0.9, 2.2), walnut, 5.95, 0.45, -2.75);
  mesh(new T.BoxGeometry(3.3, 0.06, 2.3), brass, 5.95, 0.92, -2.75);
  mesh(new T.BoxGeometry(3.8, 0.85, 3.6), walnut, -6.1, 0.425, -2.1);
  mesh(new T.BoxGeometry(3.7, 0.05, 3.5), M(0x2f6b4a, { roughness:1 }), -6.1, 0.875, -2.1, false);

  // lights
  const hemi = new T.HemisphereLight(0xd8f0e6, 0x0a1714, 0.85); scene.add(hemi);
  // Light bounced round the room: a small stand-in hall (green walls, warm lamps and ceiling, daylight from the front windows)
  // pre-filtered into an environment map, so brass, marble, skin and eyes pick up soft reflections. The hemisphere light then
  // does less of the work.
  let ENV = 1;
  try {
    const pm = new T.PMREMGenerator(renderer), es = new T.Scene(), glow = (hex, k) => new T.MeshBasicMaterial({ color: new T.Color(hex).multiplyScalar(k), toneMapped:false });
    const room = new T.Mesh(new T.BoxGeometry(30, 12, 22), [glow(0x163a31, 1), glow(0x163a31, 1), glow(0x3a3226, 1.2), glow(0x1f4a40, 0.9), glow(0x18392f, 1), glow(0x163a31, 1)].map(m => (m.side = T.BackSide, m)));
    room.position.y = 5; es.add(room);
    for (const [hex, k, w, h, x, y, z, rx, ry] of [[0xffe3b5, 2.2, 14, 6, 0, 10.9, -1, Math.PI / 2, 0], [0xdcecff, 1.8, 16, 3.5, 0, 3, 10.9, 0, Math.PI], [0xffd58a, 6, 1, 1, -4.6, 4.6, -10.9, 0, 0], [0xffd58a, 6, 1, 1, 4.6, 4.6, -10.9, 0, 0], [0xc99a3e, 1.2, 12, 4, 0, 2.6, -10.8, 0, 0]]){
      const q = new T.Mesh(new T.PlaneGeometry(w, h), glow(hex, k)); q.position.set(x, y, z); q.rotation.set(rx, ry, 0); es.add(q);
    }
    scene.environment = pm.fromScene(es, 0.04).texture; pm.dispose(); ENV = 0.5; hemi.intensity *= ENV;
  } catch (e) { scene.environment = null; }
  const sun = new T.DirectionalLight(0xffe4bd, 1.15); sun.position.set(4, 11, 7); sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024); Object.assign(sun.shadow.camera, { left:-11, right:11, top:11, bottom:-11, near:1, far:30 }); scene.add(sun);
  const warm = new T.PointLight(0xffc27a, 0.6, 16); warm.position.set(0, 4, -0.8); scene.add(warm);
  const flash = new T.PointLight(0xff4a3a, 0, 6); flash.position.set(5.9, 2.2, -2.4); scene.add(flash);
  const faceLight = new T.SpotLight(0xffe2b8, 1.6, 7, 0.6, 0.75, 1.1); faceLight.position.set(0, 3.0, -1.7); faceLight.target.position.set(0, 1.55, -0.6); scene.add(faceLight, faceLight.target);

  // front of the hall (only seen through the teller window)
  const front = new T.Group(); front.visible = false; scene.add(front);
  const fmesh = (g, m, x, y, z, cast) => { const o = new T.Mesh(g, m); o.position.set(x, y, z); o.castShadow = !!cast; o.receiveShadow = true; o.userData.legacy = true; front.add(o); return o; };
  fmesh(new T.BoxGeometry(26, 9, 0.3), wallMat, 0, 4.5, 7.85);
  fmesh(new T.BoxGeometry(26, 1.1, 0.1), M(0x0e2823), 0, 0.55, 7.66);
  fmesh(new T.BoxGeometry(26, 0.07, 0.12), brass, 0, 1.12, 7.65);
  fmesh(new T.BoxGeometry(26, 0.12, 0.14), brass, 0, 5.3, 7.64);
  // windows (canvas: sky, street and a tree that follows the seasons)
  const wc = document.createElement('canvas'); wc.width = 256; wc.height = 512; const wx = wc.getContext('2d');
  const wtex = new T.CanvasTexture(wc); wtex.encoding = T.sRGBEncoding;
  const winMat = new T.MeshBasicMaterial({ map:wtex, transparent:true, alphaTest:0.5, toneMapped:false });
  const WINS = [-3.6, 3.8, -6.9, 6.9];
  for (const x of WINS){ const w = fmesh(new T.PlaneGeometry(1.8, 3.6), winMat, x, 2.95, 7.69); w.rotation.y = Math.PI; fmesh(new T.BoxGeometry(2.0, 0.08, 0.22), brass, x, 1.13, 7.6); }
  const outside = new T.PointLight(0xdfeeff, 0.45, 9); outside.position.set(0, 2.8, 6.8); front.add(outside);
  function drawWindow(tick){
    const c = wx, W = 256, H = 512, m = S ? S.month : 0, wthr = S ? sceneFacts().weather : 'clear';
    const SK0 = [['#9fb4c6','#dfe6ea'],['#a7bccc','#e4eaec'],['#8ec5e8','#e6f2e0'],['#86c2ec','#eef4dc'],['#7dbcef','#f3f0d0'],['#6fb6ee','#fbe9c0'],['#6db3ee','#fde6b8'],['#78b6ea','#f9e2b6'],['#97b9d2','#f4dcb0'],['#a3b6c6','#f0d2a8'],['#9db0c0','#e2d9cc'],['#93a9bc','#dbe2e7']][m];
    const SK = wthr === 'rain' ? ['#6c7a86','#aab4ba'] : wthr === 'snow' ? ['#a9b6c2','#e6ebef'] : wthr === 'cloud' ? [SK0[0].replace(/^#(..)(..)(..)$/, (_, a, b, d) => '#' + [a, b, d].map(x => Math.round(parseInt(x, 16) * 0.82 + 20).toString(16).padStart(2, '0')).join('')), SK0[1]] : SK0;
    c.clearRect(0, 0, W, H);
    c.save(); c.beginPath(); c.moveTo(12, H - 8); c.lineTo(12, 128); c.arc(W / 2, 128, W / 2 - 12, Math.PI, 0); c.lineTo(W - 12, H - 8); c.closePath(); c.clip();
    const gr = c.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, SK[0]); gr.addColorStop(1, SK[1]); c.fillStyle = gr; c.fillRect(0, 0, W, H);
    c.fillStyle = 'rgba(70,80,90,.55)'; [[0,250,70],[60,215,60],[110,265,80],[178,230,90]].forEach(([x, y, w]) => c.fillRect(x, y, w, H - y));
    c.fillStyle = 'rgba(255,240,200,.5)'; for (let i = 0; i < 14; i++) c.fillRect(8 + (i * 37) % 230, 280 + (i * 53) % 150, 9, 13);
    const leaf = [ null, null, '#9fcf7a', '#7fbf5a', '#5fa846', '#4f9a3c', '#4b9238', '#5a9a3a', '#c99a3e', '#c4692e', '#a5562c', null ][m];
    c.strokeStyle = '#3a2a1e'; c.lineWidth = 9; c.beginPath(); c.moveTo(150, H); c.lineTo(150, 300); c.moveTo(150, 340); c.lineTo(110, 270); c.moveTo(150, 320); c.lineTo(195, 255); c.stroke();
    if (leaf){ c.fillStyle = leaf; [[150,250,70],[105,265,45],[198,255,50],[150,205,48]].forEach(([x, y, r]) => { c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); }); }
    c.fillStyle = 'rgba(40,46,44,.85)'; c.fillRect(0, H - 50, W, 50);
    if (wthr !== 'clear'){ c.fillStyle = wthr === 'rain' ? 'rgba(88,98,108,.9)' : 'rgba(245,247,250,.88)'; [[40,70,46],[110,52,58],[176,78,44],[220,60,36]].forEach(([x, y, r]) => { c.beginPath(); c.ellipse(x, y, r * 1.5, r * 0.62, 0, 0, 7); c.fill(); }); }
    if (wthr === 'rain'){ c.strokeStyle = 'rgba(205,225,240,.75)'; c.lineWidth = 2; const o = (tick || 0) * 0.45; c.beginPath(); for (let i = 0; i < 46; i++){ const x = (i * 29) % W, y = ((i * 71) + o) % H; c.moveTo(x, y); c.lineTo(x - 5, y + 24); } c.stroke(); }
    if (wthr === 'snow'){ c.fillStyle = 'rgba(255,255,255,.95)'; const o = (tick || 0) * 0.05; for (let i = 0; i < 40; i++){ const x = ((i * 47) + Math.sin(o * 0.05 + i) * 10 + W) % W, y = ((i * 83) + o * (1 + (i % 3) * 0.4)) % H; c.beginPath(); c.arc(x, y, 2 + (i % 3), 0, 7); c.fill(); } }
    c.restore();
    if (!modelOn){ c.strokeStyle = '#c99a3e'; c.lineWidth = 12; c.beginPath(); c.moveTo(12, H - 8); c.lineTo(12, 128); c.arc(W / 2, 128, W / 2 - 12, Math.PI, 0); c.lineTo(W - 12, H - 8); c.closePath(); c.stroke();
    c.lineWidth = 6; c.beginPath(); c.moveTo(W / 2, 20); c.lineTo(W / 2, H - 8); c.moveTo(12, 300); c.lineTo(W - 12, 300); c.moveTo(12, 128); c.lineTo(W - 12, 128); c.stroke(); }
    wtex.needsUpdate = true;
    const sky = new T.Color(SK[1]); outside.color.copy(sky);
  }
  // entrance door
  const DX = 1.9;
  const doorOut = fmesh(new T.PlaneGeometry(1.5, 2.7), new T.MeshBasicMaterial({ map:wtex, toneMapped:false }), DX, 1.35, 7.69); doorOut.rotation.y = Math.PI;
  const doorGlass = new T.MeshStandardMaterial({ color:lin(0xa9dccd), transparent:true, opacity:0.18, roughness:0.1, metalness:0.2 });
  fmesh(new T.BoxGeometry(1.5, 2.7, 0.03), doorGlass, DX, 1.35, 7.62);
  for (const x of [-0.78, 0, 0.78]) fmesh(new T.BoxGeometry(0.07, 2.8, 0.08), brass, DX + x, 1.4, 7.6);
  fmesh(new T.BoxGeometry(1.64, 0.1, 0.1), brass, DX, 2.78, 7.6);
  for (const x of [-0.12, 0.12]) fmesh(new T.CylinderGeometry(0.018, 0.018, 0.5, 8), brass, DX + x, 1.15, 7.55);
  // clock
  const clock = new T.Group(); clock.position.set(0, 4.45, 7.62); clock.rotation.y = Math.PI; clock.userData.legacy = true; front.add(clock);
  const cf = new T.Mesh(new T.CylinderGeometry(0.48, 0.48, 0.06, 40), M(0xf3efe2, { roughness:0.6 })); cf.rotation.x = Math.PI / 2; clock.add(cf);
  const cr = new T.Mesh(new T.TorusGeometry(0.5, 0.045, 8, 40), brass); clock.add(cr);
  for (let i = 0; i < 12; i++){ const tk = new T.Mesh(new T.BoxGeometry(0.02, i % 3 ? 0.05 : 0.09, 0.01), M(0x1c1410)); const a = i / 12 * Math.PI * 2; tk.position.set(Math.sin(a) * 0.4, Math.cos(a) * 0.4, 0.04); tk.rotation.z = -a; clock.add(tk); }
  let minute = new T.Group(), hour = new T.Group(); minute.position.z = hour.position.z = 0.05; clock.add(minute, hour);
  const mh = new T.Mesh(new T.BoxGeometry(0.02, 0.34, 0.01), M(0x1c1410)); mh.position.y = 0.15; minute.add(mh);
  const hh = new T.Mesh(new T.BoxGeometry(0.035, 0.22, 0.01), M(0x1c1410)); hh.position.y = 0.09; hour.add(hh);
  // posters with live rates
  function poster(w, h, x, y){
    const c = document.createElement('canvas'); c.width = 256; c.height = Math.round(256 * h / w);
    const t = new T.CanvasTexture(c); t.encoding = T.sRGBEncoding; t.anisotropy = 4;
    const pm = fmesh(new T.PlaneGeometry(w, h), M(0xffffff, { map:t, roughness:0.8 }), x, y, 7.68); pm.rotation.y = Math.PI;
    fmesh(new T.BoxGeometry(w + 0.1, h + 0.1, 0.04), brass, x, y, 7.7);
    return { c, t, ctx:c.getContext('2d') };
  }
  const pSave = poster(1.0, 1.4, -1.75, 2.35), pFix = poster(1.0, 1.4, 5.35, 2.35), pScam = poster(1.1, 1.4, 0, 2.3);
  function wrapText(c, text, x, y, maxW, lh){ const words = text.split(' '); let line = ''; for (const w of words){ const tst = line ? line + ' ' + w : w; if (c.measureText(tst).width > maxW && line){ c.fillText(line, x, y); line = w; y += lh; } else line = tst; } c.fillText(line, x, y); }
  function drawPoster(p, bg, fg, acc, kicker, big, small){
    const c = p.ctx, W = p.c.width, H = p.c.height;
    c.fillStyle = bg; c.fillRect(0, 0, W, H); c.fillStyle = acc; c.fillRect(0, 0, W, 14); c.fillRect(0, H - 14, W, 14);
    c.textAlign = 'center'; c.fillStyle = acc; c.font = '800 21px Archivo, Arial Narrow, sans-serif'; wrapText(c, kicker, W / 2, 56, W - 30, 24);
    c.fillStyle = fg; c.font = big.length > 6 ? '800 40px Archivo, Arial Narrow, sans-serif' : '700 74px "IBM Plex Mono", monospace'; wrapText(c, big, W / 2, H * 0.52, W - 24, 44);
    c.fillStyle = fg; c.globalAlpha = 0.75; c.font = '600 17px Archivo, Arial Narrow, sans-serif'; wrapText(c, small, W / 2, H - 58, W - 30, 20); c.globalAlpha = 1;
    p.t.needsUpdate = true;
  }
  function drawPosters(){
    if (!S) return;
    drawPoster(pSave, '#12302a', '#e8efe9', '#d9ab4f', 'EASY-ACCESS SAVER', S.savRate.toFixed(2) + '%', `Inflation ${inflation().toFixed(1)}%. Real return ${(S.savRate - inflation() >= 0 ? '+' : '')}${(S.savRate - inflation()).toFixed(1)}% a year.`);
    drawPoster(pFix, '#e8efe9', '#17231e', '#3b62a8', '2-YEAR FIXED MORTGAGE', mRate(60).toFixed(2) + '%', 'At 60% loan to value. Your home may be repossessed if you do not keep up repayments.');
    drawPoster(pScam, '#c4453a', '#ffffff', '#ffffff', 'STOP. CHALLENGE. PROTECT.', 'We will never ask you to move money', 'If someone tells you to, it is a scam.');
  }
  // plants and rope stanchions
  const pot = M(0xa5562c, { roughness:0.9 }), leafM = M(0x2f6b3a, { roughness:0.9 });
  for (const x of [-5.3, 3.0, 8.4]){ fmesh(new T.CylinderGeometry(0.24, 0.18, 0.5, 14), pot, x, 0.25, 7.2, true); for (let i = 0; i < 5; i++){ const l = fmesh(new T.SphereGeometry(0.24 - i * 0.02, 10, 8), leafM, x + Math.sin(i * 2.4) * 0.15, 0.7 + i * 0.22, 7.2 + Math.cos(i * 2.4) * 0.12, true); l.scale.y = 1.3; } }
  const rope = M(0x7a1f2f, { roughness:0.9 }); rope.userData.c0 = rope.color.clone(); PAINT.Rope.push(rope);
  for (const sx of [-1, 1]){ let prev = null; for (let z = 0.0; z <= 5.5; z += 1.37){ const x = sx * 0.98; mesh(new T.CylinderGeometry(0.025, 0.025, 0.92, 8), brass, x, 0.46, z); mesh(new T.CylinderGeometry(0.13, 0.15, 0.04, 16), brass, x, 0.02, z); mesh(new T.SphereGeometry(0.045, 10, 8), brass, x, 0.94, z); if (prev != null){ const r = mesh(new T.CylinderGeometry(0.02, 0.02, 1.37, 6), rope, x, 0.84, (z + prev) / 2, false); r.rotation.x = Math.PI / 2; } prev = z; } }

  // coins & gilts
  const COINS = 288; let coinG = new T.CylinderGeometry(0.14, 0.14, 0.05, 14);
  const coins = new T.InstancedMesh(coinG, M(0xd9a83e, { roughness:0.3, metalness:0.6, emissive:0x3a2604 }), COINS);
  coins.castShadow = true; scene.add(coins);
  const dm = new T.Object3D();
  for (let i = 0; i < COINS; i++){ const s = i % 24, lvl = Math.floor(i / 24); const cx = s % 6, cz = Math.floor(s / 6);
    dm.position.set(4.85 + cx * 0.34, 0.97 + lvl * 0.052, -3.45 + cz * 0.4); dm.rotation.y = (i * 1.7) % 6; dm.updateMatrix(); coins.setMatrixAt(i, dm.matrix); }
  coins.instanceMatrix.needsUpdate = true;
  const GMAX = 36, gilts = new T.InstancedMesh(new T.BoxGeometry(0.48, 0.1, 0.32), M(0xd8dccb, { roughness:0.9 }), GMAX); gilts.castShadow = true; scene.add(gilts);
  for (let i = 0; i < GMAX; i++){ const s = i % 4, lvl = Math.floor(i / 4); dm.position.set(5.35 + (s % 2) * 0.55, 0.99 + lvl * 0.105, -1.95 + Math.floor(s / 2) * 0.4); dm.rotation.y = (i % 3 - 1) * 0.06; dm.updateMatrix(); gilts.setMatrixAt(i, dm.matrix); }
  gilts.instanceMatrix.needsUpdate = true;

  // loan town
  const slots = []; for (let r = 0; r < 7; r++) for (let c = 0; c < 8; c++) slots.push({ x: -7.62 + c * 0.44, z: -3.6 + r * 0.5, used:null });
  const town = new Map();
  const houseWall = M(0xe8e1cf), legacyWall = M(0x9fb0a8), shopWall = M(0xcfd9e6), roofG = new T.ConeGeometry(0.26, 0.2, 4), wallG = new T.BoxGeometry(0.32, 0.24, 0.32);
  const TG = { houseWall: wallG, houseRoof: roofG, shopWall: new T.BoxGeometry(0.42, 0.3, 0.34), awning: new T.BoxGeometry(0.44, 0.04, 0.12), carBody: new T.BoxGeometry(0.34, 0.1, 0.18), carCabin: new T.BoxGeometry(0.18, 0.08, 0.16) };
  const roofs = { current: M(0x8a3b2e), plan: M(0xd99b2b), arrears: M(0xe0352a), legacy: M(0x5d6e68) };
  function makeBuilding(kind, status){
    const g = new T.Group();
    if (kind === 'mortgage' || kind === 'legacy'){
      const w = new T.Mesh(TG.houseWall, kind === 'legacy' ? legacyWall : houseWall); w.position.y = 0.12; w.castShadow = true; g.add(w);
      const r = new T.Mesh(TG.houseRoof, kind === 'legacy' ? roofs.legacy : roofs[status] || roofs.current); r.position.y = 0.34; r.rotation.y = Math.PI / 4; r.castShadow = true; g.add(r); g.userData.roof = r;
    } else if (kind === 'business'){
      const w = new T.Mesh(TG.shopWall, shopWall); w.position.y = 0.15; w.castShadow = true; g.add(w);
      const a = new T.Mesh(TG.awning, roofs[status] || roofs.current); a.position.set(0, 0.22, 0.2); g.add(a); g.userData.roof = a;
    } else {
      const b = new T.Mesh(TG.carBody, M([0x3b62a8, 0x2c8a5a, 0xd9ab4f, 0xb84a5a][Math.floor(Math.random() * 4)])); b.position.y = 0.08; b.castShadow = true; g.add(b);
      const t = new T.Mesh(TG.carCabin, M(0x223)); t.position.set(-0.02, 0.17, 0); g.add(t);
      g.userData.roof = b;
    }
    g.userData.kind = kind;
    return g;
  }
  const dying = [];

  // people: jointed low-poly figures with faces
  const people = new Map(); const leaving = [];
  const CLOTHES = [0x3b62a8, 0xb84a5a, 0x2c8a5a, 0xd9ab4f, 0x6a4fa0, 0x2f7f8f, 0x8a5a3b, 0xc9c2b0, 0x444f63, 0xb86b3a, 0x7a2f3f, 0x55705a];
  const SKIN = [0xf1c9a5, 0xd8a47f, 0xb07a52, 0x8a5a3c, 0x5c3b28, 0xe6b98f];
  const TROUSERS = [0x2a2f3a, 0x3b3328, 0x1e2a2a, 0x4a4f5c, 0x2b2b2b, 0x5b4a3a, 0x33415e];
  const HAIR_Y = [0x1a120c, 0x3b2a1a, 0x6e4f2e, 0x111111, 0x8a4a22, 0xc9a46a], HAIR_O = [0xb9b2a5, 0xdcd8d0, 0x8e8a84];
  const SCARF = [0xb84a5a, 0x2f7f8f, 0xd9ab4f, 0x6a4fa0, 0x2c8a5a];
  const MC = new Map(); const mat = (hex, rough = 0.75) => { const k = hex + ':' + rough; let m = MC.get(k); if (!m){ m = M(hex, { roughness:rough }); MC.set(k, m); } return m; };
  // ---------- people: 2D cartoons (web/toons.js) standing in the 3D hall ----------
  // Every customer and member of staff is a paper-doll cut-out that turns to the camera and shows their front, back or
  // side. The walking and reacting code below animates plain joints (legP, armP, knees, elbows, head), which the cut-out
  // reads each frame to swing its legs and arms and turn or nod its head.
  const EYE_FOR = ['brown', 'brown', 'dark', 'hazel', 'green', 'blue', 'grey'];
  // what someone looks like: from appearance() in the engine for the cast, or made up from the hue for staff and extras
  function specFor(o){
    const h = o.hue != null ? o.hue : Math.random(), age = o.age || 38, staff = !!o.staff;
    const A = !staff && o.who && typeof appearance === 'function' ? appearance(o.who) : null;
    let sd = Math.floor(h * 1e6) % 2147483646 + 1; const rnd = () => (sd = sd * 16807 % 2147483647) / 2147483647;
    const pk = a => a[Math.floor(rnd() * a.length)];
    const fem = A ? A.p === 'f' : staff ? Math.floor(h * 997) % 2 === 0 : rnd() < 0.5;
    const skin = A ? A.skin : SKIN[Math.floor(h * 131) % SKIN.length];
    const grey = A ? [0xb9b2a5, 0xdcd8d0, 0x8e8a84, 0xf0ede6].includes(A.hair) : age > 62 || (age > 48 && rnd() < 0.35);
    const hair = A ? A.hair : grey ? pk(HAIR_O) : pk(HAIR_Y);
    const outfit = staff ? 'suit' : A ? A.outfit : rnd() < 0.3 ? 'suit' : 'casual';
    const dark = new T.Color(skin).getHSL({}).l < 0.42;
    return {
      sex: fem ? 'F' : 'M', age, seed: h, build: A ? A.build : 1, skin, hair, outfit,
      eye: dark ? (rnd() < 0.7 ? 'dark' : 'brown') : EYE_FOR[Math.floor(h * 71) % EYE_FOR.length],
      hairStyle: staff ? (fem ? 'bun' : 'short') : A ? A.hairStyle : fem ? pk(['long', 'bob', 'bun', 'pixie', 'ponytail', 'curly']) : pk(['short', 'short', 'crop', 'curly', age > 50 ? 'receding' : 'short', age > 58 ? 'bald' : 'crop']),
      top: staff ? look().top : A ? A.top : CLOTHES[Math.floor(h * 997) % CLOTHES.length],
      legs: staff ? look().legs : A ? A.legs : pk(TROUSERS),
      sleeves: o.winter || rnd() < 0.6 ? 'long' : 'short',
      skirt: A ? A.skirt : staff && fem && rnd() < 0.5,
      hat: A ? A.hat : null, hatCol: A ? A.hatCol : null, beard: A ? A.beard : null,
      specs: A ? A.specs : rnd() < (age > 50 ? 0.5 : 0.18), frame: [0x1a1410, 0x6b4a2a, 0x9a9a9a][Math.floor(h * 7) % 3],
      tie: outfit === 'suit' && !fem ? (staff ? look().tie : [0x7a2f3f, 0x22324f, 0x2c5a3a][Math.floor(h * 11) % 3]) : null,
      badge: staff, stick: !!(A && A.stick), bag: A ? A.bag : 0,
      bagCol: A && A.bag === 2 ? [0x2b2b2b, 0x22324f, 0x7a2f3f][Math.floor(h * 17) % 3] : [0x7a2f3f, 0x2b2b2b, 0x8a5a3b, 0xd9ab4f][Math.floor(h * 13) % 4],
      lanyard: outfit === 'jumper' || outfit === 'scrubs' ? (outfit === 'scrubs' ? 0x2c8a5a : 0x3b62a8) : null,
      scarf: o.winter && !staff && rnd() < 0.55 && !(A && A.hat === 'hijab') ? pk(SCARF) : null,
      temper: A ? A.temper : null, ht: A ? A.ht : staff ? 1.0 : 0.97 + rnd() * 0.06, slow: !!(A && A.stick),
      // the season, on customers only: umbrellas in the rain, sunglasses on clear summer days, Christmas jumpers in December
      umbrella: !staff && !!o.season && o.season.rain && rnd() < 0.6, umbrellaCol: pk([0x2b2b2b, 0x7a2f3f, 0x22324f, 0x2c6a3a, 0xd9ab4f]),
      shades: !staff && !!o.season && o.season.sun && !(A && A.specs) && rnd() < 0.3,
      xmas: !staff && !!o.season && o.season.xmas && rnd() < 0.4,
    };
  }
  function makePerson(o){
    const sp = Object.assign(specFor(o), o.over || {}), g = Toons.make(sp), b = g.userData.b;
    if (sp.temper === 'proud') b.spine.rotation.x = -0.03;
    if (sp.temper === 'anxious') b.spine.rotation.x = 0.04;
    g.scale.setScalar(sp.ht);
    let sd = Math.floor((sp.seed || 0) * 1e5) % 2147483646 + 1; const rnd = () => (sd = sd * 16807 % 2147483647) / 2147483647;
    Object.assign(g.userData, { o, t: new T.Vector3(), via:null, phase: rnd() * 6, speed: 2.4, legP: [b.legR, b.legL], armP: [b.armR, b.armL], knees: [b.kneeR, b.kneeL], elbows: [b.elbowR, b.elbowL],
      head: b.head, blink: 1 + rnd() * 4, look: 0, lookT: rnd() * 3, wait: 0, waitMax: 1, react: null, front:false, temper: sp.temper,
      pace: sp.temper ? ({ brisk: 3.1, flustered: 2.1, chatty: 2.2, calm: 2.3 }[sp.temper] || 2.4) * (sp.slow ? 0.7 : 1) : 2.4,
      cc: o.card || null, role: o.role || null, tell: null, sway: 0 });
    scene.add(g); folk.add(g); return g;
  }
  // the staff change into the new uniform: each is made again in the same place
  function restaff(){
    const again = p => { const q = makePerson(p.userData.o); q.position.copy(p.position); q.rotation.copy(p.rotation); q.visible = p.visible; q.scale.copy(p.scale);
      const par = p.parent; if (par && par !== scene) par.add(q); if (par) par.remove(p); folk.delete(p); return q; };
    for (let i = 0; i < tellers.length; i++) tellers[i] = again(tellers[i]);
    analystP = again(analystP); greeterP = again(greeterP);
    for (let i = 0; i < seatP.length; i++) seatP[i] = again(seatP[i]);
    portraits.delete('trainer');
  }
  const folk = new Set();                 // everyone in the hall, for tapping on
  const drop = p => { scene.remove(p); folk.delete(p); Toons.say(p, null); };
  Toons.setReduced(reduce);
  function setFace(p, f){ p.userData.face = f; Toons.face(p, f); }
  function shut(p, v){ Toons.blink(p, v); }
  const portraits = new Map();
  const tellers = []; for (const x of [-3.6, 0, 3.6]){ const p = makePerson({ hue: (x + 9) / 10 + 0.013, staff:true, age:40, role:'Cashier' }); p.position.set(x, 0, -2.55); p.rotation.y = 0; tellers.push(p); }
  // staff that come with upgrades: a credit analyst at a side desk, and a greeter inside the door once the branch is refurbished
  let analystP = makePerson({ hue:0.37, staff:true, age:34, role:'Credit analyst' }); analystP.position.set(-6.1, 0, 1.1); analystP.rotation.y = 0.35; analystP.visible = false;
  let greeterP = makePerson({ hue:0.71, staff:true, age:29, role:'Greeter' }); greeterP.position.set(-2.1, 0, 5.4); greeterP.rotation.y = -0.45; greeterP.visible = false;
  let anDesk = mesh(new T.BoxGeometry(1.5, 0.78, 0.7), walnut, -6.1, 0.39, 1.75); anDesk.visible = false;
  let anScreen = mesh(new T.BoxGeometry(0.5, 0.34, 0.04), screenMat, -6.1, 1.0, 1.9); anScreen.visible = false;
  // app: a phone stand on the counter and a QR sign
  let appStand = mesh(new T.BoxGeometry(0.34, 0.5, 0.05), M(0x111a18), 5.2, 1.4, -1.6); appStand.visible = false;
  let appFace = mesh(new T.PlaneGeometry(0.28, 0.42), M(0xffffff, { emissive:0x2a8a6a, emissiveIntensity:0.9 }), 5.2, 1.4, -1.57); appFace.visible = false;
  // Card ids restart at 1 in every game, so a person is identified by the card and who it describes, not the id alone.
  const pkey = c => c.id + ':' + c.who.hue + ':' + c.who.age + ':' + c.who.name;
  const QUEUE = [[0, -0.74], [0.34, 0.62], [-0.3, 1.78], [0.3, 2.9], [-0.24, 4.0], [0.2, 5.1]];
  const ENTRY = new T.Vector3(1.9, 0, 7.35), LANE_IN = new T.Vector3(0.05, 0, 6.3), LANE_OUT = new T.Vector3(1.7, 0, -0.95);
  const WORRIED = { hardship:1, wmVuln:1, app:1 };
  const seasonNow = () => ({ rain: sceneNow.weather === 'rain', sun: sceneNow.weather === 'clear' && [5, 6, 7].includes(S.month), xmas: S.month === 11 });
  // What the cashier's note says about a payment customer shows in how they stand. Some other customers are on the phone too
  // while they queue, so a phone alone proves nothing.
  const TELLS = { "On the phone throughout, won't hang up": 'phone', 'Says they were told not to tell the bank': 'glance', 'Nervous, in a hurry': 'nervous', 'Relaxed, chatting about the plans': 'relaxed', 'Brought the invoice with them': 'paper' };
  function tellOf(c, slot){
    const f = c.fields && c.fields.find(x => x.l === 'Behaviour'); if (f && TELLS[f.v]) return TELLS[f.v];
    return slot > 0 && ((c.who.hue || 0) * 7919 + c.id * 0.618) % 1 < 0.12 ? 'phone' : null;
  }
  function setTell(p, tell){ const u = p.userData; if (u.tell === tell) return; u.tell = tell; Toons.hold(p, 'R', tell === 'phone' ? 'phone' : null); Toons.hold(p, 'L', tell === 'paper' ? 'paper' : null); }
  function poseTo(u, r, l, dt){ const k = Math.min(1, dt * 7), a = u.armP[0].userData, b = u.armP[1].userData; a.up = (a.up || 0) + (r - (a.up || 0)) * k; b.up = (b.up || 0) + (l - (b.up || 0)) * k; }
  // How someone stands while they wait: the cashier's-note tell first, then their temper. Returns the two arm poses.
  function idlePose(p, u, dt, t){
    const c = t + u.phase; let r = 0, l = 0; u.sway = 0;
    u.emoT = (u.emoT == null ? 2 + u.phase % 3 : u.emoT) - dt;
    const pop = (k, every) => { if (u.emoT < 0){ Toons.emote(p, k); u.emoT = every * (0.8 + Math.random() * 0.5); } };
    if (u.role === 'Inspector'){ l = 1.2; pop(u.mood === 'alarm' ? 'exclaim' : 'question', u.mood === 'alarm' ? 5 : 8); return [r, l]; }
    if (u.role === 'Board member'){ r = l = 1.95; pop(u.mood === 'cross' ? 'anger' : 'dots', 7); return [r, l]; }
    switch (u.tell){
      case 'phone': r = 2.85; break;
      case 'paper': l = 1.2; break;
      case 'glance': r = l = 0.35; if (Math.sin(c * 0.9) > 0.5) u.look = Math.sin(c * 0.31) > 0 ? 1.25 : -1.25; break;   // looks over their shoulder
      case 'nervous': r = l = 0.35 + Math.max(0, Math.sin(c * 5)) * 0.15; pop('sweat', 5); break;
      case 'relaxed': u.sway = Math.sin(c * 1.6) * 0.03; pop('note', 7); break;
    }
    if (!u.tell) switch (u.temper){
      case 'brisk': if (Math.sin(c * 1.2) > 0.55) l = 1.95; break;                                   // checks the watch
      case 'anxious': r = l = 0.35; if (Math.sin(c * 0.7) > 0.7) u.look = 1.1; break;                // wrings hands, glances at the door
      case 'chatty': u.sway = Math.sin(c * 2.2) * 0.035; if (!u.front) pop('dots', 6); break;
      case 'proud': r = l = -0.45; break;                                                            // hands on hips
      case 'cheerful': u.sway = Math.sin(c * 1.8) * 0.04; pop('note', 6); break;                     // hums
      case 'wary': r = l = 1.95; if (Math.sin(c * 0.8) > 0.6) u.look = Math.sin(c * 2) > 0 ? 0.8 : -0.8; break;   // arms folded, side glances
      case 'flustered': { const w = Math.sin(c * 4); r = w > 0 ? 1.2 : 0.3; l = w > 0 ? 0.3 : 1.2; pop('sweat', 6); break; }   // rummages
    }
    if (u.mood === 'cross' && u.role === 'Customer'){ r = l = 1.95; }
    return [r, l];
  }


  // ---------- the hall shows how the bank is doing ----------
  // A few extra customers stand about (more when customers trust the bank, grumbling when they don't); an inspector with a
  // clipboard walks the floor when the regulator is worried; a board member does the same when the board is losing faith;
  // and people you dealt with before come back after the month's accounts to say how it went. Their routes keep them in
  // sight from the teller's window as well as in the view of the whole hall, since that window is where a phone player spends most of the game.
  const extras = [], visitors = new Set();
  const EXTRA_AT = [[-3.3, 4.2, -4.6, 3.0], [-2.5, 6.2, -3.3, 4.2], [4.6, 3.2, 5.6, 2.2]];
  const GRUMBLE = ['Queues again…', "I'm moving my account", 'Shocking service', 'Did you see the news?'];
  const CHEER = ['Lovely branch, this', 'Best rates in town', 'They sorted it in minutes'];
  const inspector = makePerson({ hue:0.44, age:46, role:'Inspector', over:{ outfit:'suit', top:0x4a4f5c, legs:0x4a4f5c, tie:0x22324f, clipboard:true, badge:false, lanyard:0xd9ab4f, specs:true, temper:null } });
  inspector.visible = false; Object.assign(inspector.userData, { patrol:[new T.Vector3(-1.5, 0, -1.15), new T.Vector3(-2.0, 0, 2.2), new T.Vector3(-2.8, 0, 3.0)], pi:0, dwell:2, speed:1.3 });
  inspector.position.copy(inspector.userData.patrol[0]); inspector.userData.t.copy(inspector.position);
  const boardP = makePerson({ hue:0.91, age:61, role:'Board member', over:{ outfit:'suit', top:0x2b2b2b, legs:0x2b2b2b, tie:0x7a2f3f, hairStyle:'receding', hair:0xb9b2a5, specs:true, badge:false, temper:null } });
  boardP.visible = false; Object.assign(boardP.userData, { patrol:[new T.Vector3(2.2, 0, 5.8), new T.Vector3(3.0, 0, 4.2), new T.Vector3(1.6, 0, 4.6)], pi:0, dwell:2, speed:1.1 });
  boardP.position.copy(boardP.userData.patrol[0]); boardP.userData.t.copy(boardP.position);
  function hallCast(){
    if (typeof S === 'undefined' || !S) return;
    const tr = S.trust == null ? 60 : S.trust, n = 1 + (tr >= 45) + (tr >= 70), mood = tr < 35 ? 'cross' : tr < 60 ? 'meh' : 'happy';
    while (extras.length > n) drop(extras.pop());
    while (extras.length < n){ const i = extras.length, at = EXTRA_AT[i], p = makePerson({ hue: ((S.seed || 1) * 0.137 + i * 0.29) % 1, age: 24 + ((i * 17 + (S.month || 0) * 7) % 50), winter: [10, 11, 0, 1].includes(S.month), season: seasonNow() });
      p.position.set(at[0], 0, at[1]); p.userData.t.copy(p.position); p.userData.faceTo = [at[2], at[3]]; p.userData.role = 'Customer'; extras.push(p); }
    for (const p of extras){ p.userData.mood = mood; setFace(p, mood === 'cross' ? 'frown' : mood === 'happy' ? 'smile' : 'neutral'); }
    const rs = regStatus()[1]; inspector.visible = rs !== 'ok'; inspector.userData.mood = rs; setFace(inspector, rs === 'alarm' ? 'frown' : 'neutral');
    const bc = S.board ? S.board.conf : 80; boardP.visible = bc < 55; boardP.userData.mood = bc < 40 ? 'cross' : 'meh'; setFace(boardP, bc < 40 ? 'frown' : 'neutral');
  }
  let lifeT = 3, thinkT = 2;
  function hallLife(dt){
    if (typeof S === 'undefined' || !S) return;
    // patience: someone in the queue thinks about the wait. The bubble's face shows the mood, not only its colour.
    thinkT -= dt;
    if (thinkT < 0){ thinkT = 3 + Math.random() * 2.5;
      const q = [...people.values()].filter(p => !p.userData.front && p.userData.wait <= 0);
      if (q.length){ const p = q[Math.floor(Math.random() * q.length)], u = p.userData;
        const left = S.clock ? S.clock.left / Math.max(1, S.clock.cap) : 1 - Math.min(0.6, q.length / 10), brisk = u.temper === 'brisk' ? 0.2 : 0;
        const m = left - brisk < 0.3 ? 'cross' : left - brisk < 0.6 ? 'meh' : (u.temper === 'cheerful' || u.temper === 'chatty' || u.temper === 'calm') ? 'happy' : null;
        if (m){ Toons.think(p, m, 2.6); if (m === 'cross') setFace(p, 'frown'); } } }
    lifeT -= dt;
    if (lifeT < 0 && extras.length){ lifeT = 4.5 + Math.random() * 3.5;
      const p = extras[Math.floor(Math.random() * extras.length)], m = p.userData.mood;
      if (m === 'cross'){ Toons.emote(p, 'anger', 2); if (mode === 'hall' && Math.random() < 0.45) Toons.say(p, GRUMBLE[Math.floor(Math.random() * GRUMBLE.length)], 'bad', 3); }
      else if (m === 'happy'){ Toons.emote(p, Math.random() < 0.5 ? 'note' : 'heart', 2); if (mode === 'hall' && Math.random() < 0.25) Toons.say(p, CHEER[Math.floor(Math.random() * CHEER.length)], 'good', 3); }
      else Toons.emote(p, 'dots', 2); }
  }
  // the line a returning customer says, from the month report's story about them
  function visitLine(e){
    const t = e.t || '';
    if (/mule|fraud database|linked to|impostor|fake|stolen/i.test(t)) return null;          // not someone who comes back to chat
    if (e.tone === 'good'){ if (/scam|fraud|stopp|protect|block|saved/i.test(t)) return ['Thank you for stopping that payment!', 'heart']; if (/repaid|paid off|cleared|early/i.test(t)) return ['All paid off. Thank you!', 'heart']; return ['Thanks for your help last time!', 'heart']; }
    if (e.tone === 'bad'){ if (/arrears|behind|default|repossess|missed|struggl/i.test(t)) return ["I've fallen behind on the payments", 'sweat']; if (/declin|turned .*away/i.test(t)) return ['You turned me away, you know', 'anger']; if (/scam|lost/i.test(t)) return ['I lost the money in the end', 'sweat']; return ["That didn't go well for me", 'sweat']; }
    return null;
  }
  const VISIT_AT = [[-1.4, 3.6], [1.5, 3.3]];
  function visit(events){
    if (!events) return;
    const back = events.filter(e => e.who && e.who.look).map(e => ({ e, l: visitLine(e) })).filter(x => x.l).slice(0, 2);
    back.forEach(({ e, l }, i) => {
      const p = makePerson({ hue:e.who.hue, age:e.who.age, who:e.who, winter: [10, 11, 0, 1].includes(S.month), season: seasonNow() }), u = p.userData;
      p.position.copy(ENTRY); p.position.x += i * 0.5; u.via = LANE_IN.clone(); u.t.set(VISIT_AT[i][0], 0, VISIT_AT[i][1]); u.faceTo = [0, 9];
      u.role = 'Customer'; u.visitWho = e.who; u.visit = { line: l[0], tone: e.tone, emote: l[1], dwell: 4.6, said: false }; u.wait = i * 2.2; u.waitMax = Math.max(0.01, u.wait); u.react = 'still';
      visitors.add(p);
    });
  }
  // the person at the counter gets the light; everyone else in the queue steps back into the shade while you serve them
  function spot(){
    for (const [, p] of people) p.userData.bright = mode === 'booth' && !p.userData.front ? 0.6 : 1;
    for (const p of extras) p.userData.bright = mode === 'booth' ? 0.6 : 1;
  }
  // the speech bubble on screen sits beside the head of the person at the counter
  const hv = new T.Vector3(), bubEl = $('#bubble'); let lastServed = null;
  function anchorBubble(){
    if (!bubEl) return;
    let p = [...people.values()].find(x => x.userData.front);
    if (lastServed && lastServed.parent === scene && Math.hypot(lastServed.position.x - QUEUE[0][0], lastServed.position.z - QUEUE[0][1]) < 0.7) p = lastServed;
    const on = !bubEl.hidden && mode === 'booth' && p && stage.clientWidth >= 600 && (p === lastServed || p.position.distanceTo(p.userData.t) < 0.6);
    if (!on){ if (bubEl.classList.contains('at')){ bubEl.classList.remove('at', 'left'); bubEl.style.left = bubEl.style.top = ''; } return; }
    hv.copy(p.position); hv.y = 1.95 * p.scale.y; hv.project(cam);
    const W = stage.clientWidth, H = stage.clientHeight, x = (hv.x + 1) / 2 * W, y = (1 - hv.y) / 2 * H;
    if (hv.z > 1 || x < 0 || x > W){ bubEl.classList.remove('at'); return; }
    const bw = bubEl.offsetWidth, bh = bubEl.offsetHeight, top = Math.round(clamp(y - bh * 0.2, 8, H - bh - 8));
    // beside the head, on whichever side covers fewer of the people queuing behind (so their body language stays in view)
    const heads = []; for (const [, q] of people) if (q !== p && q.visible){ hv.copy(q.position); hv.y = 1.3 * q.scale.y; hv.project(cam); heads.push([(hv.x + 1) / 2 * W, (1 - hv.y) / 2 * H]); }
    const side = s => { const l = s > 0 ? clamp(x + H * 0.11, 8, W - bw - 8) : clamp(x - H * 0.11 - bw, 8, W - bw - 8); return [l, heads.filter(([hx, hy]) => hx > l - 20 && hx < l + bw + 20 && hy > top - 30 && hy < top + bh + 60).length]; };
    const R = side(1), L = side(-1), [left, onLeft] = L[1] < R[1] ? [L[0], true] : [R[0], false];
    bubEl.classList.add('at'); bubEl.classList.toggle('left', onLeft); bubEl.style.left = Math.round(left) + 'px'; bubEl.style.top = top + 'px';
  }
  // tap someone in the hall to see who they are
  const whoEl = document.createElement('div'); whoEl.id = 'whois'; whoEl.hidden = true; whoEl.setAttribute('role', 'status'); stage.appendChild(whoEl);
  const pv = new T.Vector3(), pv2 = new T.Vector3();
  function whoAt(cx, cy){
    const W = stage.clientWidth, H = stage.clientHeight; let best = null, bd = 1e9;
    for (const p of folk){
      if (!p.visible || p.parent !== scene) continue;
      p.getWorldPosition(pv); const d = pv.distanceTo(cam.position);
      pv2.copy(pv); pv2.y += 1.95 * p.scale.y; pv.project(cam); pv2.project(cam); if (pv.z > 1) continue;
      const x = (pv.x + 1) / 2 * W, yb = (1 - pv.y) / 2 * H, yt = (1 - pv2.y) / 2 * H, hw = (yb - yt) * 0.16;
      if (cx > x - hw && cx < x + hw && cy > yt && cy < yb && d < bd){ best = p; bd = d; }
    }
    return best;
  }
  function whoInfo(p){
    const u = p.userData, c = u.cc;
    if (c){ const mn = typeof mannerOf === 'function' ? mannerOf(c.who) : null, i = counterQueue().indexOf(c);
      return { name: c.who.name + (c.who.age ? ', ' + c.who.age : ''), sub: (c.label || '') + (i === 0 ? ' · at the counter' : i > 0 ? ` · ${i === 1 ? 'next' : i + 1 + 'th'} in the queue` : ''), more: mn ? `${mn.name}. ${mn.text}` : '' }; }
    if (u.visitWho) return { name: u.visitWho.name + ', ' + u.visitWho.age, sub: 'Came back to see you', more: '' };
    if (u.role === 'Inspector') return { name: 'Inspector from the regulator', sub: 'Regulator: ' + regStatus()[0], more: 'Here because the regulator is worried about the bank.' };
    if (u.role === 'Board member') return { name: 'Board member', sub: 'Board confidence: ' + (S.board ? boardBand(Math.round(S.board.conf)) : '—'), more: 'Walking the floor to see how things are run.' };
    if (u.role === 'Customer') return { name: 'Customer', sub: 'Just in to bank', more: u.mood === 'cross' ? 'Not happy with the bank.' : u.mood === 'happy' ? 'Happy with the bank.' : '' };
    return { name: u.role || 'Staff', sub: brandNow.name + ' staff', more: '' };
  }
  canvas.addEventListener('click', e => {
    const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, p = whoAt(x, y);
    if (!p){ whoEl.hidden = true; return; }
    const w = whoInfo(p); whoEl.innerHTML = `<button type="button" class="wx" aria-label="Close">×</button><b>${escH(w.name)}</b><span>${escH(w.sub)}</span>${w.more ? `<p>${escH(w.more)}</p>` : ''}`; whoEl.hidden = false;
    whoEl.querySelector('.wx').onclick = () => { whoEl.hidden = true; canvas.focus && canvas.focus(); };
    whoEl.style.left = Math.round(clamp(x - 110, 8, stage.clientWidth - 228)) + 'px'; whoEl.style.top = Math.round(clamp(y - whoEl.offsetHeight - 14, 8, stage.clientHeight - whoEl.offsetHeight - 8)) + 'px';
    // it stays until you tap elsewhere, close it or press Escape: no time limit to read it
    if (p.userData.front){ const md = $('#mainDoc'); if (md){ md.classList.remove('flash'); void md.offsetWidth; md.classList.add('flash'); } }
  });
  // Escape closes the card, and only the card (it does not also open the game menu)
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !whoEl.hidden){ whoEl.hidden = true; e.stopImmediatePropagation(); } }, true);
  const escH = v => String(v).replace(/[&<>"]/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' })[ch]);

  // wealth lounge (shown once the wealth arm exists)
  const lounge = new T.Group(); lounge.position.set(3.5, 0, 1.4); lounge.visible = false; scene.add(lounge);
  const lmesh = (g, m, x, y, z) => { const o = new T.Mesh(g, m); o.position.set(x, y, z); o.castShadow = true; o.receiveShadow = true; o.userData.legacy = true; lounge.add(o); return o; };
  lmesh(new T.CylinderGeometry(1.5, 1.5, 0.02, 40), M(0x1f3554, { roughness:1 }), 0, 0.012, 0);
  lmesh(new T.TorusGeometry(1.5, 0.03, 6, 48), brass, 0, 0.02, 0).rotation.x = Math.PI / 2;
  const velvet = M(0x6b2a3a, { roughness:0.9 });
  for (const [x, z, ry] of [[-0.7, 0.35, 0.9], [0.65, -0.4, -2.3]]){ const ch = new T.Group(); ch.position.set(x, 0, z); ch.rotation.y = ry; lounge.add(ch);
    const a = new T.Mesh(new T.BoxGeometry(0.7, 0.35, 0.65), velvet); a.position.y = 0.3; a.castShadow = true; ch.add(a);
    const bk = new T.Mesh(new T.BoxGeometry(0.7, 0.55, 0.14), velvet); bk.position.set(0, 0.62, -0.28); bk.castShadow = true; ch.add(bk);
    for (const sx of [-0.33, 0.33]){ const arm = new T.Mesh(new T.BoxGeometry(0.1, 0.22, 0.6), velvet); arm.position.set(sx, 0.55, 0); ch.add(arm); } }
  lmesh(new T.CylinderGeometry(0.32, 0.32, 0.05, 24), walnut, 0, 0.5, 0);
  lmesh(new T.CylinderGeometry(0.05, 0.05, 0.5, 8), brass, 0, 0.25, 0);
  lmesh(new T.CylinderGeometry(0.03, 0.03, 1.1, 8), brass, 1.05, 0.55, -0.75);
  const mc = document.createElement('canvas'); mc.width = 512; mc.height = 300; const mctx = mc.getContext('2d');
  const mtex = new T.CanvasTexture(mc); mtex.encoding = T.sRGBEncoding;
  const scr = lmesh(new T.BoxGeometry(1.5, 0.9, 0.05), M(0x111a18), 1.05, 1.45, -0.78); scr.rotation.y = -0.45;
  const scrFace = new T.Mesh(new T.PlaneGeometry(1.42, 0.83), M(0xffffff, { map:mtex, emissive:0xffffff, emissiveMap:mtex, emissiveIntensity:0.5, roughness:0.6 }));
  scrFace.position.set(1.05 + Math.sin(-0.45) * 0.03, 1.45, -0.78 + Math.cos(-0.45) * 0.03); scrFace.rotation.y = -0.45; scrFace.userData.legacy = true; lounge.add(scrFace);
  function drawMarket(){
    const c = mctx, w = 512, h = 300, hist = S.mktHist.slice(-24);
    c.fillStyle = '#0d1f1b'; c.fillRect(0, 0, w, h);
    const yr = S.mkt / S.mktY0 - 1;
    c.fillStyle = '#d9ab4f'; c.font = '800 34px Archivo, Arial Narrow, sans-serif'; c.textAlign = 'left'; c.textBaseline = 'top'; c.fillText('SHARES', 24, 18);
    c.textAlign = 'right'; c.fillStyle = yr >= 0 ? '#71d49c' : '#ff8c80'; c.font = '600 34px "IBM Plex Mono", monospace'; c.fillText((yr >= 0 ? '+' : '') + (yr * 100).toFixed(1) + '%', w - 24, 18);
    const lo = Math.min(...hist) * 0.98, hi = Math.max(...hist) * 1.02, n = Math.max(2, hist.length);
    c.strokeStyle = 'rgba(148,174,165,.25)'; c.lineWidth = 1; for (let i = 0; i < 4; i++){ const y = 80 + i * 60; c.beginPath(); c.moveTo(24, y); c.lineTo(w - 24, y); c.stroke(); }
    c.beginPath(); hist.forEach((v, i) => { const x = 24 + i * (w - 48) / (n - 1), y = 260 - (v - lo) / (hi - lo || 1) * 180; i ? c.lineTo(x, y) : c.moveTo(x, y); });
    c.strokeStyle = '#e8efe9'; c.lineWidth = 4; c.lineJoin = 'round'; c.stroke();
    c.fillStyle = '#94aea5'; c.font = '500 24px "IBM Plex Mono", monospace'; c.textAlign = 'left'; c.textBaseline = 'alphabetic'; c.fillText(S.wm ? 'CLIENT ASSETS £' + (aum() / 1000).toFixed(1) + 'm' : 'LAST 2 YEARS', 24, 292);
    mtex.needsUpdate = true;
  }
  const LOUNGE_SPOT = [2.75, 2.1];

  // falling coins
  const fallers = [];
  function rain(n){ if (reduce) return; for (let i = 0; i < n; i++){ const c = new T.Mesh(coinG, coins.material); c.position.set(4.9 + Math.random() * 2, 3 + Math.random() * 1.5, -3.4 + Math.random() * 1.3); c.userData = { vy: 0, life: 1.4 + Math.random() * 0.4 }; c.rotation.set(Math.random() * 3, 0, Math.random() * 3); scene.add(c); fallers.push(c); } }

  // state
  let alarmOn = false, vaultSpin = 0, flashT = 0, sceneNow = {}, clockMin = 540, lastWin = 0;
  // weather and the hour of the day: the sun dims in rain and warms through the afternoon as the day's customers are served
  function atmosphere(){
    if (!S) return; sceneNow = sceneFacts();
    sun.intensity = { clear:1.15, cloud:0.85, rain:0.55, snow:0.8 }[sceneNow.weather]; sun.color.setHex(sceneNow.day > 0.65 ? 0xffc890 : sceneNow.day > 0.3 ? 0xffe4bd : 0xfff0d8);
    hemi.intensity = (sceneNow.weather === 'rain' ? 0.7 : 0.85) * ENV;
    Toons.setLight({ clear:0.96, cloud:0.9, rain:0.82, snow:0.9 }[sceneNow.weather] || 0.92);
    analystP.visible = mode !== 'booth' && sceneNow.analyst; anDesk.visible = anScreen.visible = sceneNow.analyst; greeterP.visible = mode !== 'booth' && sceneNow.refurb;
    appStand.visible = appFace.visible = sceneNow.app; tellers[0].visible = sceneNow.cashier;
  }

  let mode = 'hall', snap = true;
  const want = { pos: new T.Vector3(), tgt: new T.Vector3(), fov: 50 };
  function preset(){
    const a = cam.aspect || 1;
    const vf = hdeg => clamp(T.MathUtils.radToDeg(2 * Math.atan(Math.tan(T.MathUtils.degToRad(hdeg) / 2) / Math.max(a, 0.5))), 34, 76);
    // a short, wide window (a phone held upright gives the hall a strip about 200px tall): step back and look down over
    // the counter, so the customer shows from the chest up and the queue's body language is in view
    const strip = a > 1.55 && (stage.clientHeight || 999) < 320;
    if (mode === 'booth' && strip){ want.pos.set(0, 2.5, -3.8); want.tgt.set(0, 0.9, 2.2); want.fov = vf(60); }
    else if (mode === 'booth'){ want.pos.set(0, 1.76, -2.75); want.tgt.set(0, 1.12, 2.2); want.fov = vf(a < 1.2 ? 52 : 58); }
    else { const tall = a < 1.15; want.pos.set(0, tall ? 6.4 : 6.2, tall ? 10.4 : 10.2); want.tgt.set(0, tall ? 1.7 : 1.2, -1.8); want.fov = a > 2.6 ? 30 : Math.max(vf(64), a > 1.6 ? 46 : 0); if (a > 2.6) want.tgt.y = 1.9; }
    tellers[1].visible = mode !== 'booth'; warm.intensity = mode === 'booth' ? 0.6 : 0.78; greeterP.visible = mode !== 'booth' && !!sceneNow.refurb; analystP.visible = mode !== 'booth' && !!sceneNow.analyst; front.visible = mode === 'booth'; faceLight.intensity = (mode === 'booth' ? 1.6 : 0.6) * (ENV < 1 ? 0.62 : 1);
    const ab = $('#app'); if (ab) ab.dataset.booth = mode === 'booth' ? '1' : '';
  }
  function resize(){
    const w = stage.clientWidth, h = stage.clientHeight; if (!w || !h) return;
    renderer.setSize(w, h, false); cam.aspect = w / h; preset(); snap = true;
  }
  new ResizeObserver(resize).observe(stage); resize();

  let last = performance.now(), t0 = last, paused = false;
  // If the first few seconds of drawing are slow (an older phone), drop to one pixel per CSS pixel and switch shadows off.
  let perfN = 0, perfT = 0, checked = false;
  function frame(now){
    const raw = (now - last) / 1000, dt = Math.min(0.05, raw); last = now; const t = (now - t0) / 1000;
    if (!checked && !document.hidden && !paused && stage.clientWidth && raw < 1){ perfN++; perfT += raw;
      if (perfN === 150){ checked = true;
        if (perfT / perfN > 0.036){ stage.classList.add('lowfx'); renderer.setPixelRatio(1); renderer.shadowMap.enabled = false; scene.traverse(o => { if (o.material) [].concat(o.material).forEach(m => { m.needsUpdate = true; }); }); resize(); } } }
    if (!document.hidden && !paused){
      // people
      for (const [, p] of people) step(p, dt, t);
      for (let i = leaving.length - 1; i >= 0; i--){ const p = leaving[i]; step(p, dt, t); if (!p.userData.via && p.userData.wait <= 0 && p.position.distanceTo(p.userData.t) < 0.3){ drop(p); leaving.splice(i, 1); } }
      for (const p of extras) step(p, dt, t); for (const p of visitors) step(p, dt, t);
      if (inspector.visible) step(inspector, dt, t); if (boardP.visible) step(boardP, dt, t);
      hallLife(dt);
      { const goal = 540 + (sceneNow.day || 0) * 480; clockMin += (goal - clockMin) * Math.min(1, dt * 1.6); const mn = clockMin % 60, hr = Math.floor(clockMin / 60) % 12; minute.rotation.z = -mn / 60 * Math.PI * 2; hour.rotation.z = -(hr + mn / 60) / 12 * Math.PI * 2; }
      if (front.visible && (sceneNow.weather === 'rain' || sceneNow.weather === 'snow') && now - lastWin > 120 && !reduce){ lastWin = now; drawWindow(now); }
      tellers.forEach((p, i) => { p.userData.blink -= dt; shut(p, p.userData.blink < 0); if (p.userData.blink < -0.13) p.userData.blink = 2.5 + i + Math.random() * 3; });
      // alarm
      const a = alarmOn ? (0.5 + 0.5 * Math.sin(t * 7)) : 0; alarm.intensity = a * 2.2; beaconMat.emissiveIntensity = a * 2.5;
      screenMat.emissive.setHex(alarmOn ? 0x7a2a1a : 0x1f4a40); screenMat.emissiveIntensity = alarmOn ? 0.6 + a * 0.6 : 0.6;
      // vault
      if (vaultSpin > 0){ vaultSpin = Math.max(0, vaultSpin - dt); const k = 1 - vaultSpin / 1.6; wheel.rotation.z = -k * Math.PI * 4; doorPivot.rotation.y = -Math.sin(k * Math.PI) * 0.55; }
      if (flashT > 0){ flashT = Math.max(0, flashT - dt); flash.intensity = flashT * 3; }
      for (let i = fallers.length - 1; i >= 0; i--){ const c = fallers[i]; c.userData.vy -= 14 * dt; c.position.y += c.userData.vy * dt; c.rotation.x += dt * 5; if (c.position.y < 1){ c.position.y = 1; c.userData.vy *= -0.3; } c.userData.life -= dt; if (c.userData.life <= 0){ scene.remove(c); fallers.splice(i, 1); } }
      // the loan town is a pop-up book: new loans unfold from the page, loans in arrears lean, defaults fold flat, repaid ones shrink away
      for (const [, g] of town){ const ud = g.userData;
        if (ud.pop != null && ud.pop < 1){ ud.pop = reduce ? 1 : Math.min(1, ud.pop + dt * 1.6); const x = ud.pop - 1, e = 1 + 2.2 * x * x * x + 1.2 * x * x; g.rotation.x = -(1 - e) * Math.PI / 2; }
        const lean = ud.status === 'arrears' ? 0.24 : 0; g.rotation.z += (lean - g.rotation.z) * Math.min(1, dt * 3); }
      for (let i = dying.length - 1; i >= 0; i--){ const d = dying[i]; d.userData.dt += dt; const k = reduce ? 1 : Math.min(1, d.userData.dt * 1.6);
        if (d.userData.status === 'arrears') d.rotation.x = -k * Math.PI / 2; else d.scale.setScalar(Math.max(0.01, 1 - k));
        if (k >= 1 && d.userData.dt > (reduce ? 0 : 1.1)){ scene.remove(d); dying.splice(i, 1); } }
      // camera sway
      if (mode === 'hall' && !reduce) want.pos.x = Math.sin(t * 0.13) * 0.35;
      const k = snap || reduce ? 1 : Math.min(1, dt * 3.5); snap = false;
      cam.position.lerp(want.pos, k); target.lerp(want.tgt, k);
      if (Math.abs(cam.fov - want.fov) > 0.01){ cam.fov += (want.fov - cam.fov) * k; cam.updateProjectionMatrix(); }
      cam.lookAt(target);
      if (stage.clientWidth){ Toons.updateAll(cam); renderer.render(scene, cam); anchorBubble(); }
    }
    requestAnimationFrame(frame);
  }
  const tmpV = new T.Vector3();
  function step(p, dt, t){
    const u = p.userData;
    u.blink -= dt; if (u.blink < 0){ shut(p, true); if (u.blink < -0.13){ shut(p, false); u.blink = 2 + Math.random() * 4; } }
    if (u.wait > 0){
      u.wait -= dt; const k = 1 - Math.max(0, u.wait) / u.waitMax;
      if (u.react === 'nod'){ u.head.rotation.x = Math.sin(k * Math.PI * 4) * 0.2; p.position.y = Math.abs(Math.sin(k * Math.PI * 2)) * 0.04; }
      else if (u.react === 'shake'){ u.head.rotation.y = Math.sin(k * Math.PI * 5) * 0.32; u.armP[0].rotation.z = -Math.sin(k * Math.PI) * 0.35; u.armP[1].rotation.z = Math.sin(k * Math.PI) * 0.35; }
      else if (u.react === 'rummage'){ const w = Math.sin(k * Math.PI * 7); poseTo(u, w > 0 ? 1.2 : 0.35, w > 0 ? 0.35 : 1.2, dt * 2); u.head.rotation.x = 0.12; if (k > 0.7) Toons.hold(p, 'L', 'paper'); }
      else u.head.rotation.x = Math.sin(k * Math.PI * 2) * 0.08;
      if (u.wait <= 0){ u.head.rotation.set(0, 0, 0); u.armP[0].rotation.z = 0; u.armP[1].rotation.z = 0; p.position.y = 0; }
      return;
    }
    const tgt = u.via || u.t;
    tmpV.subVectors(tgt, p.position); tmpV.y = 0; const dist = tmpV.length();
    if (dist > 0.04){
      tmpV.normalize(); p.position.addScaledVector(tmpV, Math.min(dist, u.speed * dt));
      const want = Math.atan2(tmpV.x, tmpV.z); let dr = want - p.rotation.y; dr = Math.atan2(Math.sin(dr), Math.cos(dr)); p.rotation.y += dr * Math.min(1, dt * 10);
      const w = (t + u.phase) * u.speed * 3.6;
      u.legP[0].rotation.x = Math.sin(w) * 0.55; u.legP[1].rotation.x = -Math.sin(w) * 0.55;
      u.armP[0].rotation.x = -Math.sin(w) * 0.42; u.armP[1].rotation.x = Math.sin(w) * 0.42;
      if (u.knees){ u.knees[0].rotation.x = 0.06 + 0.6 * Math.max(0, Math.sin(w + 0.5)); u.knees[1].rotation.x = 0.06 + 0.6 * Math.max(0, -Math.sin(w + 0.5)); const e0 = 0; u.elbows[0].rotation.x = e0 - 0.32 * Math.max(0, Math.sin(w)); u.elbows[1].rotation.x = e0 - 0.32 * Math.max(0, -Math.sin(w)); }
      p.position.y = Math.abs(Math.cos(w)) * 0.035 * (u.bounce && !reduce ? 2.6 : 1);
      u.head.rotation.y *= 0.9; u.sway = 0;
      poseTo(u, u.tell === 'phone' ? 2.85 : u.huff ? 1.95 : 0, u.huff ? 1.95 : u.react === 'rummage' ? 1.2 : 0, dt);
    } else {
      if (u.via){ u.via = null; return; }
      if (u.patrol){ u.dwell -= dt; if (u.dwell < 0){ u.pi = (u.pi + 1) % u.patrol.length; u.t.copy(u.patrol[u.pi]); u.dwell = 3 + Math.random() * 3; } }
      if (u.visit){ const v = u.visit;
        if (!v.said){ v.said = true; Toons.say(p, v.line, v.tone, 4.2); Toons.emote(p, v.emote, 3); setFace(p, v.tone === 'good' ? 'smile' : v.tone === 'bad' ? (v.emote === 'anger' ? 'frown' : 'worried') : 'neutral'); }
        v.dwell -= dt; if (v.dwell < 0){ u.visit = null; u.t.copy(ENTRY); visitors.delete(p); leaving.push(p); } }
      for (const l of u.legP) l.rotation.x *= 0.8;
      if (u.knees){ for (const k of u.knees) k.rotation.x = k.rotation.x * 0.8 + 0.008; for (const e of u.elbows) e.rotation.x = e.rotation.x * 0.85; }
      u.armP[0].rotation.x = u.armP[0].rotation.x * 0.85 + Math.sin(t * 1.3 + u.phase) * 0.006; u.armP[1].rotation.x = u.armP[1].rotation.x * 0.85 - Math.sin(t * 1.3 + u.phase) * 0.006;
      p.position.y = 0;
      const fx = u.faceTo ? u.faceTo[0] : 0, fz = u.faceTo ? u.faceTo[1] : -1.75;
      const face = Math.atan2(fx - p.position.x, fz - p.position.z); let dr = face - p.rotation.y; dr = Math.atan2(Math.sin(dr), Math.cos(dr)); p.rotation.y += dr * Math.min(1, dt * 4);
      u.lookT -= dt; if (u.lookT < 0){ u.look = u.front ? (Math.random() - 0.5) * 0.25 : (Math.random() - 0.5) * 1.3; u.lookT = 1.4 + Math.random() * 3; }
      const [r, l] = u.role && u.role !== 'Customer' && u.role !== 'Inspector' && u.role !== 'Board member' ? [0, 0] : idlePose(p, u, dt, t);
      poseTo(u, r, l, dt);
      u.head.rotation.y += (u.look - u.head.rotation.y) * Math.min(1, dt * 2.5);
      u.head.rotation.x = Math.sin(t * 0.9 + u.phase) * 0.03;
    }
  }
  requestAnimationFrame(frame);

  // The executive meeting room. It stands well away from the hall and is drawn on demand as a still picture for the Team screen,
  // because that screen covers the live scene. Each adviser has a lamp on the table: green, amber or red as their worries grow.
  const room = new T.Group(); room.position.set(80, 0, 0); room.visible = false; scene.add(room);
  const rm = (g, m, x, y, z) => { const o = new T.Mesh(g, m); o.position.set(x, y, z); o.castShadow = true; o.receiveShadow = true; o.userData.legacy = true; room.add(o); return o; };
  const leather = M(0x5a3a2a, { roughness:0.5 }), RSTAT = { ok:'#71d49c', watch:'#d9ab4f', alarm:'#ff7a6c' };
  rm(new T.BoxGeometry(18, 0.1, 14), M(0x2a1d14, { roughness:0.55 }), 0, -0.05, 0);
  rm(new T.BoxGeometry(18, 5.2, 0.2), M(0x1f5246), 0, 2.6, -4.2);
  rm(new T.BoxGeometry(18, 1.2, 0.12), walnut, 0, 0.6, -4.06);
  rm(new T.BoxGeometry(7.2, 0.1, 2.0), walnut, 0, 0.8, -0.4);
  rm(new T.BoxGeometry(6.6, 0.74, 1.5), M(0x1c120c), 0, 0.37, -0.4);
  rm(new T.BoxGeometry(7.3, 0.03, 2.1), brass, 0, 0.74, -0.4);
  rm(new T.BoxGeometry(5.6, 0.06, 0.5), M(0xfff1d0, { emissive:0xffe2a8, emissiveIntensity:1.2 }), 0, 4.2, -0.4);
  const roomLight = new T.PointLight(0xffd9a0, 1.3, 22); roomLight.position.set(0, 3.8, 0.5); room.add(roomLight);
  const ROLE_X = [-2.4, -0.8, 0.8, 2.4], seatP = [], plateT = [], lamps = [];
  ['Finance director', 'Chief risk officer', 'Treasurer', 'Head of operations'].forEach((role, i) => {
    const x = ROLE_X[i], p = makePerson({ hue:[0.12, 0.58, 0.83, 0.31][i], staff:true, age:[52, 44, 38, 47][i] }); room.add(p); p.position.set(x, 0.24, -1.5); seatP.push(p);
    rm(new T.BoxGeometry(0.7, 0.9, 0.1), leather, x, 0.85, -2.05); rm(new T.BoxGeometry(0.8, 0.12, 0.8), leather, x, 0.4, -1.6);
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 64; const tx = new T.CanvasTexture(cv); tx.colorSpace = T.SRGBColorSpace; plateT.push({ cv, tx, role });
    const pl = new T.Mesh(new T.PlaneGeometry(1.2, 0.3), new T.MeshBasicMaterial({ map:tx })); pl.position.set(x, 1.0, -0.55); pl.rotation.x = -0.45; room.add(pl);
    const lm = M(0x71d49c, { emissive:0x71d49c, emissiveIntensity:1.4 }); rm(new T.SphereGeometry(0.09, 16, 12), lm, x, 0.9, -0.95).userData.legacy = false; lamps.push(lm);
  });
  const rwin = document.createElement('canvas'); rwin.width = 384; rwin.height = 256; const rwinT = new T.CanvasTexture(rwin); rwinT.colorSpace = T.SRGBColorSpace;
  const rwall = document.createElement('canvas'); rwall.width = 576; rwall.height = 320; const rwallT = new T.CanvasTexture(rwall); rwallT.colorSpace = T.SRGBColorSpace;
  rm(new T.BoxGeometry(3.5, 2.5, 0.08), M(0xd9ab4f, { metalness:0.4 }), -4.6, 2.7, -4.05);
  { const w = new T.Mesh(new T.PlaneGeometry(3.3, 2.3), new T.MeshBasicMaterial({ map:rwinT })); w.position.set(-4.6, 2.7, -3.99); w.userData.legacy = true; room.add(w); }
  rm(new T.BoxGeometry(4.0, 2.3, 0.08), M(0x111a18), 3.6, 2.8, -4.05);
  { const w = new T.Mesh(new T.PlaneGeometry(3.84, 2.14), new T.MeshBasicMaterial({ map:rwallT })); w.position.set(3.6, 2.8, -3.99); w.userData.legacy = true; room.add(w); }
  function drawRoom(f){
    const wx2 = rwin.getContext('2d'), wthr = sceneFacts().weather, g = wx2.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, wthr === 'rain' ? '#6c7a86' : wthr === 'snow' ? '#a9b6c2' : wthr === 'cloud' ? '#8fa3b3' : '#8fb7d6'); g.addColorStop(1, wthr === 'clear' ? '#e3eef3' : '#c9d2d8');
    wx2.fillStyle = g; wx2.fillRect(0, 0, 384, 256);
    wx2.fillStyle = '#1b2a2c'; [[0, 150, 40, 106], [48, 120, 56, 136], [112, 160, 36, 96], [156, 100, 60, 156], [226, 140, 44, 116], [276, 110, 56, 146], [338, 150, 46, 106]].forEach(r => wx2.fillRect(r[0], r[1], r[2], r[3]));
    wx2.fillStyle = 'rgba(255,214,140,.8)'; for (let i = 0; i < 26; i++) wx2.fillRect(8 + (i * 37) % 360, 130 + (i * 23) % 110, 5, 7);
    if (wthr === 'rain'){ wx2.strokeStyle = 'rgba(205,225,240,.7)'; wx2.lineWidth = 2; wx2.beginPath(); for (let i = 0; i < 50; i++){ const x = (i * 31) % 384, y = (i * 67) % 256; wx2.moveTo(x, y); wx2.lineTo(x - 6, y + 22); } wx2.stroke(); }
    if (wthr === 'snow'){ wx2.fillStyle = '#fff'; for (let i = 0; i < 40; i++){ wx2.beginPath(); wx2.arc((i * 53) % 384, (i * 41) % 256, 2 + i % 3, 0, 7); wx2.fill(); } }
    wx2.strokeStyle = '#d9ab4f'; wx2.lineWidth = 5; wx2.beginPath(); wx2.moveTo(192, 0); wx2.lineTo(192, 256); wx2.moveTo(0, 128); wx2.lineTo(384, 128); wx2.stroke(); rwinT.needsUpdate = true;
    const c = rwall.getContext('2d'); c.fillStyle = '#0d1f1b'; c.fillRect(0, 0, 576, 320);
    c.fillStyle = '#d9ab4f'; c.font = '800 26px Archivo, Arial Narrow, sans-serif'; c.textAlign = 'left'; c.textBaseline = 'alphabetic'; c.fillText('BOARD PACK', 24, 42);
    c.fillStyle = '#94aea5'; c.font = '500 20px "IBM Plex Mono", monospace'; c.textAlign = 'right'; c.fillText(f.board ? 'BOARD: ' + f.board.toUpperCase() : MONTHS[Math.min(S.month, 11)].toUpperCase() + ' ' + S.year, 552, 42);
    f.gauges.slice(0, 4).forEach((gg, i) => { const y = 78 + i * 58; c.textAlign = 'left'; c.fillStyle = '#e8efe9'; c.font = '600 22px Archivo, Arial Narrow, sans-serif'; c.fillText(gg.label.toUpperCase(), 24, y + 18); c.textAlign = 'right'; c.fillStyle = RSTAT[gg.status]; c.font = '600 26px "IBM Plex Mono", monospace'; c.fillText(gg.shown, 552, y + 18); c.fillStyle = 'rgba(148,174,165,.25)'; c.fillRect(24, y + 28, 528, 8); c.fillStyle = RSTAT[gg.status]; c.fillRect(24, y + 28, 528 * gg.fill, 8); });
    rwallT.needsUpdate = true;
    f.seats.forEach((s, i) => { const { cv, tx, role } = plateT[i], x = cv.getContext('2d'); x.fillStyle = '#e9e3d2'; x.fillRect(0, 0, 256, 64); x.fillStyle = '#1b1712'; x.font = '700 18px Archivo, Arial Narrow, sans-serif'; x.textAlign = 'left'; x.textBaseline = 'middle'; x.fillText(role.toUpperCase(), 52, 24); x.fillStyle = '#5a5040'; x.font = '500 17px "IBM Plex Mono", monospace'; x.fillText(s.status === 'ok' ? 'No concerns' : s.status === 'watch' ? 'Watching' : 'Alarmed', 52, 48);
      // the status is a shape as well as a colour: a tick, an exclamation mark or a cross in a disc
      x.beginPath(); x.arc(25, 32, 18, 0, Math.PI * 2); x.fillStyle = RSTAT[s.status]; x.fill(); x.strokeStyle = '#1b1712'; x.lineWidth = 2.5; x.stroke();
      x.strokeStyle = '#1b1712'; x.lineWidth = 4.5; x.lineCap = 'round'; x.beginPath();
      if (s.status === 'ok'){ x.moveTo(16, 33); x.lineTo(23, 40); x.lineTo(35, 25); } else if (s.status === 'watch'){ x.moveTo(25, 22); x.lineTo(25, 34); x.moveTo(25, 42); x.lineTo(25, 42.5); } else { x.moveTo(18, 25); x.lineTo(32, 39); x.moveTo(32, 25); x.lineTo(18, 39); }
      x.stroke(); tx.needsUpdate = true;
      lamps[i].color.set(RSTAT[s.status]); lamps[i].emissive.set(RSTAT[s.status]); setFace(seatP[i], s.status === 'alarm' ? 'worried' : s.status === 'watch' ? 'neutral' : 'smile'); });
  }
  const cam2 = new T.PerspectiveCamera(46, 2.4, 0.1, 60);

  // ---------- Blender models ----------
  // web/models.js (built by `npm run models` from blender/*.py) holds the hall and a library of parts as glTF. Parsing is
  // quick but asynchronous, so the drawn hall above stands in for the first moment; then it hides and the models take over.
  // Live things keep working: the game's canvases are put on the model's boards, posters, windows and screens; the vault
  // wheel and clock hands turn on the model's pivots; people, coins, gilts and the loan town get the modelled parts.
  function b64(s){ const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; }
  // The packer stores the parts quantised, with the scale back to metres on each node, so bake that into plain float geometry.
  function bare(o){
    const src = o.geometry, g = new T.BufferGeometry();
    const fl = at => {     // r128's getX returns the stored integer, so undo the normalisation here
      const a = at.isInterleavedBufferAttribute ? at.data.array : at.array, n = at.count, k = at.itemSize, out = new Float32Array(n * k);
      const d = !at.normalized ? 1 : a instanceof Int8Array ? 127 : a instanceof Uint8Array ? 255 : a instanceof Int16Array ? 32767 : a instanceof Uint16Array ? 65535 : 1;
      const get = [at.getX, at.getY, at.getZ, at.getW];
      for (let i = 0; i < n; i++) for (let j = 0; j < k; j++) out[i * k + j] = Math.max(-1, get[j].call(at, i) / d);
      return new T.BufferAttribute(out, k); };
    g.setAttribute('position', fl(src.attributes.position));
    if (src.attributes.normal) g.setAttribute('normal', fl(src.attributes.normal));
    if (src.attributes.uv) g.setAttribute('uv', fl(src.attributes.uv));
    if (src.attributes.color) g.setAttribute('color', fl(src.attributes.color));
    if (src.index) g.setIndex(new T.BufferAttribute(new Uint32Array(src.index.array), 1));
    g.applyMatrix4(o.matrixWorld);
    if (!src.attributes.normal) g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
  function useParts(gl){
    const P = {}; gl.scene.updateMatrixWorld(true); gl.scene.traverse(o => { if (o.isMesh && o.name.startsWith('P_')) P[o.name.slice(2)] = bare(o); });
    const swap = new Map(), put = (old, k) => { if (P[k]){ swap.set(old, P[k]); return P[k]; } return old; };
    for (const k of Object.keys(TG)) TG[k] = put(TG[k], k);
    coinG = put(coinG, 'coin'); coins.geometry = coinG;
    if (P.gilt) gilts.geometry = P.gilt;
    scene.traverse(o => { if (o.isMesh && swap.has(o.geometry)) o.geometry = swap.get(o.geometry); });
  }
  function useHall(gl){
    const root = gl.scene, by = n => root.getObjectByName(n);
    const flat = t => { t.flipY = false; t.needsUpdate = true; return t; };     // glTF texture coordinates run top-down
    const put = (n, m) => { const o = by(n); if (o) o.material = m; };
    put('BoardCal', M(0xffffff, { map:flat(bCal.t), roughness:0.7, emissive:0xffffff, emissiveMap:bCal.t, emissiveIntensity:0.35 }));
    put('BoardRate', M(0xffffff, { map:flat(bRate.t), roughness:0.7, emissive:0xffffff, emissiveMap:bRate.t, emissiveIntensity:0.35 }));
    put('BoardSign', M(0xffffff, { map:flat(bSign.t), roughness:0.7, emissive:0xffffff, emissiveMap:bSign.t, emissiveIntensity:0.35 }));
    for (const [n, p] of [['PosterSave', pSave], ['PosterFix', pFix], ['PosterScam', pScam]]) put(n, M(0xffffff, { map:flat(p.t), roughness:0.8 }));
    flat(wtex); for (const i of [0, 1, 2, 3]) put('Window' + i, winMat);
    put('DoorOutside', new T.MeshBasicMaterial({ map:wtex, toneMapped:false }));
    put('LoungeScreen', M(0xffffff, { map:flat(mtex), emissive:0xffffff, emissiveMap:mtex, emissiveIntensity:0.5, roughness:0.6 }));
    put('RoomWindow', new T.MeshBasicMaterial({ map:flat(rwinT) })); put('RoomBoard', new T.MeshBasicMaterial({ map:flat(rwallT) }));
    put('TellerScreen', screenMat); put('AnalystScreen', screenMat); put('Beacon', beaconMat);
    put('AppFace', M(0xffffff, { emissive:0x2a8a6a, emissiveIntensity:0.9 }));
    root.traverse(o => {
      if (!o.isMesh) return;
      o.receiveShadow = true;
      o.castShadow = !o.material.transparent && !/Floor|Rug|Wall|Dado|Window|Door|Poster|Board|Screen|Glass/.test(o.name);
      if (o.material.name === 'Wall' && !wallMats.includes(o.material)) wallMats.push(o.material);
      if (PAINT[o.material.name] && !PAINT[o.material.name].includes(o.material)){ o.material.userData.c0 = o.material.color.clone(); PAINT[o.material.name].push(o.material); }
      const mn = o.material.name || '';
      o.material.envMapIntensity = /Brass|Frame|Steel/.test(mn) ? 1.0 : /Floor|RoomFloor/.test(mn) ? 0.3 : /Stone|CounterTop|Glass/.test(mn) ? 0.6 : 0.45;
      if (mn === 'Floor'){ o.material.roughness = 0.42; if (!floorMat){ floorMat = o.material; floorMat.userData.map0 = floorMat.map; } }
    });
    const hallG = by('Hall'), frontG = by('Front'), loungeG = by('Lounge'), roomG = by('Room'), anG = by('AnalystDesk'), appG = by('AppStand');
    if (!hallG || !frontG) return;
    scene.traverse(o => { if (o.userData.legacy) o.visible = false; });
    scene.add(hallG); front.add(frontG);
    if (loungeG){ loungeG.position.set(0, 0, 0); lounge.add(loungeG); }
    if (roomG){ roomG.position.set(0, 0, 0); room.add(roomG); }
    if (anG){ scene.add(anG); anDesk = anScreen = anG; }
    if (appG){ scene.add(appG); appStand = appFace = appG; }
    doorPivot = by('VaultDoorPivot') || doorPivot; wheel = by('VaultWheel') || wheel;
    minute = by('ClockMinute') || minute; hour = by('ClockHour') || hour;
    modelOn = true;
    if (anG) anG.visible = false; if (appG) appG.visible = false;
    if (S){ atmosphere(); drawWindow(); drawPosters(); } paintHall();
  }
  (function loadModels(){
    const MD = window.BANK_MODELS; if (!MD || !T.GLTFLoader) return;
    const loader = new T.GLTFLoader(); if (window.MeshoptDecoder) loader.setMeshoptDecoder(MeshoptDecoder);
    const parse = (s, use) => { try { loader.parse(b64(s), '', use, e => console.warn('model', e)); } catch (e) { console.warn('model', e); } };
    parse(MD.parts, useParts); parse(MD.hall, useHall);
  })();

  return {
    setPaused(v){ paused = !!v; if (!paused) last = performance.now(); },
    // for tests and the demo film: who is in the hall, and where a person is on the screen (in page coordinates)
    get debug(){ return { folk, people, extras, visitors, inspector, boardP, mode,
      screen(p, f = 0.6){ const v = p.getWorldPosition(new T.Vector3()); v.y += 1.95 * p.scale.y * f; v.project(cam); const r = canvas.getBoundingClientRect(); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; } }; },
    get isPaused(){ return paused; },
    sync(){
      tellers[0].visible = owned('cashier'); paintWalls();
      coins.count = Math.round(clamp(S.cash / 22, 0, COINS));
      gilts.count = Math.round(clamp(giltBook() / 120, 0, GMAX));
      // town
      const want = new Map();
      const legacyN = Math.ceil(S.legacy / 1200); for (let i = 0; i < legacyN; i++) want.set('L' + i, { kind:'legacy', status:'legacy' });
      for (const l of S.loans) want.set('N' + l.id, { kind: l.kind, status: l.status });
      for (const [id, g] of town) if (!want.has(id)){ town.delete(id); const s = slots.find(s => s.used === id); if (s) s.used = null; if (id[0] === 'N'){ g.userData.dt = 0; g.rotation.z = 0; dying.push(g); } else scene.remove(g); }
      for (const [id, w] of want){
        let g = town.get(id);
        if (!g){ const s = slots.find(s => !s.used); if (!s) continue; s.used = id; g = makeBuilding(w.kind, w.status); g.position.set(s.x, 0.9, s.z); g.rotation.order = 'YXZ'; g.rotation.y = ((s.x * 13 + s.z * 7) % 1) * 0.3; scene.add(g); town.set(id, g); if (id[0] === 'N'){ g.userData.pop = 0; g.rotation.x = -Math.PI / 2; } }
        if (w.kind !== 'legacy' && g.userData.roof && w.kind !== 'personal' && w.kind !== 'card') g.userData.roof.material = roofs[w.status] || roofs.current;
        g.userData.status = w.status;
      }
    },
    boards(){
      atmosphere(); lounge.visible = !!S.wm; drawMarket(); drawWindow(); drawPosters();
      drawBoard(bCal, String(S.year), MONTHS[Math.min(S.month, 11)].slice(0, 3).toUpperCase(), S.weeks && !S.over ? `WEEK ${S.wk + 1} OF 4 · MONTH ${Math.min(S.month + 1, 12)}` : `MONTH ${Math.min(S.month + 1, 12)} OF 12`);
      drawBoard(bRate, 'BANK RATE', S.base.toFixed(2) + '%', `SAVERS ${S.savRate.toFixed(2)}%`);
      drawSign();
    },
    setCard(instant){
      atmosphere();
      // who should be in the hall: upcoming physical cards from qi
      const upcoming = counterQueue().slice(0, QUEUE.length);
      const ids = new Set(upcoming.map(pkey));
      for (const [id, p] of people) if (!ids.has(id)){ people.delete(id); const u = p.userData; u.t.copy(ENTRY); u.via = null; u.front = false; leaving.push(p);
        // ran out of time at the counter: they leave in a huff, and you can see it
        if (u.cc && u.cc.done === 'walked' && !instant){ setFace(p, 'frown'); Toons.emote(p, 'anger', 2.2); setTell(p, null); u.huff = true; u.speed = (u.pace || 2.4) * 1.2; } }
      const winter = [10, 11, 0, 1].includes(S.month), season = seasonNow();
      upcoming.forEach((c, slot) => {
        let p = people.get(pkey(c)); const q = QUEUE[slot];
        // the face as the player sees it (a returning face comes back a little changed: see shownWho in ui.js)
        const who = typeof shownWho === 'function' ? shownWho(c) : c.who, lk = who.look ? JSON.stringify(who.look) : '';
        if (p && p.userData.lk !== lk){ const old = p; p = null; people.delete(pkey(c)); p = makePerson({ hue:c.who.hue, age:c.who.age, winter, season, who, card:c }); p.position.copy(old.position); p.rotation.copy(old.rotation); p.userData.t.copy(old.userData.t); drop(old); people.set(pkey(c), p); p.userData.lk = lk; }
        if (!p){ p = makePerson({ hue:c.who.hue, age:c.who.age, winter, season, who, card:c }); p.userData.lk = lk; if (instant) p.position.set(q[0], 0, q[1]); else { p.position.copy(ENTRY); p.userData.via = LANE_IN.clone(); } people.set(pkey(c), p); }
        p.userData.cc = c; p.userData.t.set(q[0], 0, q[1]); p.userData.speed = p.userData.pace || 2.4; p.userData.front = slot === 0;
        setTell(p, tellOf(c, slot));
        const tm = p.userData.temper;
        setFace(p, slot === 0 && (WORRIED[c.kind] || tm === 'anxious' || tm === 'flustered') ? 'worried' : tm === 'cheerful' || tm === 'chatty' ? 'smile' : tm === 'brisk' && slot > 1 ? 'frown' : 'neutral');
      });
      hallCast(); spot();
      alarmOn = S.queue.some(c => !c.done && ['fraud','aml','sanctions','liqshock','outage','funding','capital'].includes(c.kind));
    },
    react(c, style, d, k){
      const p = people.get(pkey(c));
      if (p){
        people.delete(pkey(c)); const u = p.userData; u.front = false; u.t.copy(ENTRY); u.via = LANE_OUT.clone(); leaving.push(p); lastServed = p;
        if (k === 'verify' && c.h && c.h.imp){          // the impostor is found out and bolts for the door
          setFace(p, 'worried'); Toons.emote(p, 'exclaim', 1.6); setTell(p, null); u.react = null; u.wait = 0; u.speed = 5.2; u.via = null; return;
        }
        setFace(p, style === 'go' ? 'smile' : style === 'no' ? 'frown' : 'neutral');
        u.react = style === 'go' ? 'nod' : style === 'no' ? 'shake' : k === 'docs' ? 'rummage' : 'hm'; u.wait = u.waitMax = reduce ? 0.01 : k === 'docs' ? 1.6 : 1.15;
        u.speed = style === 'no' ? 1.8 : 2.6;
        if (style === 'go'){ u.bounce = true; Toons.emote(p, 'heart', 2.2); }
        if (style === 'no'){ const t = u.temper; Toons.emote(p, ['brisk', 'proud', 'wary', 'flustered'].includes(t) ? 'anger' : 'sweat', 2.2); u.huff = ['brisk', 'proud', 'wary'].includes(t); }
        if (k === 'docs') Toons.emote(p, 'question', 1.4);
        if (style !== 'go' && u.tell === 'relaxed') setTell(p, null);
      }
      if (d > 0.4) rain(Math.min(14, 3 + Math.round(d)));
      if (d < -0.4) flashT = 1;
    },
    monthTurn(){ vaultSpin = reduce ? 0 : 1.6; },
    // the bank's name and colour scheme: the sign, the hall's paint and trim, and the staff's uniforms
    brand(b){
      const nb = { name: (b && b.name) || 'Counting House', scheme: (b && b.scheme) || 'heritage' }, newScheme = nb.scheme !== brandNow.scheme;
      if (!newScheme && nb.name === brandNow.name) return;
      brandNow = nb; drawSign(); paintHall(); if (newScheme) restaff();
    },
    visit(events){ try { visit(events); } catch (e) { console.warn('visit', e); } },
    // the trainer's face for the notes on the desk: the same cashier who stands at the middle window
    trainer(){ if (!portraits.has('trainer')) try { portraits.set('trainer', Toons.portrait(specFor({ hue: 0.913, staff:true, age:40 }))); } catch (e) { return null; } return portraits.get('trainer'); },
    boardroom(w = 960, h = 400){
      try {
        const f = roomFacts(); drawRoom(f); room.visible = true; cam2.aspect = w / h; cam2.updateProjectionMatrix(); cam2.position.set(80, 2.0, 3.3); cam2.lookAt(80, 1.35, -1.8);
        // the advisers who are worried say so, in a bubble over their seat
        const notes = advisers(), said = [];
        f.seats.forEach((st, i) => { if (st.status === 'ok') return; const n = notes.find(x => x.role === st.role && x.tone === 'alarm') || notes.find(x => x.role === st.role && x.tone === 'warn'); if (!n) return;
          let t = String(n.text).split(/(?<=[.!?])\s/)[0]; if (t.length > 46){ t = t.slice(0, 44); t = t.slice(0, t.lastIndexOf(' ')) + '…'; }
          Toons.say(seatP[i], t, st.status === 'alarm' ? 'bad' : null, 60, h / 400 * 1.25); said.push(seatP[i]); });
        Toons.updateAll(cam2, true); for (const p of said) if (p.userData.bub) p.userData.bub.s.position.y += (said.indexOf(p) % 2) * 0.55;
        const cw = stage.clientWidth, ch = stage.clientHeight; renderer.setSize(w, h, false); renderer.render(scene, cam2); const u = canvas.toDataURL('image/jpeg', 0.82);
        for (const p of said) Toons.say(p, null);
        room.visible = false; if (cw && ch) renderer.setSize(cw, ch, false); snap = true; return u;
      } catch (e) { room.visible = false; for (const p of seatP) Toons.say(p, null); return null; }
    },
    portrait(who){
      if (!who) return null;
      const key = who.name + ':' + who.hue + ':' + who.age + ':' + JSON.stringify(who.look || null);
      if (portraits.has(key)) return portraits.get(key);
      try {
        const u = Toons.portrait(specFor({ hue:who.hue, age:who.age, who }));
        if (portraits.size > 120) portraits.delete(portraits.keys().next().value);
        portraits.set(key, u); return u;
      } catch (e) { return null; }
    },
    setView(m, instant){ if (m !== mode){ mode = m; preset(); spot(); if (instant) snap = true; } },
    snapshot(){ try { const pm = mode; mode = 'hall'; preset(); cam.aspect = 1.6; cam.position.copy(want.pos); target.copy(want.tgt); cam.fov = 46; cam.updateProjectionMatrix(); cam.lookAt(target); const w = stage.clientWidth, h = stage.clientHeight; renderer.setSize(960, 600, false); Toons.updateAll(cam, true); renderer.render(scene, cam); const u = canvas.toDataURL('image/jpeg', 0.8); renderer.setSize(w, h, false); cam.aspect = w / h; mode = pm; preset(); snap = true; return u; } catch (e) { return null; } },
  };
})();
