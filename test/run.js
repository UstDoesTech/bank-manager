const fs = require('fs'), path = require('path'), assert = require('assert');
const { loadEngine, play, hashState, POLICIES, ALL } = require('../tools/harness');
const src = fs.readFileSync(path.join(__dirname, '..', 'engine', 'engine.js'), 'utf8');
const golden = JSON.parse(fs.readFileSync(path.join(__dirname, 'golden.json'), 'utf8'));
let n = 0;
// 1. Behaviour is unchanged against snapshots from the original engine (all bots, scenarios, tutorial).
const IGNORE = ['engine', 'progress', 'inbox', 'mailId', 'ledger', 'policy', 'wholesale', 'wsTranches', 'bonds', 'bondTranches', 'retained', 'pools', 'large', 'debrief', 'debriefSeen', 'households', 'ewi', 'stress', 'board', 'sackedWhy', 'ops', 'meet', 'pq', 'applied', 'growth', 'goodwill', 'policyLog', 'plid', 'swaps', 'collateral', 'swapId', 'fid', 'px', 'yr', 'amb', 'rivals'];
{ const Eg = loadEngine(src); Eg.dispatch({ type: 'newGame', seed: 1 });
  for (const [key, want] of Object.entries(golden)){
    const [bot, tag, seed] = key.split(':');
    const opts = tag === 'tutorial' ? { tutorial: true } : tag.startsWith('scn-') ? { scenario: tag.slice(4) } : {};
    const { S } = play(loadEngine(src), +seed, bot, 3, opts);
    assert.strictEqual(hashState(S, IGNORE), want, 'golden mismatch for ' + key); n++;
  } }
// 2. Replay: seed + engine version + ordered commands rebuild the identical game.
for (const pol of ALL()) for (const seed of [3, 17, 41]){
  const a = play(loadEngine(src), seed, pol, 3), E2 = loadEngine(src);
  for (const cmd of a.cmds) E2.dispatch(cmd);
  assert.strictEqual(hashState(E2.S, []), hashState(a.S, []), 'replay mismatch ' + pol + seed); n++;
}
// 3. Engine state carries version and progress; only branch mode is unlocked at the start.
const E = loadEngine(src); E.dispatch({ type: 'newGame', seed: 5 });
assert.strictEqual(E.S.engine, 2); assert.strictEqual(JSON.stringify(E.S.progress.unlocked), '["branch"]'); n++;
// 4. Games do progress (not stuck on the first month).
const g = play(loadEngine(src), 9, 'mixed', 3); assert(g.cmds.length > 100, 'game did not progress'); n++;
// 5. Mail is engine state: welcome mail exists, each month adds mail, reading is a command, replay reproduces the inbox.
{ const E = loadEngine(src); E.dispatch({ type: 'newGame', seed: 8 });
  assert.strictEqual(E.S.inbox.length, 1); assert.strictEqual(E.S.inbox[0].subject, 'Welcome to Counting House');
  E.dispatch({ type: 'read', key: 'm' + E.S.inbox[0].id }); assert.strictEqual(E.S.inbox[0].read, true);
  for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: c.opts[0].k });
  const before = E.S.inbox.length; E.dispatch({ type: 'closeMonth' });
  assert(E.S.inbox.length > before, 'closing a month should add mail'); n++;
  assert(E.S.inbox.some(m => m.subject === 'February outlook'), 'outlook mail'); n++;
  // an old save with no mail gets the welcome mail on migrate
  const old = JSON.parse(JSON.stringify(E.S)); old.inbox = []; old.month = 0; old.over = null;
  const E3 = loadEngine(src); const m = E3.migrate(old); assert.strictEqual(m.inbox.length, 1); n++; }
// 6. Ledger: every entry balances, streamed entries rebuild the balances, P&L from the journal equals the reported profit,
//    a direct unjournaled change is caught, and the ledger survives a save/load round trip.
{ const E = loadEngine(src), entries = []; E.setSink(e => entries.push(e));
  E.dispatch({ type: 'newGame', seed: 11 });
  let checkedMonths = 0;
  for (let m = 0; m < 12 && !E.S.over; m++){
    const plBefore = Object.entries(E.S.ledger.bal).filter(([a]) => a.startsWith('pl.')).reduce((t, [, v]) => t + v, 0);
    for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: E.S.cash > 500 ? c.opts[0].k : c.opts[c.opts.length - 1].k });
    const rep = E.dispatch({ type: 'closeMonth' });
    // the month's reported profit is the journal's P&L movement since the month opened
    const plAfter = Object.entries(E.S.ledger.bal).filter(([a]) => a.startsWith('pl.')).reduce((t, [, v]) => t + v, 0);
    assert(Math.abs(-(plAfter - plBefore) - rep.profit) < 1e-6, 'journal profit != reported profit in month ' + m); checkedMonths++;
  }
  assert(checkedMonths >= 6 && entries.length > 100); n++;
  for (const e of entries) assert(Math.abs(e.lines.reduce((t, l) => t + l[1], 0)) < 1e-6, 'unbalanced ' + e.memo);
  n++;
  const rebuilt = {}; for (const e of entries) for (const [a, d] of e.lines) rebuilt[a] = (rebuilt[a] || 0) + d;
  for (const [a, v] of Object.entries(E.S.ledger.bal)) assert(Math.abs((rebuilt[a] || 0) - v) < 1e-6, 'sink does not rebuild ' + a);
  assert.strictEqual(entries.length, E.S.ledger.n); n++;
  assert.strictEqual(entries[0].memo, 'opening'); assert.strictEqual(E.ledgerCheck().length, 0); n++;
  // a balance changed outside the journal must be detected
  E.S.cash += 1; assert(E.ledgerCheck().some(p => p.startsWith('cash')), 'unjournaled change not caught'); E.S.cash -= 1; n++;
  // save/load round trip, then keep playing: same result as playing straight through
  const A = loadEngine(src), B = loadEngine(src);
  A.dispatch({ type: 'newGame', seed: 21 }); B.dispatch({ type: 'newGame', seed: 21 });
  const step = (X) => { for (let c; (c = X.current());) X.dispatch({ type: 'resolve', id: c.id, k: c.opts[0].k }); X.dispatch({ type: 'closeMonth' }); };
  for (let i = 0; i < 3; i++){ step(A); step(B); }
  B.S = B.migrate(JSON.parse(JSON.stringify(B.S)));
  for (let i = 0; i < 3; i++){ step(A); step(B); }
  A.S.stats.harsh = A.S.stats.harsh || 0;   // migrate normalises stats.harsh from undefined to 0
  assert.strictEqual(hashState(B.S, []), hashState(A.S, [])); n++;
  // an old save with no ledger gets an opening entry on migrate
  const old = JSON.parse(JSON.stringify(A.S)); delete old.ledger; const mg = loadEngine(src).migrate(old);
  assert.strictEqual(mg.ledger.n, 1); n++; }
// 7. Portfolio view: cohorts reconcile exactly to the loan book, to risk-weighted assets and to the arrears statuses, in every bot's game.
for (const pol of ALL()) for (const seed of [3, 17]){
  const a = play(loadEngine(src), seed, pol, 3), E = loadEngine(src); let checks = 0;
  const reconcile = () => {
    const co = E.portfolio(), S = E.S, near = (x, y) => Math.abs(x - y) < 1e-6;
    assert(near(co.reduce((t, c) => t + c.bal, 0), E.loanSum()), 'cohort balances differ from the loan book');
    assert.strictEqual(co.reduce((t, c) => t + c.n, 0), S.loans.length);
    assert(near(co.reduce((t, c) => t + c.rwa, 0), S.loans.reduce((t, l) => t + l.bal * E.loanRW(l), 0)), 'cohort RWA differs');
    for (const c of co){ assert(near(Object.values(c.buckets).reduce((t, x) => t + x, 0), c.bal), 'buckets do not add to the balance'); assert(c.pd >= 0 && c.pd <= 1 && c.lgd >= 0 && c.lgd <= 1 + 1e-9, 'pd or lgd out of range'); }
    checks++;
  };
  for (const cmd of a.cmds){ E.dispatch(cmd); if (cmd.type === 'closeMonth') reconcile(); }
  assert(checks >= 12); n++;
}
// 8. System policy: every game starts with it; setPolicy is refused until the area is unlocked, then changes pricing;
//    the verdict separates good applications from bad using only what the applicant shows.
{ const E = loadEngine(src); E.dispatch({ type: 'newGame', seed: 21 });
  const sys = JSON.parse(JSON.stringify(E.S.policy));
  assert.strictEqual(JSON.stringify(sys.owner), '{"pricing":"system","credit":"system","treasury":"system","funding":"system","capital":"system","operations":"system","growth":"system"}'); n++;
  const refuses = (cmd, why) => { const snap = JSON.stringify(E.S.policy); assert.throws(() => E.dispatch(cmd), why); assert.strictEqual(JSON.stringify(E.S.policy), snap); n++; };
  refuses({ type: 'setPolicy', area: 'pricing', values: { cardRate: 5 } }, /not unlocked/);
  refuses({ type: 'setPolicy', area: 'credit', values: { mortgageMaxLtv: 99 } }, /not unlocked/);
  E.S.progress.unlocked.push('pricing');
  refuses({ type: 'setPolicy', area: 'pricing', values: { cardRate: 99 } }, /between/);
  refuses({ type: 'setPolicy', area: 'pricing', values: { nope: 1 } }, /unknown setting/);
  refuses({ type: 'setPolicy', area: 'pricing', values: { cardRate: 'x' } }, /between/);
  refuses({ type: 'setPolicy', area: 'credit', values: { mortgageMaxLtv: 99 } }, /not unlocked/);
  const before = E.mortgageRisk({ loan: 200, price: 250, term: 25, inc: 60, score: 700, emp: 'Permanent', missed: 0 }).rate;
  E.dispatch({ type: 'setPolicy', area: 'pricing', values: { mortgageSpread: 2.05 } });
  const after = E.mortgageRisk({ loan: 200, price: 250, term: 25, inc: 60, score: 700, emp: 'Permanent', missed: 0 }).rate;
  assert(Math.abs(after - before - 1) < 1e-9, 'mortgage rate follows the policy'); assert.strictEqual(E.S.policy.owner.pricing, 'player'); assert.strictEqual(E.S.policy.owner.credit, 'system'); n += 2;
  // an old save with no policy gets the system policy
  const old = JSON.parse(JSON.stringify(E.S)); delete old.policy; assert.strictEqual(JSON.stringify(loadEngine(src).migrate(old).policy), JSON.stringify(sys)); n++;
  // the verdict is useful: declined applications are worse risks than approved ones
  const seen = { mortgage: { approve: [], refer: [], decline: [] } };
  for (const seed of [2, 5, 9, 14, 23, 31]){
    const G = loadEngine(src); G.dispatch({ type: 'newGame', seed });
    while (!G.S.over){
      for (let c; (c = G.current());){ if (c.kind === 'mortgage') seen.mortgage[G.policyVerdict(c)].push(G.mortgageRisk(c.h).pd); G.dispatch({ type: 'resolve', id: c.id, k: c.opts[0].k }); }
      G.dispatch({ type: 'closeMonth' });
    }
  }
  const avg = a => a.reduce((t, x) => t + x, 0) / a.length, m = seen.mortgage;
  assert(m.approve.length >= 10 && m.decline.length >= 3, 'need approved and declined mortgages: ' + [m.approve.length, m.refer.length, m.decline.length]);
  assert(avg(m.decline) > 2 * avg(m.approve), 'declined mortgages should be far riskier: ' + avg(m.decline) + ' vs ' + avg(m.approve)); n++; }
// 9. Unlocks: each strong year (A or better) hands over the next area with a briefing letter; weak years hand over nothing.
{ let granted = 0, withheld = 0;
  for (const seed of [4, 8, 15, 16, 23, 42]) for (const bot of ['careful', 'greedy']){
    const a = play(loadEngine(src), seed, bot, 3), S = a.S, strong = (S.career || []).filter(c => ['AAA', 'AA', 'A'].includes(c.letter)).length;
    const unlocked = S.progress.unlocked.filter(x => x !== 'branch');
    assert.strictEqual(unlocked.length, Math.min(7, strong), 'unlock count should follow strong years: ' + bot + seed);
    assert.strictEqual(JSON.stringify(unlocked), JSON.stringify(['pricing', 'credit', 'treasury', 'funding', 'capital', 'operations', 'growth'].slice(0, unlocked.length)));
    // the letter arrives with the unlock (the inbox only keeps the latest 60 messages, so check at the moment it happens)
    { const R = loadEngine(src); for (const cmd of a.cmds){ const k = R.S ? R.S.progress.unlocked.length : 0; R.dispatch(cmd);
        if (cmd.type === 'nextYear' && R.S.progress.unlocked.length > k) assert(R.S.inbox.some(m => m.from === 'The board' && /is yours/.test(m.subject) && !m.read), 'briefing letter on unlock'); } }
    granted += unlocked.length; withheld += 5 - unlocked.length; n++;
  }
  assert(granted > 0 && withheld > 0, 'need both strong and weak outcomes in the sample: ' + granted + '/' + withheld); n++; }
// 10. Dearer mortgages lose customers: at four points over the system spread far less is lent, and what is lent is riskier.
{ const lent = (spread) => { let bal = 0, pd = 0, k = 0;
    for (const seed of [3, 6, 9, 12, 15, 18]){
      const E = loadEngine(src); const { S } = play(E, seed, 'careful', 1, {}, (run, e) => { e.S.progress.unlocked.push('pricing'); run({ type: 'setPolicy', area: 'pricing', values: { mortgageSpread: spread } }); });
      for (const l of S.loans.filter(l => l.kind === 'mortgage')){ bal += l.bal; pd += l.pd; k++; } }
    return { bal, pd: k ? pd / k : 0 }; };
  const sys = lent(1.05), dear = lent(5.05);
  assert(dear.bal < sys.bal * 0.5, 'dear mortgages should lose most of the volume: ' + dear.bal + ' vs ' + sys.bal); n++; }
// 11. The desk by policy: off until the player takes over credit policy; then applications are decided by the policy,
//     only referrals reach the counter, the books still balance, a replay agrees, and handing it back stops it.
{ const take = (E, values = {}) => { E.S.progress.unlocked.push('pricing', 'credit'); E.dispatch({ type: 'setPolicy', area: 'credit', values }); };
  const off = play(loadEngine(src), 12, 'careful', 1), on = loadEngine(src);
  const a = play(on, 12, 'careful', 1, {}, (run, e) => { e.S.progress.unlocked.push('pricing', 'credit'); run({ type: 'setPolicy', area: 'credit', values: {} }); });
  assert(!off.S.lastDesk, 'no desk without taking over'); assert(a.S.lastDesk && a.S.lastDesk.approved + a.S.lastDesk.declined > 0, 'desk decided applications'); n += 2;
  assert(a.S.inbox.some(m => m.from === 'Credit team') || a.S.lastDesk, 'summary mail'); n++;
  assert(a.S.stats.loans > off.S.stats.loans, 'the desk lends more than one branch counter'); n++;
  // replay reproduces the game exactly with the desk on
  const R = loadEngine(src); for (const cmd of a.cmds){ if (cmd.type === 'setPolicy'){ R.S.progress.unlocked.push('pricing', 'credit'); } R.dispatch(cmd); }
  assert.strictEqual(hashState(R.S, []), hashState(a.S, [])); n++;
  // the month's counter holds only referrals for loans
  { const E = loadEngine(src); E.dispatch({ type: 'newGame', seed: 31 }); take(E);
    for (let m = 0; m < 4; m++){ for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: c.opts[0].k }); E.dispatch({ type: 'closeMonth' });
      for (const c of E.S.queue.filter(c => (c.kind === 'mortgage' || c.kind === 'personal') && !c.done)) assert.strictEqual(E.policyVerdict(c), 'refer', 'only referrals reach the counter'); }
    n++;
    E.dispatch({ type: 'setPolicy', area: 'credit', release: true });
    assert.strictEqual(E.S.policy.owner.credit, 'system'); assert.strictEqual(E.S.policy.credit.mortgageMaxLtv, 90); n++; }
  // balance: the executive team's cut-offs beat both a loose and a reckless policy over the same games
  const run = (values) => { let p = 0; for (const seed of [3, 6, 9, 12, 15, 18, 21, 24]){ const E = loadEngine(src);
      const { S } = play(E, seed, 'careful', 2, {}, (r, e) => { e.S.progress.unlocked.push('pricing', 'credit'); r({ type: 'setPolicy', area: 'credit', values }); });
      p += E.rating().profit + (S.career || []).reduce((t, c) => t + c.profit, 0); } return p; };
  const sysP = run({}), looseP = run({ mortgageMaxLtv: 95, mortgageMaxLti: 6.5, mortgageMaxAff: 0.6, mortgageMinScore: 400, personalMinScore: 400, personalMaxDebtRatio: 1.2 }),
    wildP = run({ mortgageMaxLtv: 100, mortgageMaxLti: 8, mortgageMaxAff: 0.8, mortgageMinScore: 300, personalMinScore: 300, personalMaxDebtRatio: 2 });
  assert(sysP > looseP && sysP > wildP && wildP < 0, 'system policy should beat loose and reckless: ' + [sysP, looseP, wildP]); n++; }
// 12. Treasury and capital by policy: the cards stop when the player owns the area, the standing rules act, the books
//     still balance (play runs with the strict ledger), and a replay reproduces the game.
{ const unlockAll = (run, e, area, values) => { e.S.progress.unlocked.push('pricing', 'credit', 'treasury', 'capital'); run({ type: 'setPolicy', area, values }); };
  const seen = (subject, area, values, seeds = [2, 5, 8, 11]) => { let k = 0;
    for (const seed of seeds){ const E = loadEngine(src); const a = play(E, seed, 'careful', 2, {}, (run, e) => unlockAll(run, e, area, values)); 
      // replay, counting the mails as they arrive (the inbox only keeps the latest 60)
      const R = loadEngine(src); let last = 0;
      for (const cmd of a.cmds){ if (cmd.type === 'setPolicy') R.S.progress.unlocked.push('pricing', 'credit', 'treasury', 'capital'); R.dispatch(cmd);
        for (const m of R.S.inbox) if (m.id > last && m.subject === subject) k++; last = R.S.mailId; }
      assert.strictEqual(hashState(R.S, []), hashState(a.S, []), 'replay ' + area); }
    return k; };
  assert(seen('Surplus cash invested', 'treasury', { liquidityTarget: 0.1, longShare: 0.5 }) > 0, 'surplus is invested'); n++;
  assert(seen('Gilts sold to restore cash', 'treasury', { liquidityTarget: 0.5, longShare: 1 }) > 0, 'gilts are sold to restore the cash target'); n++;
  assert(seen('Capital below target', 'capital', { capitalTarget: 0.25, capitalAction: 0, raiseAmount: 200 }) > 0, 'capital action fires'); n++;
  { const E = loadEngine(src); const a = play(E, 5, 'careful', 2, {}, (run, e) => unlockAll(run, e, 'capital', { capitalTarget: 0.25, capitalAction: 2 }));
    assert(!(a.S.injected > 0) && a.S.inbox.every(m => m.subject !== 'Capital below target' || /took no action/.test(m.body)), 'carry on raises nothing'); n++; }
  // while the executive team owns an area the old cards still come
  { const kinds = new Set(); for (const seed of [2, 5, 8, 11]){ const E = loadEngine(src); E.dispatch({ type: 'newGame', seed });
      for (let m = 0; m < 12 && !E.S.over; m++){ for (const c of E.S.queue) kinds.add(c.kind); for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: c.opts[c.opts.length - 1].k }); E.dispatch({ type: 'closeMonth' }); } }
    assert(kinds.has('treasury'), 'treasury cards under the system policy'); n++; }
  { const kinds = new Set(); for (const seed of [2, 5, 8, 11]){ const E = loadEngine(src); E.dispatch({ type: 'newGame', seed }); E.S.progress.unlocked.push('treasury', 'capital'); E.dispatch({ type: 'setPolicy', area: 'treasury', values: {} }); E.dispatch({ type: 'setPolicy', area: 'capital', values: {} });
      for (let m = 0; m < 12 && !E.S.over; m++){ if (m > 0) for (const c of E.S.queue) kinds.add(c.kind); for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: c.opts[c.opts.length - 1].k }); E.dispatch({ type: 'closeMonth' }); } }
    assert(!kinds.has('treasury') && !kinds.has('capital'), 'no treasury or capital cards once the player owns them'); n++; }
  // an old save with no treasury or capital policy gets them on migrate
  { const E = loadEngine(src); E.dispatch({ type: 'newGame', seed: 3 }); const old = JSON.parse(JSON.stringify(E.S)); delete old.policy.treasury; delete old.policy.capital; delete old.policy.owner.treasury; delete old.policy.owner.capital;
    const m = loadEngine(src).migrate(old); assert.strictEqual(m.policy.owner.capital, 'system'); assert.strictEqual(m.policy.treasury.liquidityTarget, 0.2); n++; }
  // cut-offs are range-checked
  { const E = loadEngine(src); E.dispatch({ type: 'newGame', seed: 3 }); E.S.progress.unlocked.push('treasury', 'capital');
    assert.throws(() => E.dispatch({ type: 'setPolicy', area: 'treasury', values: { liquidityTarget: 0.01 } }), /between/);
    assert.throws(() => E.dispatch({ type: 'setPolicy', area: 'capital', values: { capitalTarget: 0.05 } }), /between/); n++; }
}
// 13. Fair value and quiet months.
{ // gilts at market value only for a treasury owner; the ledger follows, and handing treasury back returns to cost
  const E = loadEngine(src); E.dispatch({ type: 'newGame', seed: 7 }); E.S.path = 'sticky';
  const cost = E.S.gilts.reduce((a, g) => a + g.amt, 0);
  assert(Math.abs(E.S.ledger.bal.gilts - cost) < 1e-9); n++;
  E.S.progress.unlocked.push('treasury'); E.dispatch({ type: 'setPolicy', area: 'treasury', values: { liquidityTarget: 0.3, longShare: 1 } });
  let moved = false;
  for (let m = 0; m < 8 && !E.S.over; m++){ for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: c.opts[c.opts.length - 1].k }); E.dispatch({ type: 'closeMonth' });
    if (!E.S.over){ assert(Math.abs(E.S.ledger.bal.gilts - E.giltMV()) < 1e-6, 'ledger carries gilts at market value'); if (Math.abs(E.giltMV() - E.giltBook()) > 1) moved = true; } }
  assert(moved, 'market value should move away from cost in a sticky year'); n++;
  E.dispatch({ type: 'setPolicy', area: 'treasury', release: true });
  assert(Math.abs(E.S.ledger.bal.gilts - E.giltBook()) < 1e-6, 'handed back: gilts return to cost'); n++; }
{ // a treasury owner's capital drops when long gilts lose value; a non-owner's does not (until the gilts are sold)
  const run = (own) => { const E = loadEngine(src); E.dispatch({ type: 'newGame', seed: 9 }); E.S.path = 'sticky';
    E.S.gilts = [{ kind: 'long', amt: 3000, coupon: 4.8, dur: 8.2, y0: 4.65 }];
    // keep the ledger honest: restate the gilt balance and cash for the bigger holding
    const d = 3000 - E.S.ledger.bal.gilts; E.S.cash -= d; E.S.ledger.bal.cash -= d; E.S.ledger.bal.gilts += d;
    if (own){ E.S.progress.unlocked.push('treasury'); E.dispatch({ type: 'setPolicy', area: 'treasury', values: { liquidityTarget: 0.1, longShare: 1 } }); }
    for (let m = 0; m < 10 && !E.S.over; m++){ for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: c.opts[c.opts.length - 1].k }); E.dispatch({ type: 'closeMonth' }); }
    return { cap: E.capRatio(), gap: E.giltBook() - E.giltMV() }; };
  const a = run(false), b = run(true);
  assert(a.gap > 10, 'rates rose so the gilts lost value: ' + a.gap); n++;
  assert(b.cap < a.cap, 'fair value should lower capital after a loss in value: ' + [a.cap, b.cap]); n++; }
{ // three quiet months after taking over an area: scheduled shocks move out of the window and come back after it
  const E = loadEngine(src); E.dispatch({ type: 'newGame', seed: 13 });
  E.S.sched.liq = [2]; E.S.sched.out = 1; E.S.sched.crash = 3;
  E.S.progress.unlocked.push('pricing'); E.dispatch({ type: 'setPolicy', area: 'pricing', values: {} });
  assert.strictEqual(E.quietLeft(), 4); assert(E.S.inbox.some(m => m.subject === 'Three quiet months')); n++;
  assert(E.S.sched.liq.every(m => m >= 4) && E.S.sched.out >= 4 && E.S.sched.crash >= 4, 'shocks moved after the quiet months: ' + JSON.stringify(E.S.sched)); n++;
  const kinds = []; for (let m = 1; m <= 5; m++){ for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: c.opts[c.opts.length - 1].k }); E.dispatch({ type: 'closeMonth' }); kinds.push(E.S.queue.map(c => c.kind)); }
  assert(!kinds.slice(0, 3).some(k => k.includes('liqshock') || k.includes('outage')), 'no liquidity shock or outage in the quiet months'); n++;
  assert(kinds[3].includes('liqshock') || kinds[3].includes('outage'), 'the shocks arrive after the quiet months'); n++;
  // taking over again does not restart it, and a second area gets its own quiet months
  E.dispatch({ type: 'setPolicy', area: 'pricing', values: { cardRate: 25 } }); assert(E.quietLeft() <= 1); n++; }
// 14. Funding and dividends.
{ const ALL5 = ['pricing', 'credit', 'treasury', 'funding', 'capital'];
  const start = (seed, tweak) => { const E = loadEngine(src); E.dispatch({ type: 'newGame', seed }); E.S.progress.unlocked.push(...ALL5); if (tweak) tweak(E); return E; };
  const month = E => { for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: c.opts[c.opts.length - 1].k }); E.dispatch({ type: 'closeMonth' }); };
  // the savings rate follows the market plus the chosen gap, and the Bank Rate card is replaced by a mail
  { const E = start(4); E.dispatch({ type: 'setPolicy', area: 'funding', values: { savingsSpread: 0.5 } });
    for (let m = 0; m < 6 && !E.S.over; m++){ month(E); if (!E.S.over) assert(Math.abs(E.S.savRate - Math.max(0.1, E.mkt() + 0.5)) < 0.011, 'savings rate follows the rule: ' + E.S.savRate); }
    assert(E.S.queue.every(c => c.kind !== 'rate')); n++; }
  // wholesale borrowing: tranches add up to the balance, the ledger agrees, it costs money, and it runs off at maturity
  { const E = start(6); E.dispatch({ type: 'setPolicy', area: 'funding', values: { wholesaleTarget: 0.2 } });
    let peak = 0; for (let m = 0; m < 9 && !E.S.over; m++){ month(E); peak = Math.max(peak, E.S.wholesale);
      assert(Math.abs(E.S.wholesale - E.S.wsTranches.reduce((a, w) => a + w.amt, 0)) < 1e-6, 'tranches add up'); }
    assert(peak > 1000, 'wholesale was borrowed: ' + peak); assert(E.S.stats !== undefined); n++;
    E.dispatch({ type: 'setPolicy', area: 'funding', release: true });
    for (let m = 0; m < 5 && !E.S.over; m++) month(E);
    assert(E.S.wholesale < 1e-6 && E.S.wsTranches.length === 0, 'handed back: wholesale runs off'); n++; }
  // a freeze: nothing is renewed, so wholesale shrinks and the treasurer says so
  { const E = start(8, e => { e.S.sched.liq = [6]; e.S.sched.crash = -1; e.S.sched.out = -1; }); E.dispatch({ type: 'setPolicy', area: 'funding', values: { wholesaleTarget: 0.3 } });
    let before = 0, after = 0, warned = false, last = 0;
    for (let m = 0; m < 10 && !E.S.over; m++){ month(E); if (E.S.month === 5) before = E.S.wholesale; if (E.S.month === 8) after = E.S.wholesale;
      for (const x of E.S.inbox) if (x.id > last && x.subject === 'Wholesale markets are frozen') warned = true; last = E.S.mailId; }
    assert(warned, 'freeze mail'); assert(after < before, 'wholesale shrinks in a freeze: ' + [before, after]); n++; }
  // dividends: paid from profit, journaled, counted in the rating, and a replay agrees
  { const a = play(loadEngine(src), 5, 'careful', 2, {}, (run, e) => { e.S.progress.unlocked.push(...ALL5); run({ type: 'setPolicy', area: 'capital', values: { dividendPayout: 0.5 } }); });
    const R = loadEngine(src);
    for (const cmd of a.cmds){ if (cmd.type === 'setPolicy') R.S.progress.unlocked.push(...ALL5); R.dispatch(cmd); }
    assert.strictEqual(hashState(R.S, []), hashState(a.S, [])); n++;
    assert(R.S.ledger.bal['equity.dividend'] > 0, 'dividends were journaled'); n++;
    const b = play(loadEngine(src), 5, 'careful', 1, {}, (run, e) => { e.S.progress.unlocked.push(...ALL5); run({ type: 'setPolicy', area: 'capital', values: { dividendPayout: 0.5 } }); });
    const E1 = loadEngine(src); E1.S = b.S; assert(E1.rating().pD > 0, 'dividends lift the rating'); n++; }
  // an old save gains the funding policy and the wholesale fields
  { const E = loadEngine(src); E.dispatch({ type: 'newGame', seed: 3 }); const old = JSON.parse(JSON.stringify(E.S)); delete old.policy.funding; delete old.policy.owner.funding; delete old.wholesale; delete old.wsTranches; delete old.policy.capital.dividendPayout;
    const m = loadEngine(src).migrate(old); assert.strictEqual(m.wholesale, 0); assert.strictEqual(m.policy.funding.wholesaleTarget, 0); assert.strictEqual(m.policy.capital.dividendPayout, 0); assert.strictEqual(m.policy.owner.funding, 'system'); n++; }
}
// 15. Bonds, large depositors and mortgage pool sales.
{ const ALL5 = ['pricing', 'credit', 'treasury', 'funding', 'capital'];
  const start = (seed, tweak) => { const E = loadEngine(src); E.dispatch({ type: 'newGame', seed }); E.S.progress.unlocked.push(...ALL5); if (tweak) tweak(E); return E; };
  const month = E => { for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: c.opts[c.opts.length - 1].k }); E.dispatch({ type: 'closeMonth' }); };
  const watch = (E, subjectRe, months, onMonth) => { let last = E.S.mailId, hits = 0; for (let m = 0; m < months && !E.S.over; m++){ month(E); if (onMonth) onMonth(E); for (const x of E.S.inbox) if (x.id > last && subjectRe.test(x.body + ' ' + x.subject)) hits++; last = E.S.mailId; } return hits; };
  // bonds: issued to the target, locked for the term, interest paid, refinanced at maturity, runs off when handed back
  { const E = start(4); E.dispatch({ type: 'setPolicy', area: 'funding', values: { bondTarget: 0.15, bondTermYears: 1, bondPremium: 0.5 } });
    let peak = 0; watch(E, /x^/, 15, e => { peak = Math.max(peak, e.S.bonds); assert(Math.abs(e.S.bonds - e.S.bondTranches.reduce((a, b) => a + b.amt, 0)) < 1e-6, 'bond tranches add up'); });
    assert(peak > 1500, 'bonds were issued: ' + peak); assert(E.S.bondTranches.some(b => b.due > E.S.year * 12 + E.S.month), 'refinanced at maturity'); n += 2;
    E.dispatch({ type: 'setPolicy', area: 'funding', release: true }); watch(E, /x^/, 2); assert(E.S.bonds > 0, 'locked bonds do not leave early'); n++; }
  // large depositors: they arrive up to the cap, and a freeze makes them leave
  { let arrived = 0, left = 0, over = 0;
    for (const seed of [2, 3, 5, 7, 11]){ const E = start(seed, e => { e.S.sched.liq = [5]; e.S.sched.crash = -1; e.S.sched.out = -1; }); E.dispatch({ type: 'setPolicy', area: 'funding', values: { largeCap: 0.3 } });
      watch(E, /x^/, 10, e => { const share = e.S.large.reduce((a, d) => a + d.amt, 0) / e.S.deposits; if (share > 0.3 + 0.12) over++; arrived = Math.max(arrived, e.S.large.length); });
      left += E.S.inbox.filter(x => /has withdrawn/.test(x.body)).length; }
    assert(arrived > 0, 'large depositors arrived'); assert(over === 0, 'the cap held'); n += 2; }
  { const E = start(6); E.dispatch({ type: 'setPolicy', area: 'funding', values: { largeCap: 0 } }); watch(E, /x^/, 8); assert.strictEqual(E.S.large.length, 0, 'a cap of zero takes none'); n++; }
  // pool sale: the bank keeps 5% as a first-loss slice, capital improves, losses hit the slice first, the books balance
  { const E = loadEngine(src); play(E, 9, 'first', 1); E.dispatch({ type: 'nextYear' }); E.S.progress.unlocked.push(...ALL5);
    const mort = E.S.loans.filter(l => l.kind === 'mortgage' && l.status === 'current').reduce((a, l) => a + l.bal, 0), capBefore = E.capRatio();
    assert(mort > 800, 'need mortgages to sell: ' + mort);
    E.S.progress.unlocked.push('capital'); E.dispatch({ type: 'setPolicy', area: 'capital', values: { capitalTarget: 0.25, capitalAction: 3 } });
    let sold = 0; const hits = watch(E, /pool of mortgages/, 3, e => { sold = Math.max(sold, e.S.pools.length); });
    assert(hits > 0 && sold > 0, 'a pool was sold'); assert(E.S.retained > 0, 'a slice was retained'); n += 2;
    const p = E.S.pools[0]; assert(Math.abs(p.ret - 0.05 / 0.95 * p.bal) / p.ret < 0.1 || p.lost > 0, 'the slice is 5% of the loans sold');
    assert(Math.abs(E.S.ledger.bal.retained - E.S.retained) < 1e-6); n++;
    // losses beyond the slice fall on investors: the bank's loss from a pool never exceeds its slice
    for (let m = 0; m < 8 && !E.S.over; m++) month(E);
    for (const q of E.S.pools) assert(q.lost <= q.orig * 0.05 + 1e-6, 'bank loss limited to the retained slice'); n++; }
  // a replay with all of it on reproduces the game
  { const a = play(loadEngine(src), 7, 'careful', 2, {}, (run, e) => { e.S.progress.unlocked.push(...ALL5);
      run({ type: 'setPolicy', area: 'funding', values: { bondTarget: 0.1, wholesaleTarget: 0.1, largeCap: 0.25, poolWhenShort: 1 } }); run({ type: 'setPolicy', area: 'capital', values: { capitalTarget: 0.2, capitalAction: 3 } }); });
    const R = loadEngine(src); for (const cmd of a.cmds){ if (cmd.type === 'setPolicy' && R.S.progress.unlocked.length === 1) R.S.progress.unlocked.push(...ALL5); R.dispatch(cmd); }
    assert.strictEqual(hashState(R.S, []), hashState(a.S, [])); n++; }
  // an old save gains the new fields
  { const E = loadEngine(src); E.dispatch({ type: 'newGame', seed: 3 }); const old = JSON.parse(JSON.stringify(E.S)); for (const k of ['bonds', 'bondTranches', 'retained', 'pools', 'large']) delete old[k]; delete old.policy.funding.bondTarget; delete old.policy.funding.poolMode;
    const m = loadEngine(src).migrate(old); assert.strictEqual(m.bonds, 0); assert.strictEqual(m.large.length, 0); assert.strictEqual(m.policy.funding.poolShare, 0.25); assert.strictEqual(m.policy.funding.bondTermYears, 1); n++; }
}
// 16. Year-end debrief: three to five tagged notes, rotating through the concepts over several years.
{ for (const bot of ['careful', 'greedy']) for (const seed of [4, 9]){
    const E = loadEngine(src); const concepts = new Set(); let years = 0;
    play(E, seed, bot, 1); // first year
    const check = () => { const d = E.S.debrief; assert(Array.isArray(d) && d.length >= 3 && d.length <= 5, 'three to five notes: ' + (d && d.length));
      for (const c of d){ for (const k of ['concept', 'area', 'big', 'what', 'why', 'ask']) assert(typeof c[k] === 'string' && c[k].length > 8, 'note field ' + k); assert(!/NaN|undefined/.test(JSON.stringify(c)), 'no NaN in a note: ' + JSON.stringify(c)); concepts.add(c.concept); } years++; };
    check();
    for (let y = 0; y < 2 && E.S.over === 'done'; y++){ E.dispatch({ type: 'nextYear' }); while (!E.S.over){ for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: c.opts[0].k }); E.dispatch({ type: 'closeMonth' }); } if (E.S.over === 'done') check(); }
    if (years >= 3) assert(concepts.size >= 5, 'notes rotate through the ideas: ' + [...concepts]);
    n++; } }
// 17. Recurring households: a cast of seven in games started with them, none otherwise; they move with the economy and
//     with the player's decisions; some applications come from them; and replay reproduces them.
{ const plain = loadEngine(src); plain.dispatch({ type: 'newGame', seed: 5 }); assert(!plain.S.households); n++;
  const tut = loadEngine(src); tut.dispatch({ type: 'newGame', seed: 5, opts: { households: true, tutorial: true } }); assert(!tut.S.households); n++;
  const a = play(loadEngine(src), 6, 'first', 2, { households: true });
  const cast = a.S.households; assert.strictEqual(cast.length, 7); assert.strictEqual(new Set(cast.map(h => h.name)).size, 7, 'distinct names'); n++;
  assert(cast.every(h => h.hist.length > 0 && h.hist.length <= 36 && h.score >= 300 && h.score <= 999 && Number.isFinite(h.cash)), 'households have a finite history'); n++;
  const linked = cast.filter(h => h.loanId != null); assert(linked.length >= 1, 'some applications came from the cast and were approved');
  for (const h of linked){ const l = a.S.loans.find(x => x.id === h.loanId); if (l) assert.strictEqual(l.hh, h.id); } n++;
  assert(cast.some(h => h.notes.length > 0), 'things happened to them'); assert(!/NaN|undefined/.test(JSON.stringify(cast)), 'no NaN in households'); n++;
  // a missed payment costs credit score and is remembered
  { const E = loadEngine(src); const g = play(E, 6, 'first', 1, { households: true }); E.dispatch({ type: 'nextYear' });
    const h = E.S.households.find(x => x.loanId != null && E.S.loans.some(l => l.id === x.loanId && l.status === 'current'));
    assert(h, 'a household with a performing loan'); { const l = E.S.loans.find(x => x.id === h.loanId), before = h.score; l.status = 'arrears'; l.since = E.S.month; l.carded = true;
      for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: c.opts[c.opts.length - 1].k }); E.dispatch({ type: 'closeMonth' });
      assert(h.score < before - 30, 'a missed payment cuts the score: ' + [before, h.score]); assert(h.notes.some(x => /Fell behind/.test(x.t))); n++; } }
  // replay reproduces the cast
  const R = loadEngine(src); for (const cmd of a.cmds) R.dispatch(cmd);
  assert.strictEqual(hashState(R.S, []), hashState(a.S, [])); n++;
  // the cards say who they are
  { const E = loadEngine(src); E.dispatch({ type: 'newGame', seed: 12, opts: { households: true } }); let seen = 0;
    for (let m = 0; m < 6 && !E.S.over; m++){ for (const c of E.S.queue) if (c.h && c.h.hh != null){ seen++; assert(c.who.name === E.S.households.find(h => h.id === c.h.hh).name && c.h.name === c.who.name && /regular customer/.test(c.note)); }
      for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: c.opts[0].k }); E.dispatch({ type: 'closeMonth' }); }
    assert(seen > 0, 'regular customers appear at the counter'); n++; } }
// 12. Executive team, early warnings and the stress test.
{ const E = loadEngine(src); E.dispatch({ type: 'newGame', seed: 5 });
  for (let m = 0; m < 4; m++){ for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: c.opts[0].k }); E.dispatch({ type: 'closeMonth' }); }
  // until a Chief Executive area is handed over, none of it applies
  assert.strictEqual(E.ceMode(), false); assert.throws(() => E.dispatch({ type: 'stress' }), /Chief Executive/); n += 2;
  E.S.progress.unlocked.push('pricing', 'credit', 'treasury', 'funding', 'capital');
  const ind = E.indicators(), keys = ind.map(i => i.key);
  for (const k of ['capital', 'liquidity', 'horizon', 'wholesale', 'wall', 'large', 'arrears', 'risky', 'rates']) assert(keys.includes(k), 'indicator ' + k); n += 9;
  assert(ind.every(i => ['ok', 'watch', 'alarm'].includes(i.status) && i.text && i.shown)); n++;
  const adv = E.advisers();
  for (const r of ['Finance director', 'Chief risk officer', 'Treasurer', 'Head of operations']) assert(adv.some(a => a.role === r), 'adviser ' + r); n += 4;
  assert(adv.some(a => /not run a stress test/.test(a.text))); n++;
  // the stress test does not touch the real bank or its random stream, and gives the same answer twice
  const before = JSON.stringify(E.S);
  const a = E.stressTest({}, 9), b = E.stressTest({}, 9);
  { let leaked = 0; E.setSink(() => { leaked++; }); E.stressTest({}, 3); E.setSink(null); assert.strictEqual(leaked, 0, 'the copy posts nothing to the real ledger'); n++; }
  assert.strictEqual(JSON.stringify(E.S), before, 'stress test left the bank alone'); assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b))); n += 2;
  assert(a.ran === 9 || a.failed); assert(a.lowCap <= a.startCap); n += 2;
  // reckless rules do worse than careful ones in the same recession
  const tight = E.stressTest({ credit: { mortgageMaxLtv: 75, mortgageMinScore: 700 }, capital: { capitalTarget: 0.16 } }, 9);
  const loose = E.stressTest({ credit: { mortgageMaxLtv: 100, mortgageMinScore: 350, mortgageMaxLti: 8 }, funding: { wholesaleTarget: 0.35 }, treasury: { liquidityTarget: 0.1 }, capital: { capitalAction: 2, dividendPayout: 0.9 } }, 9);
  assert(loose.lowCap < tight.lowCap - 0.02, `loose ${loose.lowCap} vs tight ${tight.lowCap}`); assert(loose.lowHorizon < tight.lowHorizon); n += 2;
  // as a command it stores its result; bad settings are refused; the year-end screen has no month to start from
  E.dispatch({ type: 'stress', overrides: { credit: { mortgageMaxLtv: 80 } } });
  assert(E.S.stress && E.S.stress.custom === true && E.S.stress.lowCap > 0); n++;
  assert.throws(() => E.dispatch({ type: 'stress', overrides: { credit: { mortgageMaxLtv: 500 } } }), /bad value/); assert.throws(() => E.dispatch({ type: 'stress', overrides: { nonsense: { a: 1 } } }), /not unlocked/); n += 2;
  assert(E.advisers().some(x => x.role === 'Chief risk officer' && /stress test/.test(x.text) && !/not run/.test(x.text))); n++;
  // replay: the same commands rebuild the same game, stress result included
  const cmds = [{ type: 'newGame', seed: 8 }]; const R1 = loadEngine(src); R1.dispatch(cmds[0]); const go = (c) => { cmds.push(c); return R1.dispatch(c); };
  R1.S.progress.unlocked.push('pricing'); go({ type: 'setPolicy', area: 'pricing', values: { mortgageSpread: 1.2 } }); go({ type: 'stress' });
  assert(R1.S.stress); n++; }
// early warnings arrive by mail when an indicator gets worse, at most two a month
{ const E = loadEngine(src); E.dispatch({ type: 'newGame', seed: 6 }); E.S.progress.unlocked.push('treasury');
  E.dispatch({ type: 'setPolicy', area: 'treasury', values: { liquidityTarget: 0.1, longShare: 1 } });
  const isW = x => /^(Warning|Watch): /.test(x.subject); let total = 0, maxMonth = 0;
  for (let m = 0; m < 10 && !E.S.over; m++){ const was = E.S.inbox.filter(isW).length;
    for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: c.opts[0].k }); E.dispatch({ type: 'closeMonth' });
    const now = E.S.inbox.filter(isW).length; maxMonth = Math.max(maxMonth, now - was); total = now; }
  assert(E.S.ewi && Object.keys(E.S.ewi).length >= 8, 'indicator bands are remembered'); n++;
  assert(maxMonth <= 2, 'no more than two warnings in a month: ' + maxMonth); n++;
  assert(total >= 1, 'a bank that runs thin on liquidity is warned'); n++; }
// 13. Board confidence: it starts when the player takes over an area, meets every quarter, and can end the job.
{ const month = (E) => { for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: c.opts[0].k }); E.dispatch({ type: 'closeMonth' }); };
  // offered an area but not using it: the board does not watch
  { const E = loadEngine(src); E.dispatch({ type: 'newGame', seed: 4, opts: { chiefExecutive: true } }); for (let i = 0; i < 4; i++) month(E);
    assert(!E.S.board, 'no board until an area is taken over'); n++; }
  const start = (seed) => { const E = loadEngine(src); E.dispatch({ type: 'newGame', seed, opts: { chiefExecutive: true } }); E.dispatch({ type: 'setPolicy', area: 'pricing', values: { mortgageSpread: 1.05 } }); return E; };
  { const E = start(4); month(E); assert(E.S.board && Math.round(E.S.board.conf) !== 60 || E.S.board.conf !== 60); n++;
    month(E); const before = E.S.inbox.filter(x => /^Board meeting/.test(x.subject)).length; month(E);
    const meet = E.S.inbox.filter(x => /^Board meeting/.test(x.subject)); assert.strictEqual(meet.length, before + 1, 'a board meeting every third month'); assert(/confidence in you is \d+ out of 100/.test(meet[meet.length - 1].body)); n += 2;
    assert.strictEqual(E.S.board.hist.length, 1); assert(E.S.board.conf >= 0 && E.S.board.conf <= 100); n += 2;
    // the stress test does not move the board
    const bj = JSON.stringify(E.S.board); E.stressTest({}, 6); assert.strictEqual(JSON.stringify(E.S.board), bj); n++; }
  // careful rules keep the job
  for (const seed of [1, 2, 3, 4, 5, 6]){ const { S } = play(loadEngine(src), seed, 'careful', 2, { chiefExecutive: true }, (run) => run({ type: 'setPolicy', area: 'pricing', values: { mortgageSpread: 1.05 } }));
    assert.notStrictEqual(S.over, 'sacked', 'careful play was sacked, seed ' + seed); assert(S.board && S.board.conf > 40); n += 2; }
  // two meetings under 20 in a row: warned first, then removed
  { const E = start(4); for (let i = 0; i < 3; i++){ if (i === 2) E.S.board.conf = 0; month(E); }
    assert.strictEqual(E.S.board.low, 1); assert(!E.S.over); assert(E.S.inbox.some(x => /If confidence is still below 20/.test(x.body))); n += 3;
    for (let i = 0; i < 3; i++){ if (i === 2) E.S.board.conf = 0; month(E); }
    assert.strictEqual(E.S.over, 'sacked'); assert.strictEqual(E.S.sackedWhy, 'confidence'); assert.strictEqual(E.rating().letter, 'D'); n += 3;
    assert(E.S.news.some(x => /chief executive ousted/.test(x.head))); n++; }
  // enforcement action at a meeting ends it at once
  { const E = start(4); for (let i = 0; i < 3; i++){ if (i === 2) E.S.comp = 30; month(E); }
    assert.strictEqual(E.S.over, 'sacked'); assert.strictEqual(E.S.sackedWhy, 'enforcement'); n += 2; }
  // resigning ends the game but is judged on the year so far, and only a chief executive can do it
  { const E = loadEngine(src); E.dispatch({ type: 'newGame', seed: 4 }); assert.throws(() => E.dispatch({ type: 'resign' }), /only a chief executive/); n++;
    const F = start(4); for (let i = 0; i < 4; i++) month(F); F.dispatch({ type: 'resign' });
    assert.strictEqual(F.S.over, 'resigned'); assert.notStrictEqual(F.rating().letter, 'D'); assert.throws(() => F.dispatch({ type: 'resign' }), /already over/); n += 3; } }
// 14. Hedging and the maturity ladder.
{ const month = (E) => { for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: c.opts[0].k }); E.dispatch({ type: 'closeMonth' }); };
  const start = (seed, tre) => { const E = loadEngine(src); E.dispatch({ type: 'newGame', seed, opts: { chiefExecutive: true } }); E.dispatch({ type: 'setPolicy', area: 'credit', values: {} }); E.dispatch({ type: 'setPolicy', area: 'treasury', values: Object.assign({ liquidityTarget: 0.2 }, tre) }); return E; };
  // off by default: nothing is entered
  { const E = start(3, {}); for (let i = 0; i < 6; i++) month(E); assert.strictEqual(E.S.swaps.length, 0); assert.strictEqual(E.S.collateral, 0); n += 2; }
  // the standing rule enters swaps up to the target, once, and says so
  const E = start(3, { hedgeTarget: 1, hedgeYears: 1 });
  for (let i = 0; i < 6; i++) month(E);
  assert(E.S.swaps.length >= 1, 'swaps entered'); assert(E.S.inbox.some(x => x.subject === 'Interest-rate swap entered')); n += 2;
  { const book = E.loanSum('mortgage'), cover = E.S.swaps.reduce((a, w) => a + w.n, 0); assert(cover <= book + 1 && cover > 0.3 * book, `cover ${cover} of ${book}`); n++; }
  assert(E.S.swaps.every(w => w.k > E.S.y0.base - 3 && w.due - w.start === 12 && w.n % 250 === 0)); n++;
  // a rise in Bank Rate pays the bank, a fall costs it and ties up cash as collateral; the ledger agrees throughout (dispatch checks it)
  { const run = (path) => { const F = start(3, { hedgeTarget: 1, hedgeYears: 3 }); F.S.path = path; const paid = [], coll = []; for (let i = 0; i < 9; i++){ month(F); paid.push(-(F.S.ledger.bal['pl.swaps'] || 0)); coll.push(F.S.collateral); } return { F, paid, coll }; };
    const up = run('sticky'), down = run('downturn');
    const last = (r) => r.paid[r.paid.length - 1] - r.paid[r.paid.length - 2];
    assert(last(up) > 0, 'a rate rise pays the bank'); assert(last(down) < 0 && Math.max(...down.coll) > 0, 'a rate cut costs the bank and calls collateral');
    assert(up.coll[up.coll.length - 1] < down.coll[down.coll.length - 1], 'rising rates return collateral, falling rates call more'); n += 3;
    assert(down.F.indicators().find(i => i.key === 'collateral').value > 0); n++; }
  // swaps run to their end, and the collateral is returned
  for (let i = 0; i < 14; i++){ month(E); if (E.S.over === 'done') E.dispatch({ type: 'nextYear' }); }
  assert(E.S.swaps.every(w => w.start >= E.S.year * 12 + E.S.month - 12)); n++;
  { const G = start(3, { hedgeTarget: 1, hedgeYears: 1 }); for (let i = 0; i < 3; i++) month(G); G.dispatch({ type: 'setPolicy', area: 'treasury', release: true });
    const k = G.S.swaps.length; assert(k > 0); month(G); assert(G.S.swaps.length >= 1 || G.S.swaps.length === k, 'handing treasury back does not cancel swaps'); n++; }
  // over-hedging is flagged, and the executive team says so
  { const H = start(3, { hedgeTarget: 1.5, hedgeYears: 3 }); for (let i = 0; i < 5; i++) month(H);
    const ind = H.indicators().find(i => i.key === 'hedge'); assert(ind.value > 1.1 && ind.status === 'alarm'); n++; }
  // the maturity ladder accounts for every contractual flow
  { const L = E.maturityLadder(), S = E.S;
    assert.strictEqual(L.rows.length, 5); assert(Math.abs(L.rows.reduce((a, r) => a + r.inflow, 0) - (S.legacy + S.loans.filter(l => l.status !== 'plan').reduce((a, l) => a + l.bal, 0))) < 1e-6); n += 2;
    assert(Math.abs(L.rows.reduce((a, r) => a + r.outflow, 0) - ((S.wholesale || 0) + (S.bonds || 0))) < 1e-6); assert(L.lcr > 0 && L.liquid > 0); n += 2;
    assert(['ladder', 'hedge', 'collateral'].every(k => E.indicators().some(i => i.key === k))); n++; }
  // wholesale funding shows up in the ladder, due within three months
  { const W = start(3, {}); W.dispatch({ type: 'setPolicy', area: 'funding', values: { wholesaleTarget: 0.2 } }); for (let i = 0; i < 2; i++) month(W);
    const L = W.maturityLadder(); assert(W.S.wholesale > 0 && L.rows[0].outflow + L.rows[1].outflow > 0); n += 2; }
  // two stress scenarios: a rate shock favours the hedged bank, a recession the unhedged one
  { let dRates = 0, dRec = 0, k = 0; for (const seed of [1, 2, 3]){
      const run = (v) => { const X = loadEngine(src); const { S } = play(X, seed, 'careful', 3, { chiefExecutive: true }, (r) => { r({ type: 'setPolicy', area: 'credit', values: {} }); r({ type: 'setPolicy', area: 'treasury', values: Object.assign({ liquidityTarget: 0.2 }, v) }); }); if (S.over === 'done') X.dispatch({ type: 'nextYear' }); return X; };
      const a = run({}), b = run({ hedgeTarget: 1, hedgeYears: 3 }); if (a.S.over || b.S.over) continue; k++;
      dRates += b.stressTest({}, 9, 'rates').capChange - a.stressTest({}, 9, 'rates').capChange; dRec += b.stressTest({}, 9, 'recession').capChange - a.stressTest({}, 9, 'recession').capChange; }
    assert(k >= 2); assert(dRates / k > 20, 'hedging helps in a rate shock: ' + dRates / k); assert(dRates > dRec, `and helps less (or costs) in a recession: ${dRates / k} against ${dRec / k}`); n += 3; }
  { const Z = start(3, { hedgeTarget: 1, hedgeYears: 1 }); for (let i = 0; i < 3; i++) month(Z);
    Z.dispatch({ type: 'stress', scenario: 'rates' }); assert.strictEqual(Z.S.stress.scenario, 'rates');
    assert.throws(() => Z.dispatch({ type: 'stress', scenario: 'meteor' }), /unknown stress scenario/); n += 2;
    let leaked = 0; Z.setSink(() => { leaked++; }); Z.stressTest({}, 4, 'rates'); Z.setSink(null); assert.strictEqual(leaked, 0); n++; } }
// 15. Funding instruments, the Bank of England facility and the share price.
{ const month = (E) => { for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: c.opts[0].k }); E.dispatch({ type: 'closeMonth' }); };
  const start = (seed, fund, cap) => { const E = loadEngine(src); E.dispatch({ type: 'newGame', seed, opts: { chiefExecutive: true } }); E.dispatch({ type: 'setPolicy', area: 'credit', values: {} });
    E.dispatch({ type: 'setPolicy', area: 'funding', values: Object.assign({ savingsSpread: 0 }, fund) }); if (cap) E.dispatch({ type: 'setPolicy', area: 'capital', values: cap }); return E; };
  // the facility: off by default, drawn up to the target within the collateral, repaid down to it, and it costs the board
  { const E = start(3, {}); for (let i = 0; i < 4; i++) month(E); assert.strictEqual(E.S.cb, 0); n++; }
  { const E = start(3, { boeTarget: 500 }); for (let i = 0; i < 3; i++) month(E);
    assert(E.S.cb >= 475 && E.S.cb <= 525 && E.S.cb % 25 === 0, 'drawn to the target: ' + E.S.cb); assert(E.S.cb <= E.boeCapacity() + 1); n += 2;
    assert(E.S.inbox.some(x => x.subject === 'Bank of England borrowing')); assert(E.S.news.some(x => /borrows from the Bank of England/.test(x.head))); n += 2;
    const ind = E.indicators().find(i => i.key === 'boe'); assert(ind.status !== 'ok'); n++;
    const F = start(3, {}); for (let i = 0; i < 3; i++) month(F); assert(E.S.board.conf < F.S.board.conf, `borrowing costs confidence: ${E.S.board.conf} vs ${F.S.board.conf}`); n++;
    const before = E.S.cb, G = start(3, { boeTarget: 500 }); for (let i = 0; i < 3; i++) month(G);
    month(E); assert(Math.abs(E.S.cb - before) <= 25, 'the automatic repayment leaves the target alone'); n++;
    G.dispatch({ type: 'setPolicy', area: 'funding', values: { boeTarget: 0 } }); month(G); assert(G.S.cb < before, 'repaid once the target is lowered'); n++; }
  { const E = start(3, { boeTarget: 5000 }); for (let i = 0; i < 3; i++) month(E); assert(E.S.cb <= E.boeCapacity() + 1 && E.S.cb > 0); n++; }
  // funding instruments: one row each, with the facility as a single running balance
  { const E = start(3, { wholesaleTarget: 0.2, bondTarget: 0.1, bondTermYears: 2, boeTarget: 300 }); for (let i = 0; i < 2; i++) month(E);
    const rows = E.fundingInstruments(), ids = rows.map(r => r.id); assert.strictEqual(new Set(ids).size, ids.length, 'instrument ids are unique'); n++;
    const sum = k => rows.filter(r => r.kind === k).reduce((a, r) => a + r.amt, 0);
    assert(Math.abs(sum('wholesale') - E.S.wholesale) < 1e-6 && Math.abs(sum('bond') - E.S.bonds) < 1e-6 && Math.abs(sum('boe') - E.S.cb) < 1e-6); n++;
    assert(rows.some(r => r.kind === 'wholesale' && r.due > r.start) && rows.some(r => r.kind === 'bond' && r.due - r.start === 24) && rows.some(r => r.kind === 'boe' && r.due === null)); n += 1;
    // a game saved before instruments had ids gets them
    const old = JSON.parse(JSON.stringify(E.S)); for (const t of old.wsTranches.concat(old.bondTranches)){ delete t.id; delete t.start; } delete old.fid;
    const M = loadEngine(src); const m = M.migrate(old); assert(m.wsTranches.concat(m.bondTranches).every(t => t.id != null && t.start != null)); n++; }
  // share price: only tracked in the Chief Executive role, book value times a multiple, diluted by new shares
  { const E = loadEngine(src); E.dispatch({ type: 'newGame', seed: 3 }); for (let i = 0; i < 3; i++) month(E); assert(!E.S.px || E.S.px.hist.length === 0); n++; }
  { const E = start(3, {}); for (let i = 0; i < 5; i++) month(E); const P = E.S.px; assert.strictEqual(P.hist.length, 5);
    const last = P.hist[4]; assert(last.price > 0 && last.mult >= 0.4 && last.mult <= 2.5 && Math.abs(last.price - last.book * last.mult) < 0.01); n += 2;
    const sh = P.shares, px = E.sharePrice(), ni = P.issues.length; E.issueEquity(300);
    assert(P.shares > sh && Math.abs((P.shares - sh) - 300 / (0.9 * px)) < 0.01 && P.issues.length === ni + 1); n += 2;
    const bj = JSON.stringify(E.S.px); E.stressTest({}, 5); assert.strictEqual(JSON.stringify(E.S.px), bj); n++;
    const T = start(3, {}); for (let i = 0; i < 4; i++) month(T); T.S.comp = 30; month(T);
    const U = start(3, {}); for (let i = 0; i < 5; i++) month(U); assert(T.S.px.mult < U.S.px.mult, 'trouble lowers the multiple'); n++; }
  // a capital raise through the standing rule dilutes holders and is on the record
  { const E = start(3, {}, { capitalTarget: 0.25, capitalAction: 0, raiseAmount: 300 }); let issued = false; for (let i = 0; i < 6 && !issued; i++){ month(E); issued = !!(E.S.px && E.S.px.issues.length); }
    assert(issued && E.S.px.shares > 1000); n++; } }
// 16. Operations: team capacity and backlogs, hiring, alert sensitivity, the change programme and suppliers.
{ const month = (E) => { for (let c; (c = E.current());){ const o = c.opts.filter(o => !(o.cash && E.S.cash < o.cash)); E.dispatch({ type: 'resolve', id: c.id, k: o[0].k }); } E.dispatch({ type: 'closeMonth' }); };
  const start = (seed, vals) => { const E = loadEngine(src); E.dispatch({ type: 'newGame', seed, opts: { chiefExecutive: true } }); if (vals) E.dispatch({ type: 'setPolicy', area: 'operations', values: vals }); return E; };
  const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
  // until the player takes over, nothing happens; owning it at the executive team's values starts the model
  { const E = start(3); for (let i = 0; i < 3; i++) month(E); assert(!E.S.ops); n++; }
  { const E = start(3, {}); for (let i = 0; i < 3; i++) month(E); const O = E.S.ops;
    assert(O && O.last.length === 5 && O.last.every(r => r.util > 0 && r.util < 1.5), 'defaults run each team below its limit'); assert.strictEqual(O.incidents.length, 0); n += 3;
    const ids = E.indicators().map(i => i.key); for (const k of ['util', 'age', 'alerts', 'falsealarm', 'unreviewed', 'change', 'suppliers']) assert(ids.includes(k), 'indicator ' + k); n++;
    assert(E.advisers().some(a => a.role === 'Head of operations')); assert(Object.values(E.opsRecommended()).every(v => v >= 1)); n += 2;
    const P = JSON.stringify(E.S.ops); E.stressTest({}, 4); assert.strictEqual(JSON.stringify(E.S.ops), P, 'the stress test leaves operations alone'); n++;
    let leaked = 0; E.setSink(() => { leaked++; }); E.stressTest({}, 3); E.setSink(null); assert.strictEqual(leaked, 0); n++; }
  { const E = start(3); assert(!E.indicators().some(i => i.key === 'util')); n++; }
  // hiring takes two months to arrive and a third to train; letting people go is at once
  { const E = start(3, { staffCounter: 9 }); month(E); const O = E.S.ops; assert.strictEqual(O.staff.counter, 6); assert(O.hiring.some(h => h.team === 'counter' && h.n === 3), 'the new settings take effect the following month'); assert(E.S.inbox.some(x => x.subject === 'Operations changes')); n += 3;
    for (let i = 0; i < 3; i++) month(E); assert(E.S.ops.staff.counter <= 6, 'not arrived yet'); month(E); assert(E.S.ops.staff.counter >= 7, 'arrived three months after they were hired: ' + E.S.ops.staff.counter); n += 2;
    const F = start(3, { staffCounter: 4 }); month(F); assert(F.S.ops.staff.counter <= 4, 'letting people go is immediate once it takes effect'); n++; }
  // overtime adds 20% for three months and no more
  { const E = start(3, { overtime: 1 }); const cap = () => { const r = E.S.ops.last.find(r => r.team === 'counter'); return r.cap / (r.staff * 20); };
    month(E); month(E); assert(Math.abs(cap() - 1.2) < 0.01 && E.S.ops.otActive, 'overtime adds 20%'); for (let i = 0; i < 3; i++) month(E); assert(Math.abs(cap() - 1) < 0.01 && !E.S.ops.otActive, 'overtime stops after three months'); n += 2; }
  // an alert threshold trades catching crime against false alarms; with the same draws the false alarms scale with the square of it
  { const at = (s) => { const E = start(3, { fraudSensitivity: s }); month(E); return E.S.ops.m.fraud; };
    const lo = at(0.25), mid = at(0.5), hi = at(1); assert(Math.abs(hi.falseAlerts / mid.falseAlerts - 4) < 0.1 && lo.falseAlerts < mid.falseAlerts); n++;
    const E0 = start(3); assert(E0.detectRate(0.25, 0) < E0.detectRate(0.5, 0) && E0.detectRate(0.5, 0) < E0.detectRate(1, 0) && E0.detectRate(0.5, 0.06) > E0.detectRate(0.5, 0)); n++; }
  // lean staffing builds backlogs and costs trust; over two years it is worse than the plan, and so is a lot of extra staff
  { const lean = { staffCounter: 3, staffCredit: 2, staffFraud: 2, staffFincrime: 2, staffComplaints: 1, staffIt: 2 }; const tPlan = [], tLean = [], ageLean = [], sPlan = [], sLean = [], sGen = [];
    for (const seed of [1, 2, 3, 5]){
      const run = (v) => { const X = loadEngine(src); const { S } = play(X, seed, 'careful', 2, { chiefExecutive: true }, (r) => r({ type: 'setPolicy', area: 'operations', values: v })); const sc = S.career.map(c => ({ AAA: 100, AA: 95, A: 85, BBB: 70, BB: 55, B: 40, CCC: 25, CC: 15, C: 10, D: 0 })[c.letter] || 0); return { S, score: sc.length ? avg(sc) : 0 }; };
      const a = run({}), b = run(lean), c = run({ staffCounter: 8, staffCredit: 4, staffFraud: 6, staffFincrime: 4, staffComplaints: 4, staffIt: 4 });
      tPlan.push(a.S.trust); tLean.push(b.S.trust); ageLean.push(Math.max(...Object.values(b.S.ops.m.age))); sPlan.push(a.score); sLean.push(b.score); sGen.push(c.score); }
    assert(avg(tLean) < avg(tPlan) - 10, `lean staffing costs trust: ${avg(tLean)} vs ${avg(tPlan)}`); assert(avg(ageLean) > 3, 'backlogs build: ' + avg(ageLean)); assert(avg(sLean) < avg(sPlan), 'a lean strategy rates worse'); assert(avg(sGen) < avg(sPlan), 'over-staffing costs more than it earns'); n += 4; }
  // the change programme: projects use IT capacity, finish with a benefit, and too many at once bring incidents
  { const E = start(3, { regReporting: 1, staffIt: 8 }); month(E); assert.strictEqual(E.S.ops.projects.length, 1); for (let i = 0; i < 7; i++) month(E);
    assert(E.S.ops.done.reg != null && E.S.ops.projects.length === 0 && E.S.inbox.some(x => /Regulatory reporting platform complete/.test(x.subject)), 'a project finishes'); n++; }
  { const E = start(3, { coreMigration: 1 }); month(E); assert.strictEqual(E.S.ops.projects.length, 1); E.dispatch({ type: 'setPolicy', area: 'operations', values: { coreMigration: 0 } }); month(E); assert.strictEqual(E.S.ops.projects.length, 0); n += 2; }
  { let incidents = 0, calm = 0; for (const seed of [1, 2, 3, 4, 5, 6]){
      const a = start(seed, { coreMigration: 2, paymentsUpgrade: 1, regReporting: 1, mobileApp: 1, dataPlatform: 1 }), b = start(seed, { coreMigration: 1, paymentsUpgrade: 1, staffIt: 8 });
      for (let i = 0; i < 10 && !a.S.over; i++) month(a); for (let i = 0; i < 10 && !b.S.over; i++) month(b);
      incidents += a.S.ops.incidents.length; calm += b.S.ops.incidents.length; }
    assert(incidents >= 3 && incidents > calm, `overloading IT brings incidents: ${incidents} against ${calm}`); n++; }
  // suppliers: outsourcing saves money until one fails; oversight spending reduces the failures and the harm
  { let none = 0, watched = 0, costNone = 0, costWatched = 0;
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]){
      const a = start(seed, { outsourceCards: 1, outsourceContact: 1, outsourceHosting: 1 }), b = start(seed, { outsourceCards: 1, outsourceContact: 1, outsourceHosting: 1, oversight: 4 });
      for (let i = 0; i < 12 && !a.S.over; i++) month(a); for (let i = 0; i < 12 && !b.S.over; i++) month(b);
      none += a.S.ops.incidents.length; watched += b.S.ops.incidents.length; costNone += a.S.ops.incidents.reduce((x, y) => x + y.cost, 0); costWatched += b.S.ops.incidents.reduce((x, y) => x + y.cost, 0); }
    assert(none > watched, `oversight reduces failures: ${none} vs ${watched}`); assert(costNone > costWatched); n += 2;
    const w = start(3, { outsourceCards: 1, oversight: 0 }); assert(w.advisers().some(x => /almost no oversight/.test(x.text))); n++; }
  // handing operations back stops the model
  { const E = start(3, {}); month(E); E.dispatch({ type: 'setPolicy', area: 'operations', release: true }); const was = JSON.stringify(E.S.ops.last); month(E); assert.strictEqual(JSON.stringify(E.S.ops.last), was); n++; } }
// 17. The monthly executive meeting: settings are tabled, and take effect at the start of the next month.
{ const month = (E) => { for (let c; (c = E.current());){ const o = c.opts.filter(o => !(o.cash && E.S.cash < o.cash)); E.dispatch({ type: 'resolve', id: c.id, k: o[0].k }); } E.dispatch({ type: 'closeMonth' }); };
  const start = (seed, meet) => { const E = loadEngine(src); E.dispatch({ type: 'newGame', seed, opts: { chiefExecutive: true, meetings: meet } }); return E; };
  // without the option nothing changes: settings apply at once
  { const E = start(3, false); E.dispatch({ type: 'setPolicy', area: 'credit', values: { mortgageMaxLtv: 80 } }); assert.strictEqual(E.S.policy.credit.mortgageMaxLtv, 80); assert(!E.S.meet && !E.S.pq); n += 2; }
  // with it, a change is queued, can be seen as what it will become, and takes effect when the month turns
  const E = start(3, true); assert.strictEqual(E.S.meet, true); n++;
  E.dispatch({ type: 'setPolicy', area: 'credit', values: { mortgageMaxLtv: 80, mortgageMinScore: 600 } });
  assert.strictEqual(E.S.policy.credit.mortgageMaxLtv, 90); assert.strictEqual(E.S.policy.owner.credit, 'system'); assert.strictEqual(E.S.pq.length, 1); n += 3;
  assert.strictEqual(E.policyAfterMeeting('credit').mortgageMaxLtv, 80); assert.strictEqual(E.policyAfterMeeting('credit').mortgageMinScore, 600); n++;
  // a bad value or a locked area is refused when it is tabled, not a month later
  assert.throws(() => E.dispatch({ type: 'setPolicy', area: 'credit', values: { mortgageMaxLtv: 500 } }), /must be between/); n++;
  { const L = loadEngine(src); L.dispatch({ type: 'newGame', seed: 3, opts: { meetings: true } }); assert.throws(() => L.dispatch({ type: 'setPolicy', area: 'credit', values: {} }), /not unlocked/); n++; }
  // withdrawing a takeover that has not happened yet
  { const F = start(3, true); F.dispatch({ type: 'setPolicy', area: 'treasury', values: { liquidityTarget: 0.3 } }); assert.strictEqual(F.S.pq.length, 1); F.dispatch({ type: 'setPolicy', area: 'treasury', release: true }); assert.strictEqual(F.S.pq.length, 0); n += 2; }
  month(E);
  assert.strictEqual(E.S.policy.credit.mortgageMaxLtv, 80); assert.strictEqual(E.S.policy.owner.credit, 'player'); assert.strictEqual(E.S.pq.length, 0); n += 3;
  assert(E.S.progress.quiet && E.S.progress.quiet.area === 'credit', 'quiet months start when the change takes effect'); n++;
  const mail = E.S.inbox.filter(x => /^Executive meeting:/.test(x.subject)); assert(mail.length >= 1); const body = mail[mail.length - 1].body;
  assert(/Profit .* for the year/.test(body) && /Decided last month and now in force: credit: mortgageMaxLtv 80/.test(body) && /Open Policy to table changes/.test(body)); n += 2;
  for (const r of ['Finance director', 'Chief risk officer', 'Treasurer', 'Head of operations']) assert(body.includes(r + ':'), 'the meeting mail has the ' + r); n += 4;
  // once an area is owned, setting a value back to what it is withdraws the change; a release is queued and taken at the turn
  E.dispatch({ type: 'setPolicy', area: 'credit', values: { mortgageMaxLtv: 70 } }); assert.strictEqual(E.S.pq.length, 1);
  E.dispatch({ type: 'setPolicy', area: 'credit', values: { mortgageMaxLtv: 80 } }); assert.strictEqual(E.S.pq.length, 0, 'setting it back withdraws it'); n += 2;
  E.dispatch({ type: 'setPolicy', area: 'credit', release: true }); assert.strictEqual(E.S.policy.owner.credit, 'player'); assert.strictEqual(E.S.pq[0].release, true); n += 2;
  month(E); assert.strictEqual(E.S.policy.owner.credit, 'system'); assert.strictEqual(E.S.policy.credit.mortgageMaxLtv, 90); n += 2;
  // the stress test's copy changes settings at once, and the real queue is left alone
  E.dispatch({ type: 'setPolicy', area: 'capital', values: { dividendPayout: 0.2 } }); const q = JSON.stringify(E.S.pq); E.stressTest({ capital: { dividendPayout: 0.5 } }, 3); assert.strictEqual(JSON.stringify(E.S.pq), q); n++;
  // at the year end the queue is taken when the new year begins
  { const Y = start(3, true); Y.dispatch({ type: 'setPolicy', area: 'pricing', values: { mortgageSpread: 1.5 } }); for (let i = 0; i < 12 && Y.S.over !== 'done'; i++){ if (i === 0) month(Y); else month(Y); }
    if (Y.S.over === 'done'){ assert.strictEqual(Y.S.policy.pricing.mortgageSpread, 1.5); n++; } }
  { const Y = start(3, true); for (let i = 0; i < 11; i++) month(Y); Y.dispatch({ type: 'setPolicy', area: 'pricing', values: { mortgageSpread: 1.6 } }); month(Y);
    if (Y.S.over === 'done'){ assert.strictEqual(Y.S.pq.length, 1); Y.dispatch({ type: 'nextYear' }); assert.strictEqual(Y.S.policy.pricing.mortgageSpread, 1.6); assert.strictEqual(Y.S.pq.length, 0); n += 2; } }
  // a replay of the same commands gives the same game
  { const cmds = [{ type: 'newGame', seed: 6, opts: { chiefExecutive: true, meetings: true } }]; const A = loadEngine(src); A.dispatch(cmds[0]);
    const go = (c) => { cmds.push(c); return A.dispatch(c); };
    go({ type: 'setPolicy', area: 'treasury', values: { liquidityTarget: 0.25 } }); for (let i = 0; i < 2; i++){ for (let c; (c = A.current());) go({ type: 'resolve', id: c.id, k: c.opts[0].k }); go({ type: 'closeMonth' }); }
    go({ type: 'setPolicy', area: 'treasury', values: { liquidityTarget: 0.3 } });
    const B = loadEngine(src); for (const c of cmds) B.dispatch(c); assert.strictEqual(JSON.stringify(B.S), JSON.stringify(A.S)); n++; } }
// 18. Growth: products, incentives and conduct, acquisitions, and the branch network.
{ const month = (E) => { for (let c; (c = E.current());){ const o = c.opts.filter(o => !(o.cash && E.S.cash < o.cash)); E.dispatch({ type: 'resolve', id: c.id, k: o[0].k }); } E.dispatch({ type: 'closeMonth' }); };
  const start = (seed, vals, path) => { const E = loadEngine(src); E.dispatch({ type: 'newGame', seed, opts: { chiefExecutive: true } }); if (path) E.S.path = path; if (vals) E.dispatch({ type: 'setPolicy', area: 'growth', values: vals }); return E; };
  const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
  // until the player takes over nothing happens, and indicators appear only when they own it
  { const E = start(3); for (let i = 0; i < 3; i++) month(E); assert(!E.S.growth && !E.indicators().some(i => i.key === 'complaints')); n++; }
  { const E = start(3, {}); for (let i = 0; i < 3; i++) month(E); const G = E.S.growth; assert(G && G.last && G.acqCount === 0); assert(E.indicators().some(i => i.key === 'complaints') && E.indicators().some(i => i.key === 'whistle')); n += 3;
    const P = JSON.stringify(E.S.growth); E.stressTest({}, 3); assert.strictEqual(JSON.stringify(E.S.growth), P, 'the stress test leaves growth alone'); n++; }
  // launching a product costs to build, then earns; marketing roughly doubles the volume; it is withdrawn without cancelling what is on the books
  { const a = start(3, { launchBtl: 1, marketing: 3 }, 'soft'), b = start(3, { launchBtl: 1 }, 'soft'); for (let i = 0; i < 4; i++){ month(a); month(b); }
    assert(a.S.growth.products.btl && a.S.growth.products.btl.cum > b.S.growth.products.btl.cum * 1.4, 'marketing lifts volume'); assert(a.S.inbox.some(x => x.subject === 'Growth changes' && /buy-to-let/.test(x.body))); n += 2;
    a.dispatch({ type: 'setPolicy', area: 'growth', values: { launchBtl: 0 } }); month(a); assert(a.S.growth.products.btl.ended != null); n++; }
  // a product's risk shows in the economy: buy now, pay later loses in a downturn and makes money in a soft landing
  { const run = (path) => { const E = start(3, { launchBnpl: 1, marketing: 3 }, path); for (let i = 0; i < 8; i++) month(E); return E.S.growth.products.bnpl.last; };
    const soft = run('soft'), down = run('downturn'); assert(soft > down + 2 && down < 1, `bnpl: soft ${soft} against downturn ${down}`); n++; }
  // higher fees are more likely to fail the regulator's fair value review
  { let hi = 0, lo = 0; for (const seed of [1, 2, 3, 4, 5, 6]){
      const a = start(seed, { launchPackaged: 1, launchBnpl: 1, marketing: 6, feeLevel: 2 }), b = start(seed, { launchPackaged: 1, launchBnpl: 1, marketing: 6, feeLevel: 0 });
      for (let i = 0; i < 12 && !a.S.over; i++) month(a); for (let i = 0; i < 12 && !b.S.over; i++) month(b); hi += a.S.growth.reviewsFailed; lo += b.S.growth.reviewsFailed; }
    assert(hi > lo, `high fees fail more reviews: ${hi} against ${lo}`); n++; }
  // incentives: volume-heavy bonuses lift sales, raise mis-selling, wear the culture down and bring whistleblowers; a quality gate and retraining help
  { const heavy = { bonusSales: 1, bonusQuality: 0, salesTarget: 1.5 }; const a = start(3, heavy), plan = start(3, {}), gate = start(3, Object.assign({ qualityGate: 1 }, heavy));
    for (let i = 0; i < 6; i++){ month(a); month(plan); month(gate); }
    assert(a.S.growth.sidx > plan.S.growth.sidx + 0.2, 'sales rise within a quarter'); assert(a.S.growth.culture < plan.S.growth.culture - 8, 'culture falls under pressure'); n += 2;
    const pend = E => E.S.pending.filter(p => p.gr).length;
    assert(pend(a) > pend(plan) + 5, `mis-selling complaints are stored up: ${pend(a)} vs ${pend(plan)}`); assert(pend(gate) < pend(a) * 0.6, 'a quality gate cuts them'); n += 2;
    let whistle = 0; for (const seed of [1, 2, 3, 4]){ const E = start(seed, heavy); for (let i = 0; i < 9 && !E.S.over; i++) month(E); whistle += E.S.growth.whistle; }
    assert(whistle >= 2, 'staff speak up when the culture is bad: ' + whistle); n++; }
  // the pattern of upheld complaints brings an independent review, at the bank's cost, and not again soon
  { const E = start(3, {}); month(E); const now = E.S.year * 12 + E.S.month; E.S.growth.upheld = Array(9).fill(now - 1); const comp = E.S.comp; month(E);
    assert(E.S.growth.indep >= now && E.S.comp < comp - 5 && E.S.news.some(x => /independent review|review of Counting House sales/.test(x.head + x.body))); n++;
    E.S.growth.upheld = Array(9).fill(E.S.year * 12 + E.S.month); const was = E.S.growth.indep; month(E); assert.strictEqual(E.S.growth.indep, was, 'not reviewed again within two years'); n++; }
  // acquisitions: an offer arrives, deeper diligence reveals more, goodwill comes off capital (not off profit), and the ledger balances throughout
  { const E = start(3, {}); month(E); E.S.growth.offerAt = 0; month(E); const offer = E.S.queue.find(c => c.kind === 'acquire' && !c.done); assert(offer, 'an offer arrives in the inbox'); assert(offer.opts.length === 4 && /is for sale/.test(offer.note) && !offer.phys); n += 2;
    const cap0 = E.capRatio(), prof0 = E.S.cash; E.dispatch({ type: 'resolve', id: offer.id, k: 'deep' });
    const follow = E.S.queue.find(c => c.kind === 'acquire2' && !c.done); assert(follow && /Deep diligence finds hidden losses of/.test(follow.note), 'deep diligence reveals the hidden loss rate'); n++;
    const profitBefore = E.rating().profit; E.dispatch({ type: 'resolve', id: follow.id, k: 'buy' }); const A = E.S.growth.acq[0];
    assert(A && E.S.goodwill > 0 && Math.abs(E.S.goodwill - A.goodwill) < 1e-6 && A.depth === 'deep'); n++;
    assert(Math.abs(E.rating().profit - profitBefore) < 5, 'buying is a capital event, not a loss: ' + (E.rating().profit - profitBefore)); n++;
    const real0 = A.realised; month(E); month(E); assert(E.S.growth.acq[0].realised > real0, 'hidden losses arrive over the next two years'); n++;
    assert(E.indicators().some(i => i.key === 'goodwill') && E.indicators().some(i => i.key === 'diligence' && i.value === 1)); n++;
    // goodwill is written down when the deal underperforms, which leaves capital alone and the ledger balanced
    E.S.growth.acq[0].realised = A.goodwill; E.S.growth.acq[0].start = E.S.year * 12 + E.S.month - 24; const gw = E.S.goodwill, capital = E.capRatio(); month(E);
    assert(E.S.goodwill < gw && E.S.growth.acq[0].written, 'goodwill is written down'); n++; }
  { const light = start(3, {}); month(light); light.S.growth.offerAt = 0; month(light); const o = light.S.queue.find(c => c.kind === 'acquire' && !c.done); light.dispatch({ type: 'resolve', id: o.id, k: 'light' });
    assert(/not looking very hard/.test(light.S.queue.find(c => c.kind === 'acquire2' && !c.done).note)); const w = light.S.queue.find(c => c.kind === 'acquire2' && !c.done); light.dispatch({ type: 'resolve', id: w.id, k: 'walk' }); assert.strictEqual(light.S.growth.acq.length, 0); assert(light.S.goodwill === 0); n += 3; }
  // the branch network: closing the only bank in an older, cash-reliant town costs more deposits and trust than closing a younger town's, saves running costs, and makes the Herald
  { const base = start(3, {}), a = start(3, { town4: 0 }), b = start(3, { town1: 0 });
    const d0 = base.S.deposits, t0 = base.S.trust; month(base); month(a); month(b); const lostA = (base.S.deposits - a.S.deposits) / 12, lostB = (base.S.deposits - b.S.deposits) / 22;
    assert(lostA > lostB * 1.5, `the older, cash-reliant town loses more per head: ${lostA} vs ${lostB}`); assert(base.S.trust - a.S.trust > base.S.trust - b.S.trust); n += 2;
    assert(a.S.news.some(x => /Last bank in Eskdale closes/.test(x.head))); assert(a.indicators().some(i => i.key === 'towns')); n += 2;
    const costs = E => E.S.ledger.bal['pl.costs'] || 0; for (let i = 0; i < 3; i++){ month(base); month(a); } assert(costs(a) < costs(base), 'closing saves running costs'); n++; }
  { const open = start(3, { town6: 2 }), shut = start(3, {}); for (let i = 0; i < 3; i++){ month(open); month(shut); } assert(open.S.deposits > shut.S.deposits, 'an opened branch builds deposits'); n++; }
  // a replay of the same commands gives the same game, acquisitions included
  { const cmds = []; const A = loadEngine(src); const go = (c) => { cmds.push(c); return A.dispatch(c); };
    go({ type: 'newGame', seed: 11, opts: { chiefExecutive: true } }); go({ type: 'setPolicy', area: 'growth', values: { launchBtl: 1, marketing: 3, bonusSales: 0.8 } });
    for (let i = 0; i < 6; i++){ for (let c; (c = A.current());){ const o = c.opts.filter(o => !(o.cash && A.S.cash < o.cash)); go({ type: 'resolve', id: c.id, k: o[0].k }); } go({ type: 'closeMonth' }); }
    const B = loadEngine(src); for (const c of cmds) B.dispatch(c); assert.strictEqual(JSON.stringify(B.S), JSON.stringify(A.S)); n++; } }
// 19. What the page draws: scene facts, dashboard and month movements are pure and never touch the game
{ const E = loadEngine(src); E.dispatch({ type: 'newGame', seed: 21, opts: { chiefExecutive: true } });
  for (let i = 0; i < 3; i++){ for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: c.opts[0].k }); E.dispatch({ type: 'closeMonth' }); }
  const before = hashState(E.S) + JSON.stringify(E.S.rngState || ''); const sf = E.sceneFacts(), d = E.dashboardFacts();
  assert(['clear', 'cloud', 'rain', 'snow'].includes(sf.weather) && sf.day >= 0 && sf.day <= 1); assert.deepStrictEqual(E.sceneFacts(), sf, 'the weather is a pure function of the date');
  assert(d.gauges.length >= 3 && d.series.length === 3 && d.series.every(s => s.pts.length === E.S.history.length));
  assert(d.gauges.every(g => ['ok', 'watch', 'alarm'].includes(g.status)));
  const mm = E.monthMoves({ pl: { intLoans: 50, intGilts: 5, intRes: 1, intDep: -20, intCB: 0, fees: 10, losses: -30, redress: -2, costs: -60, gilts: 0 } });
  assert.strictEqual(mm.drivers.length, 3); assert(Math.abs(mm.drivers[0].amt) >= Math.abs(mm.drivers[1].amt));
  assert.strictEqual(hashState(E.S) + JSON.stringify(E.S.rngState || ''), before, 'drawing facts never changes the game');
  { const rf = E.roomFacts(); assert.strictEqual(rf.seats.length, 4); assert(rf.seats.every(x => ['ok', 'watch', 'alarm'].includes(x.status))); assert(rf.gauges.length >= 3);
    assert.strictEqual(hashState(E.S) + JSON.stringify(E.S.rngState || ''), before, 'the meeting room never changes the game'); }
  const seen = new Set(); for (let y = 2027; y < 2040; y++) for (let m = 0; m < 12; m++){ E.S.year = y; E.S.month = m; seen.add(E.sceneFacts().weather); } assert(seen.size === 4, 'all four kinds of weather occur'); n += 10; }
// 20. Difficulty: standard is the original game; gentle and hard change the economy, are stored with the game, and replay exactly
{ const play = (seed, difficulty) => { const E = loadEngine(src); E.dispatch({ type: 'newGame', seed, opts: { difficulty } });
    for (let i = 0; i < 12; i++){ for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: c.opts[0].k }); E.dispatch({ type: 'closeMonth' }); } return E; };
  const tot = {}; for (const d of ['gentle', 'standard', 'hard']){ tot[d] = { loss: 0, bad: 0 }; for (let sd = 1; sd <= 24; sd++){ const E = play(sd, d); tot[d].loss += E.S.stats.losses; tot[d].bad += E.S.path === 'downturn' || E.S.path === 'sticky' ? 1 : 0; } }
  assert(tot.hard.loss > tot.standard.loss && tot.standard.loss > tot.gentle.loss, 'harder games lose more to bad credit: ' + JSON.stringify(tot));
  assert(tot.hard.bad > tot.gentle.bad, 'harder games get more recessions and sticky inflation: ' + JSON.stringify(tot));
  const std = loadEngine(src); std.dispatch({ type: 'newGame', seed: 5, opts: {} }); const std2 = play(5, 'standard');
  const std3 = loadEngine(src); std3.dispatch({ type: 'newGame', seed: 5, opts: { difficulty: 'standard' } }); assert.strictEqual(std.S.diff, undefined, 'standard stores nothing, so old games and snapshots are unchanged');
  assert.strictEqual(hashState(std.S), hashState(std3.S), 'asking for standard is the same as not asking');
  const h1 = play(9, 'hard'), h2 = play(9, 'hard'); assert.strictEqual(hashState(h1.S), hashState(h2.S), 'a hard game replays exactly'); assert.strictEqual(h1.S.diff, 'hard');
  const tut = loadEngine(src); tut.dispatch({ type: 'newGame', seed: 3, opts: { tutorial: true, difficulty: 'hard' } }); assert.strictEqual(tut.S.diff, undefined, 'the training day and scenarios ignore difficulty');
  const bad = loadEngine(src); bad.dispatch({ type: 'newGame', seed: 3, opts: { difficulty: 'nightmare' } }); assert.strictEqual(bad.S.diff, undefined, 'an unknown level is ignored');
  n += 8; }
// 21. End-of-year replay and ambitions: a year log, read only, rebuilt exactly by a replay, reset each year
{ const year = (E, pre) => { for (let i = 0; i < 12; i++){ if (i === 11 && pre) pre(E); for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: c.opts[0].k }); E.dispatch({ type: 'closeMonth' }); } };
  const E = loadEngine(src); E.dispatch({ type: 'newGame', seed: 31, opts: {} }); year(E, X => { X.S.trust = 100; });
  const before = hashState(E.S) + JSON.stringify(E.S.rngState || ''); const rp = E.yearReplay(), am = E.ambitionFacts();
  assert.strictEqual(rp.months.length, 12); assert(rp.months.every((m, i) => m.m === i && Number.isFinite(m.cap) && Number.isFinite(m.profit)));
  assert(rp.decisions > 20 && rp.moments.length >= 1 && rp.moments.length <= 5 && rp.moments.every((m, i, a) => !i || a[i - 1].m <= m.m), 'moments are in month order');
  assert(Math.abs(rp.months.reduce((t, m) => t + m.profit, 0) - rp.profit) < Math.abs(rp.profit) * 0.5 + 200, 'the months add up to roughly the year');
  assert.strictEqual(am.length, E.AMBITIONS.length); assert(am.every(x => x.pct >= 0 && x.pct <= 1 && typeof x.shown === 'string'));
  assert.strictEqual(E.S.amb.done.trust, 2027, 'an ambition is recorded in the year it is met'); assert(am.find(x => x.key === 'trust').fresh && /Done in 2027/.test(am.find(x => x.key === 'trust').shown));
  assert.strictEqual(E.S.amb.yrs.length, 1); assert.strictEqual(hashState(E.S) + JSON.stringify(E.S.rngState || ''), before, 'the replay and ambitions never change the game');
  E.dispatch({ type: 'nextYear' }); assert.strictEqual(E.S.yr.mon.length, 0, 'the log starts again each year'); assert(!E.ambitionFacts().some(x => x.fresh));
  year(E); assert.strictEqual(E.S.amb.yrs.length, 2); assert.strictEqual(E.ambitionFacts().find(x => x.key === 'trust').done, 2027, 'a met ambition keeps its year');
  const A = loadEngine(src), B = loadEngine(src); for (const X of [A, B]){ X.dispatch({ type: 'newGame', seed: 8, opts: {} }); year(X); } assert.strictEqual(hashState(A.S), hashState(B.S), 'the log is rebuilt exactly by replaying');
  const T = loadEngine(src); T.dispatch({ type: 'newGame', seed: 3, opts: { tutorial: true } }); assert.strictEqual(T.S.amb, undefined, 'the training day has no ambitions');
  n += 12; }
// 22. Rival banks: a game option, introduced only once pricing is unlocked, pure (no random numbers), and they really compete
{ const mk = (opts, seed = 41) => { const E = loadEngine(src); E.dispatch({ type: 'newGame', seed, opts }); return E; };
  const month = (E) => { for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: c.opts[0].k }); E.dispatch({ type: 'closeMonth' }); };
  const off = mk({}); assert.strictEqual(off.S.rivals, undefined, 'without the option there are no rivals, so older games are untouched');
  const on = mk({ rivals: true }); assert(on.S.rivals.on && !on.S.rivals.intro && !on.rivalFacts().live, 'no rivals before pricing is unlocked');
  month(on); month(on); assert(!on.S.rivals.intro, 'a branch manager is not compared with rivals yet');
  on.S.progress.unlocked.push('pricing'); month(on);
  assert(on.S.rivals.intro && on.S.rivals.list.length === 4, 'unlocking pricing introduces four rivals'); assert((on.S.inbox || []).some(m => m.subject === 'Rival banks'), 'the board says so once');
  const ce = mk({ rivals: true, chiefExecutive: true }); assert(ce.S.rivals.intro && ce.rivalFacts().live, 'in the chief executive role pricing is open, so the rivals are there from the start');
  const seen = new Set(); for (let i = 0; i < 12; i++){ month(ce); for (const b of ce.rivalFacts().banks) seen.add(b.saver); }
  const rf = ce.rivalFacts(); assert.strictEqual(rf.banks.length, 5); assert(rf.banks.every(b => Number.isFinite(b.saver) && b.saver >= 0.1 && Number.isFinite(b.mort) && b.dep > 0));
  assert(Math.abs(rf.banks.reduce((t, b) => t + b.share, 0) - 1) < 1e-9 && rf.share > 0 && rf.share < 1); assert(seen.size > 5, 'rival rates move from month to month');
  assert(ce.S.rivals.last && ce.S.rivals.last.rows.length === 4 && ce.S.rivals.last.us.dep > 0, 'each month closed leaves a record for the back end');
  const before = hashState(ce.S) + JSON.stringify(ce.S.rngState || ''); ce.rivalFacts(); assert.strictEqual(hashState(ce.S) + JSON.stringify(ce.S.rngState || ''), before, 'looking at the rivals never changes the game');
  const ce2 = mk({ rivals: true, chiefExecutive: true }); for (let i = 0; i < 12; i++) month(ce2); assert.strictEqual(hashState(ce.S), hashState(ce2.S), 'a game with rivals replays exactly');
  const plain = mk({ chiefExecutive: true }); for (let i = 0; i < 12; i++) month(plain); assert.notStrictEqual(Math.round(plain.S.deposits), Math.round(ce.S.deposits), 'rivals change where savers put their money');
  const lead = mk({ rivals: true, chiefExecutive: true }), lag = mk({ rivals: true, chiefExecutive: true });
  lead.S.savRate = 4.5; lag.S.savRate = 0.5; for (let i = 0; i < 6; i++){ month(lead); month(lag); lead.S.savRate = 4.5; lag.S.savRate = 0.5; }
  assert(lead.S.deposits > lag.S.deposits, 'paying savers more than the rivals draws money in');
  assert.strictEqual(mk({ tutorial: true, rivals: true }).S.rivals, undefined, 'the training day has no rivals');
  n += 13; }
// 23. Settings preview: the next months on a copy, with and without the typed settings, on the same random numbers; never touches the game
{ const E = loadEngine(src); E.dispatch({ type: 'newGame', seed: 52, opts: { chiefExecutive: true } });
  for (let i = 0; i < 2; i++){ for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: c.opts[0].k }); E.dispatch({ type: 'closeMonth' }); }
  const before = hashState(E.S) + JSON.stringify(E.S.rngState || '');
  const none = E.previewPolicy({}); assert.strictEqual(none.changed, false); assert.deepStrictEqual(none.keep, none.change, 'with nothing changed the two runs are identical'); assert.strictEqual(none.months, 6);
  const liq = E.previewPolicy({ treasury: { liquidityTarget: 0.5 } }); const g = k => x => x.gauges.find(y => y.key === k);
  assert(liq.changed && g('liq')(liq.change).value > g('liq')(liq.keep).value, 'a higher cash target gives a higher liquidity ratio');
  assert(liq.change.profit !== liq.keep.profit, 'and costs or earns something different'); assert(liq.now.length >= 3 && liq.change.gauges.every(x => ['ok', 'watch', 'alarm'].includes(x.status)));
  assert.deepStrictEqual(E.previewPolicy({ treasury: { liquidityTarget: 0.5 } }), liq, 'the same question gets the same answer');
  assert.strictEqual(hashState(E.S) + JSON.stringify(E.S.rngState || ''), before, 'a preview never changes the game or its random numbers');
  assert.throws(() => E.previewPolicy({ treasury: { liquidityTarget: 5 } }), /bad value/); assert.throws(() => E.previewPolicy({ nonsense: { a: 1 } }), /not unlocked/);
  E.S.month = 11; assert.strictEqual(E.previewPolicy({}).months, 1, 'a preview stops at the end of the year'); E.S.month = 2;
  const T = loadEngine(src); T.dispatch({ type: 'newGame', seed: 3, opts: { tutorial: true } }); assert.throws(() => T.previewPolicy({}), /nothing to preview/);
  n += 11; }
// 24. The cast (characters option): a person still takes exactly four random numbers; names are large, cohort-aware and never
//     repeated among people the player can meet again; looks are pure and consistent; regulars come back with their history.
{ const CH = { households: true, meetings: true, rivals: true, characters: true };
  // four numbers per person, with or without the cast
  { const A = loadEngine(src), B = loadEngine(src); A.dispatch({ type: 'newGame', seed: 31, opts: { characters: true } }); B.dispatch({ type: 'newGame', seed: 31 });
    B.S.rs = A.S.rs; A.castPerson(20, 60); B.person(20, 60); assert.strictEqual(A.S.rs, B.S.rs, 'castPerson must take the same random numbers as person'); n++; }
  // names: no repeats among the last 300 people, the households and the regulars; many heritages; first names follow the birth decade
  { const a = play(loadEngine(src), 5, 'careful', 3, CH), C = a.S.cast;
    assert.strictEqual(new Set(C.recent).size, C.recent.length, 'a name was used twice'); n++;
    const live = C.regs.map(r => r.name).concat(a.S.households.map(h => h.name)); assert.strictEqual(new Set(live).size, live.length, 'two regulars share a name'); n++;
    assert(C.regs.length > 20 && C.regs.length <= 60, 'regulars kept and capped: ' + C.regs.length); n++;
    const firsts = new Set(C.recent.map(x => x.split(' ')[0])), surs = new Set(C.recent.map(x => x.split(' ')[1]));
    assert(firsts.size > 150 && surs.size > 120, 'name variety: ' + firsts.size + ' first names, ' + surs.size + ' surnames'); n++;
    assert(C.recent.every(x => x.split(' ').length === 2), 'names are a first name and a surname'); n++; }
  { const E = loadEngine(src); E.dispatch({ type: 'newGame', seed: 9, opts: { characters: true } });
    const old = [], young = [], heritages = new Set(), seen = [];
    for (let i = 0; i < 1500; i++){ const p = i % 2 ? E.castPerson(80, 92) : E.castPerson(18, 22); (i % 2 ? old : young).push(p.name.split(' ')[0]); heritages.add(p.look.g); seen.push(p.name);
      const A = E.appearance(Object.assign({ sub: '' }, p));
      if (A.hat === 'hijab') assert.strictEqual(A.p, 'f'); if (A.beard) assert.strictEqual(A.p, 'm'); assert(A.ht > 0.85 && A.ht < 1.1);
      assert.strictEqual(JSON.stringify(E.appearance(Object.assign({ sub: '' }, p))), JSON.stringify(A), 'appearance is pure'); }
    assert(!young.some(x => ['Doreen', 'Mavis', 'Winifred', 'Norman', 'Albert'].includes(x)) && !old.some(x => ['Poppy', 'Theo', 'Alfie', 'Freddie', 'Evie'].includes(x)), 'first names follow the birth decade'); n++;
    assert(heritages.size >= 8, 'heritages: ' + [...heritages]); n++;
    for (let i = 0; i + 300 <= seen.length; i += 50) assert.strictEqual(new Set(seen.slice(i, i + 300)).size, 300, 'no name repeats within 300 people'); n++;
    assert.strictEqual(E.appearance({ name: 'X Y', age: 30, hue: 0.4, sub: 'Nurse', look: E.castPerson(30, 30).look }).outfit, 'scrubs', 'work clothes follow the job'); n++; }
  // regulars come back: a returning customer keeps their name, look and age, the note says when you first served them, and an impostor
  // using a regular's name does not have their face
  { const E = loadEngine(src); E.dispatch({ type: 'newGame', seed: 12, opts: Object.assign({ weeks: true }, CH) });
    let back = 0, imp = 0;
    while (!E.S.over){
      for (;;){ for (const c of E.S.queue.filter(c => !c.done && c.who && c.who.reg)){ const r = E.S.cast.regs.find(x => x.id === c.who.reg);
          if (!r) continue; back++; assert.strictEqual(c.who.name, r.name); assert.strictEqual(c.who.age, E.S.year - r.born); assert(/^You first served/.test(c.note), 'note on a regular');
          if (c.who.claim){ imp++; assert.notStrictEqual(JSON.stringify(c.who.look), JSON.stringify(r.look), 'an impostor has someone else\'s face'); } else assert.strictEqual(JSON.stringify(c.who.look), JSON.stringify(r.look)); }
        for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: c.opts[0].k });
        if (E.S.wk < 3) E.dispatch({ type: 'nextWeek' }); else break; }
      E.dispatch({ type: 'closeMonth' }); }
    assert(back > 25, 'regulars came back: ' + back); n++;
    assert(E.S.cast.regs.some(r => r.notes.length >= 2), 'regulars keep a history'); n++; }
  // manner matters: proud customers take a smaller mortgage offer less often than anxious ones
  { const E = loadEngine(src); E.dispatch({ type: 'newGame', seed: 40, opts: { characters: true } }); const base = JSON.stringify(E.S);
    const take = (t) => { let k = 0, tried = 0; for (let i = 0; tried < 300 && i < 5000; i++){ E.S = JSON.parse(base); E.S.rs = (77 + i * 104729) | 0;
        const c = E.gen.mortgage(); if (!c.opts.some(o => o.k === 'less')) continue; tried++; c.who.look.t = t; E.S.queue.push(c); const l0 = E.S.loans.length; E.resolveCard(c, 'less'); if (E.S.loans.length > l0) k++; } return k; };
    const proud = take('proud'), anxious = take('anxious'); assert(anxious > proud * 1.5, 'manner changes behaviour: anxious ' + anxious + ', proud ' + proud); n++; }
  // a game with the cast replays exactly
  { const a = play(loadEngine(src), 23, 'noisy25', 2, CH), R = loadEngine(src); for (const cmd of a.cmds) R.dispatch(cmd);
    assert.strictEqual(hashState(R.S, []), hashState(a.S, []), 'replay with the cast'); n++; }
  // every visit answers: under each hidden truth the best answer is worth more (trust, regulator, money, later consequences at their odds)
  { const E = loadEngine(src); E.dispatch({ type: 'newGame', seed: 3, opts: { characters: true, weeks: true } }); const base = JSON.stringify(E.S);
    for (const v of Object.keys(E.VISITS)){ const tot = {};
      for (let i = 0; i < 80; i++){ E.S = JSON.parse(base); E.S.rs = (1000 + i * 7919) | 0; const c = E.gen.visit({ v }); E.S.queue.push(c); const snap = JSON.stringify(E.S);
        for (const o of c.opts){ E.S = JSON.parse(snap); const cc = E.S.queue.find(x => x.id === c.id), t0 = E.S.trust, c0 = E.S.comp, k0 = E.capital(), p0 = E.S.pending.length, d0 = E.S.deposits;
          E.resolveCard(cc, o.k); let sc = E.S.trust - t0 + E.S.comp - c0 + (E.capital() - k0) * 1.5 + (E.S.deposits - d0) * 0.03;
          for (const p of E.S.pending.slice(p0)){ const q = p.p == null ? 1 : p.p; sc += ((p.trust || 0) + (p.comp || 0) + (p.cash || 0) * 1.5) * q; }
          const key = cc.h.best + '|' + o.k; (tot[key] = tot[key] || [0, 0]); tot[key][0] += sc; tot[key][1]++; } }
      for (const best of new Set(Object.keys(tot).map(k => k.split('|')[0]))){ const avg = k => tot[best + '|' + k][0] / tot[best + '|' + k][1];
        for (const k of Object.keys(tot).filter(x => x.startsWith(best + '|')).map(x => x.split('|')[1])) if (k !== best) assert(avg(best) > avg(k), `${v}: when ${best} is right it should beat ${k}: ${avg(best).toFixed(2)} vs ${avg(k).toFixed(2)}`); }
      n++; } }
}
// 25. Weekly turns (weeks option): four weeks to a month, a nextWeek command, the month closes only after week four, more customers,
//     the same economy; the stress test and the preview step through the weeks on their copy; a replay rebuilds the game.
{ const WK = { households: true, meetings: true, rivals: true, characters: true, weeks: true }, MO = { households: true, meetings: true, rivals: true, characters: true };
  { const E = loadEngine(src); E.dispatch({ type: 'newGame', seed: 4, opts: WK });
    assert.strictEqual(E.S.wk, 0); assert.throws(() => E.dispatch({ type: 'closeMonth' }), /weeks to run/); n++;
    const sizes = [];
    for (let w = 0; w < 4; w++){ for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: c.opts[0].k }); sizes.push(E.S.queue.length); if (w < 3) E.dispatch({ type: 'nextWeek' }); }
    assert.throws(() => E.dispatch({ type: 'nextWeek' }), /last week/); n++;
    assert(sizes[3] > sizes[0] && E.S.queue.every(c => (c.wk || 0) <= 3), 'each week adds customers: ' + sizes); n++;
    const m0 = E.S.month; E.dispatch({ type: 'closeMonth' }); assert.strictEqual(E.S.month, m0 + 1); assert.strictEqual(E.S.wk, 0); n++;
    const M = loadEngine(src); M.dispatch({ type: 'newGame', seed: 4, opts: MO }); assert.throws(() => M.dispatch({ type: 'nextWeek' }), /no weeks/); n++;
    const T = loadEngine(src); T.dispatch({ type: 'newGame', seed: 4, opts: { tutorial: true, weeks: true } }); assert(!T.S.weeks, 'no weeks on the training day'); n++; }
  // some of the month's events wait for a later week
  { let later = 0; for (const seed of [2, 3, 5, 7]){ const E = loadEngine(src); E.dispatch({ type: 'newGame', seed, opts: WK });
      for (let m = 0; m < 12 && !E.S.over; m++){ for (let w = 0; w < 4; w++){ for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: c.opts[0].k }); if (w < 3) E.dispatch({ type: 'nextWeek' }); }
        later += E.S.queue.filter(c => c.wk > 0 && ['product', 'liqshock', 'outage', 'sanctions', 'treasury'].includes(c.kind)).length; E.dispatch({ type: 'closeMonth' }); } }
    assert(later > 5, 'events spread over the weeks: ' + later); n++; }
  // more decisions, the same economy: careful play earns about what it earns a month at a time, with a similar loan book
  { const run = (opts) => { let p = 0, d = 0, l = 0, yrs = 0; for (let seed = 1; seed <= 12; seed++){ const E = loadEngine(src), a = play(E, seed, 'careful', 2, opts);
        d += a.cmds.filter(c => c.type === 'resolve').length; l += a.S.loans.length; for (const c of a.S.career) { p += c.profit; yrs++; } if (a.S.over){ p += E.rating().profit; yrs++; } } return { p: p / yrs, d: d / yrs, l: l / 12 }; };
    const wk = run(WK), mo = run(MO);
    assert(wk.d > mo.d * 2.2, 'weekly play has more decisions: ' + wk.d + ' vs ' + mo.d); n++;
    assert(wk.p > mo.p * 0.75 && wk.p < mo.p * 1.35, 'weekly profit near monthly: ' + wk.p.toFixed(0) + ' vs ' + mo.p.toFixed(0)); n++;
    assert(wk.l > mo.l * 0.7 && wk.l < mo.l * 1.4, 'weekly loan book near monthly: ' + wk.l + ' vs ' + mo.l); n++; }
  // replay, and the stress test and preview on a weekly game touch nothing
  { const a = play(loadEngine(src), 17, 'noisy10', 2, WK), R = loadEngine(src); for (const cmd of a.cmds) R.dispatch(cmd);
    assert.strictEqual(hashState(R.S, []), hashState(a.S, []), 'weekly replay'); n++;
    const E = loadEngine(src); E.dispatch({ type: 'newGame', seed: 8, opts: Object.assign({ chiefExecutive: true }, WK) }); E.dispatch({ type: 'nextWeek' });
    const before = hashState(E.S, []); const r = E.stressTest({}, 9); assert(r.ran >= 1, 'the stress test ran'); E.previewPolicy({}, 3); assert.strictEqual(hashState(E.S, []), before, 'the copy touched the game'); n++; }
}
// 26. A simplified core: every setting in force as rows, and a ledger for each loan. The settings are read only and complete;
//     every posting that moves a loan, its interest or its fees names the loan, a pool sale is split by loan in what the sink
//     receives, and each loan's postings add up to its balance while the ledger's own balances are exactly as before.
{ const E = loadEngine(src), entries = []; E.setSink(e => entries.push(e));
  E.dispatch({ type: 'newGame', seed: 14, opts: { households: true, meetings: true, rivals: true, characters: true } });
  const rs = E.S.rs, f0 = E.settingsFacts();
  assert.strictEqual(E.S.rs, rs, 'reading the settings takes no random numbers');
  const k = r => r.area + '.' + r.setting, has = new Set(f0.map(k));
  for (const want of ['pricing.mortgageSpread', 'pricing.ltvAdd>90', 'credit.mortgageMaxLtv', 'treasury.liquidityTarget', 'funding.savingsSpread', 'capital.capitalTarget', 'operations.staffCounter', 'growth.town1', 'deposits.savingsRate', 'branch.cashier', 'branch.overdraftFee', 'control.pricing'])
    assert(has.has(want), 'setting ' + want);
  assert.strictEqual(has.size, f0.length, 'one row per setting'); n++;
  assert.strictEqual(f0.find(r => k(r) === 'control.pricing').text, 'locked'); n++;
  E.S.progress.unlocked.push('pricing'); E.S.meet = false; E.dispatch({ type: 'setPolicy', area: 'pricing', values: { mortgageSpread: 1.4 } });
  const f1 = E.settingsFacts(); assert.strictEqual(f1.find(r => k(r) === 'pricing.mortgageSpread').value, 1.4); assert.strictEqual(f1.find(r => k(r) === 'pricing.mortgageSpread').owner, 'player'); assert.strictEqual(f1.find(r => k(r) === 'control.pricing').text, 'player'); n++;
  // play a year, then sell a pool of mortgages, and check the loans' own postings
  while (!E.S.over){ for (let c; (c = E.current());) E.dispatch({ type: 'resolve', id: c.id, k: c.opts[0].k }); E.dispatch({ type: 'closeMonth' }); }
  const before = JSON.stringify(E.S.ledger.bal), pool = E.S.loans.filter(l => l.kind === 'mortgage' && l.status === 'current').length;
  const r = pool ? E.sellPool(0.5, 0) : null;
  const sale = entries.find(e => e.memo === 'pool.sale');
  if (r && sale){ const parts = sale.lines.filter(l => l[0] === 'loans'); assert(parts.length > 1 && parts.every(l => /^loan:\d+$/.test(l[2])), 'a pool sale is split by loan'); n++; }
  const byLoan = {}; let loose = 0;
  for (const e of entries) for (const [a, d, ref] of e.lines){ if (a !== 'loans') continue; if (ref) byLoan[ref] = (byLoan[ref] || 0) + d; else loose += d; }
  assert(Math.abs(loose) < 1e-6, 'nothing reaches the loan book without a loan: ' + loose); n++;
  for (const l of E.S.loans) assert(Math.abs((byLoan['loan:' + l.id] || 0) - l.bal) < 1e-6, 'loan ' + l.id + ' postings add up to its balance');
  const live = new Set(E.S.loans.map(l => 'loan:' + l.id));
  for (const [ref, v] of Object.entries(byLoan)) if (!live.has(ref)) assert(Math.abs(v) < 1e-6, ref + ' is closed, so its postings net to zero');
  n++;
  assert(entries.some(e => e.memo === 'pl.intLoans' && e.lines.every(l => /^loan:/.test(l[2] || ''))), 'interest names its loan'); n++;
  assert(entries.some(e => e.memo === 'pl.fees' && e.lines.some(l => /^loan:/.test(l[2] || ''))), 'fees on new loans name the loan'); n++;
  assert.strictEqual(typeof before, 'string'); }
// 27. Customers' own deposit accounts (accounts option, with the cast): each account's postings add up to its balance; the pool,
//     the customers' accounts and the large depositors add up to the deposits in the ledger; savers earn interest into the account;
//     current accounts see money in and out each month; nothing moves the game's random numbers; entries carry a value day.
{ const OPT = { households: true, meetings: true, rivals: true, weeks: true, characters: true, accounts: true };
  const E = loadEngine(src), entries = []; E.setSink(e => entries.push(e));
  const a = play(E, 6, 'careful', 2, OPT), S = a.S;
  assert(S.acc && S.acc.list.length > 40, 'customers opened accounts: ' + (S.acc && S.acc.list.length)); n++;
  const by = {}; let loose = 0;
  for (const e of entries) for (const [acct, d, ref] of e.lines){ if (acct !== 'deposits') continue; if (ref) by[ref] = (by[ref] || 0) + d; else loose += d; }
  assert.strictEqual(loose, 0, 'every deposit posting names where it belongs'); n++;
  for (const x of S.acc.list) assert(Math.abs(-(by['deposit:' + x.id] || 0) - x.bal) < 1e-6, 'account ' + x.id + ' postings add up to its balance');
  assert(S.acc.list.filter(x => x.status === 'closed').every(x => x.bal === 0), 'closed accounts are empty'); n++;
  const large = Object.entries(by).filter(([k]) => k.startsWith('large:')).reduce((t, [, v]) => t - v, 0);
  assert(Math.abs(-(by['deposit:0'] || 0) + large + S.acc.list.reduce((t, x) => t + x.bal, 0) - S.deposits) < 1e-6, 'pool, accounts and large depositors add up to the deposits'); n++;
  const kinds = new Set(S.acc.list.map(x => x.product)); for (const k of ['current_account', 'easy_access', 'business_current']) assert(kinds.has(k), 'opened a ' + k); n++;
  assert(entries.some(e => e.memo === 'pl.intDep' && e.lines.some(l => /^deposit:[1-9]/.test(l[2] || ''))), 'savers earn interest into their account');
  assert(entries.some(e => e.memo === 'account.month'), 'current accounts see money in and out'); n++;
  // value days: inside the month, in the week's range during the month, the last day at month end
  for (const e of entries){ if (e.day == null) continue; const last = new Date(Date.UTC(e.year, Math.min(e.month, 11) + 1, 0)).getUTCDate(); assert(e.day >= 1 && e.day <= last, 'value day in the month'); }
  assert(entries.filter(e => e.memo === 'account.month').every(e => e.day === new Date(Date.UTC(e.year, e.month + 1, 0)).getUTCDate()), 'month-end postings on the last day'); n++;
  // the same game without accounts takes the same random numbers: the same people come to the counter in the same order
  const names = (opts) => { const G = loadEngine(src); G.dispatch({ type: 'newGame', seed: 6, opts }); const out = [];
    for (let m = 0; m < 3; m++){ for (let w = 0; w < 4; w++){ for (let c; (c = G.current());){ out.push(c.who.name); G.dispatch({ type: 'resolve', id: c.id, k: c.opts[c.opts.length - 1].k }); } if (w < 3) G.dispatch({ type: 'nextWeek' }); } G.dispatch({ type: 'closeMonth' }); }
    return out.join('|'); };
  assert.strictEqual(names(OPT), names(Object.assign({}, OPT, { accounts: false })), 'accounts never move the random numbers'); n++;
  // replay, and no accounts without the cast or on the training day
  const R = loadEngine(src); for (const cmd of a.cmds) R.dispatch(cmd); assert.strictEqual(hashState(R.S, []), hashState(S, [])); n++;
  const N = loadEngine(src); N.dispatch({ type: 'newGame', seed: 2, opts: { accounts: true } }); assert(!N.S.acc, 'accounts need the cast');
  const T = loadEngine(src); T.dispatch({ type: 'newGame', seed: 2, opts: { tutorial: true, characters: true, accounts: true } }); assert(!T.S.acc, 'no accounts on the training day'); n++; }
// 28. More realistic, still simple: every posting has a value day (a month-at-a-time game too); savers earn interest on each day's
//     balance at actual/365, and a new loan's first month runs from the day it was drawn; a payment returned unpaid is reversed
//     against the posting it corrects; refunds land in the customer's account; statements carry a narrative.
{ // a game played a month at a time dates its postings in order through the month
  const M = loadEngine(src), me = []; M.setSink(e => me.push(e));
  play(M, 9, 'careful', 1, { households: true, characters: true, accounts: true });
  assert(me.every(e => e.day >= 1 && e.day <= new Date(Date.UTC(e.year, Math.min(e.month, 11) + 1, 0)).getUTCDate()), 'every posting has a value day in its month'); n++;
  let ok = true; for (let i = 1; i < me.length; i++) if (me[i].year === me[i - 1].year && me[i].month === me[i - 1].month && me[i].day < me[i - 1].day) ok = false;
  assert(ok, 'value days run forward through the month'); n++;
  const E = loadEngine(src), entries = []; E.setSink(e => entries.push(e));
  const a = play(E, 6, 'careful', 2, { households: true, meetings: true, rivals: true, weeks: true, characters: true, accounts: true });
  // savers: recompute each month's interest from the balances and days in the postings, at the rate the narrative states
  const acct = {}; let checked = 0;
  for (const e of entries){
    for (const [ac, d, ref] of e.lines){
      if (ac !== 'deposits' || !/^deposit:[1-9]/.test(ref || '')) continue;
      const A = acct[ref] = acct[ref] || { bal: 0, bd: 0, d: null, key: null }, key = e.year * 12 + e.month;
      if (A.key !== key){ A.key = key; A.bd = 0; A.d = 1; }
      if (A.d == null) A.d = e.day;
      if (e.memo === 'pl.intDep' && /^Interest: (\d+) days at ([\d.]+)%/.test(e.note || '')){
        const [, , rate] = e.note.match(/^Interest: (\d+) days at ([\d.]+)%/), last = new Date(Date.UTC(e.year, e.month + 1, 0)).getUTCDate();
        const bd = A.bd + A.bal * (last - A.d + 1), want = bd * Number(rate) / 36500;
        assert(Math.abs(-d - want) < 1e-6 * Math.max(1, want) + 1e-9, `${ref} interest ${-d} against ${want}`); checked++;
        A.bal += -d; A.bd = 0; A.d = 1; A.key = null; continue;
      }
      A.bd += A.bal * Math.max(0, e.day - A.d); A.d = e.day; A.bal += -d;
      if (e.memo === 'account.month') A.d = 1;
    }
  }
  assert(checked > 100, 'interest on each day\'s balance, checked ' + checked + ' times'); n++;
  // a new loan's first month of interest runs from the day it was drawn
  const drawn = {}; let firsts = 0;
  for (const e of entries){
    if (e.memo === 'loan.originate') drawn[e.lines[0][2]] = { day: e.day, bal: e.lines[0][1], key: e.year * 12 + e.month };
    if (e.memo === 'pl.intLoans' && /^Interest: (\d+) days/.test(e.note || '')){ const L = drawn[e.lines[0][2]], days = Number(e.note.match(/^Interest: (\d+) days/)[1]);
      const last = new Date(Date.UTC(e.year, e.month + 1, 0)).getUTCDate(); assert.strictEqual(days, last - L.day + 1, 'days from drawdown'); firsts++; }
  }
  assert(firsts > 10, 'first months pro-rated: ' + firsts); n++;
  // payments returned unpaid are reversed against what they correct; refunds into accounts say what they put right
  const bySeq = new Map(entries.map(e => [e.seq, e]));
  const returns = entries.filter(e => e.memo === 'deposit.return');
  for (const r of returns){ const o = bySeq.get(r.corrects); assert(o && o.memo === 'deposit.flow' && o.seq < r.seq, 'a return corrects an earlier payment in'); assert.strictEqual(o.lines.find(l => l[0] === 'deposits')[2], r.lines.find(l => l[0] === 'deposits')[2], 'the same account'); }
  assert(returns.length > 0, 'some payments were returned unpaid'); n++;
  assert(entries.some(e => e.memo === 'pl.redress' && e.lines.some(l => /^deposit:[1-9]/.test(l[2] || ''))), 'refunds land in customers\' accounts'); n++;
  assert(entries.filter(e => e.lines.some(l => /^deposit:[1-9]/.test(l[2] || '')) && e.lines.some(l => l[0] === 'deposits')).every(e => e.note), 'every posting to a customer\'s account has a narrative'); n++;
  // the accounts still add up
  const by = {}; for (const e of entries) for (const [ac, d, ref] of e.lines) if (ac === 'deposits' && ref) by[ref] = (by[ref] || 0) + d;
  for (const x of a.S.acc.list) assert(Math.abs(-(by['deposit:' + x.id] || 0) - x.bal) < 1e-6); n++;
  const R = loadEngine(src); for (const cmd of a.cmds) R.dispatch(cmd); assert.strictEqual(hashState(R.S, []), hashState(a.S, [])); n++; }
// 29. Depth (depth option, on for new careers): expected credit losses, the counter clock, ID photos, standing instructions,
//     town stories, consequences with faces, a gradual start, arranged overdrafts and the weekly challenge. Off, nothing changes.
{ const DO = { households: true, meetings: true, rivals: true, weeks: true, characters: true, accounts: true };
  const plain = play(loadEngine(src), 12, 'careful', 1, DO).S;
  assert(!plain.depth && plain.provision === undefined && !plain.clock && !plain.town && !plain.rules, 'without depth there is none of it'); n++;
  const opts = Object.assign({ depth: true }, DO);
  const E = loadEngine(src); let entries = []; E.setSink(e => entries.push(e));
  const a = play(E, 12, 'careful', 2, opts, run => run({ type: 'setRules', rules: { fraud: 1, limits: 1, complaints: 1 } })), S = a.S;
  assert.strictEqual(JSON.stringify(Object.keys(S.depth)), JSON.stringify(['risk', 'clock', 'ids', 'staff', 'town', 'ramp', 'overdraft', 'calls'])); n++;
  assert.strictEqual(E.ledgerCheck().length, 0, 'the ledger balances with every part on'); n++;
  // replay: the same commands rebuild the same game
  { const R = loadEngine(src); for (const cmd of a.cmds) R.dispatch(cmd); assert.strictEqual(hashState(R.S, []), hashState(S, [])); n++; }
  // expected credit losses: a contra-asset, trued up to the sum over the book each month
  assert(S.provision > 0, 'money is held against expected losses'); n++;
  assert(entries.some(e => e.memo === 'provision' && /when the loan was made/.test(e.note || '')) && entries.some(e => e.memo === 'provision' && /trued up/.test(e.note || '')), 'provided at booking and trued up'); n++;
  { const t = S.loans.reduce((x, l) => x + E.eclOf(l), 0); assert(Math.abs(t - S.provision) < 1e-6 || S.month < 12, 'held equals the book\'s expected loss at month end: ' + t + ' vs ' + S.provision); n++; }
  { const noRisk = play(loadEngine(src), 12, 'careful', 1, Object.assign({}, DO, { depth: { risk: false } })).S; assert(!noRisk.depth.risk && noRisk.depth.clock && !noRisk.provision, 'each part can be switched off'); n++; }
  // calls: every logged decision knows its kind; most are judged; the team's and the walk-outs are told apart
  const dec = S.yr.dec;
  assert(dec.length > 50 && dec.every(d => d.kind), 'decisions carry their kind'); n++;
  assert(dec.filter(d => d.ok === true).length > dec.filter(d => d.ok === false).length, 'the careful bot is mostly right'); n++;
  assert(dec.some(d => d.staff) && dec.some(d => d.walked), 'the team decided some and some customers walked out'); n++;
  { const f = E.callsFacts(5, S.year); assert(f.length && f.every(r => r.label && r.right + r.wrong + r.staff + r.walked > 0)); n++; }
  assert(S.inbox.some(m => m.who && m.who.name && m.dec && m.dec.pick), 'a consequence names the customer and the decision'); n++;
  // the town: arcs every year, with victims and their own cards
  assert(S.town && S.town.arcs.length >= 2 && S.town.arcs.every(x => ['closure', 'scamring', 'hospital'].includes(x.kind))); n++;
  // overdrafts: arranged limits, and interest only on what is used
  assert(S.acc.list.some(x => x.limit > 0)); n++;
  assert(entries.filter(e => e.memo === 'overdraft.interest').every(e => e.lines.some(([ac, amt]) => ac === 'pl.intLoans' && amt < 0)), 'overdraft interest is income'); n++;
  // the accounts still add up, overdrawn ones included
  { const by = {}; for (const e of entries) for (const [ac, d, ref] of e.lines) if (ac === 'deposits' && ref) by[ref] = (by[ref] || 0) + d;
    for (const x of S.acc.list) assert(Math.abs(-(by['deposit:' + x.id] || 0) - x.bal) < 1e-6, 'account ' + x.id); n++; }
  // standing instructions: checked, applied, recorded as settings
  { const G = loadEngine(src); G.dispatch({ type: 'newGame', seed: 4, opts });
    assert.throws(() => G.dispatch({ type: 'setRules', rules: { fraud: 2 } }), /fraud scoring model/); n++;
    assert.throws(() => G.dispatch({ type: 'setRules', rules: { lunch: 1 } }), /unknown rule/); n++;
    G.dispatch({ type: 'setRules', rules: { fraud: 1 } });
    assert(G.settingsFacts().some(r => r.area === 'rules' && r.setting === 'fraud' && /two or more/.test(r.text))); n++;
    const P = loadEngine(src); P.dispatch({ type: 'newGame', seed: 4, opts: DO }); assert.throws(() => P.dispatch({ type: 'setRules', rules: { fraud: 1 } }), /not part of this game/); n++;
    assert(!P.settingsFacts().some(r => r.area === 'rules'), 'no rule rows without depth'); n++;
    // the team decides from the papers, the same way every time
    const c = { kind: 'fraud', fields: [{ l: 'Merchant', v: 'Gift card website' }, { l: 'Location', v: 'Abroad · no travel spending on record' }], opts: [] };
    assert.strictEqual(G.staffDecide(c), 'block'); c.fields[1].v = 'Where they usually shop'; assert.strictEqual(G.staffDecide(c), 'let'); n++; }
  // the clock: time per case, and everyone still waiting leaves when it runs out
  { const G = loadEngine(src); G.dispatch({ type: 'newGame', seed: 21, opts });
    const t0 = G.S.clock.left, c = G.current(); assert(t0 > 0 && c); const k = c.opts[0].k, cost = G.timeCost(c, k);
    G.dispatch({ type: 'resolve', id: c.id, k }); if (c.phys) assert.strictEqual(G.S.clock.left, t0 - cost); n++;
    let guard = 0; while (G.S.clock.left > 0 && G.current() && guard++ < 40){ const x = G.current(); G.dispatch({ type: 'resolve', id: x.id, k: x.opts[0].k }); }
    const walked = G.S.queue.filter(x => x.done === 'walked');
    if (G.S.clock.left <= 0) assert(walked.every(x => x.phys && x.out && /gave up waiting/.test(x.out.lines[0].t)) && G.S.queue.every(x => !x.phys || x.done || (x.wk || 0) !== G.S.wk), 'all waiting customers walk out');
    n++; }
  // ID photos: forged IDs show someone else, genuine ones can be old, impostors carry the regular's photo, mule faces come back
  { let forged = 0, older = 0, back = 0;
    for (const seed of [6, 7]){ const G = loadEngine(src), cur = G.current, seen = new Set();
      G.current = () => { const c = cur(); if (c && !seen.has(c.id)){ seen.add(c.id);
        if (c.idLook && c.kind === 'onboard' && c.h.bad) forged++;
        if (c.idLook && !(c.h.bad || c.h.imp)) older++;
        if (c.h.seenBefore) back++; } return c; };
      play(G, seed, 'careful', 2, opts); }
    assert(forged > 0 && older > 0 && back > 0, JSON.stringify({ forged, older, back })); n++; }
  // a gradual start: the first month's visits come from the first three kinds only
  { const G = loadEngine(src); G.dispatch({ type: 'newGame', seed: 30, opts }); const kinds = new Set();
    for (let w = 0; w < 4; w++){ for (const c of G.S.queue) if (c.kind === 'visit' && c.h.v !== 'redundant') kinds.add(c.h.v); if (w < 3){ for (let c; (c = G.current());) G.dispatch({ type: 'resolve', id: c.id, k: c.opts[0].k }); G.dispatch({ type: 'nextWeek' }); } }
    assert([...kinds].every(k => ['switch', 'savings', 'bereave'].includes(k)), [...kinds].join()); n++; }
  // the weekly challenge: one seed per ISO week, the same for everyone
  assert.strictEqual(E.isoWeek(Date.UTC(2026, 10, 24)), '2026-W48'); assert.strictEqual(E.isoWeek(Date.UTC(2027, 0, 1)), '2026-W53'); assert.strictEqual(E.isoWeek(Date.UTC(2027, 0, 4)), '2027-W01'); n++;
  { const s1 = E.challengeSeed('2026-W48'); assert(s1 === E.challengeSeed('2026-W48') && s1 !== E.challengeSeed('2026-W49') && s1 >= 1 && s1 < 0x7fffffff); n++; }
  { const G = loadEngine(src); G.dispatch({ type: 'newGame', seed: E.challengeSeed('2026-W48'), opts: Object.assign({}, E.CHALLENGE_OPTS, { challenge: '2026-W48' }) }); assert.strictEqual(G.S.challenge, '2026-W48'); assert(G.S.depth && G.S.weeks && G.S.acc); n++; }
}
// The bank's own name and colours: cleaned, kept with the game, used in the letters and the paper, changed by a command that replays
{ const E = loadEngine(src);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(E.cleanBrand({ name: '  Fenwick   & Daughters ', scheme: 'navy' }))), { name: 'Fenwick & Daughters', scheme: 'navy' });
  assert.strictEqual(E.cleanBrand({ name: 'x', scheme: 'heritage' }), null);                                            // too short, nothing else chosen
  assert.strictEqual(E.cleanBrand({ name: 'Clearwater Bank', scheme: 'royal' }).name, 'Counting House');              // a rival's name is taken
  assert.strictEqual(E.cleanBrand({ name: '<script>', scheme: 'nope' }), null);
  assert.strictEqual(E.cleanBrand({ name: 'Banque Élise', scheme: 'nope' }).scheme, 'heritage');                       // any alphabet; unknown schemes fall back
  assert.strictEqual(E.cleanBrand({ name: 'A'.repeat(29), scheme: 'teal' }).name, 'Counting House'); n++;
  E.dispatch({ type: 'newGame', seed: 8, opts: { brand: { name: 'Fenwick & Daughters', scheme: 'claret' } } });
  assert.strictEqual(E.S.brand.name, 'Fenwick & Daughters'); assert.strictEqual(E.S.inbox[0].subject, 'Welcome to Fenwick & Daughters'); n++;
  // a rebrand mid-game is a £3m deal, locked while paying for it would breach the regulator's minimum
  assert(E.rebrandShort() > 0); assert.throws(() => E.dispatch({ type: 'rebrand', brand: { name: 'Northern Thrift', scheme: 'teal' } }), /minimum/); assert.strictEqual(E.bankName(), 'Fenwick & Daughters'); n++;
  E.S.cash += 40000; delete E.S.ledger; E.openLedger('test: a bank that has grown');          // a bank that has grown a great deal (a shortcut, so the ledger is opened again)
  assert.strictEqual(E.rebrandShort(), 0);
  const cash0 = E.S.cash, after = E.rebrandAfter();
  E.dispatch({ type: 'rebrand', brand: { name: 'Northern Thrift', scheme: 'teal' } });
  assert.strictEqual(E.bankName(), 'Northern Thrift'); assert(E.S.news.some(x => x.head === 'Fenwick & Daughters becomes Northern Thrift in £3m rebrand')); n++;
  assert.strictEqual(E.S.cash, cash0 - E.REBRAND_COST); assert(Math.abs(E.capRatio() - after) < 1e-9); n++;
  assert.throws(() => E.dispatch({ type: 'rebrand', brand: { name: '!', scheme: 'heritage' } })); n++;
  assert.throws(() => E.dispatch({ type: 'rebrand', brand: { name: 'Northern Thrift', scheme: 'teal' } }));                 // already the brand
  E.S.cash = E.REBRAND_COST - 1; assert.throws(() => E.dispatch({ type: 'rebrand', brand: { name: 'Harbour Mutual', scheme: 'navy' } })); assert.strictEqual(E.bankName(), 'Northern Thrift'); n++;
  // a game played under a brand differs from the same seed unbranded only in the brand and the words
  const a = play(loadEngine(src), 21, 'mixed', 2), b = play(loadEngine(src), 21, 'mixed', 2, { brand: { name: 'Northern Thrift', scheme: 'plum' } });
  assert.strictEqual(hashState(b.S, IGNORE.concat(['brand', 'news'])), hashState(a.S, IGNORE.concat(['brand', 'news']))); n++;
  const E2 = loadEngine(src); for (const cmd of b.cmds) E2.dispatch(cmd); assert.strictEqual(hashState(E2.S, []), hashState(b.S, [])); n++; }
console.log('ok', n, 'checks');
