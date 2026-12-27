// People as 2D cartoons in the 3D hall: paper-doll cut-outs that turn to face the camera.
//
//   Toons.make(spec)          a Group for one person (spec: { sex:'F'|'M', age, build:0|1|2, ht, skin, hair, eye, hairStyle,
//                             beard, hat, hatCol, specs, frame, outfit, top, legs, skirt, sleeves, tie, badge, stick, bag, bagCol,
//                             lanyard, scarf, seed }, colours as 0xRRGGBB)
//   Toons.update(g, camera)   turn the cut-out to the camera, pick the front, back or side drawings, and pose the parts from
//                             the joints in g.userData.b (legs, knees, arms, elbows, head: plain Object3Ds whose rotations the
//                             game animates, the same joints the 3D figures had)
//   Toons.face(g, f)          'neutral' | 'smile' | 'frown' | 'worried';  Toons.blink(g, on)
//   Toons.portrait(spec)      an ID photo (data URL) drawn in the same style
//   Toons.emote(g, kind)      a little sign over the head: sweat, anger, note, question, exclaim, heart, dots
//   Toons.think(g, mood)      a thought bubble with a face: happy, meh, cross
//   Toons.hold(g, hand, prop) put a phone, paper or clipboard in the 'R' or 'L' hand (null to put it away)
//   Toons.say(g, text, tone)  a paper speech bubble over the head, the same size on screen wherever they stand
// Arms take an extra pose in b.armR.userData.up / b.armL.userData.up: how far the arm turns in and up across the body
// (0.35 wringing hands, 1.2 holding something in front, 1.95 across the chest, 2.75 a phone to the ear, -0.45 hands on hips).
//
// Each person's parts are drawn once, with canvas paths, into one small texture: a head for each expression, front, back and
// side views of the head and body, an arm, a leg, and any hair that falls behind, skirt, bag or stick. The person is then one
// mesh of a dozen textured quads whose corners are recomputed each frame (one draw call, no 3D geometry).
(function(){
  const T = window.THREE;
  const S = 240;                         // texture pixels per metre
  const OL = '#2b211c', LW = 0.012;      // outline colour and width (metres)
  const BORDER = 5;                      // the white die-cut paper border round every piece, in texture pixels
  const all = new Set();
  let light = 1, reduced = false;

  const rgb = (hex, k = 1, toward = null, t = 0) => {
    let r = (hex >> 16) & 255, g = (hex >> 8) & 255, b = hex & 255;
    if (toward != null){ r += (((toward >> 16) & 255) - r) * t; g += (((toward >> 8) & 255) - g) * t; b += ((toward & 255) - b) * t; }
    return `rgb(${Math.min(255, r * k) | 0},${Math.min(255, g * k) | 0},${Math.min(255, b * k) | 0})`;
  };
  const hash = s => { let sd = Math.floor(Math.abs(s) * 1e6) % 2147483646 + 1; return () => (sd = sd * 16807 % 2147483647) / 2147483647; };

  // ---------------------------------------------------------------- drawing kit (metres, y up)
  function ink(x, fill, line = true, lw = LW){ if (fill){ x.fillStyle = fill; x.fill(); } if (line){ x.lineWidth = lw; x.strokeStyle = OL; x.lineJoin = 'round'; x.lineCap = 'round'; x.stroke(); } }
  function ell(x, cx, cy, rx, ry, rot = 0){ x.beginPath(); x.ellipse(cx, cy, Math.abs(rx), Math.abs(ry), rot, 0, Math.PI * 2); }
  function poly(x, pts, close = true){ x.beginPath(); x.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) x.lineTo(pts[i][0], pts[i][1]); if (close) x.closePath(); }
  function smooth(x, pts, close = true){      // a closed curve through the points (quadratic midpoints)
    const n = pts.length; x.beginPath();
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const s0 = close ? mid(pts[n - 1], pts[0]) : pts[0]; x.moveTo(s0[0], s0[1]);
    for (let i = close ? 0 : 1; i < (close ? n : n - 1); i++){ const m = mid(pts[i], pts[(i + 1) % n]); x.quadraticCurveTo(pts[i][0], pts[i][1], m[0], m[1]); }
    if (!close) x.lineTo(pts[n - 1][0], pts[n - 1][1]); else x.closePath();
  }
  function line(x, pts, lw = LW, col = OL){ x.beginPath(); x.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) x.lineTo(pts[i][0], pts[i][1]); x.lineWidth = lw; x.strokeStyle = col; x.lineCap = 'round'; x.lineJoin = 'round'; x.stroke(); }
  function curve(x, a, c, b, lw = LW, col = OL){ x.beginPath(); x.moveTo(a[0], a[1]); x.quadraticCurveTo(c[0], c[1], b[0], b[1]); x.lineWidth = lw; x.strokeStyle = col; x.lineCap = 'round'; x.stroke(); }
  // shade the left part of whatever path is current, as a cel shadow
  function cel(x, x0, x1, y0, y1, col){ x.save(); x.clip(); x.fillStyle = col; x.fillRect(x0, y0, x1 - x0, y1 - y0); x.restore(); }

  // ---------------------------------------------------------------- the look, from the spec
  function look(spec){
    const p = Object.assign({ sex:'M', age:38, build:1, skin:0xd9a98c, hair:0x3a2a1e, eye:'brown', outfit:'casual', top:0x3b62a8, legs:0x2a2f3a, sleeves:'long', shoes:0x231a14 }, spec);
    p.f = p.sex === 'F';
    p.bw = [0.85, 1, 1.24][p.build == null ? 1 : p.build] * (p.f ? 0.95 : 1) * 1.14;
    p.old = p.age > 58; p.mid = p.age > 42;
    p.eyeC = { brown:0x5b3a22, dark:0x2a1a12, hazel:0x7a5a2a, green:0x4f7a3a, blue:0x3e6a9a, grey:0x6a7a84 }[p.eye] || 0x4a2f1f;
    p.jacket = ['suit', 'cardigan', 'hoodie', 'chef'].includes(p.outfit);
    p.sleeveC = p.outfit === 'chef' ? 0xf2f0ea : p.top;
    p.shirtC = p.outfit === 'suit' || p.outfit === 'cardigan' ? 0xf2f0ea : p.top;
    p.long = p.sleeves !== 'short' || p.jacket || p.outfit === 'hivis';
    p.wrapped = p.hat === 'hijab' || p.hat === 'turban';
    p.hairBack = !p.wrapped && ['long', 'braids'].includes(p.hairStyle) || p.hat === 'hijab';
    // what each hand carries when nothing else is put in it
    p.hands = { R: p.stick ? 'stick' : null, L: p.bag === 1 ? 'bag' : null };
    if (p.umbrella){ if (!p.hands.L) p.hands.L = 'umbrella'; else if (!p.hands.R) p.hands.R = 'umbrella'; else p.umbrella = false; }
    if (p.clipboard && !p.hands.L) p.hands.L = 'clipboard';
    if (p.xmas && (p.jacket || p.outfit === 'hivis' || p.outfit === 'chef' || p.outfit === 'scrubs')) p.xmas = false;
    return p;
  }

  // ---------------------------------------------------------------- heads
  const FY = 0.175;                       // face centre above the neck base
  function faceDims(p){ return { fw: p.f ? 0.091 : 0.099, fh: 0.12, jaw: p.f ? 0.42 : 0.62 }; }
  function headPath(x, p){
    const { fw, fh, jaw } = faceDims(p);
    x.beginPath(); x.moveTo(-fw, FY + 0.02);
    x.bezierCurveTo(-fw, FY + fh * 1.12, fw, FY + fh * 1.12, fw, FY + 0.02);
    x.bezierCurveTo(fw, FY - fh * 0.5, fw * jaw, FY - fh, 0, FY - fh);
    x.bezierCurveTo(-fw * jaw, FY - fh, -fw, FY - fh * 0.5, -fw, FY + 0.02); x.closePath();
  }
  function neck(x, p){ poly(x, [[-0.04, 0.035], [0.04, 0.035], [0.038, 0.1], [-0.038, 0.1]]); ink(x, rgb(p.skin, 0.86)); }
  function hairMass(x, p, back){
    // the hair behind the face (front view) or all of it (back view)
    const { fw, fh } = faceDims(p), H = rgb(p.hair), st = p.hairStyle;
    if (!st || p.wrapped) return;
    if (st === 'bald' || st === 'receding'){
      if (back){
        x.save(); headPath(x, p); x.clip();
        if (st === 'receding'){            // a full back of hair with a thinning crown
          x.fillStyle = H; x.fillRect(-0.2, FY - 0.05, 0.4, 0.3);
          ell(x, 0, FY + fh * 0.82, fw * 0.55, fh * 0.32); x.fillStyle = rgb(p.skin, 0.95); x.fill();
        } else {                           // a horseshoe: an arch of hair over the back of the skull, down to the nape
          x.beginPath(); x.moveTo(-fw - 0.02, FY - 0.005); x.lineTo(-fw - 0.02, FY + 0.035); x.quadraticCurveTo(-fw * 0.6, FY + 0.0, 0, FY + 0.0); x.quadraticCurveTo(fw * 0.6, FY + 0.0, fw + 0.02, FY + 0.035); x.lineTo(fw + 0.02, FY - 0.005); x.quadraticCurveTo(fw * 0.6, FY - 0.035, 0, FY - 0.035); x.quadraticCurveTo(-fw * 0.6, FY - 0.035, -fw - 0.02, FY - 0.005); x.closePath();
          x.fillStyle = H; x.fill();
        }
        if (st === 'receding') for (let k = -5; k <= 5; k++) line(x, [[k * 0.016, FY - 0.045 + Math.abs(k) * 0.002], [k * 0.017, FY - 0.02 + Math.abs(k) * 0.001]], 0.003, rgb(p.hair, 0.72));
        x.restore();
        if (st === 'bald'){ x.save(); headPath(x, p); x.clip(); x.beginPath(); x.moveTo(-fw - 0.02, FY - 0.005); x.lineTo(-fw - 0.02, FY + 0.035); x.quadraticCurveTo(-fw * 0.6, FY + 0.0, 0, FY + 0.0); x.quadraticCurveTo(fw * 0.6, FY + 0.0, fw + 0.02, FY + 0.035); x.lineTo(fw + 0.02, FY - 0.005); x.quadraticCurveTo(fw * 0.6, FY - 0.035, 0, FY - 0.035); x.quadraticCurveTo(-fw * 0.6, FY - 0.035, -fw - 0.02, FY - 0.005); x.closePath(); x.lineWidth = 0.005; x.strokeStyle = rgb(p.hair, 0.55); x.stroke(); x.restore(); }
        return;
      }
      for (const s of [-1, 1]){ ell(x, s * (fw - 0.004), FY + 0.005, 0.022, 0.045); ink(x, H); } return; }
    if (st === 'curly'){ if (back){ ell(x, 0, FY + 0.02, fw + 0.02, fh + 0.02); ink(x, H); } const n = 13; x.beginPath(); for (let i = 0; i <= n; i++){ const a = Math.PI * (1.08 - i / n * 1.16); x.moveTo(Math.cos(a) * (fw + 0.01) + 0.036, FY + 0.03 + Math.sin(a) * (fh + 0.01)); x.arc(Math.cos(a) * (fw + 0.01), FY + 0.03 + Math.sin(a) * (fh + 0.01), 0.036, 0, Math.PI * 2); } ink(x, H); return; }
    const down = { long: FY - fh - 0.02, bob: FY - fh + 0.015, pixie: FY - 0.02, short: FY - 0.02, crop: FY - 0.01, bun: FY - 0.03, ponytail: FY - 0.03, braids: FY - 0.03 }[st] ?? FY;
    const wide = { long: 0.02, bob: 0.028, pixie: 0.014, short: 0.01, crop: 0.006 }[st] ?? 0.008;
    x.beginPath(); x.moveTo(-fw - wide, down);
    x.bezierCurveTo(-fw - wide - 0.01, FY + fh * 1.35, fw + wide + 0.01, FY + fh * 1.35, fw + wide, down);
    if (back) x.quadraticCurveTo(0, down - 0.02, -fw - wide, down); else x.lineTo(-fw - wide, down);
    ink(x, H);
    if (st === 'bun'){ ell(x, 0, FY + fh + 0.035, 0.045, 0.038); ink(x, H); }
  }
  function fringe(x, p){
    const { fw, fh } = faceDims(p), H = rgb(p.hair), st = p.hairStyle, top = FY + fh * 1.06;
    if (!st || p.wrapped || st === 'bald') return;
    if (st === 'receding'){ x.save(); headPath(x, p); x.clip(); ell(x, 0, top + 0.004, fw * 0.42, 0.016); x.fillStyle = H; x.fill(); x.restore(); return; }
    if (st === 'curly') return;
    const hl = st === 'crop' ? FY + 0.085 : st === 'pixie' ? FY + 0.045 : FY + 0.065;
    const pts = [[-fw - 0.004, FY + 0.02], [-fw * 1.02, top - 0.02], [-fw * 0.5, top + 0.014], [fw * 0.4, top + 0.016], [fw * 1.02, top - 0.02], [fw + 0.004, FY + 0.02]];
    if (st === 'pixie') pts.push([fw * 0.9, hl], [fw * 0.55, hl + 0.015], [fw * 0.3, hl - 0.005], [0, hl + 0.012], [-fw * 0.35, hl - 0.01], [-fw * 0.7, hl + 0.01]);
    else if (st === 'long' || st === 'bob'){ pts.push([fw * 0.9, hl - 0.005], [0.01, hl + 0.03], [-fw * 0.15, top - 0.01], [-fw * 0.9, hl - 0.005]); }
    else pts.push([fw * 0.85, hl], [fw * 0.2, hl + 0.012], [-fw * 0.4, hl - 0.004], [-fw * 0.85, hl + 0.004]);
    smooth(x, pts); ink(x, H);
    if (st === 'short' || st === 'crop'){ curve(x, [-fw * 0.3, top - 0.004], [-fw * 0.35, hl + 0.02], [-fw * 0.25, hl + 0.006], 0.006, rgb(p.hair, 0.7)); }
  }
  function brows(x, p, f){
    const H = rgb(p.hair, p.old ? 0.9 : 0.8);
    for (const s of [-1, 1]){
      const inner = f === 'frown' ? -0.012 : f === 'worried' ? 0.012 : 0, lift = f === 'smile' ? 0.005 : 0;
      const y = FY + 0.05 + lift;
      x.beginPath(); x.moveTo(s * 0.016, y + inner); x.quadraticCurveTo(s * 0.04, y + 0.011 + inner * 0.3, s * 0.064, y - 0.002);
      x.lineWidth = p.f ? 0.009 : 0.013; x.strokeStyle = H; x.lineCap = 'round'; x.stroke();
    }
  }
  function eyes(x, p, f, shut){
    // tall dark ovals with a shine, tinted by eye colour; closed or smiling eyes are arcs
    for (const s of [-1, 1]){
      const cx = s * 0.035, cy = FY + 0.012;
      if (shut){ curve(x, [cx - 0.014, cy - 0.002], [cx, cy - 0.012], [cx + 0.014, cy - 0.002], 0.008); continue; }
      if (f === 'smile'){ curve(x, [cx - 0.014, cy - 0.006], [cx, cy + 0.014], [cx + 0.014, cy - 0.006], 0.009); continue; }
      ell(x, cx, cy, 0.0125, 0.021); x.fillStyle = rgb(p.eyeC, 0.42); x.fill();
      ell(x, cx, cy - 0.006, 0.008, 0.01); x.fillStyle = rgb(p.eyeC, 0.85); x.fill();
      ell(x, cx - 0.004, cy + 0.009, 0.0045, 0.0065); x.fillStyle = '#fff'; x.fill();
      if (p.f) for (const k of [0, 1]) line(x, [[cx + s * (0.009 + k * 0.004), cy + 0.017 - k * 0.004], [cx + s * (0.017 + k * 0.004), cy + 0.022 - k * 0.003]], 0.004);
      if (p.old) curve(x, [cx - 0.013, cy - 0.025], [cx, cy - 0.03], [cx + 0.013, cy - 0.025], 0.004, rgb(p.skin, 0.7));
    }
  }
  function mouth(x, p, f){
    const my = FY - 0.066, lip = p.f ? rgb(0xa8454a) : rgb(p.skin, 0.55, 0x7a2a2a, 0.4);
    if (f === 'smile'){
      x.beginPath(); x.moveTo(-0.033, my + 0.008); x.quadraticCurveTo(0, my - 0.036, 0.033, my + 0.008); x.quadraticCurveTo(0, my - 0.004, -0.033, my + 0.008);
      ink(x, '#6e2424', true, 0.007);
      x.save(); x.clip(); x.fillStyle = '#fff'; x.fillRect(-0.04, my - 0.006, 0.08, 0.01); x.restore();
      for (const s of [-1, 1]) curve(x, [s * 0.034, my + 0.012], [s * 0.04, my + 0.006], [s * 0.037, my], 0.004);
    } else if (f === 'frown') curve(x, [-0.026, my - 0.01], [0, my + 0.01], [0.026, my - 0.01], 0.008, lip);
    else if (f === 'worried'){ x.beginPath(); x.moveTo(-0.022, my - 0.004); x.bezierCurveTo(-0.01, my + 0.006, 0.005, my - 0.01, 0.022, my); x.lineWidth = 0.007; x.strokeStyle = lip; x.lineCap = 'round'; x.stroke(); }
    else curve(x, [-0.024, my + 0.002], [0, my - 0.006], [0.024, my + 0.002], 0.008, lip);
  }
  function beard(x, p){
    const { fw, fh, jaw } = faceDims(p), H = rgb(p.hair, 0.9), my = FY - 0.066;
    if (!p.beard) return;
    if (p.beard === 'short' || p.beard === 'full'){
      x.save(); headPath(x, p); x.clip();
      x.beginPath(); x.moveTo(-fw - 0.01, FY + 0.0); x.lineTo(-fw * 0.75, FY - 0.03); x.quadraticCurveTo(-0.03, my + 0.03, 0, my + 0.024); x.quadraticCurveTo(0.03, my + 0.03, fw * 0.75, FY - 0.03); x.lineTo(fw + 0.01, FY); x.lineTo(fw + 0.01, FY - fh - 0.04); x.lineTo(-fw - 0.01, FY - fh - 0.04); x.closePath();
      x.fillStyle = p.beard === 'short' ? rgb(p.hair, 0.8) : H; x.globalAlpha = p.beard === 'short' ? 0.35 : 1; x.fill(); x.globalAlpha = 1; x.restore();
      if (p.beard === 'full'){ headPath(x, p); x.save(); x.clip(); ell(x, 0, my - 0.003, 0.03, 0.016); x.fillStyle = rgb(p.skin, 0.75); x.fill(); x.restore();
        x.beginPath(); x.moveTo(-fw * 0.78, FY - 0.03); x.quadraticCurveTo(-fw * 0.85, FY - fh - 0.02, 0, FY - fh - 0.028); x.quadraticCurveTo(fw * 0.85, FY - fh - 0.02, fw * 0.78, FY - 0.03); ink(x, null); }
    }
    if (p.beard === 'goatee'){ smooth(x, [[-0.022, my - 0.016], [0, my - 0.012], [0.022, my - 0.016], [0.016, FY - fh - 0.006], [0, FY - fh - 0.016], [-0.016, FY - fh - 0.006]]); ink(x, H, true, 0.006); }
    if (p.beard === 'goatee' || p.beard === 'tache' || p.beard === 'full'){ smooth(x, [[-0.036, my - 0.004], [-0.02, my + 0.014], [0, my + 0.01], [0.02, my + 0.014], [0.036, my - 0.004], [0, my + 0.004]]); ink(x, H, true, 0.006); }
  }
  function glasses(x, p, side){
    if (p.shades){
      const c = '#1d2126';
      if (side){ ell(x, 0.066, FY + 0.012, 0.013, 0.02); ink(x, c, true, 0.006); line(x, [[0.052, FY + 0.018], [-0.005, FY + 0.014]], 0.005, c); return; }
      for (const s of [-1, 1]){ x.beginPath(); x.moveTo(s * 0.014, FY + 0.03); x.lineTo(s * 0.066, FY + 0.03); x.quadraticCurveTo(s * 0.066, FY - 0.012, s * 0.04, FY - 0.012); x.quadraticCurveTo(s * 0.014, FY - 0.012, s * 0.014, FY + 0.03); ink(x, c, true, 0.006);
        line(x, [[s * 0.05, FY + 0.022], [s * 0.035, FY + 0.006]], 0.004, 'rgba(255,255,255,.55)'); line(x, [[s * 0.066, FY + 0.026], [s * 0.094, FY + 0.024]], 0.005, c); }
      line(x, [[-0.014, FY + 0.026], [0.014, FY + 0.026]], 0.006, c); return;
    }
    const c = rgb(p.frame || 0x1a1410);
    if (side){ ell(x, 0.064, FY + 0.012, 0.012, 0.022); x.fillStyle = 'rgba(255,255,255,.15)'; x.fill(); x.lineWidth = 0.006; x.strokeStyle = c; x.stroke(); line(x, [[0.052, FY + 0.018], [-0.005, FY + 0.014]], 0.005, c); return; }
    for (const s of [-1, 1]){ ell(x, s * 0.039, FY + 0.012, 0.027, 0.022); x.fillStyle = 'rgba(255,255,255,.18)'; x.fill(); x.lineWidth = 0.006; x.strokeStyle = c; x.stroke(); line(x, [[s * 0.066, FY + 0.018], [s * 0.094, FY + 0.022]], 0.005, c); }
    curve(x, [-0.013, FY + 0.016], [0, FY + 0.024], [0.013, FY + 0.016], 0.005, c);
  }
  function hat(x, p, view){
    const { fw, fh } = faceDims(p), C = p.hatCol || 0x22324f, top = FY + fh * 1.08;
    if (!p.hat || p.hat === 'hijab') return;
    const side = view === 'side';
    if (p.hat === 'beanie'){ x.beginPath(); x.moveTo(-fw - 0.012, FY + 0.05); x.bezierCurveTo(-fw - 0.02, top + 0.09, fw + 0.02, top + 0.09, fw + 0.012, FY + 0.05); x.closePath(); ink(x, rgb(C)); poly(x, [[-fw - 0.016, FY + 0.04], [fw + 0.016, FY + 0.04], [fw + 0.014, FY + 0.075], [-fw - 0.014, FY + 0.075]]); ink(x, rgb(C, 0.85)); for (let i = -4; i <= 4; i++) line(x, [[i * 0.022, FY + 0.043], [i * 0.022, FY + 0.072]], 0.003, rgb(C, 0.65)); }
    if (p.hat === 'cap' || p.hat === 'flatcap'){
      const flat = p.hat === 'flatcap';
      x.beginPath(); x.moveTo(-fw - 0.008, FY + 0.06); x.bezierCurveTo(-fw - 0.01, top + (flat ? 0.04 : 0.07), fw + 0.01, top + (flat ? 0.04 : 0.07), fw + 0.008, FY + 0.06); x.closePath(); ink(x, rgb(C));
      if (side){ poly(x, [[fw - 0.02, FY + 0.065], [fw + 0.07, FY + 0.05], [fw + 0.075, FY + 0.06], [fw - 0.01, FY + 0.08]]); ink(x, rgb(C, 0.8)); }
      else if (view === 'front'){ ell(x, 0, FY + 0.062, fw + 0.012, flat ? 0.012 : 0.018); ink(x, rgb(C, 0.8)); }
      if (!flat){ ell(x, 0, top + 0.064, 0.01, 0.006); ink(x, rgb(C, 0.8), true, 0.005); }
    }
    if (p.hat === 'turban'){
      x.beginPath(); x.moveTo(-fw - 0.02, FY + 0.03); x.bezierCurveTo(-fw - 0.05, top + 0.13, fw + 0.05, top + 0.13, fw + 0.02, FY + 0.03); x.quadraticCurveTo(0, FY + 0.075, -fw - 0.02, FY + 0.03); ink(x, rgb(C));
      for (const k of [0, 1, 2]) curve(x, [-fw - 0.01, FY + 0.06 + k * 0.035], [0, FY + 0.03 + k * 0.05], [fw + 0.01, FY + 0.06 + k * 0.035], 0.005, rgb(C, 0.65));
    }
  }
  function hijab(x, p, front){
    if (p.hat !== 'hijab') return;
    const C = rgb(p.hatCol || 0x22324f), { fw, fh } = faceDims(p);
    // the cloth round the head and over the shoulders (drawn behind the face); the face opening is the face itself
    x.beginPath(); x.moveTo(-0.14, -0.08); x.quadraticCurveTo(-0.15, 0.04, -fw - 0.03, FY - 0.02); x.bezierCurveTo(-fw - 0.05, FY + fh * 1.5, fw + 0.05, FY + fh * 1.5, fw + 0.03, FY - 0.02); x.quadraticCurveTo(0.15, 0.04, 0.14, -0.08); x.quadraticCurveTo(0, -0.1, -0.14, -0.08); x.closePath(); ink(x, C);
    x.save(); x.clip(); x.beginPath(); x.moveTo(-0.16, -0.1); x.quadraticCurveTo(-0.15, 0.04, -fw - 0.03, FY - 0.02); x.lineTo(-fw - 0.06, FY + 0.06); x.lineTo(-0.2, -0.1); x.closePath(); x.fillStyle = rgb(p.hatCol || 0x22324f, 0.85); x.fill(); x.restore();
  }
  function headFront(x, p, f, shut){
    const { fw } = faceDims(p);
    if (p.hat === 'hijab') hijab(x, p, true); else neck(x, p);
    hairMass(x, p, false);
    if (!p.wrapped || p.hat === 'turban') for (const s of [-1, 1]){ ell(x, s * fw, FY, 0.018, 0.027); ink(x, rgb(p.skin, 0.92)); }
    headPath(x, p); ink(x, rgb(p.skin)); headPath(x, p); cel(x, -0.2, -fw * 0.45, -0.1, 0.5, rgb(p.skin, 0.9));
    if (p.hat === 'hijab'){ headPath(x, p); x.lineWidth = 0.03; x.strokeStyle = rgb(p.hatCol || 0x22324f); x.stroke(); }
    // cheeks, age, nose
    for (const s of [-1, 1]){ ell(x, s * 0.058, FY - 0.034, 0.018, 0.012); x.fillStyle = f === 'smile' ? 'rgba(220,90,90,.32)' : 'rgba(220,100,100,.18)'; x.fill(); }
    if (p.old){ for (const k of [0, 1]) curve(x, [-0.035, FY + 0.075 + k * 0.014], [0, FY + 0.081 + k * 0.014], [0.035, FY + 0.075 + k * 0.014], 0.004, rgb(p.skin, 0.72)); for (const s of [-1, 1]) curve(x, [s * 0.02, FY - 0.03], [s * 0.034, FY - 0.055], [s * 0.032, FY - 0.08], 0.004, rgb(p.skin, 0.72)); }
    curve(x, [0.004, FY + 0.004], [0.014, FY - 0.03], [-0.006, FY - 0.034], 0.007, rgb(p.skin, 0.62));
    beard(x, p);
    eyes(x, p, f, shut); brows(x, p, f); mouth(x, p, f);
    fringe(x, p);
    if (p.specs || p.shades) glasses(x, p, false);
    hat(x, p, 'front');
  }
  function headBack(x, p){
    const { fw, fh } = faceDims(p);
    if (p.hat === 'hijab'){ hijab(x, p, false); x.beginPath(); x.moveTo(-fw - 0.035, FY - 0.02); x.bezierCurveTo(-fw - 0.05, FY + fh * 1.5, fw + 0.05, FY + fh * 1.5, fw + 0.035, FY - 0.02); x.quadraticCurveTo(0, FY - 0.06, -fw - 0.035, FY - 0.02); ink(x, rgb(p.hatCol || 0x22324f)); return; }
    neck(x, p);
    for (const s of [-1, 1]){ ell(x, s * fw, FY, 0.018, 0.027); ink(x, rgb(p.skin, 0.92)); }
    headPath(x, p); ink(x, rgb(p.skin, 0.95));
    hairMass(x, p, true);
    if (p.hairStyle === 'ponytail'){ ell(x, 0, FY + 0.04, 0.014, 0.012); ink(x, rgb(p.hairStyle && p.hair, 1)); }
    hat(x, p, 'back');
  }
  function headSide(x, p){
    const { fw, fh } = faceDims(p), sk = rgb(p.skin);
    if (p.hat === 'hijab'){ x.beginPath(); x.moveTo(-0.12, -0.09); x.quadraticCurveTo(-0.13, FY, -0.08, FY + fh * 0.9); x.bezierCurveTo(-0.02, FY + fh * 1.35, fw + 0.02, FY + fh * 1.2, fw - 0.01, FY + 0.03); x.lineTo(fw - 0.02, FY - fh); x.quadraticCurveTo(0.05, 0.0, 0.07, -0.09); x.closePath(); ink(x, rgb(p.hatCol || 0x22324f)); }
    else { poly(x, [[-0.04, 0.035], [0.035, 0.035], [0.035, 0.1], [-0.04, 0.1]]); ink(x, rgb(p.skin, 0.86)); }
    if (!p.wrapped && p.hairStyle && !['bald', 'receding', 'curly'].includes(p.hairStyle)){
      const down = p.hairStyle === 'bob' ? FY - fh + 0.01 : p.hairStyle === 'long' ? FY - fh - 0.1 : FY - 0.03;
      x.beginPath(); x.moveTo(0.02, FY + 0.05); x.bezierCurveTo(0.0, FY + fh * 1.3, -0.13, FY + fh * 1.2, -0.12, FY - 0.01); x.lineTo(-0.11, down); x.lineTo(-0.02, down + 0.02); x.closePath(); ink(x, rgb(p.hair));
      if (p.hairStyle === 'ponytail'){ smooth(x, [[-0.1, FY + 0.05], [-0.15, FY - 0.02], [-0.15, FY - 0.13], [-0.13, FY - 0.15], [-0.125, FY - 0.03], [-0.095, FY + 0.03]]); ink(x, rgb(p.hair)); }
      if (p.hairStyle === 'bun'){ ell(x, -0.09, FY + fh + 0.01, 0.04, 0.035); ink(x, rgb(p.hair)); }
    }
    // head in profile, facing +x
    x.beginPath(); x.moveTo(-0.02, FY - fh + 0.01);
    x.bezierCurveTo(-0.12, FY - fh * 0.6, -0.13, FY + fh * 1.1, 0.0, FY + fh * 1.08);
    x.bezierCurveTo(fw * 0.8, FY + fh * 1.06, fw + 0.005, FY + 0.07, fw + 0.004, FY + 0.03);
    x.lineTo(fw + 0.022, FY - 0.02); x.lineTo(fw + 0.004, FY - 0.03);
    x.lineTo(fw + 0.008, FY - 0.06); x.lineTo(fw - 0.004, FY - 0.072); x.lineTo(fw + 0.002, FY - 0.08);
    x.quadraticCurveTo(fw, FY - fh, fw * 0.55, FY - fh); x.quadraticCurveTo(0.03, FY - fh - 0.01, -0.02, FY - fh + 0.01); x.closePath();
    if (!(p.hat === 'hijab')) {} ink(x, sk);
    if (!p.wrapped){ ell(x, -0.012, FY - 0.002, 0.016, 0.026); ink(x, rgb(p.skin, 0.9)); }
    if (p.beard && p.beard !== 'short'){ x.save(); x.beginPath(); x.moveTo(-0.02, FY - 0.02); x.lineTo(fw + 0.01, FY - 0.045); x.lineTo(fw + 0.01, FY - fh - 0.03); x.lineTo(-0.03, FY - fh - 0.03); x.closePath(); x.clip(); ell(x, fw * 0.4, FY - fh * 0.55, fw * 0.7, fh * 0.55); x.fillStyle = rgb(p.hair, 0.9); if (p.beard === 'full') x.fill(); x.restore(); }
    ell(x, fw - 0.025, FY + 0.012, 0.007, 0.01); x.fillStyle = '#1a120c'; x.fill();
    line(x, [[fw - 0.036, FY + 0.05], [fw - 0.01, FY + 0.054]], p.f ? 0.008 : 0.012, rgb(p.hair, 0.8));
    line(x, [[fw - 0.012, FY - 0.066], [fw + 0.004, FY - 0.066]], 0.006, p.f ? rgb(0xa8454a) : OL);
    if (!p.wrapped && p.hairStyle && !['bald'].includes(p.hairStyle)){
      if (p.hairStyle === 'curly'){ x.beginPath(); for (let i = 0; i < 8; i++){ const a = Math.PI * (0.25 + i / 7 * 0.9); const cx = -0.01 + Math.cos(a) * 0.1, cy = FY + 0.03 + Math.sin(a) * 0.12; x.moveTo(cx + 0.036, cy); x.arc(cx, cy, 0.036, 0, Math.PI * 2); } ink(x, rgb(p.hair)); }
      else if (p.hairStyle === 'receding'){ x.beginPath(); x.moveTo(-0.11, FY); x.quadraticCurveTo(-0.12, FY + 0.09, -0.06, FY + 0.11); x.lineTo(-0.04, FY + 0.06); x.lineTo(-0.06, FY); x.closePath(); ink(x, rgb(p.hair)); }
      else { x.beginPath(); x.moveTo(fw - 0.005, FY + 0.06); x.bezierCurveTo(fw * 0.7, FY + fh * 1.3, -0.12, FY + fh * 1.35, -0.12, FY + 0.0); x.lineTo(-0.05, FY + 0.02); x.lineTo(-0.03, FY + 0.06); x.quadraticCurveTo(0.03, FY + 0.1, fw - 0.005, FY + 0.06); ink(x, rgb(p.hair)); }
    }
    if (p.hairStyle === 'bald' && !p.wrapped){ ell(x, -0.07, FY + 0.01, 0.045, 0.03); ink(x, rgb(p.hair)); }
    if (p.beard && p.beard !== 'full'){
      const H = rgb(p.hair, 0.9);
      if (p.beard === 'short'){ x.save(); x.beginPath(); x.moveTo(-0.02, FY - 0.02); x.lineTo(fw + 0.01, FY - 0.045); x.lineTo(fw + 0.01, FY - fh - 0.03); x.lineTo(-0.03, FY - fh - 0.03); x.closePath(); x.clip(); ell(x, fw * 0.4, FY - fh * 0.55, fw * 0.7, fh * 0.55); x.globalAlpha = 0.35; x.fillStyle = rgb(p.hair, 0.8); x.fill(); x.restore(); }
      if (p.beard === 'goatee'){ smooth(x, [[fw - 0.012, FY - 0.074], [fw + 0.004, FY - 0.08], [fw - 0.002, FY - fh - 0.012], [fw - 0.03, FY - fh + 0.002]]); ink(x, H, true, 0.005); }
      if (p.beard === 'goatee' || p.beard === 'tache'){ smooth(x, [[fw - 0.03, FY - 0.055], [fw + 0.008, FY - 0.05], [fw + 0.01, FY - 0.06], [fw - 0.028, FY - 0.064]]); ink(x, H, true, 0.005); }
    }
    if (p.hat === 'hijab'){
      // the hood: over the crown, ear and nape, framing the face, down to the shoulders
      x.beginPath(); x.moveTo(fw - 0.012, FY + 0.07);
      x.bezierCurveTo(fw * 0.7, FY + fh * 1.32, -0.13, FY + fh * 1.35, -0.135, FY + 0.0);
      x.quadraticCurveTo(-0.14, -0.04, -0.11, -0.09); x.lineTo(0.06, -0.09); x.quadraticCurveTo(fw - 0.02, -0.02, fw - 0.035, FY - fh + 0.005);
      x.quadraticCurveTo(fw - 0.05, FY - 0.04, fw - 0.042, FY + 0.03); x.quadraticCurveTo(fw - 0.038, FY + 0.058, fw - 0.012, FY + 0.07); x.closePath();
      ink(x, rgb(p.hatCol || 0x22324f));
      curve(x, [fw - 0.03, FY + 0.06], [-0.06, FY + 0.06], [-0.1, -0.05], 0.004, rgb(p.hatCol || 0x22324f, 0.7));
    }
    if (p.specs || p.shades) glasses(x, p, true);
    hat(x, p, 'side');
  }
  // long hair, braids, or the hijab's drape: behind the shoulders seen from the front, over the back seen from behind
  function hairBehind(x, p, back){
    const H = rgb(p.hair), { fw } = faceDims(p);
    if (p.hat === 'hijab'){ smooth(x, [[-0.13, -0.17], [-0.15, 0.0], [-0.1, 0.12], [0, 0.15], [0.1, 0.12], [0.15, 0.0], [0.13, -0.17], [0, -0.2]]); ink(x, rgb(p.hatCol || 0x22324f, back ? 1 : 0.8)); return; }
    if (p.hairStyle === 'long'){ smooth(x, [[-fw - 0.02, FY + 0.06], [-fw - 0.03, -0.02], [-0.09, -0.2], [0, -0.23], [0.09, -0.2], [fw + 0.03, -0.02], [fw + 0.02, FY + 0.06], [0, FY + 0.12]]); ink(x, back ? H : rgb(p.hair, 0.82)); if (back) for (const s of [-0.045, 0, 0.045]) curve(x, [s, FY], [s + 0.01, -0.06], [s * 1.3, -0.19], 0.004, rgb(p.hair, 0.7)); }
    if (p.hairStyle === 'braids') for (const s of back ? [-0.04, 0.04] : [-1, 1]){ const bx = back ? s : s * (fw + 0.02); for (let k = 0; k < 6; k++){ ell(x, bx, FY - 0.05 - k * 0.045, 0.018, 0.026); ink(x, rgb(p.hair, k % 2 ? 0.9 : 1), true, 0.006); } }
    if (back && p.hairStyle === 'ponytail'){ ell(x, 0, FY + 0.03, 0.016, 0.014); ink(x, rgb(p.hair, 0.7), true, 0.005); smooth(x, [[-0.024, FY + 0.02], [-0.052, FY - 0.1], [-0.042, FY - 0.3], [0, FY - 0.42], [0.042, FY - 0.3], [0.052, FY - 0.1], [0.024, FY + 0.02]]); ink(x, H); curve(x, [-0.01, FY - 0.02], [0.006, FY - 0.18], [-0.004, FY - 0.36], 0.004, rgb(p.hair, 0.7)); curve(x, [0.012, FY - 0.04], [0.022, FY - 0.2], [0.012, FY - 0.32], 0.004, rgb(p.hair, 0.7)); }
  }

  // a winter scarf, its own piece in front of the neck so the head cannot hide it (anchor: the neck base)
  function scarf(x, p, view){
    const C = rgb(p.scarf), D = rgb(p.scarf, 0.8), stripe = y => line(x, [[-0.1, y], [0.1, y]], 0.006, D);
    if (view === 'side'){ smooth(x, [[-0.075, -0.02], [0.065, -0.03], [0.085, 0.02], [0.06, 0.06], [-0.07, 0.06]]); ink(x, C); poly(x, [[0.035, -0.02], [0.075, -0.02], [0.08, -0.2], [0.045, -0.2]]); ink(x, C); return; }
    x.beginPath(); x.moveTo(-0.1, 0.0); x.quadraticCurveTo(0, -0.05, 0.1, 0.0); x.lineTo(0.095, 0.06); x.quadraticCurveTo(0, 0.025, -0.095, 0.06); x.closePath(); ink(x, C);
    x.save(); x.clip(); stripe(0.0); stripe(0.035); x.restore();
    if (view === 'front'){ poly(x, [[0.012, -0.02], [0.058, -0.02], [0.066, -0.22], [0.024, -0.225]]); ink(x, C); for (let k = 0; k < 4; k++) line(x, [[0.03 + k * 0.011, -0.222], [0.029 + k * 0.011, -0.25]], 0.005, C); stripe(-0.12); }
    else { poly(x, [[-0.03, -0.02], [0.02, -0.02], [0.028, -0.16], [-0.022, -0.165]]); ink(x, C); }
  }

  // long hair and braids also fall in front of the shoulders, seen from the front
  function hairFront(x, p){
    const H = rgb(p.hair), { fw } = faceDims(p);
    if (p.hairStyle === 'long') for (const s of [-1, 1]){ smooth(x, [[s * (fw - 0.005), FY], [s * (fw + 0.03), FY - 0.06], [s * (fw + 0.035), -0.1], [s * (fw + 0.015), -0.16], [s * (fw - 0.01), -0.1], [s * (fw - 0.018), FY - 0.06]]); ink(x, H); curve(x, [s * (fw + 0.01), FY - 0.04], [s * (fw + 0.022), -0.04], [s * (fw + 0.012), -0.13], 0.004, rgb(p.hair, 0.7)); }
    if (p.hairStyle === 'braids') for (const s of [-1, 1]){ const bx = s * (fw + 0.012); for (let k = 0; k < 6; k++){ ell(x, bx + s * k * 0.003, FY - 0.06 - k * 0.042, 0.017, 0.025); ink(x, rgb(p.hair, k % 2 ? 0.9 : 1), true, 0.006); } ell(x, bx + s * 0.018, FY - 0.32, 0.01, 0.012); ink(x, rgb(p.bagCol || 0xb84a5a), true, 0.004); }
  }

  // ---------------------------------------------------------------- bodies (anchor: pelvis, 0.84 m up)
  // Papercraft proportions: short legs, a stocky body and a big round head. The parts are drawn at life size and squashed
// to these (LS legs, TS body, AS arms), the head scaled up by HS.
const PELVIS = 0.6, SHOULDER = 1.04, NECK = 1.0, ARM = 0.43, HS = 1.72;
  const LS = PELVIS / 0.84, TS = (SHOULDER - PELVIS) / 0.54, AS = ARM / 0.6;
  function torsoShape(x, p, side){
    const b = p.bw, f = p.f;
    if (side){ smooth(x, [[-0.1 * b, -0.12], [-0.11 * b, 0.1], [-0.1 * b, 0.4], [-0.08 * b, 0.56], [0.03, 0.58], [0.09 * b + (f ? 0.03 : 0), 0.44], [0.1 * b + (p.build === 2 ? 0.06 : 0), 0.2], [0.09 * b, -0.12]]); return; }
    const sh = (f ? 0.175 : 0.2) * b, ws = (f ? 0.135 : 0.16) * b * (p.build === 2 ? 1.12 : 1), hp = (f ? 0.18 : 0.165) * b;
    x.beginPath(); x.moveTo(-hp, -0.12); x.lineTo(-hp * 1.02, 0.02); x.quadraticCurveTo(-ws, 0.18, -ws * 1.04, 0.3); x.quadraticCurveTo(-sh * 0.95, 0.44, -sh, 0.52);
    x.quadraticCurveTo(-sh * 0.9, 0.58, -0.06, 0.58); x.lineTo(0.06, 0.58); x.quadraticCurveTo(sh * 0.9, 0.58, sh, 0.52);
    x.quadraticCurveTo(sh * 0.95, 0.44, ws * 1.04, 0.3); x.quadraticCurveTo(ws, 0.18, hp * 1.02, 0.02); x.lineTo(hp, -0.12); x.closePath();
  }
  function torso(x, p, view){
    const side = view === 'side', back = view === 'back', b = p.bw;
    const top = p.outfit === 'hivis' ? p.top : p.top;
    // trousers up to the waist, then the top
    torsoShape(x, p, side); ink(x, rgb(p.skirt ? p.legs : p.legs));
    x.save(); torsoShape(x, p, side); x.clip();
    const waist = p.skirt ? 0.05 : 0.03;
    x.fillStyle = rgb(p.jacket ? p.top : p.shirtC === p.top ? top : p.shirtC); x.fillRect(-0.4, waist, 0.8, 0.7);
    if (p.outfit === 'suit' && !back){ x.fillStyle = rgb(p.top); x.fillRect(-0.4, waist - 0.1, 0.8, 0.8); }
    if (!side){ x.fillStyle = rgb(p.jacket ? p.top : top, 0.85); x.fillRect(-0.4, -0.2, 0.4 - 0.12 * b, 1); }
    else { x.fillStyle = rgb(p.top, 0.88); x.fillRect(-0.4, -0.2, 0.33, 1); }
    // belt
    if (!p.skirt && !(p.outfit === 'suit' || p.outfit === 'chef' || p.outfit === 'hoodie' || p.outfit === 'cardigan')){ x.fillStyle = '#2a1f18'; x.fillRect(-0.4, waist - 0.022, 0.8, 0.022); }
    if (!back && !side){
      const V = (w, d, col) => { poly(x, [[-w, 0.58], [0, 0.58 - d], [w, 0.58]]); ink(x, col, true, 0.006); };
      if (p.outfit === 'suit'){ V(0.07, 0.24, rgb(0xf2f0ea)); if (p.tie){ poly(x, [[-0.014, 0.56], [0.014, 0.56], [0.022, 0.38], [0, 0.34], [-0.022, 0.38]]); ink(x, rgb(p.tie), true, 0.005); }
        for (const s of [-1, 1]){ poly(x, [[s * 0.07, 0.58], [s * 0.02, 0.33], [s * 0.1, 0.45]]); ink(x, rgb(p.top, 0.8), true, 0.005); } ell(x, 0, 0.27, 0.007, 0.007); ink(x, '#1a1410', false); }
      else if (p.outfit === 'cardigan'){ poly(x, [[-0.05, 0.58], [0.05, 0.58], [0.03, -0.0], [-0.03, -0.0]]); ink(x, rgb(0xf2f0ea), true, 0.006); for (let k = 0; k < 4; k++){ ell(x, 0.038, 0.42 - k * 0.11, 0.008, 0.008); ink(x, rgb(p.top, 0.6), false); } }
      else if (p.outfit === 'chef'){ for (const s of [-1, 1]) for (let k = 0; k < 3; k++){ ell(x, s * 0.05, 0.44 - k * 0.11, 0.009, 0.009); ink(x, '#ddd', true, 0.004); } }
      else if (p.outfit === 'hoodie'){ smooth(x, [[-0.09, 0.58], [-0.1, 0.52], [0, 0.48], [0.1, 0.52], [0.09, 0.58]]); ink(x, rgb(p.top, 0.85), true, 0.006); line(x, [[-0.025, 0.5], [-0.03, 0.4]], 0.005); line(x, [[0.025, 0.5], [0.03, 0.4]], 0.005); poly(x, [[-0.1, 0.14], [0.1, 0.14], [0.12, 0.04], [-0.12, 0.04]]); ink(x, rgb(p.top, 0.9), true, 0.006); }
      else if (p.outfit === 'scrubs'){ V(0.05, 0.1, rgb(p.top, 0.8)); }
      else { smooth(x, [[-0.06, 0.585], [0, 0.55], [0.06, 0.585], [0, 0.57]]); ink(x, rgb(p.top, 0.75), true, 0.006); }
      if (p.f && !p.jacket && p.outfit !== 'hivis') for (const s of [-1, 1]) curve(x, [s * 0.03, 0.36], [s * 0.07, 0.32], [s * 0.11 * b, 0.36], 0.004, rgb(p.top, 0.75));
    }
    if (p.xmas){         // a Christmas jumper: a zigzag band and snowflakes
      x.strokeStyle = '#f2f0ea'; x.lineWidth = 0.014; x.beginPath();
      for (let i = 0; i <= 18; i++) x.lineTo(-0.34 + i * 0.038, 0.3 + (i % 2) * 0.034); x.stroke();
      x.beginPath(); for (let i = 0; i <= 18; i++) x.lineTo(-0.34 + i * 0.038, 0.16 + ((i + 1) % 2) * 0.026); x.stroke();
      for (let i = 0; i < 7; i++){ const cx = -0.27 + i * 0.09, cy = 0.44 - (i % 2) * 0.03; for (let k = 0; k < 3; k++){ const a = k * Math.PI / 3; line(x, [[cx - Math.cos(a) * 0.016, cy - Math.sin(a) * 0.016], [cx + Math.cos(a) * 0.016, cy + Math.sin(a) * 0.016]], 0.005, '#f2f0ea'); } }
    }
    if (p.outfit === 'hivis'){
      const Y = rgb(0xd7e21a);
      if (side){ x.fillStyle = Y; x.fillRect(-0.12 * b, 0.0, 0.24 * b, 0.6); }
      else { poly(x, [[-0.2 * b, 0.0], [-0.17 * b, 0.56], [-0.06, 0.58], [0, back ? 0.58 : 0.42], [0.06, 0.58], [0.17 * b, 0.56], [0.2 * b, 0.0]]); ink(x, Y, true, 0.006); }
      for (const y of [0.12, 0.3]){ x.fillStyle = '#d8d8d8'; x.fillRect(-0.3, y, 0.6, 0.035); }
    }
    x.restore();
    torsoShape(x, p, side); ink(x, null);
    // what they wear on top
    if (p.lanyard && !back && !side){ line(x, [[-0.05, 0.58], [-0.03, 0.36]], 0.006, rgb(p.lanyard)); line(x, [[0.05, 0.58], [0.03, 0.36]], 0.006, rgb(p.lanyard)); poly(x, [[-0.03, 0.36], [0.03, 0.36], [0.03, 0.27], [-0.03, 0.27]]); ink(x, '#f2f0ea', true, 0.005); }
    if (p.badge && !back){ poly(x, side ? [[0.06, 0.46], [0.1, 0.46], [0.1, 0.44], [0.06, 0.44]] : [[0.07, 0.47], [0.13, 0.47], [0.13, 0.45], [0.07, 0.45]]); ink(x, '#c9a24a', true, 0.004); }
    if (p.bag === 2){ const C = rgb(p.bagCol || 0x2b2b2b);
      if (back){ x.beginPath(); x.roundRect ? x.roundRect(-0.13, 0.1, 0.26, 0.38, 0.05) : x.rect(-0.13, 0.1, 0.26, 0.38); ink(x, C); curve(x, [-0.06, 0.48], [0, 0.53], [0.06, 0.48], 0.01, rgb(p.bagCol || 0x2b2b2b, 0.7)); poly(x, [[-0.09, 0.18], [0.09, 0.18], [0.09, 0.3], [-0.09, 0.3]]); ink(x, rgb(p.bagCol || 0x2b2b2b, 0.8), true, 0.006); }
      else if (side){ x.beginPath(); x.roundRect ? x.roundRect(-0.1 * b - 0.11, 0.1, 0.12, 0.38, 0.035) : x.rect(-0.1 * b - 0.11, 0.1, 0.12, 0.38); ink(x, C); line(x, [[-0.09 * b, 0.48], [0.06, 0.56], [0.08, 0.3]], 0.012, C); }
      else for (const s of [-1, 1]) line(x, [[s * 0.12 * b, 0.55], [s * 0.13 * b, 0.25]], 0.014, C); }
    if (p.outfit === 'hoodie' && (back || side)){ smooth(x, back ? [[-0.12, 0.6], [-0.13, 0.45], [0, 0.4], [0.13, 0.45], [0.12, 0.6]] : [[-0.11 * b, 0.62], [-0.13 * b, 0.46], [-0.06, 0.48], [-0.02, 0.6]]); ink(x, rgb(p.top, 0.85)); }
  }
  function leg(x, p, side){
    const tights = p.skirt, C = tights ? rgb(p.tights || 0x3a2e2c) : rgb(p.legs), w0 = tights ? 0.055 : 0.07 * Math.min(1.15, p.bw), w1 = tights ? 0.038 : 0.058;
    if (side){
      poly(x, [[-w0, 0.04], [w0, 0.04], [w1 * 0.9, -0.79], [-w1, -0.79]]); ink(x, C);
      smooth(x, [[-0.055, -0.77], [0.03, -0.77], [0.11, -0.82], [0.12, -0.855], [-0.06, -0.855]]); ink(x, rgb(p.shoes));
      return;
    }
    poly(x, [[-w0, 0.04], [w0, 0.04], [w1, -0.79], [-w1, -0.79]]); ink(x, C);
    poly(x, [[-w0, 0.04], [-w0 * 0.4, 0.04], [-w1 * 0.4, -0.79], [-w1, -0.79]]); x.fillStyle = 'rgba(0,0,0,.12)'; x.fill();
    smooth(x, [[-0.055, -0.77], [0.055, -0.77], [0.065, -0.84], [0.0, -0.858], [-0.065, -0.84]]); ink(x, rgb(p.shoes));
  }
  function arm(x, p){
    const C = rgb(p.sleeveC), short = !p.long, end = short ? -0.21 : -0.5;
    if (short){ poly(x, [[-0.038, -0.18], [0.038, -0.18], [0.032, -0.53], [-0.032, -0.53]]); ink(x, rgb(p.skin)); }
    const sleeve = () => { x.beginPath(); x.moveTo(-0.058, -0.0); x.quadraticCurveTo(-0.058, 0.05, 0, 0.05); x.quadraticCurveTo(0.058, 0.05, 0.058, 0.0); x.lineTo(0.05, end); x.lineTo(-0.05, end); x.closePath(); };
    sleeve(); ink(x, C); sleeve(); cel(x, -0.1, -0.02, -1, 1, 'rgba(0,0,0,.12)');
    if (p.outfit === 'suit' && p.long){ poly(x, [[-0.04, end], [0.04, end], [0.038, end - 0.02], [-0.038, end - 0.02]]); ink(x, '#f2f0ea', true, 0.005); }
    if (p.outfit === 'hivis') { poly(x, [[-0.055, -0.3], [0.055, -0.3], [0.054, -0.33], [-0.054, -0.33]]); x.fillStyle = '#d8d8d8'; x.fill(); }
    smooth(x, [[-0.034, -0.52], [0.036, -0.52], [0.04, -0.58], [0.02, -0.625], [-0.022, -0.625], [-0.04, -0.58]]); ink(x, rgb(p.skin));
  }
  function skirt(x, p, side){ const b = p.bw, w = side ? 0.12 * b : 0.18 * b; x.beginPath(); x.moveTo(-w, 0.08); x.lineTo(w, 0.08); x.quadraticCurveTo(w * 1.2, -0.15, w * 1.45, -0.42); x.quadraticCurveTo(0, -0.445, -w * 1.45, -0.42); x.quadraticCurveTo(-w * 1.2, -0.15, -w, 0.08); x.closePath(); ink(x, rgb(p.legs)); poly(x, [[-w, 0.08], [-w * 0.3, 0.08], [-w * 0.5, -0.42], [-w * 1.45, -0.42]]); x.fillStyle = 'rgba(0,0,0,.12)'; x.fill(); }
  function bag(x, p){ const C = rgb(p.bagCol || 0x7a2f3f); x.beginPath(); x.moveTo(-0.05, -0.08); x.quadraticCurveTo(0, 0.04, 0.05, -0.08); x.lineWidth = 0.012; x.strokeStyle = rgb(p.bagCol || 0x7a2f3f, 0.7); x.stroke(); smooth(x, [[-0.1, -0.07], [0.1, -0.07], [0.11, -0.24], [-0.11, -0.24]]); ink(x, C); line(x, [[-0.1, -0.12], [0.1, -0.12]], 0.004, rgb(p.bagCol || 0x7a2f3f, 0.7)); }
  function stick(x){ x.beginPath(); x.moveTo(0, -0.84); x.lineTo(0, 0.0); x.quadraticCurveTo(0, 0.05, -0.04, 0.05); x.quadraticCurveTo(-0.06, 0.05, -0.06, 0.02); x.lineWidth = 0.022; x.strokeStyle = OL; x.lineCap = 'round'; x.stroke(); x.lineWidth = 0.012; x.strokeStyle = '#6b4526'; x.stroke(); }

  // ---------------------------------------------------------------- things in hand, and signs over the head (anchor: the hand)
  function rr(x, x0, y0, w, h, r){ x.beginPath(); x.moveTo(x0 + r, y0); x.lineTo(x0 + w - r, y0); x.quadraticCurveTo(x0 + w, y0, x0 + w, y0 + r); x.lineTo(x0 + w, y0 + h - r); x.quadraticCurveTo(x0 + w, y0 + h, x0 + w - r, y0 + h); x.lineTo(x0 + r, y0 + h); x.quadraticCurveTo(x0, y0 + h, x0, y0 + h - r); x.lineTo(x0, y0 + r); x.quadraticCurveTo(x0, y0, x0 + r, y0); x.closePath(); }
  function phoneProp(x){ rr(x, -0.027, -0.035, 0.054, 0.1, 0.012); ink(x, '#1d2126', true, 0.008); rr(x, -0.019, -0.022, 0.038, 0.074, 0.006); x.fillStyle = '#86bcd2'; x.fill(); line(x, [[-0.01, 0.04], [0.004, 0.026]], 0.004, 'rgba(255,255,255,.7)'); }
  function paperProp(x){ x.save(); x.rotate(-0.08); poly(x, [[-0.07, -0.04], [0.07, -0.04], [0.07, 0.15], [-0.07, 0.15]]); ink(x, '#fbf8f1', true, 0.007); for (let k = 0; k < 5; k++) line(x, [[-0.05, 0.115 - k * 0.03], [0.05 - (k % 2) * 0.025, 0.115 - k * 0.03]], 0.005, '#9aa0a8'); line(x, [[0.0, -0.015], [0.05, -0.02]], 0.006, '#3b62a8'); x.restore(); }
  function umbrellaProp(x, col){
    x.beginPath(); x.moveTo(0, -0.04); x.lineTo(0, 0.01); x.quadraticCurveTo(0, 0.05, -0.035, 0.045); x.quadraticCurveTo(-0.055, 0.04, -0.055, 0.015); x.lineWidth = 0.022; x.strokeStyle = OL; x.lineCap = 'round'; x.stroke(); x.lineWidth = 0.012; x.strokeStyle = '#6b4526'; x.stroke();
    smooth(x, [[-0.012, -0.05], [0.012, -0.05], [0.04, -0.2], [0.03, -0.5], [0.004, -0.6], [-0.004, -0.6], [-0.03, -0.5], [-0.04, -0.2]]); ink(x, col);
    line(x, [[-0.035, -0.3], [0.035, -0.32]], 0.008, rgb(0x2b211c, 1)); line(x, [[0, -0.6], [0, -0.66]], 0.008);
  }
  function clipboardProp(x){ rr(x, -0.09, -0.06, 0.18, 0.25, 0.016); ink(x, '#8a5a3b'); poly(x, [[-0.075, -0.045], [0.075, -0.045], [0.075, 0.165], [-0.075, 0.165]]); ink(x, '#fbf8f1', true, 0.005);
    for (let k = 0; k < 5; k++){ line(x, [[-0.055, 0.12 - k * 0.032], [0.055, 0.12 - k * 0.032]], 0.004, '#9aa0a8'); line(x, [[-0.064, 0.12 - k * 0.032], [-0.058, 0.114 - k * 0.032]], 0.004, '#2c8a5a'); }
    rr(x, -0.035, 0.155, 0.07, 0.04, 0.008); ink(x, '#b9b2a5', true, 0.005); }
  function glyph(x, t, col, sz = 0.13){ x.save(); x.scale(1, -1); x.font = `900 ${sz}px Archivo, Arial, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineWidth = 0.012; x.strokeStyle = OL; x.lineJoin = 'round'; x.strokeText(t, 0, 0.004); x.fillStyle = col; x.fillText(t, 0, 0.004); x.restore(); }
  function emoteArt(x, k){
    if (k === 'sweat'){ x.beginPath(); x.moveTo(0, 0.06); x.quadraticCurveTo(0.04, 0.0, 0.03, -0.025); x.arc(0, -0.025, 0.03, 0, Math.PI, true); x.quadraticCurveTo(-0.04, 0.0, 0, 0.06); ink(x, '#9fd6f2', true, 0.008); line(x, [[-0.012, -0.02], [-0.014, 0.0]], 0.006, '#fff'); }
    else if (k === 'anger'){ for (const [a, b] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]){ x.beginPath(); x.moveTo(a * 0.012, b * 0.055); x.quadraticCurveTo(a * 0.014, b * 0.014, a * 0.055, b * 0.012); x.lineWidth = 0.024; x.strokeStyle = OL; x.lineCap = 'round'; x.stroke(); x.lineWidth = 0.013; x.strokeStyle = '#e0412b'; x.stroke(); } }
    else if (k === 'note'){ ell(x, -0.02, -0.035, 0.024, 0.018, -0.3); ink(x, '#2b211c', true, 0.004); line(x, [[0.002, -0.03], [0.002, 0.055]], 0.01, OL); x.beginPath(); x.moveTo(0.002, 0.055); x.quadraticCurveTo(0.04, 0.04, 0.035, 0.0); x.lineWidth = 0.01; x.strokeStyle = OL; x.stroke(); }
    else if (k === 'heart'){ x.beginPath(); x.moveTo(0, -0.05); x.bezierCurveTo(-0.07, 0.0, -0.045, 0.06, 0, 0.03); x.bezierCurveTo(0.045, 0.06, 0.07, 0.0, 0, -0.05); ink(x, '#e0475a', true, 0.009); ell(x, -0.022, 0.022, 0.008, 0.006); x.fillStyle = 'rgba(255,255,255,.7)'; x.fill(); }
    else if (k === 'dots'){ smooth(x, [[-0.065, -0.03], [-0.065, 0.035], [0.065, 0.035], [0.065, -0.03]]); ink(x, '#fbf8f1', true, 0.007); for (const dx of [-0.032, 0, 0.032]){ ell(x, dx, 0.002, 0.009, 0.009); x.fillStyle = OL; x.fill(); } }
    else glyph(x, k === 'question' ? '?' : '!', k === 'question' ? '#3b62a8' : '#e0412b');
  }
  function thoughtArt(x, mood){
    x.beginPath(); for (const [cx, cy, r] of [[-0.06, 0.06, 0.05], [0, 0.085, 0.06], [0.065, 0.06, 0.05], [0.04, 0.02, 0.045], [-0.03, 0.02, 0.05]]){ x.moveTo(cx + r, cy); x.arc(cx, cy, r, 0, Math.PI * 2); }
    ink(x, '#fbf8f1', true, 0.008); x.save(); x.clip(); x.fillStyle = '#fbf8f1'; x.fillRect(-0.2, -0.1, 0.4, 0.3); x.restore();
    ell(x, -0.075, -0.035, 0.017, 0.017); ink(x, '#fbf8f1', true, 0.006); ell(x, -0.1, -0.065, 0.01, 0.01); ink(x, '#fbf8f1', true, 0.005);
    const fc = { happy: '#ffd86a', meh: '#f1e2bd', cross: '#f4907e' }[mood] || '#f1e2bd';
    ell(x, 0.0, 0.055, 0.042, 0.042); ink(x, fc, true, 0.006);
    for (const s of [-1, 1]){ ell(x, s * 0.015, 0.065, 0.005, 0.007); x.fillStyle = OL; x.fill(); if (mood === 'cross') line(x, [[s * 0.026, 0.084], [s * 0.006, 0.076]], 0.005); }
    if (mood === 'happy') curve(x, [-0.018, 0.04], [0, 0.022], [0.018, 0.04], 0.006);
    else if (mood === 'cross') curve(x, [-0.018, 0.032], [0, 0.046], [0.018, 0.032], 0.006);
    else line(x, [[-0.016, 0.037], [0.016, 0.037]], 0.006);
  }
  const EMOTES = ['sweat', 'anger', 'note', 'question', 'exclaim', 'heart', 'dots'], MOODS = ['happy', 'meh', 'cross'];

  // ---------------------------------------------------------------- the sheet: every drawing for one person in one texture
  const FACES = ['neutral', 'smile', 'frown', 'worried'];
  function sheet(p){
    const b = p.bw, cells = [];
    const add = (name, x0, x1, y0, y1, draw) => cells.push({ name, x0, x1, y0, y1, draw });
    const big = fn => x => { x.scale(HS, HS); fn(x); };
    for (const f of FACES) add('head_' + f, -0.25 * HS, 0.25 * HS, -0.1 * HS, 0.5 * HS, big(x => headFront(x, p, f, false)));
    add('head_blink', -0.25 * HS, 0.25 * HS, -0.1 * HS, 0.5 * HS, big(x => headFront(x, p, 'neutral', true)));
    add('head_back', -0.25 * HS, 0.25 * HS, -0.1 * HS, 0.5 * HS, big(x => headBack(x, p)));
    add('head_side', -0.17 * HS, 0.17 * HS, -0.1 * HS, 0.5 * HS, big(x => headSide(x, p)));
    const sq = (k, fn) => x => { x.scale(1, k); fn(x); };
    add('torso_front', -0.3 * b, 0.3 * b, -0.13 * TS, 0.64 * TS, sq(TS, x => torso(x, p, 'front')));
    add('torso_back', -0.3 * b, 0.3 * b, -0.13 * TS, 0.64 * TS, sq(TS, x => torso(x, p, 'back')));
    add('torso_side', -0.28 * b, 0.22 * b, -0.13 * TS, 0.64 * TS, sq(TS, x => torso(x, p, 'side')));
    add('leg_front', -0.095, 0.095, -0.87 * LS, 0.05 * LS, sq(LS, x => leg(x, p, false)));
    add('leg_side', -0.08, 0.14, -0.87 * LS, 0.05 * LS, sq(LS, x => leg(x, p, true)));
    add('arm', -0.075, 0.075, -0.64 * AS, 0.05 * AS, sq(AS, x => arm(x, p)));
    const hb = back => x => { x.scale(HS, HS * 0.72); hairBehind(x, p, back); };
    if (p.hairBack){ add('hairB_front', -0.27 * HS, 0.27 * HS, -0.42 * HS * 0.72, 0.44 * HS * 0.72, hb(false)); add('hairB_back', -0.27 * HS, 0.27 * HS, -0.42 * HS * 0.72, 0.44 * HS * 0.72, hb(true)); }
    else if (p.hairStyle === 'ponytail' && !p.wrapped) add('hairB_back', -0.27 * HS, 0.27 * HS, -0.3 * HS * 0.72, 0.44 * HS * 0.72, hb(true));
    if (p.scarf) for (const v of ['front', 'back', 'side']) add('scarf_' + v, -0.13, 0.13, -0.27, 0.08, x => scarf(x, p, v));
    if (!p.wrapped && (p.hairStyle === 'long' || p.hairStyle === 'braids')) add('hairF', -0.27 * HS, 0.27 * HS, -0.36 * HS * 0.72, 0.3 * HS * 0.72, x => { x.scale(HS, HS * 0.72); hairFront(x, p); });
    if (p.skirt){ add('skirt_front', -0.3 * b, 0.3 * b, -0.44 * LS, 0.1 * LS, sq(LS, x => skirt(x, p, false))); add('skirt_side', -0.22 * b, 0.22 * b, -0.44 * LS, 0.1 * LS, sq(LS, x => skirt(x, p, true))); }
    if (p.bag === 1) add('bag', -0.12, 0.12, -0.26, 0.05, x => bag(x, p));
    add('phone', -0.035, 0.035, -0.045, 0.075, x => phoneProp(x));
    add('paper', -0.085, 0.085, -0.06, 0.17, x => paperProp(x));
    if (p.umbrella) add('umbrella', -0.065, 0.03, -0.67, 0.06, x => umbrellaProp(x, rgb(p.umbrellaCol || 0x2b2b2b)));
    if (p.clipboard) add('clipboard', -0.1, 0.1, -0.07, 0.21, x => clipboardProp(x));
    for (const k of EMOTES) add('emote_' + k, -0.075, 0.075, -0.075, 0.075, x => emoteArt(x, k));
    for (const k of MOODS) add('think_' + k, -0.12, 0.12, -0.09, 0.15, x => thoughtArt(x, k));
    const hand = SHOULDER - ARM;
    if (p.stick) add('stick', -0.08, 0.03, -hand - 0.02, 0.07, sq(hand / 0.84, x => stick(x)));
    // every drawing gets a white paper border: grow its rectangle by the border, draw it alone, then lay a dilated white
    // silhouette (with a faint grey edge) under it, and a little paper grain over the whole piece
    const e = (BORDER + 2) / S;
    for (const c of cells){ c.x0 -= e; c.x1 += e; c.y0 -= e; c.y1 += e; }
    const W = 1024, pad = 2; let cx = 0, cy = 0, row = 0;
    for (const c of cells){ const w = Math.ceil((c.x1 - c.x0) * S) + pad * 2, h = Math.ceil((c.y1 - c.y0) * S) + pad * 2; if (cx + w > W){ cx = 0; cy += row; row = 0; } c.px = cx + pad; c.py = cy + pad; c.pw = w - pad * 2; c.ph = h - pad * 2; cx += w; row = Math.max(row, h); }
    const H = Math.pow(2, Math.ceil(Math.log2(cy + row)));
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const x = cv.getContext('2d');
    const map = {}, grain = paperGrain();
    for (const c of cells){
      const t = document.createElement('canvas'); t.width = c.pw; t.height = c.ph; const tx = t.getContext('2d');
      tx.setTransform(S, 0, 0, -S, -c.x0 * S, c.y1 * S); c.draw(tx);
      tx.setTransform(1, 0, 0, 1, 0, 0); tx.globalCompositeOperation = 'source-atop'; tx.globalAlpha = 0.5; tx.fillStyle = tx.createPattern(grain, 'repeat'); tx.fillRect(0, 0, c.pw, c.ph);
      const sil = (r, col) => { const o = document.createElement('canvas'); o.width = c.pw; o.height = c.ph; const ox = o.getContext('2d');
        for (let k = 0; k < 16; k++){ const a = k / 16 * Math.PI * 2; ox.drawImage(t, Math.cos(a) * r, Math.sin(a) * r); }
        ox.drawImage(t, 0, 0); ox.globalCompositeOperation = 'source-in'; ox.fillStyle = col; ox.fillRect(0, 0, c.pw, c.ph); return o; };
      x.drawImage(sil(BORDER + 1.2, 'rgba(120,110,100,1)'), c.px, c.py);
      x.drawImage(sil(BORDER, '#fbf8f1'), c.px, c.py);
      x.drawImage(t, c.px, c.py);
      map[c.name] = { x0: c.x0, x1: c.x1, y0: c.y0, y1: c.y1, u0: c.px / W, u1: (c.px + c.pw) / W, v0: 1 - (c.py + c.ph) / H, v1: 1 - c.py / H };
    }
    return { canvas: cv, map };
  }

  let grainC = null;
  function paperGrain(){
    if (grainC) return grainC;
    const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), img = x.createImageData(128, 128);
    let sd = 9; const r = () => (sd = sd * 16807 % 2147483647) / 2147483647;
    for (let i = 0; i < 128 * 128; i++){ const v = 235 + r() * 20 - (r() < 0.04 ? 25 : 0); img.data[i * 4] = img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v - 6; img.data[i * 4 + 3] = 40; }
    x.putImageData(img, 0, 0);
    for (let i = 0; i < 60; i++){ x.strokeStyle = `rgba(90,80,70,${0.05 + r() * 0.06})`; x.lineWidth = 0.6; x.beginPath(); const px = r() * 128, py = r() * 128, a = r() * 6.28; x.moveTo(px, py); x.lineTo(px + Math.cos(a) * 8, py + Math.sin(a) * 8); x.stroke(); }
    return (grainC = c);
  }

  // ---------------------------------------------------------------- the person
  const NQ = 20;
  let blobTex = null;
  function blob(){
    if (blobTex) return blobTex;
    const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 2, 32, 32, 31);
    g.addColorStop(0, 'rgba(0,0,0,.42)'); g.addColorStop(0.6, 'rgba(0,0,0,.25)'); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64);
    return (blobTex = new T.CanvasTexture(c));
  }
  function make(spec){
    const p = look(spec), { canvas, map } = sheet(p);
    const tex = new T.CanvasTexture(canvas); tex.encoding = T.sRGBEncoding; tex.anisotropy = 4;
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(new Float32Array(NQ * 4 * 3), 3));
    geo.setAttribute('uv', new T.BufferAttribute(new Float32Array(NQ * 4 * 2), 2));
    geo.setAttribute('color', new T.BufferAttribute(new Float32Array(NQ * 4 * 3).fill(1), 3));
    const idx = []; for (let q = 0; q < NQ; q++){ const a = q * 4; idx.push(a, a + 1, a + 2, a, a + 2, a + 3); } geo.setIndex(idx);
    geo.boundingSphere = new T.Sphere(new T.Vector3(0, 0.95, 0), 1.2);
    const mat = new T.MeshBasicMaterial({ map: tex, alphaTest: 0.5, side: T.DoubleSide, vertexColors: true, toneMapped: false });
    const mesh = new T.Mesh(geo, mat); mesh.frustumCulled = false;
    const g = new T.Group(), card = new T.Group(); card.add(mesh); g.add(card);
    const sh = new T.Mesh(new T.PlaneGeometry(0.62 * p.bw, 0.4), new T.MeshBasicMaterial({ map: blob(), transparent: true, depthWrite: false }));
    sh.rotation.x = -Math.PI / 2; sh.position.y = 0.006; sh.renderOrder = -1; g.add(sh);
    const j = () => new T.Object3D();
    const b = { legR: j(), legL: j(), kneeR: j(), kneeL: j(), armR: j(), armL: j(), elbowR: j(), elbowL: j(), head: j(), spine: j() };
    g.userData = { toon: true, p, map, card, mesh, b, face: 'neutral', shut: false, lean: p.age > 68 ? 0.05 : 0 };
    all.add(g);
    return g;
  }
  // put quad q's corners at a drawing's rectangle, moved by (ox, oy), turned by a about the drawing's anchor, mirrored if fl
  const tmpW = new T.Vector3(), tmpC = new T.Vector3();
  function quad(P, U, C, q, m, ox, oy, z, a = 0, fl = false, sy = 1, shade = 1, sx = 1){
    if (!m || q >= NQ) return;
    const ca = Math.cos(a), sa = Math.sin(a);
    const xs = [m.x0, m.x1, m.x1, m.x0], ys = [m.y0, m.y0, m.y1, m.y1], us = fl ? [m.u1, m.u0, m.u0, m.u1] : [m.u0, m.u1, m.u1, m.u0], vs = [m.v0, m.v0, m.v1, m.v1];
    for (let k = 0; k < 4; k++){
      const lx = (fl ? -xs[k] : xs[k]) * sx, ly = ys[k] * sy;
      P[(q * 4 + k) * 3] = ox + lx * ca - ly * sa; P[(q * 4 + k) * 3 + 1] = oy + lx * sa + ly * ca; P[(q * 4 + k) * 3 + 2] = z;
      U[(q * 4 + k) * 2] = us[k]; U[(q * 4 + k) * 2 + 1] = vs[k];
      C[(q * 4 + k) * 3] = C[(q * 4 + k) * 3 + 1] = C[(q * 4 + k) * 3 + 2] = shade;
    }
  }
  function update(g, camera, instant){
    const u = g.userData, m = u.map, b = u.b, p = u.p, geo = u.mesh.geometry;
    const P = geo.attributes.position.array, U = geo.attributes.uv.array, C = geo.attributes.color.array;
    g.getWorldPosition(tmpW); camera.getWorldPosition(tmpC);
    const cy = Math.atan2(tmpC.x - tmpW.x, tmpC.z - tmpW.z);
    let r = 0; for (let o = g; o; o = o.parent) r += o.rotation.y;
    u.card.rotation.y = cy - r;
    // which drawings: the angle between where they face and where the camera is. Someone seen from behind, or walking to
    // the left of the picture, is the same drawing mirrored.
    let rel = r - cy; rel = Math.atan2(Math.sin(rel), Math.cos(rel));
    const hy = u.shownView === 'side' ? -0.06 : 0.06, ar = Math.abs(rel);      // a little hysteresis at the boundaries
    const want = ar < Math.PI * 0.3 + (u.shownView === 'front' ? 0.06 : u.shownView ? -0.06 : 0) ? 'front' : ar > Math.PI * 0.7 - (u.shownView === 'back' ? 0.06 : u.shownView ? -0.06 : 0) ? 'back' : 'side';
    const mt = (want === 'side' ? rel < 0 : want === 'back') ? -1 : 1, key = want + mt;
    // a change of drawing is a paper flip: the cut-out narrows to its edge, swaps, and opens out again
    const now = performance.now(), dt = Math.min(0.05, (now - (u.tPrev || now)) / 1000); u.tPrev = now;
    if (u.shownKey == null || instant || reduced){ u.shownKey = key; u.shownView = want; u.sx = mt; }
    else if (key !== u.shownKey){ const k = Math.abs(u.sx) - dt * 8; if (k <= 0.02){ u.shownKey = key; u.shownView = want; u.sx = mt * 0.02; } else u.sx = Math.sign(u.sx) * k; }
    else if (Math.abs(u.sx) < 1) u.sx = mt * Math.min(1, Math.abs(u.sx) + dt * 8);
    u.card.scale.x = u.sx;
    const view = u.shownView;
    P.fill(0);
    let q = 0; const skip = () => { q++; };
    const swing = [b.legR.rotation.x, b.legL.rotation.x], knee = [b.kneeR.rotation.x, b.kneeL.rotation.x];
    const asw = [b.armR.rotation.x, b.armL.rotation.x], shrug = [b.armR.rotation.z, b.armL.rotation.z];
    const look = b.head.rotation.y, nod = b.head.rotation.x, lean = u.lean + b.spine.rotation.x;
    const up = [b.armR.userData.up || 0, b.armL.userData.up || 0];
    // a raised arm bends at the elbow: draw it shorter so the hand lands at the ear or the chest
    const reach = i => { const v = Math.abs(up[i]); return v > 2.3 ? 0.68 : v > 1.5 ? 0.74 : v > 0.9 ? 0.86 : 1; };
    const hand = (ox, a, i) => { const k = i == null ? 1 : reach(i); return [ox + Math.sin(a) * ARM * k, SHOULDER - Math.cos(a) * ARM * k]; };
    const held = ['R', 'L'].map(h => (u.hold && u.hold[h]) || p.hands[h]);
    // a thing in hand: bags and furled umbrellas hang, sticks reach the floor, the rest is held up
    const prop = (h, x, y, z, mirror) => { const k = held[h]; if (!k || !m[k]) return skip(); quad(P, U, C, q++, m[k], x + (k === 'stick' ? 0.0 : 0), y, z, 0, (k === 'stick' || k === 'umbrella') ? mirror : false); };
    if (view === 'side'){
      // drawn facing +x: the far arm and leg first and darker, a forward swing turns a limb towards +x
      const hx = lean * 0.6;
      const aFar = -asw[1] + up[1] * 0.95;
      quad(P, U, C, q++, m.arm, hx * 0.6, SHOULDER, -0.04, aFar, false, reach(1), 0.72);
      { const [x, y] = hand(hx * 0.6, aFar, 1); prop(1, x, y, -0.045, false); }
      quad(P, U, C, q++, m.leg_side, -0.012, PELVIS, -0.03, -swing[1], false, 1, 0.78);
      quad(P, U, C, q++, m.leg_side, 0.012, PELVIS, 0.012, -swing[0], false, 1, 1);
      if (m.skirt_side) quad(P, U, C, q++, m.skirt_side, 0, PELVIS, 0.016, 0); else skip();
      quad(P, U, C, q++, m.torso_side, 0, PELVIS, 0, -lean);
      skip();
      quad(P, U, C, q++, m.head_side, hx, NECK, 0.02, -nod * 0.8 - lean);
      if (m.scarf_side) quad(P, U, C, q++, m.scarf_side, hx * 0.8, NECK, 0.025); else skip();
      skip();
      const a = -asw[0] + up[0] * 0.95;
      quad(P, U, C, q++, m.arm, hx * 0.6, SHOULDER, 0.03, a, false, reach(0));
      const [x, y] = hand(hx * 0.6, a, 0);
      prop(0, x + (held[0] === 'stick' ? 0.03 : 0), y, 0.036, false);
    } else {
      const back = view === 'back', sh = (p.f ? 0.175 : 0.2) * p.bw + 0.018, hip = 0.075 * p.bw;
      // seen from the front or back a step lifts the foot a little and swings the arm a little
      const lift = i => Math.max(0, -swing[i]) * 0.07 + Math.max(0, knee[i] - 0.1) * 0.03;
      const armA = i => { const s = i === 0 ? -1 : 1; return s * 0.07 + shrug[i] + asw[i] * 0.15 * s - s * up[i]; };
      const armZ = i => up[i] > 0.28 ? 0.012 : -0.02;          // an arm brought across the body is drawn in front of it
      if (m.hairB_front && !back) quad(P, U, C, q++, m.hairB_front, 0, NECK, -0.05); else skip();
      for (const i of [0, 1]) quad(P, U, C, q++, m.leg_front, (i ? 1 : -1) * hip, PELVIS + lift(i), -0.03);
      for (const i of [0, 1]) quad(P, U, C, q++, m.arm, (i ? 1 : -1) * sh, SHOULDER - 0.025, armZ(i), armA(i), false, reach(i));
      quad(P, U, C, q++, back ? m.torso_back : m.torso_front, 0, PELVIS, 0);
      if (m.skirt_front) quad(P, U, C, q++, m.skirt_front, 0, PELVIS, 0.006); else skip();
      if (m.hairB_back && back) quad(P, U, C, q++, m.hairB_back, 0, NECK, 0.012); else skip();
      const turn = Math.abs(look) > 0.55 && !back;
      const hd = back ? m.head_back : turn ? m.head_side : m['head_' + (u.shut ? 'blink' : u.face)] || m.head_neutral;
      if (m.hairF && !back) quad(P, U, C, q++, m.hairF, 0, NECK, 0.01); else skip();
      quad(P, U, C, q++, hd, Math.sin(look) * 0.02 * (back ? -1 : 1), NECK - Math.max(0, nod) * 0.02, 0.02, 0, turn && look < 0, 1 - Math.max(0, nod) * 0.05);
      if (m.scarf_front) quad(P, U, C, q++, back ? m.scarf_back : m.scarf_front, 0, NECK, 0.025); else skip();
      for (const i of [0, 1]){ const [x, y] = hand((i ? 1 : -1) * sh, armA(i), i); prop(i, x, y - 0.025, up[i] > 0.28 || held[i] === 'phone' ? 0.03 : 0.024, i === 0); }
    }
    // signs over the head: an emote pops up beside it, a thought bubble above it (drawn the right way round when mirrored)
    const fl = u.sx < 0, sgn = fl ? -1 : 1;
    if (u.emo && now < u.emo.until){ const k = reduced ? 1 : Math.min(1, (now - u.emo.t0) / 140), pop = k < 1 ? 0.4 + 0.75 * k : 1 + Math.max(0, 0.12 - (now - u.emo.t0 - 140) / 1500);
      quad(P, U, C, q++, m['emote_' + u.emo.k], sgn * 0.2, NECK + 0.5 + (reduced ? 0 : Math.sin(now / 160) * 0.008), 0.05, 0, fl, pop, 1, pop); } else skip();
    if (u.thk && now < u.thk.until){ const k = reduced ? 1 : Math.min(1, (now - u.thk.t0) / 200); quad(P, U, C, q++, m['think_' + u.thk.mood], sgn * 0.07, NECK + 0.66, 0.05, 0, fl, k, 1, k); } else skip();
    u.card.rotation.z = reduced ? 0 : (u.sway || 0);
    if (u.bub){ if (now > u.bub.until){ g.remove(u.bub.s); u.bub.s.material.map.dispose(); u.bub.s.material.dispose(); u.bub = null; } else u.bub.s.position.set(0, (NECK + 0.78) * 1, 0); }
    geo.attributes.position.needsUpdate = true; geo.attributes.uv.needsUpdate = true; geo.attributes.color.needsUpdate = true;
    u.mesh.material.color.setScalar(light * (u.bright == null ? 1 : u.bright));
  }
  function face(g, f){ g.userData.face = FACES.includes(f) ? f : 'neutral'; }
  function emote(g, k, dur = 1.8){ const n = performance.now(); g.userData.emo = { k: EMOTES.includes(k) ? k : 'dots', t0: n, until: n + dur * 1000 }; }
  function think(g, mood, dur = 2.4){ const n = performance.now(); g.userData.thk = { mood: MOODS.includes(mood) ? mood : 'meh', t0: n, until: n + dur * 1000 }; }
  function hold(g, h, k){ const u = g.userData; u.hold = u.hold || {}; u.hold[h] = k || null; }
  // a speech bubble as a sprite, sized to the screen so it reads at any distance; tone 'good' or 'bad' tints the rim
  function say(g, text, tone, dur = 3.2, size = 1){
    const u = g.userData; if (u.bub){ g.remove(u.bub.s); u.bub.s.material.map.dispose(); u.bub.s.material.dispose(); u.bub = null; }
    if (!text) return;
    const W = 512, c = document.createElement('canvas'), x = c.getContext('2d'), font = '600 34px Archivo, Arial, sans-serif';
    x.font = font; const words = String(text).split(' '), lines = []; let ln = '';
    for (const w of words){ const t = ln ? ln + ' ' + w : w; if (x.measureText(t).width > W - 70 && ln){ lines.push(ln); ln = w; } else ln = t; } if (ln) lines.push(ln);
    const L = lines.slice(0, 3), bw = Math.min(W - 20, Math.max(...L.map(l => x.measureText(l).width)) + 56), H = L.length * 42 + 60;
    c.width = W; c.height = H + 34;
    const x0 = (W - bw) / 2, rim = tone === 'good' ? '#2c8a5a' : tone === 'bad' ? '#c0392b' : '#2b211c';
    const path = () => { x.beginPath(); x.moveTo(x0 + 22, 6); x.lineTo(x0 + bw - 22, 6); x.quadraticCurveTo(x0 + bw - 4, 6, x0 + bw - 4, 28); x.lineTo(x0 + bw - 4, H - 22); x.quadraticCurveTo(x0 + bw - 4, H, x0 + bw - 26, H);
      x.lineTo(W / 2 + 18, H); x.lineTo(W / 2 - 4, H + 28); x.lineTo(W / 2 - 6, H); x.lineTo(x0 + 26, H); x.quadraticCurveTo(x0 + 4, H, x0 + 4, H - 22); x.lineTo(x0 + 4, 28); x.quadraticCurveTo(x0 + 4, 6, x0 + 22, 6); x.closePath(); };
    x.lineJoin = 'round'; path(); x.lineWidth = 16; x.strokeStyle = '#fbf8f1'; x.stroke(); path(); x.fillStyle = '#fbf8f1'; x.fill(); x.lineWidth = 5; x.strokeStyle = rim; x.stroke();
    x.font = font; x.fillStyle = '#2b211c'; x.textAlign = 'center'; x.textBaseline = 'middle'; L.forEach((l, i) => x.fillText(l, W / 2, 30 + 21 + i * 42));
    const tex = new T.CanvasTexture(c); tex.encoding = T.sRGBEncoding;
    const s = new T.Sprite(new T.SpriteMaterial({ map: tex, sizeAttenuation: false, depthTest: false, transparent: true, toneMapped: false }));
    // with sizeAttenuation off, a scale of 1 is about a screen height (for a 50 degree lens): the full canvas is a third of one
    s.center.set(0.5, 0); s.renderOrder = 10; const k = 0.00064 * size / Math.max(0.6, g.scale.y || 1); s.scale.set(W * k, c.height * k, 1); s.position.set(0, NECK + 0.78, 0);
    g.add(s); u.bub = { s, until: performance.now() + dur * 1000 };
  }
  function blink(g, on){ g.userData.shut = !!on; }
  // someone taken out of the scene for good: free their texture and geometry on the GPU
  function dispose(g){
    const u = g.userData; all.delete(g);
    u.mesh.geometry.dispose(); if (u.mesh.material.map) u.mesh.material.map.dispose(); u.mesh.material.dispose();
    for (const o of g.children) if (o.isMesh && o !== u.mesh){ o.geometry.dispose(); o.material.dispose(); }
    if (u.bub){ u.bub.s.material.map.dispose(); u.bub.s.material.dispose(); u.bub = null; }
  }
  function updateAll(camera, instant){ for (const g of all){ if (!g.parent){ dispose(g); continue; } if (g.visible) update(g, camera, instant); } }

  // ---------------------------------------------------------------- ID photo
  function portrait(spec, w = 160, h = 200){
    const p = look(spec), cv = document.createElement('canvas'); cv.width = w * 2; cv.height = h * 2; const x = cv.getContext('2d');
    x.fillStyle = '#a9bccd'; x.fillRect(0, 0, cv.width, cv.height);
    const k = cv.height * 1.15, nx = cv.width / 2, ny = cv.height * 0.74;
    x.save(); x.setTransform(k, 0, 0, -k, nx, ny + (SHOULDER + 0.02 - PELVIS) * k * 0 + 0); x.translate(0, -(NECK - PELVIS) + 0.045); torso(x, p, 'front'); x.restore();
    x.save(); x.setTransform(k * HS, 0, 0, -k * HS, nx, ny); if (p.hairBack) hairBehind(x, p, false); x.restore();
    x.save(); x.setTransform(k * HS, 0, 0, -k * HS, nx, ny); headFront(x, p, 'neutral', false); x.restore();
    return cv.toDataURL('image/png');
  }

  window.Toons = { make, update, updateAll, face, blink, portrait, emote, think, hold, say, setLight(v){ light = v; }, setReduced(v){ reduced = !!v; }, get count(){ return all.size; } };
})();
