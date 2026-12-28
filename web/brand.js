/* ================= THE BANK'S BRANDING =================
   The player names their bank and picks a colour scheme. The engine keeps the name (it appears in letters and the
   newspaper) and the scheme's key; this file holds what each scheme looks like, the picker used on the title screen and
   in the Branch tab, and applying a brand to the page (CSS, via html[data-scheme]) and the 3D hall (Scene.brand).
   Schemes are fixed sets rather than free colours so text keeps its contrast in both the dark and light themes. */
const BRANDS = {
  //            name shown           hall walls  refurbished  dado      pillars    metal trim  ropes     meeting room  sign        sign ink    sign line   staff top  trousers   tie       swatch (walls, trim)   marble floor tint (null: the green marble)
  heritage: { label: 'Heritage green',        wall: 0x15372f, wallUp: 0x1f5246, dado: null,     stone: null,     metal: null,     rope: null,     room: null,     sign: '#0d1f1b', ink: '#d9ab4f', sub: '#9fc7b6', top: 0x22324f, legs: 0x1b2433, tie: 0xc99a3e, sw: ['#15372f', '#d9ab4f'], floor: null },
  navy:     { label: 'Navy and silver',       wall: 0x121f36, wallUp: 0x1a2c4a, dado: 0x0a1322, stone: 0x1d3050, metal: 0xb9c2cc, rope: 0x2b4a7a, room: 0x1a2c4a, sign: '#0b1526', ink: '#dfe6ee', sub: '#9fb3cc', top: 0x1c2a44, legs: 0x151d2c, tie: 0xb9c2cc, sw: ['#14243f', '#c7d0da'], floor: 0xa9b8d2 },
  claret:   { label: 'Claret and gold',       wall: 0x3a141f, wallUp: 0x55202e, dado: 0x220a11, stone: 0x4f2030, metal: 0xd4a93c, rope: 0x1f2f4f, room: 0x55202e, sign: '#220a11', ink: '#e8c25a', sub: '#d8a8b2', top: 0x3a141f, legs: 0x1e1418, tie: 0xd4a93c, sw: ['#3a141f', '#e0b84a'], floor: 0xcfa89c },
  teal:     { label: 'Teal and copper',       wall: 0x0f3a40, wallUp: 0x16525a, dado: 0x082326, stone: 0x1a4c53, metal: 0xc07a4a, rope: 0x6b2a1a, room: 0x16525a, sign: '#082326', ink: '#eba077', sub: '#9cc7cb', top: 0x123a40, legs: 0x14211f, tie: 0xc07a4a, sw: ['#0f3a40', '#e09a6a'], floor: null },
  plum:     { label: 'Plum and rose gold',    wall: 0x2e1a3a, wallUp: 0x43285a, dado: 0x1a0e22, stone: 0x3d2650, metal: 0xd9a08a, rope: 0x5a1f4a, room: 0x43285a, sign: '#1a0e22', ink: '#f0bda8', sub: '#c2abd2', top: 0x2e1a3a, legs: 0x1d1622, tie: 0xd9a08a, sw: ['#2e1a3a', '#e8b4a0'], floor: 0xbba8cc },
  graphite: { label: 'Graphite and coral',    wall: 0x2a2e33, wallUp: 0x3a4047, dado: 0x16181b, stone: 0x363b41, metal: 0x9aa3ab, rope: 0xd9573a, room: 0x3a4047, sign: '#16181b', ink: '#ff8a65', sub: '#b3b9be', top: 0x2a2e33, legs: 0x1b1d20, tie: 0xff7a59, sw: ['#2a2e33', '#ff8a65'], floor: 0xb4b4b4 },
  royal:    { label: 'Royal blue and orange', wall: 0x131f45, wallUp: 0x1a2b5e, dado: 0x0b1330, stone: 0x18285a, metal: 0xc0c6cc, rope: 0xe07a2a, room: 0x1a2b5e, sign: '#0e1a3d', ink: '#ffa64d', sub: '#a9bbe6', top: 0x1a2f6b, legs: 0x141c33, tie: 0xffa64d, sw: ['#1a2f6b', '#ffa64d'], floor: 0xa6b6dc },
};

const Brand = (() => {
  const KEY = 'bm-brand';
  const look = scheme => BRANDS[scheme] || BRANDS.heritage;
  const full = b => ({ name: (b && b.name) || BANK_DEFAULT, scheme: b && BRANDS[b.scheme] ? b.scheme : 'heritage' });
  // show a brand on the page and in the hall, without changing the game
  function show(b){
    const f = full(b);
    if (f.scheme === 'heritage') delete document.documentElement.dataset.scheme; else document.documentElement.dataset.scheme = f.scheme;
    if (typeof Scene !== 'undefined' && Scene.brand) Scene.brand(f);
  }
  // the brand the next new game starts with, remembered on this device
  function pending(){ try { return cleanBrand(JSON.parse(localStorage.getItem(KEY) || 'null')); } catch (e) { return null; } }
  function remember(b){ try { if (b) localStorage.setItem(KEY, JSON.stringify(b)); else localStorage.removeItem(KEY); } catch (e) {} }
  // why a typed name can't be used, or '' when it can
  function problem(name){
    const n = String(name || '').replace(/\s+/g, ' ').trim();
    if (!n || n === BANK_DEFAULT) return '';
    if (n.length < 2) return 'A name needs at least 2 characters.';
    if (n.length > 28) return 'Keep the name to 28 characters or fewer.';
    const c = cleanBrand({ name: n, scheme: 'navy' });
    if (!c || c.name !== n) return /^[\p{L}\p{N}][\p{L}\p{N} &'’.,-]*$/u.test(n) ? 'Another bank in town already has that name.' : "Use letters, numbers, spaces and & ' . , - only, starting with a letter or number.";
    return '';
  }
  // the picker: a name field and a row of colour schemes, each with its name shown (not colour alone)
  function pickerHTML(b, id = 'bp'){
    const f = full(b);
    return `<div class="brandpick" id="${id}">
      <label class="eyebrow" for="${id}Name">Your bank's name</label>
      <input type="text" id="${id}Name" maxlength="28" autocomplete="off" spellcheck="false" placeholder="${esc(BANK_DEFAULT)}" value="${f.name === BANK_DEFAULT ? '' : esc(f.name)}">
      <p class="bpmsg" id="${id}Msg" role="status"></p>
      <span class="eyebrow" id="${id}Lab">Colours</span>
      <div class="swatches" role="radiogroup" aria-labelledby="${id}Lab">${Object.entries(BRANDS).map(([k, s]) => `<button type="button" role="radio" data-sch="${k}" aria-checked="${k === f.scheme}" tabindex="${k === f.scheme ? 0 : -1}" aria-label="${esc(s.label)}" title="${esc(s.label)}"><i style="background:${s.sw[0]}"><b style="background:${s.sw[1]}"></b></i></button>`).join('')}</div>
      <p class="bpname" id="${id}Sch">${esc(look(f.scheme).label)}</p>
    </div>`;
  }
  // wires a picker; onChange gets the brand as typed (cleaned, or null for the plain default) whenever it changes
  function wire(b, onChange, id = 'bp'){
    let cur = full(b);
    const root = document.getElementById(id), name = document.getElementById(id + 'Name'), msg = document.getElementById(id + 'Msg');
    const emit = () => { const why = problem(name.value); msg.textContent = why; root.classList.toggle('bad', !!why); const typed = name.value.replace(/\s+/g, ' ').trim() || BANK_DEFAULT;
      const nb = why ? null : cleanBrand({ name: typed, scheme: cur.scheme }); onChange(nb, !why); };
    name.oninput = () => emit();
    root.querySelector('.swatches').onclick = e => { const btn = e.target.closest('[data-sch]'); if (!btn) return; cur.scheme = btn.dataset.sch;
      root.querySelectorAll('[data-sch]').forEach(x => { x.setAttribute('aria-checked', x === btn); x.tabIndex = x === btn ? 0 : -1; }); document.getElementById(id + 'Sch').textContent = look(cur.scheme).label; emit(); };
    root.querySelector('.swatches').onkeydown = e => {       // arrow keys move through the schemes, as in any radio group
      if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) return; e.preventDefault();
      const ks = Object.keys(BRANDS), i = ks.indexOf(cur.scheme), n = ks[(i + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : ks.length - 1)) % ks.length];
      const btn = root.querySelector(`[data-sch="${n}"]`); btn.focus(); btn.click(); };
    return { value: () => { const why = problem(name.value); return why ? null : cleanBrand({ name: name.value.replace(/\s+/g, ' ').trim() || BANK_DEFAULT, scheme: cur.scheme }); }, valid: () => !problem(name.value) };
  }
  return { look, show, pending, remember, problem, pickerHTML, wire, full };
})();
