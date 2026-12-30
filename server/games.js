'use strict';
const crypto = require('crypto');
const { HttpError } = require('./auth');

const PENCE_PER_K = 1e5;                  // the engine counts £ thousands; the database counts pence
const COMMANDS = new Set(['newGame', 'resolve', 'nextWeek', 'closeMonth', 'nextYear', 'buy', 'read', 'setPolicy', 'setRules', 'stress', 'resign', 'rebrand']);
const RULE_MAX = { fraud: 2, limits: 2, complaints: 1 };

// Converts one engine journal entry to whole pence. Rounding each line can leave the entry off by a penny or two,
// so the difference goes on the largest line and the stored entry sums to exactly zero.
function toPence(lines) {
  const amounts = lines.map(([, d]) => Math.round(d * PENCE_PER_K));
  const drift = -amounts.reduce((t, x) => t + x, 0);
  if (Math.abs(drift) > lines.length) throw new Error('journal entry cannot be rounded to pence: off by ' + drift);
  if (drift) {
    let big = 0;
    amounts.forEach((x, i) => { if (Math.abs(x) > Math.abs(amounts[big])) big = i; });
    amounts[big] += drift;
  }
  return lines.map(([account, , ref], i) => (ref ? [account, amounts[i], ref] : [account, amounts[i]]));
}
// 'loan:12' -> ['loan', 12]: the account below the general ledger that a journal line belongs to.
const splitRef = (ref) => { if (!ref) return [null, null]; const i = ref.indexOf(':'); return [ref.slice(0, i), Number(ref.slice(i + 1))]; };

// Checks a command against the current state before the engine sees it.
function validate(state, cmd) {
  if (!cmd || !COMMANDS.has(cmd.type) || cmd.type === 'newGame') throw new HttpError(400, 'bad_command', 'Unknown command.');
  if (cmd.type === 'resolve') {
    if (state.over) throw new HttpError(409, 'game_over', 'The year is over.');
    const c = state.queue.find((x) => x.id === cmd.id);
    if (!c) throw new HttpError(422, 'no_such_card', 'No such card.');
    if (c.done) throw new HttpError(409, 'already_resolved', 'That case is already decided.');
    const o = c.opts.find((x) => x.k === cmd.k);
    if (!o) throw new HttpError(422, 'no_such_option', 'That is not one of the options.');
    if (o.cash && state.cash < o.cash) throw new HttpError(422, 'cannot_afford', 'The bank cannot afford that.');
  } else if (cmd.type === 'nextWeek') {
    if (state.over) throw new HttpError(409, 'game_over', 'The year is over.');
    if (!state.weeks) throw new HttpError(409, 'no_weeks', 'This game is played a month at a time.');
    if ((state.wk || 0) >= 3) throw new HttpError(409, 'last_week', 'This is the last week of the month.');
  } else if (cmd.type === 'closeMonth') {
    if (state.over) throw new HttpError(409, 'game_over', 'The year is over.');
    if (state.weeks && (state.wk || 0) < 3) throw new HttpError(409, 'weeks_left', 'The month still has weeks to run.');
  } else if (cmd.type === 'nextYear') {
    if (state.over !== 'done') throw new HttpError(409, 'year_not_finished', 'The year is not finished.');
  } else if (cmd.type === 'buy') {
    if (state.over) throw new HttpError(409, 'game_over', 'The year is over.');
    if (typeof cmd.key !== 'string') throw new HttpError(400, 'bad_command', 'Missing upgrade key.');
  } else if (cmd.type === 'setPolicy') {
    if (state.over) throw new HttpError(409, 'game_over', 'The year is over.');
    if (!['pricing', 'credit', 'treasury', 'funding', 'capital', 'operations', 'growth'].includes(cmd.area)) throw new HttpError(400, 'bad_command', 'Unknown policy area.');
    if (!state.progress.unlocked.includes(cmd.area)) throw new HttpError(403, 'not_unlocked', 'You do not control that policy yet.');
    if (!cmd.release && (!cmd.values || typeof cmd.values !== 'object' || Array.isArray(cmd.values))) throw new HttpError(400, 'bad_command', 'Missing values.');
  } else if (cmd.type === 'setRules') {
    if (state.over) throw new HttpError(409, 'game_over', 'The year is over.');
    if (!state.depth || !state.depth.staff) throw new HttpError(409, 'no_rules', 'Standing instructions are not part of this game.');
    const r = cmd.rules;
    if (!r || typeof r !== 'object' || Array.isArray(r) || !Object.keys(r).length) throw new HttpError(400, 'bad_command', 'Missing rules.');
    for (const [k, v] of Object.entries(r)) if (!(k in RULE_MAX) || !Number.isInteger(v) || v < 0 || v > RULE_MAX[k]) throw new HttpError(400, 'bad_command', 'Unknown rule.');
  } else if (cmd.type === 'resign') {
    if (state.over) throw new HttpError(409, 'game_over', 'The game is already over.');
    if (!state.progress.unlocked.some((a) => ['pricing', 'credit', 'treasury', 'funding', 'capital', 'operations', 'growth'].includes(a))) throw new HttpError(403, 'not_unlocked', 'Only a chief executive can resign.');
  } else if (cmd.type === 'stress') {
    if (state.over) throw new HttpError(409, 'game_over', 'The year is over.');
    if (!state.progress.unlocked.some((a) => ['pricing', 'credit', 'treasury', 'funding', 'capital', 'operations', 'growth'].includes(a))) throw new HttpError(403, 'not_unlocked', 'The stress test comes with the Chief Executive role.');
    if (cmd.overrides != null && (typeof cmd.overrides !== 'object' || Array.isArray(cmd.overrides))) throw new HttpError(400, 'bad_command', 'Bad overrides.');
  } else if (cmd.type === 'rebrand') {
    const b = cmd.brand;
    if (!b || typeof b !== 'object' || typeof b.name !== 'string' || typeof b.scheme !== 'string' || b.name.length > 60 || b.scheme.length > 20) throw new HttpError(400, 'bad_command', 'Bad name or colour scheme.');
  } else if (cmd.type === 'read') {
    if (typeof cmd.key !== 'string' || !/^[cm]\d+$/.test(cmd.key)) throw new HttpError(400, 'bad_command', 'Bad message key.');
  }
}

// Only these fields of a command are kept, so a client cannot smuggle extra data into the replay source.
function cleanCommand(cmd) {
  const out = { type: cmd.type };
  if (cmd.type === 'resolve') { out.id = cmd.id; out.k = cmd.k; }
  if (cmd.type === 'buy' || cmd.type === 'read') out.key = cmd.key;
  if (cmd.type === 'setPolicy') { out.area = cmd.area; out.values = cmd.values; if (cmd.release) out.release = true; }
  if (cmd.type === 'setRules' && cmd.rules && typeof cmd.rules === 'object') { out.rules = {}; for (const k of Object.keys(RULE_MAX)) if (k in cmd.rules) out.rules[k] = cmd.rules[k]; }
  if (cmd.type === 'stress'){ if (cmd.overrides) out.overrides = cmd.overrides; if (cmd.scenario && cmd.scenario !== 'recession') out.scenario = cmd.scenario; }
  if (cmd.type === 'rebrand' && cmd.brand && typeof cmd.brand === 'object') out.brand = { name: cmd.brand.name, scheme: cmd.brand.scheme };
  if (cmd.type === 'newGame') { out.seed = cmd.seed; out.opts = cmd.opts || {}; }
  return out;
}

const pence = (k) => Math.round(k * PENCE_PER_K);

// Keeps party, agreement and collateral in step with the engine's loan book. New loans are inserted, balances and
// status are refreshed, and a loan that has left the book is closed: sold if it was still performing, otherwise
// written off. The engine ids are the keys, so a replay produces the same rows.
async function syncBook(client, gid, at, loans) {
  const rows = loans.map((l) => ({ id: l.id, name: l.name, kind: l.kind === 'business' ? 'business' : 'person', product: l.kind,
    rate: l.rate, pd: l.pd, bal: pence(l.bal), status: l.status, guar: !!l.guar, ggs: !!l.ggs,
    prop: l.prop != null ? pence(l.prop) : null, ltv: l.ltv != null ? l.ltv : null }));
  const json = JSON.stringify(rows);
  await client.query(
    `INSERT INTO bank.party (game_id, party_id, name, kind)
     SELECT $1, r.id, r.name, r.kind FROM json_to_recordset($2::json) AS r(id int, name text, kind text)
     ON CONFLICT DO NOTHING`, [gid, json]);
  await client.query(
    `INSERT INTO bank.agreement (game_id, agreement_id, party_id, product, opened_year, opened_month, rate_pct, pd, principal_pence, balance_pence, status, guaranteed, government_backed)
     SELECT $1, r.id, r.id, r.product, $3, $4, r.rate, r.pd, r.bal, r.bal, r.status, r.guar, r.ggs
     FROM json_to_recordset($2::json) AS r(id int, product text, rate numeric, pd numeric, bal bigint, status text, guar boolean, ggs boolean)
     ON CONFLICT (game_id, agreement_id) DO UPDATE SET balance_pence = EXCLUDED.balance_pence, status = EXCLUDED.status, pd = EXCLUDED.pd
       WHERE (bank.agreement.balance_pence, bank.agreement.status, bank.agreement.pd) IS DISTINCT FROM (EXCLUDED.balance_pence, EXCLUDED.status, EXCLUDED.pd)`,
    [gid, json, at.year, at.month]);
  await client.query(
    `INSERT INTO bank.collateral (game_id, agreement_id, kind, value_pence, ltv_pct)
     SELECT $1, r.id, 'residential_property', r.prop, r.ltv FROM json_to_recordset($2::json) AS r(id int, prop bigint, ltv numeric)
     WHERE r.prop IS NOT NULL ON CONFLICT DO NOTHING`, [gid, json]);
  await client.query(
    `UPDATE bank.agreement SET closed_year = $3, closed_month = $4,
       outcome = CASE WHEN status = 'current' THEN 'sold' ELSE 'written_off' END, status = 'closed'
     WHERE game_id = $1 AND status <> 'closed' AND agreement_id <> ALL (SELECT (jsonb_array_elements($2::jsonb)->>'id')::int)`,
    [gid, json, at.year, at.month]);
}

// Keeps the swaps in step with the engine: new ones inserted, ones that have run off marked ended.
async function syncHedges(client, gid, at, state) {
  const swaps = state.swaps || [];
  for (const w of swaps)
    await client.query(
      `INSERT INTO bank.hedge (game_id, swap_id, notional_pence, fixed_rate_pct, term_months, start_year, start_month)
       VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING`,
      [gid, w.id, pence(w.n), w.k, w.years * 12, Math.floor(w.start / 12), w.start % 12]);
  await client.query(
    "UPDATE bank.hedge SET status = 'ended' WHERE game_id = $1 AND status = 'active' AND swap_id <> ALL ($2::int[])", [gid, swaps.map((w) => w.id)]);
}

// Keeps the funding instruments in step with the engine: new ones inserted, balances refreshed, repaid ones marked.
async function syncFunding(client, gid, instruments) {
  for (const r of instruments)
    await client.query(
      `INSERT INTO bank.funding_instrument (game_id, instrument_id, kind, amount_pence, rate_pct, start_abs, maturity_abs)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (game_id, instrument_id) DO UPDATE SET amount_pence = EXCLUDED.amount_pence, rate_pct = EXCLUDED.rate_pct, status = 'active'`,
      [gid, r.id, r.kind, pence(r.amt), r.rate, r.start, r.due]);
  await client.query(
    "UPDATE bank.funding_instrument SET status = 'repaid', amount_pence = 0 WHERE game_id = $1 AND status = 'active' AND instrument_id <> ALL ($2::text[])", [gid, instruments.map((r) => r.id)]);
}

// Keeps operations in step with the engine: each team's month, the projects, incidents and suppliers.
async function syncOperations(client, gid, at, state, closing) {
  const O = state.ops; if (!O) return;
  for (const r of closing ? O.last || [] : [])
    await client.query(
      'INSERT INTO bank.team_month (game_id, year, month, team, staff, demand, capacity, backlog, utilisation) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING',
      [gid, at.year, at.month, r.team, r.staff, r.demand, r.cap, r.backlog, r.util]);
  for (const p of O.projects || [])
    await client.query(
      "INSERT INTO bank.change_project (game_id, project, mode, start_abs, months, cost_pence, status) VALUES ($1,$2,$3,$4,$5,$6,'running') ON CONFLICT DO NOTHING",
      [gid, p.key, p.mode, p.start, p.months, pence(p.cost)]);
  for (const [key, when] of Object.entries(O.done || {}))
    await client.query("UPDATE bank.change_project SET status = 'done' WHERE game_id = $1 AND project = $2", [gid, key]);
  await client.query("UPDATE bank.change_project SET status = 'stopped' WHERE game_id = $1 AND status = 'running' AND project <> ALL ($2::text[])", [gid, (O.projects || []).map((p) => p.key)]);
  for (const i of O.incidents || [])
    await client.query('INSERT INTO bank.incident (game_id, incident_id, year, month, kind, cause, cost_pence) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING', [gid, i.id, i.y, i.m, i.kind, i.cause, pence(i.cost)]);
  const pol = state.policy.operations;
  for (const [key, field] of [['cards', 'outsourceCards'], ['contact', 'outsourceContact'], ['hosting', 'outsourceHosting']])
    await client.query(
      `INSERT INTO bank.supplier (game_id, supplier, outsourced, oversight_pence, incidents) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (game_id, supplier) DO UPDATE SET outsourced = EXCLUDED.outsourced, oversight_pence = EXCLUDED.oversight_pence, incidents = EXCLUDED.incidents`,
      [gid, key, pol[field] > 0, pence(pol.oversight), (O.sup && O.sup[key]) || 0]);
}

// Keeps growth in step with the engine: products and their reviews, acquisitions, incentives and the branch network.
async function syncGrowth(client, gid, at, state, closing) {
  const G = state.growth; if (!G) return;
  for (const [key, p] of Object.entries(G.products || {}))
    await client.query(
      `INSERT INTO bank.product (game_id, product, start_abs, status, repriced, revenue_pence) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (game_id, product) DO UPDATE SET status = EXCLUDED.status, repriced = EXCLUDED.repriced, revenue_pence = EXCLUDED.revenue_pence`,
      [gid, key, p.start, p.ended == null ? 'live' : 'withdrawn', !!p.repriced, pence(p.cum || 0)]);
  for (const r of G.fvLog || [])
    await client.query('INSERT INTO bank.product_review (game_id, year, month, product, failed) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING', [gid, r.y, r.m, r.key, r.failed]);
  for (const a of G.acq || [])
    await client.query(
      `INSERT INTO bank.acquisition (game_id, acquisition_id, target, price_pence, book_pence, goodwill_pence, diligence, start_abs, hidden_loss_pct, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (game_id, acquisition_id) DO UPDATE SET status = EXCLUDED.status`,
      [gid, a.id, a.name, pence(a.price), pence(a.L), pence(a.goodwill), a.depth, a.start, a.hidden * 100, a.written ? 'written down' : (state.year * 12 + Math.min(state.month, 11)) - a.start < 24 ? 'integrating' : 'settled']);
  if (closing && G.last)
    await client.query('INSERT INTO bank.incentive_month (game_id, year, month, sales_index, mis_sold, culture, upheld_12m, sales) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING',
      [gid, at.year, at.month, G.last.salesIdx, G.last.mis, G.last.culture, G.last.upheld, G.last.sales]);
  const names = ['none', 'hub', 'branch'];
  for (const [town, st] of Object.entries(G.townState || {})) {
    const since = (G.townSince && G.townSince[town]) != null ? G.townSince[town] : 0;
    await client.query('INSERT INTO bank.branch_site (game_id, town, state, since_abs) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [gid, town, names[st], since]);
  }
}

// Keeps the analysis tables in step: policy changes, deposit accounts, party roles, and each month's market, gilts, risk measures,
// alerts, products and the year's result.
async function syncAnalytics(client, gid, at, state, facts, closing) {
  for (const e of state.policyLog || []) {
    if (e.release) await client.query("INSERT INTO bank.policy_setting (game_id, log_id, year, month, area, setting, value, owner) VALUES ($1,$2,$3,$4,$5,'*',NULL,'system') ON CONFLICT DO NOTHING", [gid, e.id, e.y, e.m, e.area]);
    else for (const [k, v] of Object.entries(e.values || {}))
      await client.query("INSERT INTO bank.policy_setting (game_id, log_id, year, month, area, setting, value, owner) VALUES ($1,$2,$3,$4,$5,$6,$7,'player') ON CONFLICT DO NOTHING", [gid, e.id, e.y, e.m, e.area, k, v]);
  }
  // deposit accounts: the retail pool, each large depositor, each bond, and each household's savings
  const own = (state.acc && state.acc.list) || [], ownOpen = own.filter((a) => a.status === 'open').reduce((t, a) => t + a.bal, 0);
  const accounts = [{ id: 'easy', kind: 'easy_access', bal: state.deposits - (state.large || []).reduce((a, d) => a + d.amt, 0) - ownOpen, rate: state.savRate }];
  for (const a of own) accounts.push({ id: 'acct-' + a.id, kind: a.product, bal: a.status === 'open' ? a.bal : 0, rate: a.product === 'fixed_saver' ? a.rate : ['easy_access', 'cash_isa'].includes(a.product) ? state.savRate : 0,
    status: a.status === 'open' ? 'active' : 'closed', customer: a.reg, opened: a.opened, closed: a.closed || null });
  for (const d of state.large || []) accounts.push({ id: 'large-' + d.id, kind: 'large_deposit', bal: d.amt, rate: d.rate });
  for (const b of state.bondTranches || []) accounts.push({ id: 'bond-' + (b.id != null ? b.id : b.due + '-' + b.amt), kind: 'fixed_bond', bal: b.amt, rate: b.rate });
  for (const h of state.households || []) accounts.push({ id: 'hh-' + h.id, kind: 'household_savings', bal: (h.cash || 0) / 1000, rate: null });
  await client.query(
    `INSERT INTO bank.account (game_id, account_id, kind, balance_pence, rate_pct, status, customer_id, opened_year, opened_month, closed_year, closed_month)
     SELECT $1, r.id, r.kind, r.bal, r.rate, r.status, r.customer, r.oy, r.om, r.cy, r.cm
       FROM json_to_recordset($2::json) AS r(id text, kind text, bal bigint, rate numeric, status text, customer int, oy int, om int, cy int, cm int)
     ON CONFLICT (game_id, account_id) DO UPDATE SET kind = EXCLUDED.kind, balance_pence = EXCLUDED.balance_pence, rate_pct = EXCLUDED.rate_pct, status = EXCLUDED.status,
       customer_id = coalesce(EXCLUDED.customer_id, bank.account.customer_id), closed_year = EXCLUDED.closed_year, closed_month = EXCLUDED.closed_month`,
    [gid, JSON.stringify(accounts.map((a) => ({ id: a.id, kind: a.kind, bal: pence(a.bal), rate: a.rate, status: a.status || 'active', customer: a.customer == null ? null : a.customer,
      oy: a.opened ? a.opened[0] : null, om: a.opened ? a.opened[1] : null, cy: a.closed ? a.closed[0] : null, cm: a.closed ? a.closed[1] : null })))]);
  await client.query("UPDATE bank.account SET status = 'closed', balance_pence = 0 WHERE game_id = $1 AND status = 'active' AND account_id <> ALL ($2::text[])", [gid, accounts.map((a) => a.id)]);
  for (const l of state.loans || []) {
    await client.query("INSERT INTO bank.party_role (game_id, party_id, role) VALUES ($1,$2,'borrower') ON CONFLICT DO NOTHING", [gid, l.id]);
    if (l.guar) await client.query("INSERT INTO bank.party_role (game_id, party_id, role) VALUES ($1,$2,'guarantor') ON CONFLICT DO NOTHING", [gid, l.id]);
  }
  if (!closing || !facts.analytics) return;
  const A = facts.analytics, m = A.market, r = A.risk;
  await client.query('INSERT INTO bank.market_state (game_id, year, month, base_rate, unemployment, house_price_index, share_index, inflation, path) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING',
    [gid, at.year, at.month, m.base, m.unemp, m.hpi, m.mkt, m.infl, m.path]);
  for (const [i, g] of A.gilts.entries())
    await client.query('INSERT INTO bank.security_holding (game_id, year, month, holding, kind, nominal_pence, coupon_pct, duration_years, market_pence) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING',
      [gid, at.year, at.month, i + 1, g.kind, pence(g.amt), g.coupon, g.dur, pence(g.mv)]);
  await client.query(
    `INSERT INTO bank.risk_month (game_id, year, month, rate_sensitivity_pence, survival_horizon_days, lcr, wholesale_share, top10_depositor_share, loan_to_deposit, hedge_ratio, collateral_pence, change_meter, boe_pence)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT DO NOTHING`,
    [gid, at.year, at.month, pence(r.rateSensitivity), Math.round(r.horizon), r.lcr, r.wholesaleShare, r.top10Share, r.loanToDeposit, r.hedgeRatio, pence(r.collateral), r.changeMeter, pence(r.boe)]);
  const O = state.ops && state.ops.m;
  if (O) {
    await client.query("INSERT INTO bank.alert_month (game_id, year, month, kind, true_cases, caught, missed, false_alerts, unreviewed) VALUES ($1,$2,$3,'fraud',$4,$5,$6,$7,NULL) ON CONFLICT DO NOTHING",
      [gid, at.year, at.month, O.fraud.trueCases, O.fraud.caught, O.fraud.missed, O.fraud.falseAlerts]);
    await client.query("INSERT INTO bank.alert_month (game_id, year, month, kind, true_cases, caught, missed, false_alerts, unreviewed) VALUES ($1,$2,$3,'aml',NULL,NULL,$4,NULL,$5) ON CONFLICT DO NOTHING",
      [gid, at.year, at.month, O.missedA, O.unreviewed]);
  }
  for (const [key, p] of Object.entries((state.growth && state.growth.products) || {}))
    if (p.mRev != null)
      await client.query('INSERT INTO bank.product_month (game_id, year, month, product, revenue_pence, loss_pence, cost_pence) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',
        [gid, at.year, at.month, key, pence(p.mRev), pence(p.mLoss), pence(p.mCost)]);
  if (facts.over) {
    const k = A.rating;
    await client.query(
      `INSERT INTO bank.year_result (game_id, year, status, letter, score, profit_pence, return_on_capital, peer_benchmark) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (game_id, year) DO UPDATE SET status = EXCLUDED.status, letter = EXCLUDED.letter, score = EXCLUDED.score, profit_pence = EXCLUDED.profit_pence, return_on_capital = EXCLUDED.return_on_capital, peer_benchmark = EXCLUDED.peer_benchmark`,
      [gid, at.year, facts.over, k.letter, k.score, pence(k.profit), k.roe, k.peer]);
  }
}

// --- people and customers --------------------------------------------------------------------------------------------
// A person is an invented name and a look, shared across games: the same name and look is one row wherever they appear.
// Their manner, age and job, and what happened to them, belong to the game and go in bank.customer and bank.customer_event.
const BUILDS = ['slim', 'average', 'broad'], BAGS = [null, 'handbag', 'backpack'];
const hexOf = (n) => '#' + (Number(n) >>> 0).toString(16).padStart(6, '0');
function personRow(who) {
  const L = who.look, sp = who.name.indexOf(' ');
  const look = { p: L.p, g: L.g, skin: L.skin, hc: L.hc, hair: L.hair, hat: L.hat || null, beard: L.beard || null, specs: !!L.specs, build: L.build, ht: L.ht, skirt: !!L.skirt, stick: !!L.stick, bag: L.bag || 0 };
  return { key: crypto.createHash('sha1').update(who.name + '|' + JSON.stringify(look)).digest('hex'), full: who.name, first: who.name.slice(0, sp), surname: who.name.slice(sp + 1), look };
}
async function upsertPerson(client, who, cache) {
  if (!who || !who.look || !who.name) return null;
  const p = personRow(who), L = p.look;
  if (cache && cache.has(p.key)) return cache.get(p.key);
  const r = await client.query(
    `INSERT INTO bank.person (person_key, full_name, first_name, surname, heritage, presentation, skin_tone, hair_colour, hair_style, headwear, beard, glasses, build, height, skirt, walking_stick, bag)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
     ON CONFLICT (person_key) DO UPDATE SET person_key = EXCLUDED.person_key RETURNING person_id`,
    [p.key, p.full, p.first, p.surname, L.g, L.p, hexOf(L.skin), hexOf(L.hc), L.hair, L.hat, L.beard, L.specs, BUILDS[L.build] || 'average', L.ht, L.skirt, L.stick, BAGS[L.bag] || null]);
  const id = Number(r.rows[0].person_id);
  if (cache) cache.set(p.key, id);
  return id;
}
// What the regulars looked like before a command, so the customers it touched can be found afterwards.
function regularsBefore(state) {
  return state && state.cast ? new Map(state.cast.regs.map((r) => [r.id, { n: r.n, gone: !!r.gone, mort: !!r.mort, job: r.job || null }])) : null;
}
// Writes every regular customer a command created or served, and each new time they were served.
async function syncCustomers(client, gid, seq, before, state, cache) {
  const prev = (before && before.regs) || new Map();
  for (const r of state.cast.regs) {
    const p = prev.get(r.id);
    if (p && p.n === r.n && p.gone === !!r.gone && p.mort === !!r.mort && p.job === (r.job || null)) continue;
    const personId = await upsertPerson(client, { name: r.name, look: r.look }, cache);
    if (!personId) continue;
    await client.query(
      `INSERT INTO bank.customer (game_id, customer_id, person_id, born_year, manner, occupation, first_served_year, first_served_month, last_served_year, last_served_month, times_served, has_mortgage, left_bank)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       ON CONFLICT (game_id, customer_id) DO UPDATE SET occupation = EXCLUDED.occupation, last_served_year = EXCLUDED.last_served_year, last_served_month = EXCLUDED.last_served_month,
         times_served = EXCLUDED.times_served, has_mortgage = EXCLUDED.has_mortgage, left_bank = EXCLUDED.left_bank`,
      [gid, r.id, personId, r.born, (r.look && r.look.t) || 'calm', r.job || null, r.since[0], r.since[1], Math.floor(r.last / 12), r.last % 12, r.n, !!r.mort, !!r.gone]);
    for (let k = (p ? p.n : 0) + 1; k <= r.n; k++) {
      const note = r.notes[r.notes.length - 1 - (r.n - k)];
      if (!note) continue;
      await client.query(
        `INSERT INTO bank.customer_event (game_id, customer_id, event_no, command_seq, year, month, week, topic, outcome) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT DO NOTHING`,
        [gid, r.id, k, seq, note.y, note.m, note.wk == null ? null : note.wk, note.w || '', note.t]);
    }
  }
}

// Keeps the household cast and each closed month of their money in step with the engine.
async function syncHouseholds(client, gid, at, households, cache) {
  const people = [];
  for (const h of households) people.push(await upsertPerson(client, h.look ? { name: h.name, look: h.look } : null, cache));
  const cast = JSON.stringify(households.map((h, i) => ({ id: h.id, name: h.name, stage: h.stage, label: h.label, goal: h.goal, person: people[i] })));
  await client.query(
    `INSERT INTO bank.household (game_id, household_id, name, stage, label, goal, person_id)
     SELECT $1, r.id, r.name, r.stage, r.label, r.goal, r.person FROM json_to_recordset($2::json) AS r(id int, name text, stage text, label text, goal text, person bigint)
     ON CONFLICT (game_id, household_id) DO UPDATE SET stage = EXCLUDED.stage, label = EXCLUDED.label, person_id = coalesce(bank.household.person_id, EXCLUDED.person_id)`, [gid, cast]);
  const rows = households.map((h) => ({ h, e: h.hist.find((x) => x.y === at.year && x.m === at.month) })).filter((r) => r.e)
    .map(({ h, e }) => ({ id: h.id, income: Math.round(e.income * 100), spend: Math.round(e.spend * 100), saved: Math.round(e.saved * 100), debt: Math.round(e.debt * 100), score: e.score, fund: e.fund }));
  if (rows.length)
    await client.query(
      `INSERT INTO bank.household_month (game_id, household_id, year, month, income_pence, spending_pence, saved_pence, debt_pence, credit_score, fund_months)
       SELECT $1, r.id, $3, $4, r.income, r.spend, r.saved, r.debt, r.score, r.fund
       FROM json_to_recordset($2::json) AS r(id int, income bigint, spend bigint, saved bigint, debt bigint, score int, fund numeric)`,
      [gid, JSON.stringify(rows), at.year, at.month]);
}

// The rival banks and the player's side of the comparison, as the engine recorded them when the month closed.
async function syncRivals(client, gid, state) {
  const V = state.rivals; if (!V || !V.intro || !V.last) return;
  const L = V.last;
  await client.query(
    `INSERT INTO bank.rival (game_id, rival_key, rival_name, style, introduced_year, introduced_month, opening_deposits_pence)
     SELECT $1, r.key, r.name, r.style, $3, $4, r.dep0 FROM json_to_recordset($2::json) AS r(key text, name text, style text, dep0 bigint)
     ON CONFLICT (game_id, rival_key) DO NOTHING`,
    [gid, JSON.stringify(V.list.map((x) => ({ key: x.key, name: x.name, style: x.style, dep0: pence(x.dep0) }))), V.intro.y, V.intro.m]);
  await client.query(
    `INSERT INTO bank.rival_month (game_id, rival_key, year, month, saver_rate, mortgage_rate, deposits_pence, share)
     SELECT $1, r.key, $3, $4, r.saver, r.mort, r.dep, r.share FROM json_to_recordset($2::json) AS r(key text, saver numeric, mort numeric, dep bigint, share numeric)
     ON CONFLICT DO NOTHING`,
    [gid, JSON.stringify(L.rows.map((x) => ({ key: x.key, saver: x.saver, mort: x.mort, dep: pence(x.dep), share: x.share }))), L.y, L.m]);
  await client.query(
    `INSERT INTO bank.competitor_month (game_id, year, month, our_saver_rate, our_mortgage_rate, our_deposits_pence, our_share) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
    [gid, L.y, L.m, L.us.saver, L.us.mort, pence(L.us.dep), L.share]);
}

// How the player did against each long-term ambition as the year ended: the value reached, the target, and whether it is met.
async function syncAmbitions(client, gid, year, list) {
  await client.query(
    `INSERT INTO bank.ambition_result (game_id, year, ambition, ambition_name, unit, value, target, progress, met, met_year)
     SELECT $1, $2, r.key, r.name, r.unit, r.value, r.target, r.progress, r.met, r.met_year
     FROM json_to_recordset($3::json) AS r(key text, name text, unit text, value numeric, target numeric, progress numeric, met boolean, met_year int)
     ON CONFLICT (game_id, year, ambition) DO NOTHING`,
    [gid, year, JSON.stringify(list.map((a) => ({ key: a.key, name: a.name, unit: a.unit, value: Math.round(a.value * 1000) / 1000, target: Math.round(a.target * 1000) / 1000,
      progress: a.done ? 1 : Math.round(a.pct * 10000) / 10000, met: !!a.done, met_year: a.done || null })))]);
}

// Writes everything one command produced. The caller holds the transaction.
// Every setting in force, versioned: a setting that changed closes its open row and opens a new one from this command.
async function syncSettings(client, gid, seq, state, was, now) {
  const key = (r) => r.area + '|' + r.setting, same = (a, b) => a && b && a.value === b.value && a.text === b.text && a.owner === b.owner;
  const old = new Map(was.map((r) => [key(r), r])), cur = new Map(now.map((r) => [key(r), r]));
  const y = state.year, m = Math.min(state.month, 11);
  const fresh = seq === 1 || !(await client.query('SELECT 1 FROM bank.setting_version WHERE game_id = $1 LIMIT 1', [gid])).rows.length;   // a game recorded before settings were kept gets them all now
  const changed = [...cur.values()].filter((r) => fresh || !same(old.get(key(r)), r));
  const gone = [...old.keys()].filter((k) => !cur.has(k)).map((k) => old.get(k));
  const closing = changed.concat(gone).map((r) => ({ area: r.area, setting: r.setting }));
  if (closing.length && !fresh)
    await client.query(
      `UPDATE bank.setting_version v SET to_seq = $2 FROM json_to_recordset($3::json) AS r(area text, setting text)
        WHERE v.game_id = $1 AND v.area = r.area AND v.setting = r.setting AND v.to_seq IS NULL AND v.from_seq <> $2`, [gid, seq, JSON.stringify(closing)]);
  if (changed.length)
    await client.query(
      `INSERT INTO bank.setting_version (game_id, area, setting, from_seq, from_year, from_month, value, value_text, owner)
       SELECT $1, r.area, r.setting, $2, $3, $4, r.value, r.text, r.owner FROM json_to_recordset($5::json) AS r(area text, setting text, value numeric, text text, owner text)
       ON CONFLICT (game_id, area, setting, from_seq) DO UPDATE SET value = EXCLUDED.value, value_text = EXCLUDED.value_text, owner = EXCLUDED.owner`,
      [gid, seq, y, m, JSON.stringify(changed)]);
}
// One customer file: a loan booked by a decision belongs to that decision's person and customer; a loan booked by the lending
// desk is matched to the regular customer of the same name. A customer who opened their account at this command gets a KYC status.
async function linkCustomers(client, gid, cmd, before, state, decided) {
  const had = (before && before.loanIds) || new Set(), fresh = (state.loans || []).filter((l) => !had.has(l.id)).map((l) => l.id);
  if (cmd.type === 'resolve' && fresh.length && (decided.person || decided.customer))
    await client.query('UPDATE bank.party SET person_id = coalesce(person_id, $3), customer_id = coalesce(customer_id, $4) WHERE game_id = $1 AND party_id = ANY ($2::int[])', [gid, fresh, decided.person, decided.customer]);
  if (state.cast && fresh.length)
    await client.query(
      `UPDATE bank.party p SET customer_id = c.customer_id, person_id = coalesce(p.person_id, c.person_id)
         FROM (SELECT DISTINCT ON (pe.full_name) pe.full_name, c.customer_id, c.person_id FROM bank.customer c JOIN bank.person pe ON pe.person_id = c.person_id
                WHERE c.game_id = $1 ORDER BY pe.full_name, c.customer_id DESC) c
        WHERE p.game_id = $1 AND p.party_id = ANY ($2::int[]) AND p.customer_id IS NULL AND p.kind = 'person' AND p.name = c.full_name`, [gid, fresh]);
  const card = before && before.card;
  if (cmd.type === 'resolve' && card && decided.customer != null && !(before.regs && before.regs.has(decided.customer))) {
    const kyc = card.kind === 'onboard' ? (cmd.k === 'docs' ? 'verified_with_documents' : 'verified') : card.kind === 'visit' && ['switch', 'student'].includes(card.h && card.h.v) ? 'verified' : null;
    if (kyc) await client.query('UPDATE bank.customer SET kyc_status = $3 WHERE game_id = $1 AND customer_id = $2', [gid, decided.customer, kyc]);
  }
}
// The regular customer a decision was about: the card's own regular, or the person it made a regular. Never an impostor.
function customerOf(state, card) {
  if (!state.cast || !card.who || card.who.claim) return null;
  const r = state.cast.regs.find((x) => x.name === card.who.name);
  return r ? r.id : null;
}
async function persist(client, game, seq, cmd, before, out) {
  const { state, result, entries, facts } = out;
  const gid = game.id, people = new Map(), decided = { person: null, customer: null };
  await client.query('INSERT INTO bank.command (game_id, seq, type, payload) VALUES ($1, $2, $3, $4)', [gid, seq, cmd.type, JSON.stringify(cmd)]);

  // journal: entries, then lines, so the deferred balance check sees whole entries at commit; one statement each, however many
  if (entries.length) {
    await client.query(
      `INSERT INTO bank.journal_entry (game_id, seq, command_seq, year, month, memo, value_day, narrative, corrects)
       SELECT $1, r.seq, $2, r.year, r.month, r.memo, r.day, r.note, r.corrects
         FROM json_to_recordset($3::json) AS r(seq int, year int, month int, memo text, day smallint, note text, corrects int)`,
      [gid, seq, JSON.stringify(entries.map((e) => ({ seq: e.seq, year: e.year, month: e.month, memo: e.memo, day: e.day == null ? null : e.day, note: e.note || null, corrects: e.corrects || null })))]);
    const rows = [];
    for (const e of entries) toPence(e.lines).forEach(([account, amt, ref], i) => { const [sl, sid] = splitRef(ref); rows.push({ e: e.seq, n: i + 1, a: account, p: amt, s: sl, i: sid }); });
    await client.query(
      `INSERT INTO bank.journal_line (game_id, entry_seq, line_no, account, amount_pence, subledger, subledger_id)
       SELECT $1, r.e, r.n, r.a, r.p, r.s, r.i FROM json_to_recordset($2::json) AS r(e int, n int, a text, p bigint, s text, i int)`, [gid, JSON.stringify(rows)]);
  }

  if (cmd.type === 'resolve') {
    const card = before.card;
    await client.query(
      `INSERT INTO bank.decision (game_id, command_seq, card_id, kind, year, month, options, chosen, truth, shown, week, person_id, customer_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [gid, seq, card.id, card.kind, before.year, before.month,
        JSON.stringify(card.opts.map((o) => ({ k: o.k, l: o.l }))), cmd.k, JSON.stringify(card.h || {}), JSON.stringify((card.fields || []).map((f) => ({ l: f.l, v: f.v }))), before.weeks ? (card.wk || 0) : null,
        (decided.person = await upsertPerson(client, card.who, people)), (decided.customer = customerOf(state, card))]);
    for (const l of (result && result.lines) || [])
      await client.query('INSERT INTO bank.event (game_id, command_seq, year, month, kind, tone, text) VALUES ($1, $2, $3, $4, $5, $6, $7)',
        [gid, seq, before.year, before.month, 'outcome', l.tone || '', l.t]);
  }
  // cases the branch team decided by the standing instructions, and customers who walked out: no command of their own
  const auto = (state.queue || []).filter((c) => c.done && (c.staff || c.done === 'walked') && before.done && !before.done.has(c.id));
  for (const c of auto)
    await client.query(
      `INSERT INTO bank.decision (game_id, command_seq, card_id, kind, year, month, decided_by, options, chosen, truth, shown, week, person_id, customer_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [gid, seq, c.id, c.kind, state.year, Math.min(state.month, 11), c.staff ? 'staff' : 'clock',
        JSON.stringify(c.opts.map((o) => ({ k: o.k, l: o.l }))), c.done, JSON.stringify(c.h || {}), JSON.stringify((c.fields || []).map((f) => ({ l: f.l, v: f.v }))), state.weeks ? (c.wk || 0) : null,
        await upsertPerson(client, c.who, people), customerOf(state, c)]);
  if (cmd.type === 'closeMonth') {
    for (const l of (result && result.events) || [])
      await client.query('INSERT INTO bank.event (game_id, command_seq, year, month, kind, tone, text) VALUES ($1, $2, $3, $4, $5, $6, $7)',
        [gid, seq, before.year, before.month, 'month', l.tone || '', l.t]);
    await client.query(
      `INSERT INTO bank.position_snapshot (game_id, year, month, account, balance_pence)
       SELECT game_id, $2, $3, account, SUM(amount_pence) FROM bank.journal_line WHERE game_id = $1 GROUP BY game_id, account`,
      [gid, before.year, before.month]);
    await client.query(
      `INSERT INTO bank.regulatory_snapshot (game_id, year, month, capital_ratio, liquidity_ratio, trust, regulator, profit_pence)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [gid, before.year, before.month, facts.cap, facts.liq, facts.trust, facts.comp, Math.round(result.profit * PENCE_PER_K)]);
  }

  await syncBook(client, gid, before || { year: state.year, month: state.month }, state.loans || []);
  if (state.households && cmd.type === 'closeMonth') await syncHouseholds(client, gid, before, state.households, people);
  if (state.cast) await syncCustomers(client, gid, seq, before, state, people);
  await syncSettings(client, gid, seq, state, facts.settingsBefore || [], facts.settings || []);
  await linkCustomers(client, gid, cmd, before, state, decided);
  await syncFunding(client, gid, facts.instruments || []);
  if (facts.ambitions && before) await syncAmbitions(client, gid, before.year, facts.ambitions);
  if (cmd.type === 'closeMonth' && state.rivals) await syncRivals(client, gid, state);
  await syncAnalytics(client, gid, before || { year: state.year, month: state.month }, state, facts, cmd.type === 'closeMonth');
  if (state.growth && (cmd.type === 'closeMonth' || cmd.type === 'nextYear')) await syncGrowth(client, gid, before || { year: state.year, month: state.month }, state, cmd.type === 'closeMonth');
  if (state.ops && (cmd.type === 'closeMonth' || cmd.type === 'nextYear')) await syncOperations(client, gid, before || { year: state.year, month: state.month }, state, cmd.type === 'closeMonth');
  if (cmd.type === 'closeMonth' && state.px && state.px.hist.length) {
    const h = state.px.hist[state.px.hist.length - 1];
    await client.query('INSERT INTO bank.share_price (game_id, year, month, price, book_per_share, multiple) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING', [gid, h.y, h.m, h.price, h.book, h.mult]);
  }
  if ((state.swaps && state.swaps.length) || cmd.type === 'closeMonth' || cmd.type === 'nextYear') await syncHedges(client, gid, before, state);
  if (cmd.type === 'closeMonth') {
    const notional = (state.swaps || []).reduce((a, w) => a + w.n, 0);
    if (notional > 0 || state.collateral > 0)
      await client.query('INSERT INTO bank.hedge_position (game_id, year, month, notional_pence, mtm_pence, collateral_pence) VALUES ($1,$2,$3,$4,$5,$6)', [gid, before.year, before.month, pence(notional), pence(facts.mtm || 0), pence(state.collateral || 0)]);
    for (const r of (facts.ladder && facts.ladder.rows) || [])
      await client.query('INSERT INTO bank.liquidity_ladder (game_id, year, month, bucket, inflow_pence, outflow_pence, cover_pence) VALUES ($1,$2,$3,$4,$5,$6,$7)', [gid, before.year, before.month, r.key, pence(r.inflow), pence(r.outflow), pence(r.cover)]);
  }
  if (cmd.type === 'closeMonth') {
    for (const c of facts.cohorts)
      await client.query(
        `INSERT INTO bank.portfolio_cohort (game_id, year, month, product, risk_band, issued, loans, balance_pence, rate_pct, pd, lgd,
           expected_loss_pence, rwa_pence, current_pence, days_30_pence, days_60_pence, plan_pence)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
        [gid, before.year, before.month, c.product, c.band, c.issued, c.n, pence(c.bal), c.rate, c.pd, c.lgd, pence(c.expectedLoss), pence(c.rwa),
          pence(c.buckets.current), pence(c.buckets.d30), pence(c.buckets.d60), pence(c.buckets.plan)]);
  }

  const status = facts.over === 'done' || facts.over === 'resigned' ? 'finished' : facts.over ? 'failed' : 'active';
  await client.query(
    `INSERT INTO bank.game_state (game_id, seq, state) VALUES ($1, $2, $3)
     ON CONFLICT (game_id) DO UPDATE SET seq = EXCLUDED.seq, state = EXCLUDED.state, updated_at = now()`, [gid, seq, JSON.stringify(state)]);
  await client.query('UPDATE bank.game SET last_seq = $2, status = $3, updated_at = now() WHERE id = $1', [gid, seq, status]);
  return status;
}

function register(app, { pool, host }) {
  const auth = { preHandler: app.requireAuth };

  async function inTransaction(fn) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const r = await fn(client);
      await client.query('COMMIT');
      return r;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally { client.release(); }
  }

  app.post('/api/games', auth, async (req, reply) => {
    const p = req.player;
    const body = req.body || {};
    const opts = {};
    if (body.tutorial) opts.tutorial = true;
    if (body.scenario) opts.scenario = String(body.scenario);
    if (body.households && !opts.tutorial && !opts.scenario) opts.households = true;
    if (body.meetings && !opts.tutorial && !opts.scenario) opts.meetings = true;
    if (body.chiefExecutive && !opts.tutorial && !opts.scenario) opts.chiefExecutive = true;
    if (body.rivals && !opts.tutorial && !opts.scenario) opts.rivals = true;
    if (body.weeks && !opts.tutorial && !opts.scenario) opts.weeks = true;
    if (body.characters) opts.characters = true;
    if (body.accounts && body.characters && !opts.tutorial && !opts.scenario) opts.accounts = true;
    if ((body.difficulty === 'gentle' || body.difficulty === 'hard') && !opts.tutorial && !opts.scenario) opts.difficulty = body.difficulty;
    if (body.depth && !opts.tutorial && !opts.scenario) opts.depth = true;
    let seed = crypto.randomInt(1, 0x7fffffff), challenge = null;
    if (body.challenge){                       // the weekly challenge: this week's seed and the same options for everyone
      challenge = host.isoWeek(Date.now());
      for (const k of Object.keys(opts)) delete opts[k];
      Object.assign(opts, host.challengeOpts(), { challenge });
      seed = host.challengeSeed(challenge);
    }
    { const brand = host.cleanBrand(body.brand); if (brand) opts.brand = brand; }   // the bank's name and colours: cosmetic, so kept in the challenge too
    const cmd = { type: 'newGame', seed, opts };
    let out;
    try { out = host.apply(null, cmd); } catch (e) { throw new HttpError(422, 'bad_game', 'Could not start that game.'); }
    const game = await inTransaction(async (client) => {
      const g = (await client.query(
        `INSERT INTO bank.game (player_key, mode, scenario, tutorial, seed, engine_version, in_analysis, difficulty, weekly, characters, households, meetings, rivals, chief_executive, accounts, depth, challenge)
         VALUES ($1, 'branch', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id`,
        [p.player_key, opts.scenario || null, !!opts.tutorial, seed, host.version, !p.analysis_opt_out, opts.difficulty || 'standard',
          !!out.state.weeks, !!out.state.cast, !!out.state.households, !!out.state.meet, !!out.state.rivals, !!opts.chiefExecutive && !opts.tutorial && !opts.scenario, !!out.state.acc, !!out.state.depth, out.state.challenge || null])).rows[0];
      await persist(client, g, 1, cmd, { year: out.state.year, month: out.state.month, done: new Set() }, out);
      return g;
    });
    reply.code(201);
    return { id: game.id, seq: 1, seed, engineVersion: host.version, state: out.state, ...(challenge ? { challenge } : {}) };
  });

  // The weekly challenge: this week's seed (anyone may ask), and the best first-year rating of each player who has played it.
  // Players are shown only as "Banker" and four letters from a hash of their key; the caller's own row is marked.
  app.get('/api/challenge', async () => { const week = host.isoWeek(Date.now()); return { week, seed: host.challengeSeed(week), options: host.challengeOpts() }; });
  app.get('/api/challenge/leaderboard', async (req) => {
    const week = /^\d{4}-W\d{2}$/.test(String(req.query.week || '')) ? String(req.query.week) : host.isoWeek(Date.now());
    const me = req.player ? req.player.player_key : null;
    const { rows } = await pool.query(
      `WITH firsts AS (
         SELECT DISTINCT ON (y.game_id) g.player_key, y.letter, y.score, y.profit_pence
           FROM bank.year_result y JOIN bank.game g ON g.id = y.game_id
          WHERE g.challenge = $1 ORDER BY y.game_id, y.year)
       SELECT DISTINCT ON (player_key) player_key, letter, score, profit_pence FROM firsts ORDER BY player_key, score DESC`, [week]);
    rows.sort((a, b) => Number(b.score) - Number(a.score));
    const tag = (k) => 'Banker ' + crypto.createHash('sha256').update(String(k)).digest('hex').slice(0, 4).toUpperCase();
    return { week, players: rows.length, top: rows.slice(0, 20).map((r, i) => ({ rank: i + 1, name: tag(r.player_key), letter: r.letter, score: Math.round(Number(r.score) * 10) / 10, profitPence: Number(r.profit_pence), you: !!me && r.player_key === me })) };
  });

  app.get('/api/games', auth, async (req) => {
    const { rows } = await pool.query(
      `SELECT id, mode, scenario, tutorial, difficulty, status, last_seq AS seq, created_at, updated_at
         FROM bank.game WHERE player_key = $1 ORDER BY updated_at DESC LIMIT 50`, [req.player.player_key]);
    return { games: rows };
  });

  app.get('/api/games/:id', auth, async (req) => {
    const { rows } = await pool.query(
      `SELECT g.id, g.seed, g.engine_version, g.status, g.scenario, g.tutorial, s.seq, s.state
         FROM bank.game g JOIN bank.game_state s ON s.game_id = g.id
        WHERE g.id = $1 AND g.player_key = $2`, [req.params.id, req.player.player_key]);
    if (!rows[0]) throw new HttpError(404, 'not_found', 'No such game.');
    const r = rows[0];
    return { id: r.id, seed: r.seed, engineVersion: r.engine_version, status: r.status, seq: r.seq, state: r.state };
  });

  // The body carries the sequence number the client believes is next. A repeat or a gap is refused, so a retried
  // request cannot apply twice and commands always arrive in order.
  app.post('/api/games/:id/commands', auth, async (req) => {
    const body = req.body || {};
    const cmd = body.command && typeof body.command === 'object' ? cleanCommand(body.command) : null;
    if (!Number.isInteger(body.seq)) throw new HttpError(400, 'bad_command', 'Missing sequence number.');
    return inTransaction(async (client) => {
      const g = (await client.query(
        'SELECT id, last_seq, engine_version FROM bank.game WHERE id = $1 AND player_key = $2 FOR UPDATE', [req.params.id, req.player.player_key])).rows[0];
      if (!g) throw new HttpError(404, 'not_found', 'No such game.');
      if (g.engine_version !== host.version) throw new HttpError(409, 'engine_changed', 'This game was recorded with another engine version.');
      if (body.seq !== g.last_seq + 1) {
        const e = new HttpError(409, 'out_of_sequence', 'Out of sequence.'); e.extra = { expected: g.last_seq + 1 }; throw e;
      }
      const state = (await client.query('SELECT state FROM bank.game_state WHERE game_id = $1', [g.id])).rows[0].state;
      validate(state, cmd);
      const card = cmd.type === 'resolve' ? state.queue.find((x) => x.id === cmd.id) : null;
      const before = { year: state.year, month: state.month, card, weeks: !!state.weeks, regs: regularsBefore(state), loanIds: new Set((state.loans || []).map((l) => l.id)), done: new Set((state.queue || []).filter((c) => c.done).map((c) => c.id)) };
      let out;
      try { out = host.apply(state, cmd); } catch (e) { req.log.error(e); throw new HttpError(422, 'engine_error', 'The engine could not apply that command.'); }
      if (cmd.type === 'buy' && !out.result) throw new HttpError(422, 'cannot_buy', 'That cannot be bought now.');
      const status = await persist(client, g, body.seq, cmd, before, out);
      return { seq: body.seq, status, result: out.result, state: out.state };
    });
  });

  // Ledger view derived purely from the stored journal: the trial balance must always be zero.
  app.get('/api/games/:id/ledger', auth, async (req) => {
    const own = await pool.query('SELECT 1 FROM bank.game WHERE id = $1 AND player_key = $2', [req.params.id, req.player.player_key]);
    if (!own.rows[0]) throw new HttpError(404, 'not_found', 'No such game.');
    const { rows } = await pool.query(
      `SELECT l.account, a.name, SUM(l.amount_pence)::bigint AS pence
         FROM bank.journal_line l JOIN bank.gl_account a ON a.code = l.account
        WHERE l.game_id = $1 GROUP BY l.account, a.name ORDER BY l.account`, [req.params.id]);
    const total = rows.reduce((t, r) => t + Number(r.pence), 0);
    return { accounts: rows.map((r) => ({ account: r.account, name: r.name, pence: Number(r.pence) })), trialBalancePence: total };
  });

  // There is deliberately no route that deletes a game: games are never removed, by anyone.
}

module.exports = { register, toPence, validate, cleanCommand, upsertPerson, personRow };
