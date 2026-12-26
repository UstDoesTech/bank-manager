// People: skinned bodies built on MakeHuman's CC0 base mesh (blender/humans.py makes them; web/models.js carries them).
//
//   Humans.load(gltf)  takes the parsed people.glb
//   Humans.make(spec)  builds one person: a Group holding a 26-bone skeleton, the body, clothes, eyes, lashes and any hair,
//                      beard, hat, glasses and props. spec: { sex:'F'|'M', age, build:0|1|2, skin, hair, eye, hairStyle,
//                      beard, hat, hatCol, specs, outfit, top, legs, skirt, sleeves:'short'|'long', tie, stick, bag, scarf,
//                      seed } (colours as 0xRRGGBB).
// The person's userData has the bones (u.b.head, u.b['upperarm.L'], ...), face(name), blink(0..1) and pose helpers.
// Every body shares one geometry per sex; who someone is comes from morph targets (age, build, ethnicity) and the joint
// positions moved to match, so a person costs a skeleton and a few materials, not new geometry.
(function(){
  const T = window.THREE;
  let L = null;                                   // the loaded library
  const lin = h => new T.Color(h).convertSRGBToLinear();

  // ---- geometry out of the (meshopt, quantised) glTF: plain floats, node transform baked in, morph deltas scaled to match
  function deq(at){
    const a = at.isInterleavedBufferAttribute ? at.data.array : at.array, n = at.count, k = at.itemSize, out = new Float32Array(n * k);
    const d = !at.normalized ? 1 : a instanceof Int8Array ? 127 : a instanceof Uint8Array ? 255 : a instanceof Int16Array ? 32767 : a instanceof Uint16Array ? 65535 : 1;
    const get = [at.getX, at.getY, at.getZ, at.getW];
    for (let i = 0; i < n; i++) for (let j = 0; j < k; j++) out[i * k + j] = Math.max(-1, get[j].call(at, i) / d);
    return out;
  }
  function geo(o){
    const s = o.geometry, g = new T.BufferGeometry(), M = o.matrixWorld, sc = new T.Vector3().setFromMatrixScale(M);
    const P = deq(s.attributes.position), tmp = new T.Vector3();
    for (let i = 0; i < P.length; i += 3){ tmp.set(P[i], P[i + 1], P[i + 2]).applyMatrix4(M); P[i] = tmp.x; P[i + 1] = tmp.y; P[i + 2] = tmp.z; }
    g.setAttribute('position', new T.BufferAttribute(P, 3));
    if (s.attributes.normal){ const N = deq(s.attributes.normal); for (let i = 0; i < N.length; i += 3){ const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; N[i] /= l; N[i + 1] /= l; N[i + 2] /= l; } g.setAttribute('normal', new T.BufferAttribute(N, 3)); }
    if (s.attributes.uv) g.setAttribute('uv', new T.BufferAttribute(deq(s.attributes.uv), 2));
    if (s.attributes.skinIndex) g.setAttribute('skinIndex', new T.BufferAttribute(deq(s.attributes.skinIndex), 4));
    if (s.attributes.skinWeight) g.setAttribute('skinWeight', new T.BufferAttribute(deq(s.attributes.skinWeight), 4));
    if (s.attributes._region) g.setAttribute('region', new T.BufferAttribute(deq(s.attributes._region), 1));
    if (s.index) g.setIndex(new T.BufferAttribute(new Uint32Array(s.index.array), 1));
    if (s.morphAttributes && s.morphAttributes.position){
      g.morphAttributes.position = s.morphAttributes.position.map(at => { const D = deq(at); for (let i = 0; i < D.length; i += 3){ D[i] *= sc.x; D[i + 1] *= sc.y; D[i + 2] *= sc.z; } return new T.BufferAttribute(D, 3); });
      g.morphTargetsRelative = true;
    }
    if (!s.attributes.normal) g.computeVertexNormals();
    g.computeBoundingSphere(); g.boundingSphere.radius *= 1.6;   // skinned and morphed: keep culling generous
    g.userData = Object.assign({}, o.userData);
    return g;
  }

  function load(gltf){
    const G = {}, tex = {};
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse(o => {
      if (!o.isMesh) return;
      if (o.name.startsWith('T_')){ const m = o.material; tex[o.name.slice(2)] = m.map || m.normalMap; if (m.normalMap) tex.normalScale = m.normalScale.clone(); return; }
      G[o.name] = geo(o);
    });
    const ex = gltf.scene.userData || {};
    const morphs = ex.morphs || [];
    L = { G, tex, ex, morphs, mi: Object.fromEntries(morphs.map((n, i) => [n, i])), bones: ex.bones, REG: Object.fromEntries((ex.regions || []).map((n, i) => [n, i])), GAR: Object.fromEntries((ex.garments || []).map((n, i) => [n, i])) };
    for (const k of Object.keys(tex)) if (tex[k] && tex[k].isTexture){ tex[k].flipY = false; tex[k].anisotropy = 4; }
    return true;
  }

  // ---- materials: region masks (what the clothes cover), colours per garment, brows/stubble/scalp from the mask map
  const mask = names => names.reduce((m, n) => m + Math.pow(2, n), 0);
  function bodyMaterial(p){
    const m = new T.MeshStandardMaterial({ color: lin(p.skin), map: L.tex.skin, normalMap: p.old ? L.tex.normalOld : L.tex.normalYoung, roughness: 0.52, metalness: 0 });
    m.skinning = true; m.morphTargets = true; m.envMapIntensity = 0.15;
    m.normalScale = (L.tex.normalScale || new T.Vector2(1, 1)).clone().multiplyScalar(p.old ? 1.2 : 0.7);
    const U = { uHide:{ value:p.hide }, uMask:{ value:L.tex.mask }, uHair:{ value:lin(p.brow) }, uBrow:{ value:p.browK }, uStub:{ value:p.stub }, uScalp:{ value:p.scalp }, uTint:{ value:p.tint } };
    m.userData.U = U;
    m.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = 'attribute float region;\nuniform float uHide;\nuniform vec4 uTint[12];\nvarying float vHide;\nvarying vec4 vTint;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vHide = mod(floor(uHide / exp2(floor(region + 0.5))), 2.0);\n  vTint = uTint[int(region + 0.5)];');
      sh.fragmentShader = 'uniform sampler2D uMask;\nuniform vec3 uHair;\nuniform float uBrow, uStub, uScalp;\nvarying float vHide;\nvarying vec4 vTint;\n' + sh.fragmentShader
        .replace('void main() {', 'void main() {\n  if (vHide > 0.5) discard;')
        .replace('#include <map_fragment>', '#include <map_fragment>\n  vec3 mk = texture2D(uMask, vUv).rgb;\n  diffuseColor.rgb = mix(diffuseColor.rgb, uHair, clamp(mk.r * uBrow, 0.0, 1.0));\n  vec3 stubC = mix(diffuseColor.rgb * 0.6, uHair * 0.85, clamp((uStub - 0.5) * 2.0, 0.3, 1.0));\n  diffuseColor.rgb = mix(diffuseColor.rgb, stubC, clamp(mk.g * uStub, 0.0, 1.0));\n  diffuseColor.rgb = mix(diffuseColor.rgb, uHair * 0.9, clamp(mk.b * uScalp, 0.0, 1.0));\n  diffuseColor.rgb = mix(diffuseColor.rgb, vTint.rgb, vTint.a);');
    };
    m.customProgramCacheKey = () => 'human-body';
    return m;
  }
  const clothMaps = {};
  function clothTexture(kind){
    if (clothMaps[kind]) return clothMaps[kind];
    const N = 128, c = document.createElement('canvas'); c.width = c.height = N; const x = c.getContext('2d'), img = x.createImageData(N, N), h = new Float32Array(N * N);
    let sd = kind === 'twill' ? 5 : 3; const r = () => (sd = sd * 16807 % 2147483647) / 2147483647, nz = Array.from({ length: N * N }, r);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++){ const a = i / N * Math.PI * 32, b = j / N * Math.PI * 32;
      h[j * N + i] = (kind === 'twill' ? Math.sin((i + j) / N * Math.PI * 48) * 0.6 + Math.sin(a) * 0.2 : Math.sin(a) * Math.sin(b * 0.5 + Math.PI / 2 * Math.sign(Math.sin(a * 0.5))) * 0.7) + nz[j * N + i] * 0.35; }
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++){
      const hx = h[j * N + (i + 1) % N] - h[j * N + (i + N - 1) % N], hy = h[((j + 1) % N) * N + i] - h[((j + N - 1) % N) * N + i];
      let nx = -hx * 0.9, ny = -hy * 0.9, nz2 = 1; const l = Math.hypot(nx, ny, nz2); const o = (j * N + i) * 4;
      img.data[o] = (nx / l * 0.5 + 0.5) * 255; img.data[o + 1] = (ny / l * 0.5 + 0.5) * 255; img.data[o + 2] = (nz2 / l * 0.5 + 0.5) * 255; img.data[o + 3] = 255; }
    x.putImageData(img, 0, 0);
    const t = new T.CanvasTexture(c); t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = 4;
    return (clothMaps[kind] = t);
  }
  function clothMaterial(cols, hide, kind){
    const m = new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, normalMap: clothTexture(kind || 'weave') });
    m.skinning = true; m.morphTargets = true; m.envMapIntensity = 0.3; m.normalScale = new T.Vector2(0.5, 0.5);
    const U = { uHide:{ value:hide }, uCol:{ value:cols } };
    m.userData.U = U;
    m.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = 'attribute float region;\nuniform float uHide;\nuniform vec3 uCol[14];\nvarying float vHide;\nvarying vec3 vCol;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vHide = mod(floor(uHide / exp2(floor(region + 0.5))), 2.0);\n  vCol = uCol[int(region + 0.5)];');
      sh.fragmentShader = 'varying float vHide;\nvarying vec3 vCol;\n' + sh.fragmentShader.replace('void main() {', 'void main() {\n  if (vHide > 0.5) discard;').replace('#include <color_fragment>', '#include <color_fragment>\n  diffuseColor.rgb *= vCol;');
    };
    m.customProgramCacheKey = () => 'human-cloth';
    return m;
  }
  const hairMats = new Map();
  function hairMat(hex, cards){
    const key = hex + (cards ? 'c' : 's'); if (hairMats.has(key)) return hairMats.get(key);
    const c = lin(hex);
    const m = new T.MeshStandardMaterial({ color: cards ? c : c.clone().multiplyScalar(0.85), map: L.tex.strand, roughness: cards ? 0.55 : 0.7, metalness: 0 });
    if (cards){ m.alphaTest = 0.45; m.side = T.DoubleSide; m.alphaToCoverage = true; }
    m.envMapIntensity = 0.12;
    hairMats.set(key, m); return m;
  }
  let lashTex = null;
  function lashTexture(){
    if (lashTex) return lashTex;
    const c = document.createElement('canvas'); c.width = 128; c.height = 32; const x = c.getContext('2d');
    for (let i = 0; i < 60; i++){ const px = (i * 37 % 128) + (i % 3); x.strokeStyle = `rgba(20,12,8,${0.45 + (i % 4) * 0.1})`; x.lineWidth = 0.8; x.beginPath(); x.moveTo(px, 0); x.quadraticCurveTo(px + 1, 14, px + 3, 24 - (i % 5) * 3); x.stroke(); }
    lashTex = new T.CanvasTexture(c); lashTex.wrapS = T.RepeatWrapping; lashTex.flipY = false;
    return lashTex;
  }

  // ---- one person
  const hash = s => { let sd = Math.floor(Math.abs(s) * 1e6) % 2147483646 + 1; return () => (sd = sd * 16807 % 2147483647) / 2147483647; };
  const clamp01 = v => Math.max(0, Math.min(1, v));
  const R = n => L.REG[n], GA = n => L.GAR[n];
  function influences(p, rnd){
    const w = {};
    w.old = clamp01((p.age - 38) / 36); w.young = clamp01((27 - p.age) / 7) * 0.75;
    const b = p.build == null ? 1 : p.build;
    w.thin = b === 0 ? 0.55 + rnd() * 0.3 : rnd() * 0.15; w.heavy = b === 2 ? 0.6 + rnd() * 0.35 : b === 1 ? rnd() * 0.25 : 0;
    w.muscle = (p.sex === 'M' ? 0.15 : 0) + rnd() * 0.3;
    const c = lin(p.skin).getHSL({}), l = c.l, k = rnd();
    if (l < 0.3){ w.african = 0.55 + k * 0.4; }
    else if (l < 0.45){ if (k < 0.45) w.african = 0.3 + rnd() * 0.3; else if (k < 0.8) w.asian = 0.2 + rnd() * 0.3; }
    else if (l < 0.62){ if (k < 0.5) w.asian = 0.35 + rnd() * 0.45; else w.caucasian = 0.2 + rnd() * 0.3; }
    else { w.caucasian = 0.35 + rnd() * 0.45; if (k < 0.2) w.asian = 0.4; }
    return w;
  }
  function make(spec){
    const p = Object.assign({ sex:'M', age:38, build:1, skin:0xd9a98c, hair:0x3a2a1e, eye:'brown', outfit:'casual', top:0x3b62a8, legs:0x2a2f3a, sleeves:'long' }, spec);
    const rnd = hash(p.seed != null ? p.seed : Math.random()), sx = p.sex === 'F' ? 'F' : 'M', ex = L.ex;
    const w = influences(p, rnd);
    p.old = p.age > 52;
    // skeleton at this person's proportions
    const rest = ex.rest[sx], jd = ex.jd[sx], nb = L.bones.length;
    const J = rest.map(r => r.slice());
    for (const [n, k] of Object.entries(w)) if (k && jd[n]) for (let i = 0; i < nb; i++) for (let a = 0; a < 3; a++) J[i][a] += jd[n][i][a] * k;
    const bones = [], B = {};
    L.bones.forEach(([name, parent], i) => {
      const b = new T.Bone(); b.name = name; const pj = parent ? J[L.bones.findIndex(x => x[0] === parent)] : [0, 0, 0];
      b.position.set(J[i][0] - pj[0], J[i][1] - pj[1], J[i][2] - pj[2]); b.rotation.order = 'XYZ';
      if (parent) B[parent].add(b); bones.push(b); B[name] = b;
    });
    const g = new T.Group(), rig = new T.Group(); g.add(rig); rig.add(bones[0]);
    g.updateMatrixWorld(true);
    const skel = new T.Skeleton(bones);
    const skinned = [];
    // Who this is (age, build, ethnicity) is baked into the person's own copy of the positions once; only the face
    // (smile, frown, worried, blink) stays as live morph targets, and only on the body and lashes.
    const addSkinned = (key, mat, cast = false, live = false) => {
      const src = L.G[key + '_' + sx]; if (!src) return null;
      const geo = personal(src, w, live);
      mat.morphTargets = live;
      const me = new T.SkinnedMesh(geo, mat); me.castShadow = cast; me.receiveShadow = true; me.frustumCulled = false;
      if (live){ me.morphTargetDictionary = Object.fromEntries(FACE.map((n, i) => [n, i])); me.morphTargetInfluences = FACE.map(() => 0); }
      rig.add(me); me.bind(skel); skinned.push(me); return me;
    };
    // what the clothes cover: body zones hidden, garment regions shown or hidden, a colour per garment region
    const top = lin(p.top), legs = lin(p.legs), white = lin(0xffffff);
    const col = new Array(14).fill(null).map(() => white.clone());
    const jacket = ['suit', 'cardigan', 'hivis', 'hoodie', 'chef'].includes(p.outfit);
    const shirtC = ['suit', 'cardigan', 'hivis'].includes(p.outfit) ? lin(p.shirt || 0xf2f0ea) : top;
    col[GA('shirt')] = col[GA('sleeveShort')] = col[GA('sleeveLong')] = shirtC;
    col[GA('trousers')] = col[GA('skirt')] = legs;
    const jacketC = p.outfit === 'hivis' ? lin(0xd7e21a) : p.outfit === 'chef' ? lin(0xf2f0ea) : top;
    col[GA('jacket')] = col[GA('jacketV')] = col[GA('jacketSleeve')] = jacketC; col[GA('band')] = p.outfit === 'hivis' ? lin(0xd8d8d8) : jacketC;
    col[GA('tie')] = lin(p.tie || 0x7a2f3f);
    const long = p.sleeves !== 'short' || jacket;
    const zones = ['torso', 'armUp', 'foot'], hideG = [], jHide = [];
    if (long) zones.push('armLow'); else hideG.push('sleeveLong');
    if (p.skirt){ zones.push('hips'); hideG.push('trousers'); } else zones.push('hips', 'legs');
    if (jacket && p.outfit !== 'hivis') hideG.push('sleeveLong', 'sleeveShort');
    if (p.outfit === 'suit' || p.outfit === 'cardigan') jHide.push('jacketV');
    if (p.outfit === 'hivis') jHide.push('jacketSleeve');
    if (!(p.tie || (p.outfit === 'suit' && p.sex !== 'F'))) hideG.push('tie');
    const tint = new Array(12).fill(null).map(() => new T.Vector4(0, 0, 0, 0));
    if (p.skirt){ const tc = lin(p.tights || 0x2b2526); tint[R('legs')].set(tc.r, tc.g, tc.b, 0.85); }
    const covered = zones;
    const grey = lin(p.hair).getHSL({}).s < 0.12 && lin(p.hair).getHSL({}).l > 0.45;
    const bodyM = bodyMaterial({ skin:p.skin, old:p.old, hide:mask(covered.map(R)), brow: p.brow || p.hair, browK: grey ? 0.45 : 0.8, stub: p.sex === 'M' && !p.beard ? (p.stubble != null ? p.stubble : 0.12 + rnd() * 0.25) : p.beard === 'short' ? 0.75 : p.beard === 'full' ? 1.0 : 0, scalp: p.scalp || 0, tint });
    const body = addSkinned('Body', bodyM, true, true);
    addSkinned('Garment', clothMaterial(col, mask(hideG.map(GA)), 'weave'), true);
    if (p.skirt) addSkinned('Skirt', clothMaterial(col, 0, 'twill'), true);
    if (jacket) addSkinned('Jacket', clothMaterial(col, mask(jHide.map(GA)), p.outfit === 'suit' ? 'twill' : 'weave'), true);
    addSkinned('Shoes', (() => { const m = new T.MeshStandardMaterial({ color: lin(p.shoes || 0x1a1410), roughness: 0.35 }); m.skinning = true; m.morphTargets = true; return m; })());
    const lashM = new T.MeshStandardMaterial({ color: 0x140c08, map: lashTexture(), alphaTest: 0.3, side: T.DoubleSide, roughness: 0.7 }); lashM.skinning = true; lashM.morphTargets = true;
    addSkinned('Lashes', lashM, false, true);
    // eyes
    const eyeMat = new T.MeshStandardMaterial({ map: L.tex['eye_' + p.eye] || L.tex.eye_brown, roughness: 0.08, metalness: 0 }); eyeMat.envMapIntensity = 1.1;
    const eyes = [];
    const ep = ex.eyes[sx], ed = ex.eyesD[sx], hj = J[L.bones.findIndex(x => x[0] === 'head')];
    for (let s = 0; s < 2; s++){
      const e = new T.Mesh(L.G.Eye, eyeMat); const q = ep[s].slice();
      for (const [n, k] of Object.entries(w)) if (k && ed[n]) for (let a = 0; a < 3; a++) q[a] += ed[n][s][a] * k;
      e.position.set(q[0] - hj[0], q[1] - hj[1], q[2] - hj[2]); if (s === 1) e.scale.x = -1;
      B.head.add(e); eyes.push(e);
    }
    // hair, beard, hat and glasses: rigid, carried by the head bone, scaled from the neutral head to this person's
    const hf = ex.headFit[sx].map(r => r.slice());
    for (const [n, k] of Object.entries(w)) if (k && ex.headFitD[sx][n]) for (let r = 0; r < 2; r++) for (let a = 0; a < 3; a++) hf[r][a] += ex.headFitD[sx][n][r][a] * k;
    const hsc = new T.Vector3(...hf[0]), hof = new T.Vector3(...hf[1]);
    const hairC = lin(p.hair), extras = [];
    const onHead = (key, mat, cast = true) => { const geo = L.G[key]; if (!geo) return null; const me = new T.Mesh(geo, mat); me.scale.copy(hsc); me.position.copy(hof); me.castShadow = cast; me.receiveShadow = true; B.head.add(me); extras.push(me); return me; };
    const wrapped = p.hat === 'hijab' || p.hat === 'turban';
    if (p.hairStyle && !wrapped){
      const s2 = p.hat && ['beanie', 'cap', 'flatcap'].includes(p.hat) ? 0.985 : 1;
      const a = onHead('Hair_' + p.hairStyle + '_cap', hairMat(p.hair, false)), b = onHead('Hair_' + p.hairStyle + '_cards', hairMat(p.hair, true), ['long', 'bob', 'curly', 'ponytail', 'bun'].includes(p.hairStyle));
      for (const m of [a, b]) if (m) m.scale.multiplyScalar(s2);
    }
    if (p.beard && p.beard !== 'short'){ if (p.beard !== 'full') onHead('Beard_' + p.beard + '_cap', hairMat(p.hair, false), false); onHead('Beard_' + p.beard + '_cards', hairMat(p.hair, true), false); }
    if (p.hat && p.hat !== 'hijab'){ const hm = new T.MeshStandardMaterial({ color: lin(p.hatCol || 0x22324f), roughness: 0.85, side: T.DoubleSide, normalMap: clothTexture('weave') }); hm.normalScale = new T.Vector2(0.4, 0.4);
      const m = onHead('Hat_' + p.hat, hm); if (m && ['long', 'bob', 'curly', 'braids', 'ponytail', 'bun'].includes(p.hairStyle) && !wrapped) m.scale.multiplyScalar(1.04); }
    if (p.hat === 'hijab'){ const hm = new T.MeshStandardMaterial({ color: lin(p.hatCol || 0x22324f), roughness: 0.85, normalMap: clothTexture('weave') }); hm.skinning = true; hm.morphTargets = true; hm.normalScale = new T.Vector2(0.4, 0.4); addSkinned('Hijab', hm, true); }
    const onBone = (key, bone, mat, cast = true) => { const geo = L.G['Prop_' + key]; if (!geo) return null; const me = new T.Mesh(geo, mat); me.castShadow = cast; B[bone].add(me); extras.push(me); return me; };
    const pm = (hex, rough = 0.7, metal = 0) => new T.MeshStandardMaterial({ color: lin(hex), roughness: rough, metalness: metal });
    if (p.stick) onBone('stick', 'hand.R', pm(0x5b3a22, 0.55));
    if (p.bag === 1) onBone('handbag', 'hand.L', pm(p.bagCol || 0x7a2f3f, 0.5));
    if (p.bag === 2) onBone('pack', 'chest', pm(p.bagCol || 0x2b2b2b, 0.8));
    if (p.lanyard) onBone('lanyard', 'chest', pm(p.lanyard, 0.6), false);
    if (p.badge) onBone('badge', 'chest', pm(0xc9a24a, 0.3, 0.8), false);
    if (p.scarf) onBone('scarf', 'chest', (() => { const m = pm(p.scarf, 0.95); m.normalMap = clothTexture('weave'); return m; })());
    if (p.outfit === 'hoodie') onBone('hood', 'chest', (() => { const m = pm(p.top, 0.85); m.normalMap = clothTexture('weave'); return m; })());
    if (p.outfit === 'chef') onBone('collar', 'chest', pm(0xf2f0ea, 0.7), false);
    if (p.specs) onHead('Glasses', new T.MeshStandardMaterial({ color: lin(p.frame || 0x1a1410), roughness: 0.3, metalness: 0.2 }), false);
    const u = g.userData = { human:true, p, b:B, skel, skinned, eyes, body, w, face:'neutral', faceW:{ smile:0, frown:0, worried:0 }, blinkV:0 };
    pose(g, 'stand');
    return g;
  }
  const FACE = ['smile', 'frown', 'worried', 'blink'];
  function personal(src, w, live){
    const g = new T.BufferGeometry();
    for (const k of Object.keys(src.attributes)) if (k !== 'position') g.setAttribute(k, src.attributes[k]);
    g.setIndex(src.index);
    const P = src.attributes.position.array.slice(), M = src.morphAttributes.position || [];
    for (const [n, k] of Object.entries(w)){ const i = L.mi[n]; if (!k || i == null || !M[i]) continue; const D = M[i].array; for (let j = 0; j < P.length; j++) P[j] += D[j] * k; }
    g.setAttribute('position', new T.BufferAttribute(P, 3));
    if (live && M.length){ g.morphAttributes.position = FACE.map(n => M[L.mi[n]]); g.morphTargetsRelative = true; }
    g.boundingSphere = src.boundingSphere;
    return g;
  }
  // face morphs live on the body and lashes
  function setMorph(g, name, v){ const i = FACE.indexOf(name); if (i < 0) return; for (const m of g.userData.skinned) if (m.morphTargetInfluences) m.morphTargetInfluences[i] = v; }
  function face(g, f){
    const u = g.userData; u.face = f;
    const t = { smile: f === 'smile' ? 0.85 : 0, frown: f === 'frown' ? 0.8 : 0, worried: f === 'worried' ? 0.9 : 0 };
    for (const k of Object.keys(t)) setMorph(g, k, t[k]);
  }
  function blink(g, v){ g.userData.blinkV = v; setMorph(g, 'blink', v); }
  // The meshes are built standing (arms by the sides), so the rest pose needs no rotations; just relax the fingers.
  function pose(g){
    const B = g.userData.b;
    for (const s of ['L', 'R']){ B['fingers.' + s].rotation.set(0.3, 0, 0); B['thumb.' + s].rotation.set(0.1, 0, 0); }
    g.userData.rest = {}; for (const n of Object.keys(B)) g.userData.rest[n] = B[n].quaternion.clone();
  }
  window.Humans = { load, make, face, blink, setMorph, get ready(){ return !!L; }, get lib(){ return L; } };
})();
