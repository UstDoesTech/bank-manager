'use strict';
// Rebuilds a game from its seed, engine version and ordered commands, then compares the result with what was stored:
// the latest state, every journal entry (in pence) and the decision records. Usage: node server/replay.js <game id>
const { toPence, validate } = require('./games');

const canon = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x)
  ? Object.keys(x).sort().reduce((o, key) => { o[key] = x[key]; return o; }, {}) : x));

async function verifyGame(pool, host, gameId) {
  const problems = [];
  const g = (await pool.query('SELECT * FROM bank.game WHERE id = $1', [gameId])).rows[0];
  if (!g) return { ok: false, problems: ['no such game'] };
  if (g.engine_version !== host.version) return { ok: false, problems: [`game was recorded with engine ${g.engine_version}, this is ${host.version}`] };
  const cmds = (await pool.query('SELECT seq, payload FROM bank.command WHERE game_id = $1 ORDER BY seq', [gameId])).rows;
  cmds.forEach((c, i) => { if (c.seq !== i + 1) problems.push(`command sequence gap at ${i + 1}`); });

  let state = null, entries = [], decisions = 0, auto = 0;
  for (const c of cmds) {
    if (c.payload.type === 'resolve') decisions++;
    try {
      // each command must be one the live server would have accepted at that point
      if (c.payload.type !== 'newGame') validate(state, c.payload);
      const done = new Set(((state && state.queue) || []).filter((x) => x.done).map((x) => x.id));
      const out = host.apply(state, c.payload);
      state = out.state;
      auto += (state.queue || []).filter((x) => x.done && (x.staff || x.done === 'walked') && !done.has(x.id)).length;
      entries = entries.concat(out.entries);
    } catch (e) {
      problems.push(`command ${c.seq} (${c.payload.type}) cannot be replayed: ${e.message}`);
      return { ok: false, problems, commands: cmds.length, entries: entries.length };
    }
  }

  const stored = (await pool.query('SELECT state, seq FROM bank.game_state WHERE game_id = $1', [gameId])).rows[0];
  if (!stored) problems.push('no stored state');
  else {
    if (stored.seq !== cmds.length) problems.push(`stored state is at command ${stored.seq}, there are ${cmds.length} commands`);
    if (canon(stored.state) !== canon(state)) problems.push('replayed state differs from the stored state');
  }

  // the loan book tables must agree with the replayed loans: same open agreements, balances and statuses
  if (state) {
    const open = new Map((await pool.query("SELECT agreement_id, balance_pence, status FROM bank.agreement WHERE game_id = $1 AND status <> 'closed'", [gameId])).rows.map((r) => [r.agreement_id, r]));
    if (open.size !== state.loans.length) problems.push(`${open.size} open agreements, replay has ${state.loans.length} loans`);
    for (const l of state.loans) {
      const a = open.get(l.id);
      if (!a) problems.push(`loan ${l.id} has no open agreement`);
      else if (Number(a.balance_pence) !== Math.round(l.bal * 1e5) || a.status !== l.status) problems.push(`agreement ${l.id} differs from the replayed loan`);
    }
  }

  if (state) {
    const hs = (await pool.query("SELECT count(*)::int AS n, count(*) FILTER (WHERE status = 'active')::int AS live FROM bank.hedge WHERE game_id = $1", [gameId])).rows[0];
    if (hs.n !== (state.swapId || 0)) problems.push(`${hs.n} stored swaps, replay entered ${state.swapId || 0}`);
    if (hs.live !== (state.swaps || []).length) problems.push(`${hs.live} active swaps stored, replay has ${(state.swaps || []).length}`);
  }

  if (state) {
    const live = (await pool.query("SELECT count(*)::int AS n FROM bank.funding_instrument WHERE game_id = $1 AND status = 'active'", [gameId])).rows[0].n;
    const want = (state.wsTranches || []).length + (state.bondTranches || []).length + ((state.cb || 0) > 0.005 ? 1 : 0);
    if (live !== want) problems.push(`${live} active funding instruments stored, replay has ${want}`);
    if (state.px && state.px.hist.length && state.px.hist.length < 36) {
      const sp = (await pool.query('SELECT count(*)::int AS n FROM bank.share_price WHERE game_id = $1', [gameId])).rows[0].n;
      if (sp !== state.px.hist.length) problems.push(`${sp} stored share prices, replay has ${state.px.hist.length}`);
    }
  }

  if (state && state.policyLog && state.policyLog.length) {
    const last = (await pool.query('SELECT coalesce(max(log_id), 0)::int AS n FROM bank.policy_setting WHERE game_id = $1', [gameId])).rows[0].n;
    if (last !== state.plid) problems.push(`latest stored policy change is ${last}, replay's is ${state.plid}`);
  }

  if (state && state.growth) {
    const acq = (await pool.query('SELECT count(*)::int AS n FROM bank.acquisition WHERE game_id = $1', [gameId])).rows[0].n;
    if (acq !== state.growth.acq.length) problems.push(`${acq} stored acquisitions, replay made ${state.growth.acq.length}`);
    const pr = (await pool.query('SELECT count(*)::int AS n FROM bank.product WHERE game_id = $1', [gameId])).rows[0].n;
    if (pr !== Object.keys(state.growth.products).length) problems.push(`${pr} stored products, replay launched ${Object.keys(state.growth.products).length}`);
  }

  if (state && state.ops) {
    const inc = (await pool.query('SELECT coalesce(max(incident_id), 0)::int AS n FROM bank.incident WHERE game_id = $1', [gameId])).rows[0].n;
    if (inc !== state.ops.iid) problems.push(`latest stored incident is ${inc}, replay's is ${state.ops.iid}`);
    const tm = (await pool.query('SELECT count(*)::int AS n FROM bank.team_month WHERE game_id = $1', [gameId])).rows[0].n;
    if (state.ops.last.length && tm === 0) problems.push('no stored team months');
  }

  if (state && state.rivals) {
    const n = (await pool.query('SELECT count(*)::int AS n FROM bank.competitor_month WHERE game_id = $1', [gameId])).rows[0].n;
    const want = state.rivals.intro ? (state.year * 12 + state.month) - (state.rivals.intro.y * 12 + state.rivals.intro.m) : 0;
    if (n !== want) problems.push(`${n} stored months against the rivals, replay has ${want}`);
    const rv = (await pool.query('SELECT count(*)::int AS n FROM bank.rival WHERE game_id = $1', [gameId])).rows[0].n;
    if (rv !== (state.rivals.intro ? state.rivals.list.length : 0)) problems.push(`${rv} stored rivals, replay has ${state.rivals.intro ? state.rivals.list.length : 0}`);
  }

  if (state && state.amb) {
    const rows = (await pool.query('SELECT year, ambition, met, met_year FROM bank.ambition_result WHERE game_id = $1 ORDER BY year', [gameId])).rows;
    const years = new Set(rows.map((r) => r.year));
    if (years.size !== state.amb.yrs.length) problems.push(`${years.size} years of stored ambitions, replay has ${state.amb.yrs.length}`);
    for (const [k, y] of Object.entries(state.amb.done)) {
      const r = rows.filter((x) => x.ambition === k).pop();
      if (!r || !r.met || r.met_year !== y) problems.push(`ambition ${k} was met in ${y} in the replay but is not stored that way`);
    }
  }

  // the settings in force, the game's options and the loan book against the general ledger
  if (state) {
    const facts = host.apply(JSON.parse(JSON.stringify(state)), { type: 'read', key: 'm0' }).facts.settings;
    const open = (await pool.query('SELECT area, setting, value, value_text, owner FROM bank.setting_version WHERE game_id = $1 AND to_seq IS NULL', [gameId])).rows;
    const stored = new Map(open.map((r) => [r.area + '|' + r.setting, r]));
    if (open.length && open.length !== facts.length) problems.push(`${open.length} settings stored in force, replay has ${facts.length}`);
    if (open.length) for (const f of facts) {
      const r = stored.get(f.area + '|' + f.setting);
      if (!r || (f.value == null ? r.value != null : Math.abs(Number(r.value) - f.value) > 1e-6) || (r.value_text || null) !== f.text || r.owner !== f.owner) problems.push(`setting ${f.area}.${f.setting} is stored differently from the replay`);
    }
    const opt = { weekly: !!state.weeks, characters: !!state.cast, households: !!state.households, meetings: !!state.meet, rivals: !!state.rivals, accounts: !!state.acc };
    if (open.length) for (const [k, v] of Object.entries(opt)) if (g[k] !== v) problems.push(`the game's ${k} option is stored as ${g[k]}, the replay has ${v}`);
    // since journal lines began to carry their loan, nothing may reach the loan book without one
    const loose = (await pool.query(
      `SELECT coalesce(sum(amount_pence), 0)::bigint AS p FROM bank.journal_line WHERE game_id = $1 AND account = 'loans' AND subledger IS NULL
         AND entry_seq > (SELECT min(entry_seq) FROM bank.journal_line WHERE game_id = $1 AND subledger IS NOT NULL)`, [gameId])).rows[0].p;
    if (Number(loose) !== 0) problems.push(`${loose} pence posted to the loan book without a loan`);
    // the same for deposits: every posting names the pool, a customer's account or a large depositor
    const looseDep = (await pool.query(
      `SELECT coalesce(sum(amount_pence), 0)::bigint AS p FROM bank.journal_line WHERE game_id = $1 AND account = 'deposits' AND subledger IS NULL
         AND entry_seq > (SELECT min(entry_seq) FROM bank.journal_line WHERE game_id = $1 AND subledger IN ('deposit', 'large'))`, [gameId])).rows[0].p;
    if (Number(looseDep) !== 0) problems.push(`${looseDep} pence posted to deposits without an account`);
    // customers' accounts: one stored row for each, at the replayed balance
    if (state.acc) {
      const rows = (await pool.query("SELECT account_id, balance_pence, status, customer_id FROM bank.account WHERE game_id = $1 AND account_id LIKE 'acct-%'", [gameId])).rows;
      if (rows.length !== state.acc.list.length) problems.push(`${rows.length} customer accounts stored, replay has ${state.acc.list.length}`);
      for (const a of state.acc.list) {
        const r = rows.find((x) => x.account_id === 'acct-' + a.id);
        if (!r || Math.abs(Number(r.balance_pence) - Math.round((a.status === 'open' ? a.bal : 0) * 1e5)) > 1 || r.status !== (a.status === 'open' ? 'active' : 'closed')) problems.push(`customer account ${a.id} is stored differently from the replay`);
      }
    }
  }

  if (state && state.cast) {
    const rows = (await pool.query(
      `SELECT c.customer_id, p.full_name, c.born_year, c.manner, c.times_served, c.left_bank,
              (SELECT count(*)::int FROM bank.customer_event e WHERE e.game_id = c.game_id AND e.customer_id = c.customer_id) AS events,
              (SELECT e.outcome FROM bank.customer_event e WHERE e.game_id = c.game_id AND e.customer_id = c.customer_id ORDER BY e.event_no DESC LIMIT 1) AS last
         FROM bank.customer c JOIN bank.person p ON p.person_id = c.person_id WHERE c.game_id = $1`, [gameId])).rows;
    if (rows.length !== (state.cast.rid || 0)) problems.push(`${rows.length} stored customers, replay has ${state.cast.rid || 0}`);
    for (const r of state.cast.regs) {
      const row = rows.find((x) => x.customer_id === r.id), last = r.notes.filter((n) => n.w !== 'Town news').pop();   // town news is a note, not a time they were served, so it is not stored as an event
      if (!row) { problems.push(`customer ${r.name} is not stored`); continue; }
      if (row.full_name !== r.name || row.born_year !== r.born || row.manner !== ((r.look && r.look.t) || 'calm') || row.left_bank !== !!r.gone) problems.push(`customer ${r.name} is stored differently from the replay`);
      if (row.times_served !== r.n || row.events !== r.n) problems.push(`customer ${r.name} was served ${r.n} times in the replay; stored ${row.times_served}, with ${row.events} events`);
      if (last && row.last !== last.t) problems.push(`customer ${r.name}'s last stored event differs from the replay`);
    }
  }

  if (state && state.households) {
    const rows = (await pool.query('SELECT household_id, credit_score, year, month FROM bank.household_month WHERE game_id = $1 ORDER BY year, month', [gameId])).rows;
    for (const h of state.households) {
      const mine = rows.filter((x) => x.household_id === h.id), last = h.hist[h.hist.length - 1];
      if (mine.length !== h.hist.length && h.hist.length < 36) problems.push(`household ${h.name} has ${mine.length} stored months, replay has ${h.hist.length}`);
      if (last && mine.length && mine[mine.length - 1].credit_score !== last.score) problems.push(`household ${h.name}'s stored credit score differs from the replay`);
    }
  }

  const lines = (await pool.query(
    'SELECT entry_seq, line_no, account, amount_pence, subledger, subledger_id FROM bank.journal_line WHERE game_id = $1 ORDER BY entry_seq, line_no', [gameId])).rows;
  const byEntry = new Map();
  for (const l of lines) { if (!byEntry.has(l.entry_seq)) byEntry.set(l.entry_seq, []); byEntry.get(l.entry_seq).push(l.subledger ? [l.account, Number(l.amount_pence), l.subledger + ':' + l.subledger_id] : [l.account, Number(l.amount_pence)]); }
  if (byEntry.size !== entries.length) problems.push(`journal has ${byEntry.size} entries, replay produced ${entries.length}`);
  // A game recorded before journal lines carried their loan keeps one line per account: compare it by account, to the penny per line.
  const byAccount = (ls) => { const t = {}; for (const [a, p] of ls) t[a] = (t[a] || 0) + p; return t; };
  for (const e of entries) {
    const want = toPence(e.lines), got = byEntry.get(e.seq);
    if (got && !got.some((l) => l.length > 2) && want.some((l) => l.length > 2)) {
      const w = byAccount(want), g = byAccount(got);
      if (Object.keys(w).length !== Object.keys(g).length || Object.keys(w).some((a) => Math.abs((g[a] || 0) - w[a]) > want.length)) problems.push(`journal entry ${e.seq} (${e.memo}) differs`);
    } else if (!got || canon(want) !== canon(got)) problems.push(`journal entry ${e.seq} (${e.memo}) differs`);
  }
  // the value day, narrative and correction of each entry, for games recorded since entries carried them
  const heads = new Map((await pool.query('SELECT seq, value_day, narrative, corrects FROM bank.journal_entry WHERE game_id = $1', [gameId])).rows.map((r) => [r.seq, r]));
  for (const e of entries) {
    const h = heads.get(e.seq);
    if (!h || h.value_day == null) continue;
    if (h.value_day !== e.day || (h.narrative || null) !== (e.note || null) || (h.corrects || null) !== (e.corrects || null)) problems.push(`journal entry ${e.seq} (${e.memo}) is dated or described differently from the replay`);
  }
  const total = lines.reduce((t, l) => t + Number(l.amount_pence), 0);
  if (total !== 0) problems.push(`trial balance is ${total} pence, not zero`);

  const d = (await pool.query("SELECT count(*)::int AS n FROM bank.decision WHERE game_id = $1 AND decided_by = 'player'", [gameId])).rows[0].n;      // the team's and the clock's come without commands
  if (d !== decisions) problems.push(`${d} decisions stored, ${decisions} resolve commands`);
  const a = (await pool.query("SELECT count(*)::int AS n FROM bank.decision WHERE game_id = $1 AND decided_by <> 'player'", [gameId])).rows[0].n;
  if (a !== auto) problems.push(`${a} team and walk-out decisions stored, the replay makes ${auto}`);
  return { ok: problems.length === 0, problems, commands: cmds.length, entries: entries.length };
}

module.exports = { verifyGame };

if (require.main === module) {
  const config = require('./config');
  const { createPool } = require('./db');
  const { createHost } = require('./engine-host');
  const pool = createPool(config.databaseUrl);
  const ids = process.argv.slice(2);
  (async () => {
    const list = ids.length ? ids : (await pool.query('SELECT id FROM bank.game')).rows.map((r) => r.id);
    let bad = 0;
    for (const id of list) {
      const r = await verifyGame(pool, createHost(), id);
      console.log(r.ok ? 'OK  ' : 'FAIL', id, r.ok ? `${r.commands} commands, ${r.entries} entries` : r.problems.join('; '));
      if (!r.ok) bad++;
    }
    await pool.end();
    process.exit(bad ? 1 : 0);
  })();
}
