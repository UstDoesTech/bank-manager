// Injected before the page loads: the page's clock, timers, animation frames and CSS animations all run on a virtual
// time line that only moves when the film script steps it, so every frame of the video is exactly 1/30 s apart.
(() => {
  // a fixed seed, so every run plays the same game and the film can be planned
  let sd = 20261227; Math.random = () => { sd |= 0; sd = sd + 0x6D2B79F5 | 0; let t = Math.imul(sd ^ sd >>> 15, 1 | sd); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  let now = 0; const D0 = (window.__D0 || Date.UTC(2026, 11, 27, 9, 0, 0)), RD = Date;
  let rafQ = [], rafId = 0, tid = 0; const timers = new Map();
  performance.now = () => now;
  Date.now = () => D0 + now;
  window.requestAnimationFrame = cb => { rafQ.push([++rafId, cb]); return rafId; };
  window.cancelAnimationFrame = id => { rafQ = rafQ.filter(r => r[0] !== id); };
  window.setTimeout = (cb, ms = 0, ...a) => { timers.set(++tid, { at: now + Math.max(0, +ms || 0), cb, a }); return tid; };
  window.clearTimeout = id => timers.delete(id);
  window.setInterval = (cb, ms = 0, ...a) => { const id = ++tid; timers.set(id, { at: now + Math.max(1, +ms || 0), cb, a, every: Math.max(1, +ms || 0) }); return id; };
  window.clearInterval = id => timers.delete(id);
  const seen = new WeakSet();
  window.__now = () => now;
  window.__step = dt => {
    const end = now + dt;
    for (let guard = 0; guard < 500; guard++){
      let best = null; for (const [id, t] of timers) if (t.at <= end && (!best || t.at < best[1].at)) best = [id, t];
      if (!best) break; const [id, t] = best; now = Math.max(now, t.at); if (t.every) t.at += t.every; else timers.delete(id);
      try { typeof t.cb === 'function' ? t.cb(...t.a) : (0, eval)(t.cb); } catch (e) { console.error(e && e.message); }
    }
    now = end;
    for (const a of document.getAnimations()){
      if (!seen.has(a)){ seen.add(a); a._t = 0; try { a.pause(); } catch (e) {} }
      a._t += dt; try { a.currentTime = a._t; } catch (e) {}
    }
    const q = rafQ; rafQ = []; for (const [, cb] of q){ try { cb(now); } catch (e) { console.error(e && e.message); } }
  };
})();
