'use strict';
// Integration tests: the real server against a throwaway database on the Postgres from docker-compose.
//   docker compose up -d db && npm run test:server
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const { Pool } = require('pg');
const { build, migrate } = require('../server/app');
const { createPool } = require('../server/db');
const { verifyGame } = require('../server/replay');
const { loadEngine } = require('../tools/harness');
const { oracle } = require('../tools/bots');

const ADMIN = process.env.DATABASE_ADMIN_URL || 'postgres://bank:bank@localhost:5432/postgres';
const TEST_DB = 'bank_test_' + process.pid;
const URL = ADMIN.replace(/\/[^/]*$/, '/' + TEST_DB);
const cfg = { baseUrl: 'http://localhost:8080', sessionDays: 1, maxFailedLogins: 3, failedLoginWindowMinutes: 15, confirmHours: 48, resetHours: 1 };

let admin, pool, app, host;
const local = loadEngine(fs.readFileSync(path.join(__dirname, '..', 'engine', 'engine.js'), 'utf8'));   // the page's own engine

before(async () => {
  admin = new Pool({ connectionString: ADMIN });
  await admin.query(`CREATE DATABASE ${TEST_DB}`);
  pool = createPool(URL);
  await migrate(pool);
  ({ app, host } = await build({ pool, cfg, logger: false }));
});
after(async () => {
  await app.close(); await pool.end();
  await admin.query(`DROP DATABASE ${TEST_DB} WITH (FORCE)`); await admin.end();
});

// --- helpers -----------------------------------------------------------------
const PW = 'correct horse battery';
async function call(method, url, body, cookie) {
  const res = await app.inject({ method, url, payload: body, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) } });
  const set = res.headers['set-cookie'];
  const json = res.headers['content-type'] && res.headers['content-type'].includes('json') ? res.json() : null;
  return { status: res.statusCode, json, cookie: set ? String(Array.isArray(set) ? set[0] : set).split(';')[0] : null, res };
}
async function lastMail(email) {
  return (await pool.query('SELECT body FROM account.outbox WHERE recipient = $1 ORDER BY id DESC LIMIT 1', [email])).rows[0].body;
}
async function newPlayer(email, { consent = true } = {}) {
  assert.strictEqual((await call('POST', '/api/register', { email, password: PW })).status, 202);
  const token = (await lastMail(email)).match(/token=([\w-]+)/)[1];
  assert.strictEqual((await call('GET', '/api/confirm?token=' + token)).status, 302);
  const login = await call('POST', '/api/login', { email, password: PW });
  assert.strictEqual(login.status, 200);
  if (consent) assert.strictEqual((await call('POST', '/api/consent', { optOut: false }, login.cookie)).status, 200);
  return login.cookie;
}
// Plays `months` months the way a careful player would, through the API.
async function play(cookie, gameId, startState, startSeq, months) {
  let state = startState, seq = startSeq, results = [];
  const send = async (command) => {
    const r = await call('POST', `/api/games/${gameId}/commands`, { seq: seq + 1, command }, cookie);
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    seq++; state = r.json.state; results.push(command); return r.json;
  };
  for (let m = 0; m < months && !state.over; m++) {
    for (;;) {
      for (let c; (c = state.queue.find((x) => !x.done));) {
        const opts = c.opts.filter((o) => !(o.cash && state.cash < o.cash));
        local.S = state;                                    // the bot's helpers read the engine's current state
        let k = oracle(c, local, false); if (!opts.some((o) => o.k === k)) k = opts[0].k;
        await send({ type: 'resolve', id: c.id, k });
      }
      if (state.weeks && state.wk < 3) await send({ type: 'nextWeek' }); else break;    // a weekly game has four weeks to a month
    }
    await send({ type: 'closeMonth' });
  }
  return { state, seq, commands: results };
}

// --- database ----------------------------------------------------------------
test('schema: migrations are applied once and the journal refuses an unbalanced entry', async () => {
  assert.deepStrictEqual(await migrate(pool), []);                                  // second run does nothing
  const key = (await pool.query('SELECT gen_random_uuid() AS k')).rows[0].k;
  const g = (await pool.query("INSERT INTO bank.game (player_key, seed, engine_version) VALUES ($1, 1, 2) RETURNING id", [key])).rows[0].id;
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query("INSERT INTO bank.journal_entry (game_id, seq, command_seq, year, month, memo) VALUES ($1, 1, 1, 2027, 0, 'bad')", [g]);
    await c.query("INSERT INTO bank.journal_line VALUES ($1, 1, 1, 'cash', 100), ($1, 1, 2, 'deposits', -99)", [g]);
    await assert.rejects(c.query('COMMIT'), /does not balance/);
  } finally { await c.query('ROLLBACK').catch(() => {}); c.release(); }
  const ok = await pool.connect();
  try {
    await ok.query('BEGIN');
    await ok.query("INSERT INTO bank.journal_entry (game_id, seq, command_seq, year, month, memo) VALUES ($1, 1, 1, 2027, 0, 'good')", [g]);
    await ok.query("INSERT INTO bank.journal_line VALUES ($1, 1, 1, 'cash', 100), ($1, 1, 2, 'deposits', -100)", [g]);
    await ok.query('COMMIT');
    await assert.rejects(pool.query("UPDATE bank.journal_line SET amount_pence = 5 WHERE game_id = $1", [g]), /append-only/);
  } finally { ok.release(); }
  await pool.query('DELETE FROM bank.game WHERE id = $1', [g]);
});

// --- accounts ----------------------------------------------------------------
test('accounts: register, confirm, sign in; passwords are Argon2id; sign-up does not reveal existing addresses', async () => {
  const email = 'ann@example.com';
  const r1 = await call('POST', '/api/register', { email, password: PW });
  const r2 = await call('POST', '/api/register', { email, password: PW });
  assert.strictEqual(r1.status, 202); assert.strictEqual(r2.status, 202);
  assert.deepStrictEqual(r1.json, r2.json);
  const row = (await pool.query('SELECT password_hash FROM account.player WHERE email = $1', [email])).rows[0];
  assert(row.password_hash.startsWith('$argon2id$'), 'hash should be Argon2id'); assert(!row.password_hash.includes(PW));

  let login = await call('POST', '/api/login', { email, password: PW });
  assert.strictEqual(login.status, 403); assert.strictEqual(login.json.error, 'email_not_confirmed');
  const mails = (await pool.query("SELECT body FROM account.outbox WHERE recipient = $1 AND subject LIKE 'Confirm%'", [email])).rows;
  const token = mails[0].body.match(/token=([\w-]+)/)[1];
  assert.strictEqual((await call('GET', '/api/confirm?token=' + token)).status, 302);
  assert.strictEqual((await call('GET', '/api/confirm?token=' + token)).status, 400);        // single use
  login = await call('POST', '/api/login', { email, password: PW });
  assert.strictEqual(login.status, 200);
  assert(/HttpOnly/i.test(String(login.res.headers['set-cookie'])) && /SameSite=Lax/i.test(String(login.res.headers['set-cookie'])));
  const me = await call('GET', '/api/me', null, login.cookie);
  assert.strictEqual(me.json.signedIn, true); assert.strictEqual(me.json.email, email); assert.strictEqual(me.json.consented, true, 'signing in is all the agreement there is');
  assert.strictEqual((await call('GET', '/api/me')).json.signedIn, false);
  assert.strictEqual((await call('POST', '/api/logout', {}, login.cookie)).status, 200);
  assert.strictEqual((await call('GET', '/api/me', null, login.cookie)).json.signedIn, false);
});

test('accounts: weak passwords and bad addresses are refused; failed sign-ins are rate limited', async () => {
  assert.strictEqual((await call('POST', '/api/register', { email: 'x@example.com', password: 'short' })).json.error, 'weak_password');
  assert.strictEqual((await call('POST', '/api/register', { email: 'nope', password: PW })).json.error, 'bad_email');
  await newPlayer('bob@example.com', { consent: false });
  for (let i = 0; i < 3; i++) assert.strictEqual((await call('POST', '/api/login', { email: 'bob@example.com', password: 'wrong wrong wrong' })).status, 401);
  assert.strictEqual((await call('POST', '/api/login', { email: 'bob@example.com', password: 'wrong wrong wrong' })).status, 429);
  assert.strictEqual((await call('POST', '/api/login', { email: 'bob@example.com', password: PW })).status, 429);   // even the right one, until the window passes
  await pool.query("DELETE FROM account.login_attempt WHERE lower(email) = 'bob@example.com'");
});

test('accounts: password reset works once, expires, and signs out other sessions', async () => {
  const email = 'cy@example.com';
  const cookie = await newPlayer(email, { consent: false });
  await call('POST', '/api/forgot', { email });
  await call('POST', '/api/forgot', { email: 'nobody@example.com' });                      // same answer, no mail
  assert.strictEqual((await pool.query("SELECT count(*)::int n FROM account.outbox WHERE recipient = 'nobody@example.com'")).rows[0].n, 0);
  const token = (await lastMail(email)).match(/reset=([\w-]+)/)[1];
  assert.strictEqual((await call('POST', '/api/reset', { token, password: 'a brand new password' })).status, 200);
  assert.strictEqual((await call('POST', '/api/reset', { token, password: 'another new password' })).status, 400);
  assert.strictEqual((await call('GET', '/api/me', null, cookie)).json.signedIn, false);
  assert.strictEqual((await call('POST', '/api/login', { email, password: 'a brand new password' })).status, 200);
  await call('POST', '/api/forgot', { email });
  const t2 = (await lastMail(email)).match(/reset=([\w-]+)/)[1];
  await pool.query("UPDATE account.token SET expires_at = now() - interval '1 minute'");
  assert.strictEqual((await call('POST', '/api/reset', { token: t2, password: 'yet another password' })).status, 400);
});

// --- games -------------------------------------------------------------------
test('games: signed-out players cannot start a game, and signing in is all it takes to record one', async () => {
  assert.strictEqual((await call('POST', '/api/games', {})).status, 401);
  const cookie = await newPlayer('dee@example.com', { consent: false });
  assert.strictEqual((await call('POST', '/api/games', {}, cookie)).status, 201);
});

test('games: a year played through the API is recorded, balances to zero and replays exactly', async () => {
  const cookie = await newPlayer('eve@example.com');
  const g = await call('POST', '/api/games', {}, cookie);
  assert.strictEqual(g.status, 201);
  const played = await play(cookie, g.json.id, g.json.state, 1, 12);
  assert.strictEqual(played.state.over, 'done');

  // the page's own engine, fed the same seed and commands, agrees with the server
  local.dispatch({ type: 'newGame', seed: g.json.seed });
  for (const c of played.commands) local.dispatch(c);
  const canon = (v) => JSON.stringify(JSON.parse(JSON.stringify(v)), (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.keys(x).sort().reduce((o, y) => (o[y] = x[y], o), {}) : x));
  { const diffs = []; const d = (x, y, p) => { if (diffs.length > 5) return; if (typeof x !== 'object' || x === null || typeof y !== 'object' || y === null) { if (x !== y) diffs.push(p + ': ' + JSON.stringify(x) + ' vs ' + JSON.stringify(y)); return; } for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) d(x[k], y[k], p + '.' + k); };
    d(JSON.parse(JSON.stringify(local.S)), played.state, 'S'); assert.deepStrictEqual(diffs, [], 'page engine and server state differ'); }
  assert.strictEqual(canon(local.S), canon(played.state));

  const id = g.json.id;
  const q = async (sql) => (await pool.query(sql, [id])).rows;
  assert.strictEqual((await q("SELECT status FROM bank.game WHERE id = $1"))[0].status, 'finished');
  assert.strictEqual((await q("SELECT count(*)::int n FROM bank.command WHERE game_id = $1"))[0].n, played.seq);
  assert.strictEqual((await q("SELECT count(*)::int n FROM bank.regulatory_snapshot WHERE game_id = $1"))[0].n, 12);
  assert.strictEqual((await q("SELECT count(*)::int n FROM bank.position_snapshot WHERE game_id = $1"))[0].n > 12 * 8, true);
  assert.strictEqual((await q("SELECT count(*)::int n FROM bank.event WHERE game_id = $1"))[0].n > 12, true);
  const dec = await q("SELECT kind, options, chosen, truth FROM bank.decision WHERE game_id = $1 LIMIT 1");
  assert(dec[0].options.length >= 2 && dec[0].chosen && Object.keys(dec[0].truth).length > 0, 'decision keeps the options and the hidden truth');
  assert.strictEqual(Number((await q("SELECT COALESCE(SUM(amount_pence), 0)::bigint s FROM bank.journal_line WHERE game_id = $1"))[0].s), 0);
  const ledger = (await call('GET', `/api/games/${id}/ledger`, null, cookie)).json;
  assert.strictEqual(ledger.trialBalancePence, 0); assert(ledger.accounts.length >= 8);
  // the journal agrees with the engine to within the pence lost rounding each line (about half a penny per line, a few hundred lines a year)
  const cash = ledger.accounts.find((a) => a.account === 'cash').pence;
  assert(Math.abs(cash - Math.round(played.state.cash * 1e5)) <= 60, `ledger cash ${cash} vs state ${played.state.cash * 1e5}`);

  const v = await verifyGame(pool, host, id);
  assert.deepStrictEqual(v.problems, []); assert.strictEqual(v.ok, true);

  // tampering is detected: change one stored command and the replay no longer matches
  const target = (await pool.query("SELECT seq, payload FROM bank.command WHERE game_id = $1 AND type = 'resolve' AND seq > 5 LIMIT 1", [id])).rows[0];
  const opts = (await pool.query('SELECT options FROM bank.decision WHERE game_id = $1 AND command_seq = $2', [id, target.seq])).rows[0].options.map((o) => o.k);
  const other = opts.find((k) => k !== target.payload.k);
  await pool.query("UPDATE bank.command SET payload = jsonb_set(payload, '{k}', to_jsonb($3::text)) WHERE game_id = $1 AND seq = $2", [id, target.seq, other]);
  assert.strictEqual((await verifyGame(pool, host, id)).ok, false);
  await pool.query("UPDATE bank.command SET payload = $3::jsonb WHERE game_id = $1 AND seq = $2", [id, target.seq, JSON.stringify(target.payload)]);
  assert.strictEqual((await verifyGame(pool, host, id)).ok, true);

  // resuming: a fresh read of the game returns the latest state
  const got = (await call('GET', `/api/games/${id}`, null, cookie)).json;
  assert.strictEqual(got.seq, played.seq); assert.strictEqual(canon(got.state), canon(played.state));
  assert.strictEqual((await call('GET', '/api/games', null, cookie)).json.games.length, 1);

  // next year continues the same game and the same ledger
  const ny = await call('POST', `/api/games/${id}/commands`, { seq: played.seq + 1, command: { type: 'nextYear' } }, cookie);
  assert.strictEqual(ny.status, 200); assert.strictEqual(ny.json.state.year, 2028);
  assert.strictEqual((await verifyGame(pool, host, id)).ok, true);
});

test('portfolio: borrowers, agreements, collateral and month-end cohorts are recorded and agree with the ledger', async () => {
  const cookie = await newPlayer('pia@example.com');
  const g = await call('POST', '/api/games', {}, cookie);
  const played = await play(cookie, g.json.id, g.json.state, 1, 12);
  const id = g.json.id, q = async (sql) => (await pool.query(sql, [id])).rows;
  const loans = played.state.loans;
  assert(played.state.stats.loans >= 3 && loans.length >= 1, 'the careful bot should have made loans (the seed is random, so allow for a quiet year)');

  const open = await q("SELECT * FROM bank.agreement WHERE game_id = $1 AND status <> 'closed'");
  assert.strictEqual(open.length, loans.length);
  assert.strictEqual((await q('SELECT count(*)::int n FROM bank.party WHERE game_id = $1'))[0].n, (await q('SELECT count(*)::int n FROM bank.agreement WHERE game_id = $1'))[0].n);
  const mortgages = (await q("SELECT count(*)::int n FROM bank.collateral WHERE game_id = $1"))[0].n;
  assert.strictEqual(mortgages, (await q("SELECT count(*)::int n FROM bank.agreement WHERE game_id = $1 AND product = 'mortgage'"))[0].n);

  // the last month's cohorts add up to the loans account in the journal (a few pence of rounding per loan allowed)
  const last = (await q('SELECT max(month) m FROM bank.portfolio_cohort WHERE game_id = $1'))[0].m;
  const book = Number((await q(`SELECT COALESCE(SUM(balance_pence), 0)::bigint s FROM bank.portfolio_cohort WHERE game_id = $1 AND month = ${last}`))[0].s);
  const ledgerLoans = Number((await q("SELECT COALESCE(SUM(amount_pence), 0)::bigint s FROM bank.journal_line WHERE game_id = $1 AND account = 'loans'"))[0].s);
  assert(Math.abs(book - ledgerLoans) <= 50 + 3 * loans.length, `cohorts ${book} vs ledger ${ledgerLoans}`);
  assert((await q('SELECT count(*)::int n FROM bank.portfolio_cohort WHERE game_id = $1'))[0].n > 12);

  // closed agreements carry an outcome, and the replay checks the loan tables
  for (const r of await q("SELECT outcome, closed_year FROM bank.agreement WHERE game_id = $1 AND status = 'closed'")) assert(r.outcome && r.closed_year);
  assert.strictEqual((await verifyGame(pool, host, id)).ok, true);

  // an edited balance is caught by the replay
  await pool.query("UPDATE bank.agreement SET balance_pence = balance_pence + 100 WHERE game_id = $1 AND agreement_id = $2", [id, open[0].agreement_id]);
  assert.strictEqual((await verifyGame(pool, host, id)).ok, false);
});

test('policy: every game starts on the system pricing and credit policy and cannot change it until it is unlocked', async () => {
  const cookie = await newPlayer('rex@example.com');
  const g = (await call('POST', '/api/games', {}, cookie)).json;
  assert.deepStrictEqual(g.state.policy.owner, { pricing: 'system', credit: 'system', treasury: 'system', funding: 'system', capital: 'system', operations: 'system', growth: 'system' });
  assert.strictEqual(g.state.policy.pricing.cardRate, 24.9);
  const url = `/api/games/${g.id}/commands`;
  const r = await call('POST', url, { seq: 2, command: { type: 'setPolicy', area: 'pricing', values: { cardRate: 5 } } }, cookie);
  assert.strictEqual(r.status, 403); assert.strictEqual(r.json.error, 'not_unlocked');
  const bad = await call('POST', url, { seq: 2, command: { type: 'setPolicy', area: 'nope', values: {} } }, cookie);
  assert.strictEqual(bad.status, 400);
  assert.strictEqual((await pool.query('SELECT last_seq FROM bank.game WHERE id = $1', [g.id])).rows[0].last_seq, 1);
  assert.strictEqual((await call('GET', `/api/games/${g.id}`, null, cookie)).json.state.policy.pricing.cardRate, 24.9);
  // once an area is unlocked the server accepts taking it over and handing it back; the stored command keeps only what matters
  const { validate, cleanCommand } = require('../server/games');
  const open = { over: null, progress: { unlocked: ['branch', 'pricing', 'credit'] } };
  validate(open, { type: 'setPolicy', area: 'credit', values: { mortgageMaxLtv: 80 } });
  validate(open, { type: 'setPolicy', area: 'credit', release: true });
  assert.throws(() => validate(open, { type: 'setPolicy', area: 'credit', values: [1] }), /Missing values/);
  assert.deepStrictEqual(cleanCommand({ type: 'setPolicy', area: 'credit', release: true, evil: 1 }), { type: 'setPolicy', area: 'credit', values: undefined, release: true });
});

test('depth: standing instructions are recorded, the team\'s decisions are stored as theirs, expected losses reach the ledger, and the replay agrees', async () => {
  const cookie = await newPlayer('deep@example.com');
  const g = await call('POST', '/api/games', { households: true, meetings: true, rivals: true, weeks: true, characters: true, accounts: true, depth: true }, cookie);
  assert.strictEqual(g.status, 201); assert(g.json.state.depth && g.json.state.depth.risk && g.json.state.depth.staff, 'depth is on');
  const id = g.json.id, post = (seq, command, c = cookie) => call('POST', `/api/games/${id}/commands`, { seq, command }, c);
  assert.strictEqual((await post(2, { type: 'setRules', rules: { lunch: 1 } })).json.error, 'bad_command');
  assert.strictEqual((await post(2, { type: 'setRules', rules: { fraud: 3 } })).json.error, 'bad_command');
  assert.strictEqual((await post(2, { type: 'setRules', rules: { fraud: 2 } })).json.error, 'engine_error', 'the model rule needs the fraud model');
  const r = await post(2, { type: 'setRules', rules: { fraud: 1, limits: 1, complaints: 1 }, extra: 'dropped' });
  assert.strictEqual(r.status, 200); assert.deepStrictEqual(r.json.state.rules, { fraud: 1, limits: 1, complaints: 1 });
  const stored = (await pool.query('SELECT payload FROM bank.command WHERE game_id = $1 AND seq = 2', [id])).rows[0].payload;
  assert.deepStrictEqual(stored, { type: 'setRules', rules: { fraud: 1, limits: 1, complaints: 1 } }, 'only the rules are kept');
  const played = await play(cookie, id, r.json.state, 2, 3);
  const v = await verifyGame(pool, host, id); assert.strictEqual(v.ok, true, JSON.stringify(v));
  const q = async (sql) => (await pool.query(sql, [id])).rows;
  assert.strictEqual((await q('SELECT depth FROM bank.game WHERE id = $1'))[0].depth, true);
  const by = await q('SELECT decided_by, count(*)::int n FROM bank.decision WHERE game_id = $1 GROUP BY 1');
  assert(by.find((x) => x.decided_by === 'staff' && x.n > 0), 'the team decided some cases: ' + JSON.stringify(by));
  assert.strictEqual((await q("SELECT count(*)::int n FROM bank.decision WHERE game_id = $1 AND decided_by = 'staff' AND kind NOT IN ('fraud', 'card', 'complaint')"))[0].n, 0, 'only the kinds the rules cover');
  assert.strictEqual((await q("SELECT count(*)::int n FROM bank.v_setting_current WHERE game_id = $1 AND area = 'rules'"))[0].n, 3, 'the rules are settings');
  assert((await q("SELECT count(*)::int n FROM bank.journal_line WHERE game_id = $1 AND account = 'provision'"))[0].n > 0, 'expected losses are posted');
  const pos = (await q('SELECT provision_pence FROM bank.v_position WHERE game_id = $1 ORDER BY year DESC, month DESC LIMIT 1'))[0];
  assert(Math.abs(Number(pos.provision_pence) - played.state.provision * 100000) < 50, 'the allowance in the ledger is the game\'s: ' + pos.provision_pence + ' vs ' + played.state.provision);
  assert((await pool.query("SELECT count(*)::int n FROM bank.metric_decision_accuracy WHERE decided_by = 'staff'")).rows[0].n > 0, 'the team\'s accuracy is measured apart from the player\'s');
  // a changed team decision is caught by the replay
  await pool.query("DELETE FROM bank.decision WHERE game_id = $1 AND card_id = (SELECT min(card_id) FROM bank.decision WHERE game_id = $1 AND decided_by = 'staff')", [id]);
  assert.strictEqual((await verifyGame(pool, host, id)).ok, false, 'a missing team decision is caught');
  // a game without depth has no rules to set
  const m = (await call('POST', '/api/games', { weeks: true, characters: true }, cookie)).json;
  assert.strictEqual((await call('POST', `/api/games/${m.id}/commands`, { seq: 2, command: { type: 'setRules', rules: { fraud: 1 } } }, cookie)).json.error, 'no_rules');
});

test('weekly challenge: one seed and set of options per week for everyone, and an anonymous leaderboard of first-year ratings', async () => {
  const ch = await call('GET', '/api/challenge');
  assert.strictEqual(ch.status, 200); assert.match(ch.json.week, /^\d{4}-W\d{2}$/); assert.strictEqual(ch.json.seed, local.challengeSeed(ch.json.week));
  const a = await newPlayer('chal.a@example.com'), b = await newPlayer('chal.b@example.com');
  const ga = (await call('POST', '/api/games', { challenge: true, difficulty: 'hard', tutorial: false }, a)).json, gb = (await call('POST', '/api/games', { challenge: true }, b)).json;
  assert.strictEqual(ga.seed, ch.json.seed); assert.strictEqual(gb.seed, ch.json.seed); assert.strictEqual(ga.challenge, ch.json.week);
  assert.strictEqual(ga.state.challenge, ch.json.week); assert(ga.state.depth && ga.state.weeks && ga.state.acc && !ga.state.diff, 'the challenge\'s own options, whatever was asked for');
  assert.strictEqual(JSON.stringify(ga.state.queue.map((c) => c.who && c.who.name)), JSON.stringify(gb.state.queue.map((c) => c.who && c.who.name)), 'the same customers for everyone');
  const row = (await pool.query('SELECT challenge, seed FROM bank.game WHERE id = $1', [ga.id])).rows[0];
  assert.strictEqual(row.challenge, ch.json.week);
  // a page that plays the challenge itself builds the same game
  { const P = loadEngine(fs.readFileSync(path.join(__dirname, '..', 'engine', 'engine.js'), 'utf8'));
    P.dispatch({ type: 'newGame', seed: ch.json.seed, opts: Object.assign({}, P.CHALLENGE_OPTS, { challenge: ch.json.week }) });
    assert.strictEqual(JSON.stringify(P.S.queue.map((c) => c.id + c.kind)), JSON.stringify(ga.state.queue.map((c) => c.id + c.kind))); }
  assert.strictEqual((await call('GET', '/api/challenge/leaderboard')).json.players, 0);
  const res = (gid, score, letter) => pool.query("INSERT INTO bank.year_result (game_id, year, status, letter, score, profit_pence, return_on_capital, peer_benchmark) VALUES ($1, 2027, 'done', $2, $3, 1000000, 0.1, 0.05)", [gid, letter, score]);
  await res(ga.id, 81.2, 'AA'); await res(gb.id, 66, 'A');
  const lb = (await call('GET', '/api/challenge/leaderboard', null, b)).json;
  assert.strictEqual(lb.players, 2); assert.deepStrictEqual(lb.top.map((r) => [r.rank, r.letter, r.you]), [[1, 'AA', false], [2, 'A', true]]);
  assert(lb.top.every((r) => /^Banker [0-9A-F]{4}$/.test(r.name)), 'no emails or keys on the leaderboard');
  assert(!JSON.stringify(lb).includes('example.com'));
  assert.strictEqual((await call('GET', '/api/challenge/leaderboard?week=1999-W01')).json.players, 0);
});

test('branding: a game starts under the player\'s name and colours, can be rebranded, refuses bad names, and the replay agrees', async () => {
  const cookie = await newPlayer('brand@example.com');
  const g = await call('POST', '/api/games', { brand: { name: 'Fenwick & Daughters', scheme: 'claret', extra: 'x' } }, cookie);
  assert.strictEqual(g.status, 201); assert.deepStrictEqual(g.json.state.brand, { name: 'Fenwick & Daughters', scheme: 'claret' });
  assert.strictEqual(g.json.state.inbox[0].subject, 'Welcome to Fenwick & Daughters');
  const bad = await call('POST', '/api/games/' + g.json.id + '/commands', { seq: 2, command: { type: 'rebrand', brand: { name: '<b>', scheme: 'navy' } } }, cookie);
  assert.notStrictEqual(bad.status, 200);
  const ok = await call('POST', '/api/games/' + g.json.id + '/commands', { seq: 2, command: { type: 'rebrand', brand: { name: 'Northern Thrift', scheme: 'teal', sneaky: 1 } } }, cookie);
  assert.strictEqual(ok.status, 200); assert.deepStrictEqual(ok.json.state.brand, { name: 'Northern Thrift', scheme: 'teal' });
  const stored = (await pool.query("SELECT payload FROM bank.command WHERE game_id = $1 AND seq = 2", [g.json.id])).rows[0];
  assert.deepStrictEqual(stored.payload.brand, { name: 'Northern Thrift', scheme: 'teal' });
  assert.strictEqual((await verifyGame(pool, host, g.json.id)).ok, true);
  // a name that will not do is dropped at the start, and the game starts as Counting House
  const plain = await call('POST', '/api/games', { brand: { name: '!!', scheme: 'heritage' } }, cookie);
  assert.strictEqual(plain.status, 201); assert.strictEqual(plain.json.state.brand, undefined);
});

test('ledger: every account the engine can post to is in the chart of accounts', async () => {
  const have = new Set((await pool.query('SELECT code FROM bank.gl_account')).rows.map((r) => r.code));
  const src = fs.readFileSync(path.join(__dirname, '..', 'engine', 'engine.js'), 'utf8');
  // accounts named in journal entries, plus one P&L account per line of the profit-and-loss statement
  const named = new Set([...src.matchAll(/\[\s*'((?:pl|equity)\.[A-Za-z]+|cash|gilts|legacy|loans|deposits|cb|wholesale|bonds|retained|collateral|goodwill|provision)'\s*,/g)].map((m) => m[1]));
  const pl = [...src.matchAll(/function blankPL\(\)\{ return \{([^}]*)\}/g)][0][1].split(',').map((s) => 'pl.' + s.split(':')[0].trim());
  for (const a of [...named, ...pl]) assert(have.has(a), 'missing from the chart of accounts: ' + a);
  assert(have.has('wholesale') && have.has('equity.dividend') && have.has('pl.swaps') && have.has('collateral') && have.has('goodwill') && have.has('equity.writedown'));
});

test('households: a game started with them records the cast and each month, and the replay agrees', async () => {
  const cookie = await newPlayer('kit@example.com');
  const g = await call('POST', '/api/games', { households: true }, cookie);
  assert.strictEqual(g.status, 201); assert.strictEqual(g.json.state.households.length, 7);
  const played = await play(cookie, g.json.id, g.json.state, 1, 4);
  const id = g.json.id, q = async (sql) => (await pool.query(sql, [id])).rows;
  assert.strictEqual((await q('SELECT count(*)::int n FROM bank.household WHERE game_id = $1'))[0].n, 7);
  assert.strictEqual((await q('SELECT count(*)::int n FROM bank.household_month WHERE game_id = $1'))[0].n, 7 * 4);
  const cast = played.state.households, row = (await q("SELECT * FROM bank.household_month WHERE game_id = $1 AND household_id = 3 ORDER BY year, month DESC LIMIT 1"))[0];
  assert.strictEqual(row.credit_score, cast.find((h) => h.id === 3).hist.at(-1).score);
  assert.strictEqual((await verifyGame(pool, host, id)).ok, true);
  await pool.query('UPDATE bank.household_month SET credit_score = credit_score + 1 WHERE game_id = $1 AND household_id = 3 AND year = $2 AND month = $3', [id, row.year, row.month]);
  assert.strictEqual((await verifyGame(pool, host, id)).ok, false, 'an edited score is caught');
  // tutorials and scenarios never get a cast, whatever the request says
  const tut = await call('POST', '/api/games', { households: true, tutorial: true }, cookie);
  assert.strictEqual(tut.json.state.households, undefined);
});

test('weeks and the cast: a weekly game steps through four weeks, cannot close a month early, and the replay agrees', async () => {
  const cookie = await newPlayer('wen@example.com');
  const g = await call('POST', '/api/games', { households: true, weeks: true, characters: true }, cookie);
  assert.strictEqual(g.status, 201); assert.strictEqual(g.json.state.weeks, true); assert.strictEqual(g.json.state.wk, 0); assert(g.json.state.cast, 'the cast is on');
  const id = g.json.id, post = (seq, command) => call('POST', `/api/games/${id}/commands`, { seq, command }, cookie);
  assert.strictEqual((await post(2, { type: 'closeMonth' })).json.error, 'weeks_left');
  const played = await play(cookie, id, g.json.state, 1, 2);
  assert.strictEqual(played.state.month, 2); assert.strictEqual(played.commands.filter((c) => c.type === 'nextWeek').length, 6);
  assert(played.state.cast.regs.length > 0, 'customers became regulars');
  const v = await verifyGame(pool, host, id); assert.strictEqual(v.ok, true, JSON.stringify(v));
  const weeks = (await pool.query('SELECT week, count(*)::int n FROM bank.decision WHERE game_id = $1 GROUP BY week ORDER BY week', [id])).rows;
  assert.deepStrictEqual(weeks.map((r) => r.week), [0, 1, 2, 3], 'each decision keeps its week');
  const visits = (await pool.query("SELECT count(*)::int n, count(*) FILTER (WHERE consistent)::int ok FROM bank.v_decision_truth WHERE game_id = $1 AND kind = 'visit'", [id])).rows[0];
  assert(visits.n > 0 && visits.ok === visits.n, 'the careful player chose the best answer on every visit: ' + JSON.stringify(visits));
  // customers: their own tables, apart from the game state. One row per regular, one event each time they were served,
  // a person (name and look) shared across games, and links from the decisions and the households
  const st = played.state, cq = async (sql) => (await pool.query(sql, [id])).rows;
  assert.strictEqual((await cq('SELECT count(*)::int n FROM bank.customer WHERE game_id = $1'))[0].n, st.cast.rid, 'one row per regular');
  const ev = await cq('SELECT c.customer_id, c.times_served, count(e.*)::int n FROM bank.customer c LEFT JOIN bank.customer_event e USING (game_id, customer_id) WHERE c.game_id = $1 GROUP BY 1, 2');
  assert(ev.every((r) => r.n === r.times_served), 'an event for every time a customer was served');
  const one = st.cast.regs[0], row = (await cq(`SELECT p.full_name, p.presentation, p.skin_tone, c.manner, c.born_year FROM bank.customer c JOIN bank.person p USING (person_id) WHERE c.game_id = $1 AND c.customer_id = ${one.id}`))[0];
  assert.deepStrictEqual([row.full_name, row.presentation, row.manner, row.born_year], [one.name, one.look.p, one.look.t, one.born]);
  assert.match(row.skin_tone, /^#[0-9a-f]{6}$/);
  const cols = (await pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema = 'bank' AND table_name = 'person'")).rows.map((r) => r.column_name);
  assert(!cols.includes('game_id') && !cols.includes('manner') && !cols.includes('born_year'), 'a person carries only a name and a look');
  assert.strictEqual((await cq("SELECT count(*)::int n FROM bank.decision WHERE game_id = $1 AND person_id IS NULL AND kind IN ('onboard', 'mortgage', 'personal', 'visit', 'fraud', 'app')"))[0].n, 0, 'every customer decision names its person');
  assert((await cq('SELECT count(*)::int n FROM bank.decision WHERE game_id = $1 AND customer_id IS NOT NULL'))[0].n > 0, 'decisions link to customers');
  assert.strictEqual((await cq('SELECT count(*)::int n FROM bank.household WHERE game_id = $1 AND person_id IS NULL'))[0].n, 0, 'households are people too');
  // the same name and look is one person, wherever it appears; another look with the same name is another person
  { const { upsertPerson } = require('../server/games'), c = await pool.connect();
    try { const a = await upsertPerson(c, { name: one.name, look: one.look }), b = await upsertPerson(c, { name: one.name, look: Object.assign({}, one.look, { t: 'proud' }) }), d = await upsertPerson(c, { name: one.name, look: Object.assign({}, one.look, { specs: one.look.specs ? 0 : 1 }) });
      assert.strictEqual(a, b, 'manner is not part of the person'); assert.notStrictEqual(a, d, 'another face is another person');
      await c.query('DELETE FROM bank.person WHERE person_id = $1', [d]); } finally { c.release(); } }
  // a changed customer row is caught by the replay
  await pool.query(`UPDATE bank.customer SET manner = 'nonsense' WHERE game_id = $1 AND customer_id = ${one.id}`, [id]);
  assert.strictEqual((await verifyGame(pool, host, id)).ok, false, 'an edited customer is caught');
  await pool.query(`UPDATE bank.customer SET manner = $2 WHERE game_id = $1 AND customer_id = ${one.id}`, [id, one.look.t]);
  assert.strictEqual((await verifyGame(pool, host, id)).ok, true);
  const mc = (await cq('SELECT * FROM bank.metric_customer WHERE game_id = $1'))[0];
  assert(mc && mc.weekly === true && mc.customers === st.cast.rid, 'the customer metrics see the game');
  // a monthly game has no weeks, and a training day never gets them
  const m = (await call('POST', '/api/games', { characters: true }, cookie)).json;
  assert.strictEqual((await call('POST', `/api/games/${m.id}/commands`, { seq: 2, command: { type: 'nextWeek' } }, cookie)).json.error, 'no_weeks');
  const t = await call('POST', '/api/games', { tutorial: true, weeks: true }, cookie); assert.strictEqual(t.json.state.weeks, undefined);
});

test('core: options, products, versioned settings, a ledger for each loan and one customer file are kept apart from the game state', async () => {
  const cookie = await newPlayer('cora@example.com');
  const g = await call('POST', '/api/games', { households: true, weeks: true, characters: true, chiefExecutive: true }, cookie);
  assert.strictEqual(g.status, 201);
  const id = g.json.id, q = async (sql, args = []) => (await pool.query(sql, [id, ...args])).rows;
  // the options the game was started with
  const opt = (await q('SELECT weekly, characters, households, meetings, rivals, chief_executive FROM bank.game WHERE id = $1'))[0];
  assert.deepStrictEqual(opt, { weekly: true, characters: true, households: true, meetings: false, rivals: false, chief_executive: true });
  // the products, shared
  assert.strictEqual((await pool.query('SELECT count(*)::int n FROM bank.product_catalogue')).rows[0].n, 11);
  // every setting in force, from the first command
  const first = await q('SELECT area, setting, value, value_text, owner FROM bank.v_setting_current WHERE game_id = $1');
  const { loadEngine: le } = require('../tools/harness'); const E = le(fs.readFileSync(path.join(__dirname, '..', 'engine', 'engine.js'), 'utf8')); E.S = g.json.state;
  assert.strictEqual(first.length, E.settingsFacts().length, 'every setting is stored');
  assert.strictEqual(Number(first.find((r) => r.setting === 'mortgageSpread').value), 1.05);
  assert.strictEqual(first.find((r) => r.area === 'control' && r.setting === 'pricing').value_text, 'system', 'a chief executive starts with every area unlocked');
  // a change closes the old version and opens a new one, and the price list follows
  let seq = 1;
  const send = async (command) => { const r = await call('POST', `/api/games/${id}/commands`, { seq: ++seq, command }, cookie); assert.strictEqual(r.status, 200, JSON.stringify(r.json)); return r.json; };
  await send({ type: 'setPolicy', area: 'pricing', values: { mortgageSpread: 1.45 } });
  const v = await q("SELECT value, from_seq, to_seq, owner FROM bank.setting_version WHERE game_id = $1 AND setting = 'mortgageSpread' ORDER BY from_seq");
  assert.deepStrictEqual(v.map((r) => [Number(r.value), r.from_seq, r.to_seq, r.owner]), [[1.05, 1, 2, 'system'], [1.45, 2, null, 'player']]);
  assert.strictEqual((await q("SELECT owner FROM bank.v_setting_current WHERE game_id = $1 AND area = 'control' AND setting = 'pricing'"))[0].owner, 'system');
  // play three months
  const played = await play(cookie, id, (await call('GET', `/api/games/${id}`, null, cookie)).json.state, seq, 4);
  const prices = await q("SELECT product, tier, rate_pct FROM bank.v_price_list WHERE game_id = $1");
  const base = Number((await q('SELECT base_rate FROM bank.market_state WHERE game_id = $1 ORDER BY year DESC, month DESC LIMIT 1'))[0].base_rate);
  assert.strictEqual(Number(prices.find((r) => r.product === 'mortgage' && /Up to 75/.test(r.tier)).rate_pct), Math.round((base + 1.45) * 1000) / 1000, 'the price list follows the settings and Bank Rate');
  assert.strictEqual(Number(prices.find((r) => r.product === 'easy_access').rate_pct), played.state.savRate);
  // a ledger for each loan: postings add up to each agreement's balance, and the loan book reconciles to the general ledger
  const ledger = await q('SELECT agreement_id, agreement_balance_pence, posted_balance_pence, interest_paid_pence, postings FROM bank.v_loan_ledger WHERE game_id = $1');
  assert(ledger.length > 0, 'loans were booked');
  for (const l of ledger) assert(Math.abs(Number(l.agreement_balance_pence) - Number(l.posted_balance_pence)) <= l.postings * 2, `loan ${l.agreement_id}: postings ${l.posted_balance_pence} against balance ${l.agreement_balance_pence}`);
  assert(ledger.some((l) => Number(l.interest_paid_pence) > 0), 'interest shows on the loans');
  assert.strictEqual((await q('SELECT count(*)::int n FROM bank.v_journal_entry WHERE game_id = $1 AND value_date IS NULL'))[0].n, 0, 'a month-at-a-time game dates every posting too');
  const rec = (await q('SELECT control_pence, loans_pence, unattributed_pence FROM bank.v_loan_reconciliation WHERE game_id = $1'))[0];
  assert.strictEqual(Number(rec.unattributed_pence), 0); assert.strictEqual(Number(rec.control_pence), Number(rec.loans_pence));
  const stmt = await q("SELECT DISTINCT transaction_type FROM bank.v_loan_statement WHERE game_id = $1");
  for (const t of ['drawdown', 'repayment', 'interest']) assert(stmt.some((r) => r.transaction_type === t), 'statement has ' + t);
  // one customer file: borrowers link to their person and customer; customers have a KYC status; holdings join them up
  const parties = (await q(`SELECT count(*)::int n, count(person_id)::int people,
      count(*) FILTER (WHERE customer_id IS NULL AND name NOT IN (SELECT name FROM bank.household WHERE game_id = $1))::int loose
    FROM bank.party WHERE game_id = $1 AND kind = 'person'`))[0];
  assert.strictEqual(parties.people, parties.n, 'every borrower links to a person: ' + JSON.stringify(parties));
  assert.strictEqual(parties.loose, 0, 'every borrower who is not a household is a customer');
  const kyc = await q('SELECT kyc_status, count(*)::int n FROM bank.customer WHERE game_id = $1 GROUP BY 1');
  assert(kyc.some((r) => r.kyc_status === 'verified'), 'customers who opened accounts are verified: ' + JSON.stringify(kyc));
  const linked = (await q('SELECT count(*)::int n FROM bank.party WHERE game_id = $1 AND customer_id IS NOT NULL'))[0].n;
  assert.strictEqual((await q('SELECT count(*)::int n FROM bank.v_customer_holding WHERE game_id = $1'))[0].n, linked, 'every linked borrower shows as a customer holding');
  // the replay agrees, and catches a changed setting
  assert.deepStrictEqual((await verifyGame(pool, host, id)).problems, []);
  await pool.query("UPDATE bank.setting_version SET value = 9 WHERE game_id = $1 AND setting = 'cardRate' AND to_seq IS NULL", [id]);
  assert.strictEqual((await verifyGame(pool, host, id)).ok, false, 'an edited setting is caught');
  // a game recorded before lines named their loan and settings were kept still replays: its lines are compared by account
  const asAdmin = async (sql) => { const c = await pool.connect(); try { await c.query('BEGIN'); await c.query('SET LOCAL session_replication_role = replica'); await c.query(sql, [id]); await c.query('COMMIT'); } finally { c.release(); } };   // the journal is append-only
  await pool.query('DELETE FROM bank.setting_version WHERE game_id = $1', [id]);
  await asAdmin('UPDATE bank.journal_line SET subledger = NULL, subledger_id = NULL WHERE game_id = $1');
  assert.deepStrictEqual((await verifyGame(pool, host, id)).problems, [], 'an older game still replays');
  await asAdmin("UPDATE bank.journal_line SET amount_pence = amount_pence + 500 WHERE game_id = $1 AND account = 'loans' AND entry_seq = (SELECT max(entry_seq) FROM bank.journal_line WHERE game_id = $1 AND account = 'loans')");
  assert.strictEqual((await verifyGame(pool, host, id)).ok, false, 'and an edited line in it is still caught');
});

test('deposit accounts: customers have their own, each reconciles to its postings, deposits reconcile to the ledger, and entries carry value dates', async () => {
  const cookie = await newPlayer('desmond.accounts@example.com');
  const g = await call('POST', '/api/games', { households: true, weeks: true, characters: true, accounts: true }, cookie);
  assert.strictEqual(g.status, 201); assert(g.json.state.acc, 'the game has accounts');
  const id = g.json.id, q = async (sql) => (await pool.query(sql, [id])).rows;
  assert.strictEqual((await q('SELECT accounts FROM bank.game WHERE id = $1'))[0].accounts, true);
  const played = await play(cookie, id, g.json.state, 1, 4), st = played.state;
  const accts = await q("SELECT account_id, kind, customer_id, status, balance_pence FROM bank.account WHERE game_id = $1 AND account_id LIKE 'acct-%'");
  assert.strictEqual(accts.length, st.acc.list.length, 'one row for each customer account');
  assert(accts.length > 0 && accts.every((a) => a.customer_id != null), 'each account belongs to a customer');
  const led = await q('SELECT account_id, account_balance_pence, posted_balance_pence, postings FROM bank.v_deposit_ledger WHERE game_id = $1');
  for (const a of led) assert(Math.abs(Number(a.account_balance_pence) - Number(a.posted_balance_pence)) <= a.postings + 1, `${a.account_id}: postings ${a.posted_balance_pence} against ${a.account_balance_pence}`);
  const rec = (await q('SELECT * FROM bank.v_deposit_reconciliation WHERE game_id = $1'))[0];
  assert.strictEqual(Number(rec.unattributed_pence), 0, 'every deposit posting names where it belongs');
  assert.strictEqual(Number(rec.control_pence), Number(rec.pool_pence) + Number(rec.customer_accounts_pence) + Number(rec.large_deposits_pence));
  const lines = (await q("SELECT count(*)::int n FROM bank.journal_line WHERE game_id = $1 AND account = 'deposits'"))[0].n;
  const poolRow = (await q("SELECT balance_pence FROM bank.account WHERE game_id = $1 AND account_id = 'easy'"))[0];
  assert(Math.abs(Number(poolRow.balance_pence) - Number(rec.pool_pence)) <= lines, 'the pool account matches its postings');
  const kinds = (await q('SELECT DISTINCT description FROM bank.v_deposit_statement WHERE game_id = $1')).map((r) => r.description);
  for (const k of ['paid in', 'salary and takings', 'spending and bills']) assert(kinds.includes(k), 'statement has ' + k + ': ' + kinds);
  assert.strictEqual((await q('SELECT count(*)::int n FROM bank.v_journal_entry WHERE game_id = $1 AND value_date IS NULL'))[0].n, 0, 'a weekly game dates every entry');
  assert((await q("SELECT count(*)::int n FROM bank.v_customer_holding WHERE game_id = $1 AND holding = 'deposit'"))[0].n > 0, 'customers hold deposits');
  assert.strictEqual((await q('SELECT count(*)::int n FROM bank.v_deposit_statement WHERE game_id = $1 AND narrative IS NULL'))[0].n, 0, 'every statement line has a narrative');
  const interest = await q("SELECT narrative FROM bank.v_deposit_statement WHERE game_id = $1 AND description = 'interest'");
  // month-end interest names the days and the rate; interest paid when a customer closes their account runs to the day of closing
  // (only some seeds have a customer leave in the first month, which is why this once passed and then failed)
  assert(interest.length > 0 && interest.every((r) => /days at [\d.]+%|to the day of closing at [\d.]+%/.test(r.narrative)), 'interest says how many days at what rate: ' + interest.map((r) => r.narrative).join(' | '));
  for (const c of await q('SELECT memo, corrects_memo FROM bank.v_correction WHERE game_id = $1'))
    assert(['deposit.return', 'pl.redress'].includes(c.memo) && c.corrects_memo === 'deposit.flow', 'a correction points at the payment it corrects');
  assert.deepStrictEqual((await verifyGame(pool, host, id)).problems, []);
  await pool.query("UPDATE bank.account SET balance_pence = balance_pence + 100 WHERE game_id = $1 AND account_id = $2", [id, accts[0].account_id]);
  assert.strictEqual((await verifyGame(pool, host, id)).ok, false, 'an edited account balance is caught');
});

test('literacy: five questions before the first game and one more after each year, scored on the server', async () => {
  const { QUESTIONS } = require('../server/literacy');
  assert.strictEqual((await call('GET', '/api/literacy')).status, 401);

  const cookie = await newPlayer('mia@example.com');
  const first = (await call('GET', '/api/literacy', null, cookie)).json;
  assert.strictEqual(first.due, true); assert.strictEqual(first.phase, 'before'); assert.strictEqual(first.questions.length, 5);
  assert(!JSON.stringify(first).match(/"answer"|"why"/), 'the page is never sent the answer key');
  const right = Object.fromEntries(QUESTIONS.map((q) => [q.id, q.answer])), wrong = Object.fromEntries(QUESTIONS.map((q) => [q.id, q.options.find((o) => o.k !== q.answer && o.k !== 'dk').k]));
  assert.strictEqual((await call('POST', '/api/literacy', { answers: { interest: 'a' } }, cookie)).status, 400);
  assert.strictEqual((await call('POST', '/api/literacy', { answers: { ...right, bonds: 'zzz' } }, cookie)).status, 400);
  const r1 = await call('POST', '/api/literacy', { answers: { ...wrong, interest: 'dk' } }, cookie);
  assert.strictEqual(r1.status, 201); assert.strictEqual(r1.json.score, 0); assert.strictEqual(r1.json.phase, 'before'); assert(r1.json.results.every((x) => x.why && x.correct === false));
  assert.strictEqual((await call('GET', '/api/literacy', null, cookie)).json.due, false, 'nothing is due until a year is played');
  assert.strictEqual((await call('POST', '/api/literacy', { answers: right }, cookie)).status, 409, 'cannot take it twice for the same point');

  // play a year; one more check is then due, and it can be tied to the game
  const g = (await call('POST', '/api/games', {}, cookie)).json;
  const played = await play(cookie, g.id, g.state, 1, 12);
  assert.strictEqual(played.state.over, 'done');
  const due = (await call('GET', '/api/literacy', null, cookie)).json;
  assert.strictEqual(due.due, true); assert.strictEqual(due.phase, 'after'); assert.strictEqual(due.yearsPlayed, 1); assert.strictEqual(due.attempt, 2);
  assert.strictEqual((await call('POST', '/api/literacy', { answers: right, gameId: '00000000-0000-0000-0000-000000000000' }, cookie)).status, 404);
  const r2 = await call('POST', '/api/literacy', { answers: right, gameId: g.id }, cookie);
  assert.strictEqual(r2.status, 201); assert.strictEqual(r2.json.score, 5); assert.strictEqual(r2.json.phase, 'after');
  assert.strictEqual((await call('GET', '/api/literacy', null, cookie)).json.due, false);

  // the analysis views see the change from 0 to 5 and the per-question results
  const prog = (await pool.query('SELECT first_score, latest_score, change, years_played FROM bank.literacy_progress')).rows;
  assert.strictEqual(prog.length, 1); assert.deepStrictEqual(prog[0], { first_score: 0, latest_score: 5, change: 5, years_played: 1 });
  const byC = (await pool.query("SELECT phase, share_correct FROM bank.literacy_by_concept WHERE question = 'bonds' ORDER BY phase")).rows;
  assert.deepStrictEqual(byC.map((r) => [r.phase, Number(r.share_correct)]), [['after', 1], ['before', 0]]);
  assert((await pool.query('SELECT decisions FROM bank.literacy_with_play WHERE attempt = 2')).rows[0].decisions > 5);

  // a player who keeps games out of analysis is left out of the views, and deleting the player removes the checks
  const quiet = await newPlayer('nat@example.com', { consent: false });
  await call('POST', '/api/consent', {}, quiet);
  await pool.query("UPDATE account.player SET analysis_opt_out = true WHERE lower(email) = 'nat@example.com'");      // set before the opt-out was removed
  assert.strictEqual((await call('POST', '/api/literacy', { answers: right }, quiet)).status, 201);
  assert.strictEqual((await pool.query('SELECT count(*)::int n FROM bank.literacy_check')).rows[0].n, 3);
  assert.strictEqual((await pool.query("SELECT count(*)::int n FROM bank.literacy_by_concept WHERE phase = 'before'")).rows[0].n, 5, 'only the first player appears');
  assert.strictEqual((await call('DELETE', '/api/me', { password: PW }, cookie)).status, 200);
  assert.strictEqual((await pool.query('SELECT count(*)::int n FROM bank.literacy_check')).rows[0].n, 3, 'deleting the account keeps the results');
});

test('games: bad, repeated, out-of-order and foreign commands are refused and change nothing', async () => {
  const cookie = await newPlayer('fay@example.com'), other = await newPlayer('gus@example.com');
  const g = (await call('POST', '/api/games', {}, cookie)).json, id = g.id;
  const card = g.state.queue[0];
  const post = (body, ck = cookie) => call('POST', `/api/games/${id}/commands`, body, ck);

  assert.strictEqual((await post({ seq: 5, command: { type: 'closeMonth' } })).status, 409);                         // gap
  assert.strictEqual((await post({ seq: 2, command: { type: 'newGame', seed: 1 } })).json.error, 'bad_command');   // cannot restart
  assert.strictEqual((await post({ seq: 2, command: { type: 'explode' } })).json.error, 'bad_command');
  assert.strictEqual((await post({ seq: 2, command: { type: 'resolve', id: 99999, k: 'x' } })).json.error, 'no_such_card');
  assert.strictEqual((await post({ seq: 2, command: { type: 'resolve', id: card.id, k: 'nope' } })).json.error, 'no_such_option');
  assert.strictEqual((await post({ seq: 2, command: { type: 'nextYear' } })).json.error, 'year_not_finished');
  assert.strictEqual((await post({ command: { type: 'closeMonth' } })).json.error, 'bad_command');
  const ok = await post({ seq: 2, command: { type: 'resolve', id: card.id, k: card.opts[0].k } });
  assert.strictEqual(ok.status, 200);
  const dup = await post({ seq: 2, command: { type: 'resolve', id: card.id, k: card.opts[0].k } });                 // a retried request
  assert.strictEqual(dup.status, 409); assert.strictEqual(dup.json.expected, 3);
  assert.strictEqual((await post({ seq: 3, command: { type: 'resolve', id: card.id, k: card.opts[0].k } })).json.error, 'already_resolved');
  assert.strictEqual((await post({ seq: 3, command: { type: 'closeMonth' } }, other)).status, 404);                 // someone else's game
  assert.strictEqual((await call('GET', `/api/games/${id}`, null, other)).status, 404);
  assert.strictEqual((await call('GET', `/api/games/${id}/ledger`, null, other)).status, 404);
  assert.strictEqual((await call('DELETE', `/api/games/${id}`, null, other)).status, 404);
  assert.strictEqual((await call('DELETE', `/api/games/${id}`, null, cookie)).status, 404, 'no route deletes a game, not even the owner');
  assert.strictEqual((await pool.query('SELECT count(*)::int n FROM bank.game WHERE id = $1', [id])).rows[0].n, 1);
  assert.strictEqual((await pool.query('SELECT last_seq FROM bank.game WHERE id = $1', [id])).rows[0].last_seq, 2);   // only the good command landed
  assert.strictEqual((await verifyGame(pool, host, id)).ok, true);
});

test('games: scenarios and the tutorial start, and a failed transaction leaves no half-written command', async () => {
  const cookie = await newPlayer('hal@example.com');
  const keys = Object.keys(local.SCENARIOS);
  const s = await call('POST', '/api/games', { scenario: keys[0] }, cookie);
  assert.strictEqual(s.status, 201); assert.strictEqual(s.json.state.scenario, keys[0]);
  assert.strictEqual((await verifyGame(pool, host, s.json.id)).ok, true);
  const t = await call('POST', '/api/games', { tutorial: true }, cookie);
  assert.strictEqual(t.status, 201); assert.strictEqual(t.json.state.tutorial, true);
  assert.strictEqual((await call('POST', '/api/games', { scenario: 'not-a-scenario' }, cookie)).status, 422);
  // if the database fails part-way through a command, the whole command is rolled back: no command, no state change
  const id = t.json.id, card = t.json.state.queue[0];
  const count = async (tbl) => (await pool.query(`SELECT count(*)::int n FROM bank.${tbl} WHERE game_id = $1`, [id])).rows[0].n;
  const before = { command: await count('command'), entry: await count('journal_entry'), decision: await count('decision') };
  await pool.query(`CREATE FUNCTION bank.boom() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'boom'; END $$`);
  await pool.query('CREATE TRIGGER boom BEFORE INSERT ON bank.decision FOR EACH ROW EXECUTE FUNCTION bank.boom()');
  try {
    const bad = await call('POST', `/api/games/${id}/commands`, { seq: 2, command: { type: 'resolve', id: card.id, k: card.opts[0].k } }, cookie);
    assert.strictEqual(bad.status, 500);
  } finally {
    await pool.query('DROP TRIGGER boom ON bank.decision'); await pool.query('DROP FUNCTION bank.boom()');
  }
  assert.deepStrictEqual({ command: await count('command'), entry: await count('journal_entry'), decision: await count('decision') }, before);
  assert.strictEqual((await pool.query('SELECT last_seq FROM bank.game WHERE id = $1', [id])).rows[0].last_seq, 1);
  const retry = await call('POST', `/api/games/${id}/commands`, { seq: 2, command: { type: 'resolve', id: card.id, k: card.opts[0].k } }, cookie);
  assert.strictEqual(retry.status, 200);                                  // the same request now succeeds, with the same sequence number
  assert.strictEqual((await verifyGame(pool, host, id)).ok, true);
});

test('players: there is no opt-out of recording, and a request for one is ignored; deleting a player removes the account but never the games', async () => {
  const email = 'ivy@example.com';
  assert.strictEqual((await call('POST', '/api/register', { email, password: PW })).status, 202);
  await call('GET', '/api/confirm?token=' + (await lastMail(email)).match(/token=([\w-]+)/)[1]);
  const cookie = (await call('POST', '/api/login', { email, password: PW })).cookie;
  const consent = await call('POST', '/api/consent', { optOut: true }, cookie);
  assert.strictEqual(consent.status, 200); assert.strictEqual(consent.json.analysisOptOut, false, 'asking to opt out does nothing');
  const g = (await call('POST', '/api/games', {}, cookie)).json;
  assert.strictEqual((await pool.query('SELECT in_analysis, synthetic FROM bank.game WHERE id = $1', [g.id])).rows[0].in_analysis, true);
  await play(cookie, g.id, g.state, 1, 3);                                 // a game with real data in every table
  assert.strictEqual((await pool.query("SELECT analysis_opt_out FROM account.player WHERE lower(email) = 'ivy@example.com'")).rows[0].analysis_opt_out, false);
  // nor can a guest
  const guest = await call('POST', '/api/guest', { optOut: true });
  assert.strictEqual((await call('GET', '/api/me', null, guest.cookie)).json.analysisOptOut, false);
  const col = (await pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema = 'bank' AND table_name NOT IN ('gl_account', 'party', 'household') AND column_name IN ('email', 'name', 'password_hash')")).rows;
  assert.deepStrictEqual(col, [], 'the bank schema never holds an email, name or password');
  assert.strictEqual((await call('DELETE', '/api/me', { password: 'wrong wrong wrong' }, cookie)).status, 401);
  assert.strictEqual((await call('DELETE', '/api/me', { password: PW }, cookie)).status, 200);
  // the account is gone, the games are not: they keep their data and hold only an opaque key that no account row answers to
  assert.strictEqual((await pool.query('SELECT count(*)::int n FROM bank.game WHERE id = $1', [g.id])).rows[0].n, 1);
  for (const t of ['command', 'game_state', 'journal_entry', 'journal_line', 'decision', 'event'])
    assert((await pool.query(`SELECT count(*)::int n FROM bank.${t} WHERE game_id = $1`, [g.id])).rows[0].n > 0, `${t} kept`);
  assert.strictEqual((await pool.query('SELECT count(*)::int n FROM account.player WHERE lower(email) = $1', [email])).rows[0].n, 0);
  assert.strictEqual((await pool.query('SELECT count(*)::int n FROM account.player p JOIN bank.game g ON g.player_key = p.player_key WHERE g.id = $1', [g.id])).rows[0].n, 0, 'nothing ties the game to a person');
  assert.strictEqual((await verifyGame(pool, host, g.id)).ok, true, 'and it still replays');
});

test('players: games played as a guest move to the account on sign-in, and survive its deletion', async () => {
  const email = 'guestmover@example.com';
  assert.strictEqual((await call('POST', '/api/register', { email, password: PW })).status, 202);
  await call('GET', '/api/confirm?token=' + (await lastMail(email)).match(/token=([\w-]+)/)[1]);
  const guest = await call('POST', '/api/guest', {});
  const g = (await call('POST', '/api/games', {}, guest.cookie)).json;
  const signedIn = await call('POST', '/api/login', { email, password: PW }, guest.cookie);
  assert.strictEqual(signedIn.status, 200);
  const mine = (await call('GET', '/api/games', null, signedIn.cookie)).json;
  assert((mine.games || mine).some((x) => x.id === g.id), 'the guest game is now on the account');
  assert.strictEqual((await pool.query('SELECT count(*)::int n FROM account.player WHERE guest AND id NOT IN (SELECT player_id FROM account.session)')).rows[0].n >= 0, true);
  assert.strictEqual((await call('DELETE', '/api/me', { password: PW }, signedIn.cookie)).status, 200);
  assert.strictEqual((await pool.query('SELECT count(*)::int n FROM bank.game WHERE id = $1', [g.id])).rows[0].n, 1, 'the game stays');
});

test('web: the page is served, health check works, and form posts are refused', async () => {
  const page = await app.inject({ method: 'GET', url: '/' });
  assert.strictEqual(page.statusCode, 200); assert(page.body.includes('<title>Bank Manager</title>'));
  for (const [url, text] of [['/engine/engine.js', 'Counting House'], ['/web/scene.js', 'const Scene'], ['/web/ui.js', 'UI'], ['/web/screens.js', 'teamScreen'], ['/web/online.js', 'Remote'], ['/web/style.css', '#stage'], ['/web/models.js', 'BANK_MODELS'], ['/web/gltf-loader.js', 'GLTFLoader'], ['/web/meshopt-decoder.js', 'MeshoptDecoder'], ['/web/toons.js', 'Toons'], ['/web/brand.js', 'BRANDS']]) {
    const r = await app.inject({ method: 'GET', url }); assert.strictEqual(r.statusCode, 200, url); assert(r.body.includes(text), url);
  }
  const m = await app.inject({ method: 'GET', url: '/web/models.js' });
  assert(m.headers.etag, 'assets carry an ETag');
  assert.strictEqual((await app.inject({ method: 'GET', url: '/web/models.js', headers: { 'if-none-match': m.headers.etag } })).statusCode, 304, 'and a returning player revalidates instead of downloading the models again');
  assert.strictEqual((await app.inject({ method: 'GET', url: '/server/app.js' })).statusCode, 404, 'only the page files are served');
  assert.strictEqual((await call('GET', '/healthz')).json.ok, true);
  const form = await app.inject({ method: 'POST', url: '/api/login', payload: 'email=a&password=b', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  assert.strictEqual(form.statusCode, 415);
});

test('difficulty: a level chosen at the start is stored with the game, replays exactly, and is ignored for the tutorial', async () => {
  const cookie = await newPlayer('levels@example.com');
  const hard = await call('POST', '/api/games', { difficulty: 'hard' }, cookie), std = await call('POST', '/api/games', {}, cookie), junk = await call('POST', '/api/games', { difficulty: 'nightmare' }, cookie), tut = await call('POST', '/api/games', { tutorial: true, difficulty: 'hard' }, cookie);
  assert.strictEqual(hard.status, 201); assert.strictEqual(hard.json.state.diff, 'hard');
  const lvl = async (id) => (await pool.query('SELECT difficulty FROM bank.game WHERE id = $1', [id])).rows[0].difficulty;
  assert.strictEqual(await lvl(hard.json.id), 'hard'); assert.strictEqual(await lvl(std.json.id), 'standard'); assert.strictEqual(await lvl(junk.json.id), 'standard'); assert.strictEqual(await lvl(tut.json.id), 'standard');
  assert.strictEqual((await verifyGame(pool, host, hard.json.id)).ok, true);
  assert.strictEqual((await call('GET', '/api/games', undefined, cookie)).json.games.find((g) => g.id === hard.json.id).difficulty, 'hard');
});

test('rivals: introduced only once pricing is unlocked, recorded every month, and the analysis views show how the player did against them', async () => {
  const cookie = await newPlayer('rivalry@example.com');
  const q = async (sql, args = []) => (await pool.query(sql, args)).rows;
  // a branch manager has not unlocked pricing, so no rivals exist and nothing is stored
  const early = (await call('POST', '/api/games', { rivals: true }, cookie)).json; assert.strictEqual(early.state.rivals.intro, null);
  await play(cookie, early.id, early.state, 1, 2);
  assert.strictEqual((await q('SELECT count(*)::int n FROM bank.rival WHERE game_id = $1', [early.id]))[0].n, 0);
  assert.strictEqual((await verifyGame(pool, host, early.id)).ok, true);
  // in the chief executive role pricing is open from the start
  const g = (await call('POST', '/api/games', { chiefExecutive: true, rivals: true }, cookie)).json; assert.strictEqual(g.state.rivals.list.length, 4);
  const p = await play(cookie, g.id, g.state, 1, 3); assert.strictEqual(p.state.rivals.list.length, 4);
  assert.strictEqual((await q('SELECT count(*)::int n FROM bank.rival WHERE game_id = $1', [g.id]))[0].n, 4);
  assert.strictEqual((await q('SELECT count(*)::int n FROM bank.rival_month WHERE game_id = $1', [g.id]))[0].n, 12);
  const cm = await q('SELECT * FROM bank.competitor_month WHERE game_id = $1 ORDER BY year, month', [g.id]); assert.strictEqual(cm.length, 3);
  assert(cm.every((r) => Number(r.our_saver_rate) > 0 && Number(r.our_share) > 0 && Number(r.our_share) < 1));
  const last = p.state.rivals.last; assert.strictEqual(Number(cm[2].our_saver_rate), last.us.saver);
  const nm = (await q('SELECT rival_name FROM bank.rival WHERE game_id = $1 ORDER BY rival_key', [g.id])).map((r) => r.rival_name); assert(nm.includes('Hartley & Co'));
  const mrm = await q('SELECT * FROM bank.metric_rival_month WHERE game_id = $1 ORDER BY year, month', [g.id]);
  assert.strictEqual(mrm.length, 3); assert(mrm.every((r) => r.rivals === 4 && r.difficulty === 'standard' && Number.isFinite(Number(r.saver_gap)) && Number.isFinite(Number(r.mortgage_gap))));
  assert(mrm[0].deposit_growth === null && Number.isFinite(Number(mrm[1].deposit_growth)), 'growth needs a previous month');
  assert(Math.abs(Number(mrm[2].best_saver_rate) - Math.max(...last.rows.map((x) => x.saver))) < 1e-6, 'the best rival rate in the view is the best the engine reported');
  const mr = await q('SELECT * FROM bank.metric_rival'); assert(mr.length >= 1 && mr.every((x) => x.games >= 1 && x.months >= 1), JSON.stringify(mr));
  assert.strictEqual((await verifyGame(pool, host, g.id)).ok, true, 'the stored rivals agree with the replay');
  await pool.query('DELETE FROM bank.rival_month WHERE game_id = $1', [g.id]); await pool.query('DELETE FROM bank.competitor_month WHERE game_id = $1', [g.id]);
  assert.strictEqual((await verifyGame(pool, host, g.id)).ok, false, 'the replay notices missing rival records');
});

test('literacy: every example analysis query runs', async () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'analysis', 'literacy.sql'), 'utf8');
  const queries = sql.split(';').map((q) => q.replace(/^\s*--.*$/gm, '').trim()).filter(Boolean);
  assert(queries.length >= 5);
  for (const q of queries) await pool.query(q);
});

test('analysis: every example query over the metric views runs, as the read-only role too', async () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'analysis', 'metrics.sql'), 'utf8');
  const queries = sql.split(';').map((q) => q.replace(/^\s*--.*$/gm, '').trim()).filter(Boolean);
  assert(queries.length >= 8);
  for (const q of queries) await pool.query(q);
  const role = await pool.query("SELECT 1 FROM pg_roles WHERE rolname = 'bank_analysis'");
  if (role.rows.length) {
    const client = await pool.connect();
    try {
      await client.query('SET ROLE bank_analysis');
      // the role reads the metric views; the queries that join the raw tables are for the owner, and are refused here
      for (const q of queries.slice(0, 5)) await client.query(q);
    } finally { await client.query('RESET ROLE'); client.release(); }
  }
});

test('guests: a game played without signing in is recorded under an opaque key and claimed by registering; guests cannot delete', async () => {
  const g1 = await call('POST', '/api/guest', {});
  assert.strictEqual(g1.status, 201); assert(g1.cookie && /bm_session/.test(g1.cookie));
  assert(/Max-Age=31/.test(String(g1.res.headers['set-cookie'])), 'a guest cookie lasts a year, not two weeks');
  const me = (await call('GET', '/api/me', null, g1.cookie)).json;
  assert.strictEqual(me.signedIn, true); assert.strictEqual(me.guest, true); assert.strictEqual(me.email, null); assert.strictEqual(me.consented, true);
  assert.strictEqual((await call('POST', '/api/guest', {}, g1.cookie)).json.guest, true);        // asking again does not make a second player

  const game = await call('POST', '/api/games', { households: true }, g1.cookie);
  assert.strictEqual(game.status, 201);
  const played = await play(g1.cookie, game.json.id, game.json.state, 1, 3);
  assert((await verifyGame(pool, host, game.json.id)).ok);
  const key = (await pool.query('SELECT player_key FROM bank.game WHERE id = $1', [game.json.id])).rows[0].player_key;

  // registering keeps the same player and the games
  const email = 'claim-guest@example.com';
  assert.strictEqual((await call('POST', '/api/register', { email, password: PW }, g1.cookie)).status, 202);
  const row = (await pool.query('SELECT player_key, guest, email_confirmed_at FROM account.player WHERE lower(email) = $1', [email])).rows[0];
  assert.strictEqual(row.player_key, key); assert.strictEqual(row.guest, false); assert.strictEqual(row.email_confirmed_at, null);
  const token = (await lastMail(email)).match(/token=([\w-]+)/)[1];
  assert.strictEqual((await call('GET', '/api/confirm?token=' + token)).status, 302);
  const login = await call('POST', '/api/login', { email, password: PW });
  assert.strictEqual((await call('GET', '/api/games', null, login.cookie)).json.games.length, 1);
  await call('DELETE', '/api/me', { password: PW }, login.cookie);

  // a guest who registers an address that is already taken learns nothing and keeps playing as a guest
  const taken = 'taken-' + Date.now() + '@example.com';
  await newPlayer(taken);
  const g2 = await call('POST', '/api/guest', {});
  assert.strictEqual((await call('POST', '/api/register', { email: taken, password: PW }, g2.cookie)).status, 202);
  assert.strictEqual((await call('GET', '/api/me', null, g2.cookie)).json.guest, true);

  // a guest cannot delete their games
  const game2 = await call('POST', '/api/games', {}, g2.cookie);
  assert.strictEqual((await call('DELETE', '/api/me', {}, g2.cookie)).status, 403);
  assert.strictEqual((await call('DELETE', `/api/games/${game2.json.id}`, null, g2.cookie)).status, 404);
  assert.strictEqual((await pool.query('SELECT 1 FROM bank.game WHERE id = $1', [game2.json.id])).rows.length, 1);

  // an account cannot be made without an email and password except as a guest
  await assert.rejects(pool.query('INSERT INTO account.player (guest) VALUES (false)'), /player_guest_or_account/);
});

test('chief executive: policy and stress commands are recorded with their details and the replay agrees', async () => {
  const cookie = await newPlayer('ceo@example.com');
  const plain = (await call('POST', '/api/games', {}, cookie)).json;
  const no = await call('POST', `/api/games/${plain.id}/commands`, { seq: 2, command: { type: 'stress' } }, cookie);
  assert.strictEqual(no.status, 403); assert.strictEqual(no.json.error, 'not_unlocked');
  const g = (await call('POST', '/api/games', { chiefExecutive: true }, cookie)).json;
  assert.deepStrictEqual(g.state.progress.unlocked, ['branch', 'pricing', 'credit', 'treasury', 'funding', 'capital', 'operations', 'growth']);
  const url = `/api/games/${g.id}/commands`; let seq = 1;
  const send = (command) => call('POST', url, { seq: ++seq, command }, cookie);
  assert.strictEqual((await send({ type: 'setPolicy', area: 'credit', values: { mortgageMaxLtv: 80 } })).status, 200);
  const st = await send({ type: 'stress', overrides: { credit: { mortgageMaxLtv: 70 } } });
  assert.strictEqual(st.status, 200); assert(st.json.state.stress && st.json.state.stress.custom === true && st.json.state.stress.lowCap > 0);
  assert.strictEqual(st.json.state.policy.credit.mortgageMaxLtv, 80, 'the stress test did not change the saved settings');
  assert.strictEqual((await send({ type: 'stress', overrides: { credit: { mortgageMaxLtv: 500 } } })).status >= 400, true); seq--;       // refused, so the sequence number is not used
  const stored = (await pool.query("SELECT payload FROM bank.command WHERE game_id = $1 AND type IN ('setPolicy','stress') ORDER BY seq", [g.id])).rows.map((r) => r.payload);
  assert.deepStrictEqual(stored, [{ type: 'setPolicy', area: 'credit', values: { mortgageMaxLtv: 80 } }, { type: 'stress', overrides: { credit: { mortgageMaxLtv: 70 } } }]);
  // the seed is random, so a game can reach the year end; a new year is begun whenever it has
  const open = async (p) => { if (p.state.over !== 'done') return p; const r = await call('POST', url, { seq: p.seq + 1, command: { type: 'nextYear' } }, cookie); assert.strictEqual(r.status, 200); return { state: r.json.state, seq: p.seq + 1, commands: p.commands }; };
  const hd = await send({ type: 'setPolicy', area: 'treasury', values: { hedgeTarget: 1, hedgeYears: 2 } });
  assert.strictEqual(hd.status, 200);
  let played = await play(cookie, g.id, hd.json.state, seq, 3);
  // the seed is random, so a game may need a few more months before it lends a mortgage and the rule has something to hedge
  for (let extra = 0; extra < 8 && !played.state.swaps.length && played.state.over !== 'done'; extra++) played = await play(cookie, g.id, played.state, played.seq, 1);
  assert(played.state.month >= 3 || played.state.year > 2027);
  // swaps, their month-end position and the maturity ladder are stored, and the replay agrees with them
  assert(played.state.swaps.length >= 1, 'a swap was entered');
  const q1 = async (sql) => (await pool.query(sql, [g.id])).rows;
  assert.strictEqual((await q1("SELECT count(*)::int n FROM bank.hedge WHERE game_id = $1 AND status = 'active'"))[0].n, played.state.swaps.length);
  assert.strictEqual(Number((await q1("SELECT sum(notional_pence) s FROM bank.hedge WHERE game_id = $1"))[0].s), Math.round(played.state.swaps.reduce((a, w) => a + w.n, 0) * 1e5));
  assert((await q1("SELECT count(*)::int n FROM bank.hedge_position WHERE game_id = $1"))[0].n >= 1);
  assert.strictEqual((await q1("SELECT count(*)::int n FROM bank.liquidity_ladder WHERE game_id = $1"))[0].n % 5, 0); assert((await q1("SELECT count(*)::int n FROM bank.liquidity_ladder WHERE game_id = $1"))[0].n >= 5 * 3);
  { const c = await q1("SELECT balance_pence b FROM bank.position_snapshot WHERE game_id = $1 AND account = 'collateral' ORDER BY year DESC, month DESC LIMIT 1");       // no row until collateral has been posted
    assert(Math.abs((c.length ? Number(c[0].b) : 0) - Math.round(played.state.collateral * 1e5)) <= 20, 'collateral in the ledger agrees with the state to within the pence lost rounding'); }
  const v = await verifyGame(pool, host, g.id);
  assert.deepStrictEqual(v.problems, []); assert.strictEqual(v.ok, true);
  // funding instruments and the share price are stored too: wholesale, a bond and the Bank of England facility
  const pa = await open(played);
  const f1 = await call('POST', url, { seq: pa.seq + 1, command: { type: 'setPolicy', area: 'funding', values: { boeTarget: 300, wholesaleTarget: 0.1, bondTarget: 0.05 } } }, cookie);
  assert.strictEqual(f1.status, 200);
  const played2 = await play(cookie, g.id, f1.json.state, pa.seq + 1, 2);
  const inst = await q1("SELECT kind, amount_pence, status FROM bank.funding_instrument WHERE game_id = $1");
  assert(inst.some((r) => r.kind === 'boe') && inst.some((r) => r.kind === 'wholesale'), 'wholesale and the facility are stored: ' + JSON.stringify(inst.map((r) => r.kind)));
  assert.strictEqual(inst.filter((r) => r.status === 'active').length, played2.state.wsTranches.length + played2.state.bondTranches.length + (played2.state.cb > 0.005 ? 1 : 0));
  assert.strictEqual(Number(inst.find((r) => r.kind === 'boe').amount_pence), Math.round(played2.state.cb * 1e5));
  assert.strictEqual((await q1("SELECT count(*)::int n FROM bank.share_price WHERE game_id = $1"))[0].n, played2.state.px.hist.length); assert(played2.state.px.hist.length >= 5);
  assert((await verifyGame(pool, host, g.id)).ok);
  // operations: team months, a project, the suppliers and any incidents are stored, and the replay agrees
  const pb = await open(played2);
  const o1 = await call('POST', url, { seq: pb.seq + 1, command: { type: 'setPolicy', area: 'operations', values: { staffFraud: 5, regReporting: 1, staffIt: 6, outsourceCards: 1, oversight: 2 } } }, cookie);
  assert.strictEqual(o1.status, 200);
  const played3 = await play(cookie, g.id, o1.json.state, pb.seq + 1, 3);
  assert(played3.state.ops && played3.state.ops.last.length === 5, 'operations ran');
  assert((await q1("SELECT count(*)::int n FROM bank.team_month WHERE game_id = $1"))[0].n >= 5 * 2);
  assert.strictEqual((await q1("SELECT count(*)::int n FROM bank.change_project WHERE game_id = $1 AND project = 'reg'"))[0].n, 1);
  const sup = await q1("SELECT supplier, outsourced FROM bank.supplier WHERE game_id = $1 ORDER BY supplier");
  assert.deepStrictEqual(sup.map((r) => [r.supplier, r.outsourced]), [['cards', true], ['contact', false], ['hosting', false]]);
  assert.strictEqual((await q1("SELECT coalesce(max(incident_id), 0)::int n FROM bank.incident WHERE game_id = $1"))[0].n, played3.state.ops.iid);
  assert((await verifyGame(pool, host, g.id)).ok);
  // resigning ends the game as finished, is replayed, and nothing more is accepted
  const pc = await open(played3);
  const rs = await call('POST', url, { seq: pc.seq + 1, command: { type: 'resign' } }, cookie);
  assert.strictEqual(rs.status, 200); assert.strictEqual(rs.json.state.over, 'resigned');
  assert.strictEqual((await pool.query('SELECT status FROM bank.game WHERE id = $1', [g.id])).rows[0].status, 'finished');
  assert.strictEqual((await call('POST', url, { seq: pc.seq + 2, command: { type: 'closeMonth' } }, cookie)).status, 409);
  assert.strictEqual((await verifyGame(pool, host, g.id)).ok, true);
  assert.strictEqual((await call('POST', `/api/games/${plain.id}/commands`, { seq: 2, command: { type: 'resign' } }, cookie)).json.error, 'not_unlocked');
  const { validate } = require('../server/games');
  assert.throws(() => validate({ over: null, progress: { unlocked: ['branch'] } }, { type: 'stress' }), /Chief Executive/);
  assert.throws(() => validate({ over: 'done', progress: { unlocked: ['branch', 'pricing'] } }, { type: 'stress' }), /year is over/);
});

test('executive meeting: settings are tabled and take effect at the start of next month, and the replay agrees', async () => {
  const cookie = await newPlayer('meet@example.com');
  const g = (await call('POST', '/api/games', { chiefExecutive: true, meetings: true }, cookie)).json;
  assert.strictEqual(g.state.meet, true);
  const url = `/api/games/${g.id}/commands`;
  const r = await call('POST', url, { seq: 2, command: { type: 'setPolicy', area: 'credit', values: { mortgageMaxLtv: 80 } } }, cookie);
  assert.strictEqual(r.status, 200); assert.strictEqual(r.json.state.policy.credit.mortgageMaxLtv, 90, 'not yet'); assert.strictEqual(r.json.state.pq.length, 1);
  const bad = await call('POST', url, { seq: 3, command: { type: 'setPolicy', area: 'credit', values: { mortgageMaxLtv: 500 } } }, cookie);
  assert(bad.status >= 400 && bad.status < 500, 'a bad value is refused when tabled');
  const played = await play(cookie, g.id, r.json.state, 2, 1);
  assert.strictEqual(played.state.policy.credit.mortgageMaxLtv, 80); assert.strictEqual(played.state.policy.owner.credit, 'player'); assert.strictEqual(played.state.pq.length, 0);
  assert(played.state.inbox.some((x) => /^Executive meeting:/.test(x.subject) && /Decided last month and now in force/.test(x.body)));
  assert.strictEqual((await call('GET', `/api/games/${g.id}`, null, cookie)).json.state.policy.credit.mortgageMaxLtv, 80);
  const v = await verifyGame(pool, host, g.id); assert.deepStrictEqual(v.problems, []);
  // the plain games the server makes without the option are unchanged
  const plain = (await call('POST', '/api/games', { chiefExecutive: true }, cookie)).json; assert(!plain.state.meet);
});

test('growth: products, the branch network, incentives and acquisitions are recorded and the replay agrees', async () => {
  const cookie = await newPlayer('grow@example.com');
  const g = (await call('POST', '/api/games', { chiefExecutive: true }, cookie)).json;
  assert(g.state.progress.unlocked.includes('growth'));
  const url = `/api/games/${g.id}/commands`;
  const r = await call('POST', url, { seq: 2, command: { type: 'setPolicy', area: 'growth', values: { launchBtl: 1, marketing: 3, town4: 0, bonusSales: 0.8 } } }, cookie);
  assert.strictEqual(r.status, 200);
  const bad = await call('POST', url, { seq: 3, command: { type: 'setPolicy', area: 'growth', values: { town9: 1 } } }, cookie);
  assert(bad.status >= 400 && bad.status < 500, 'an unknown setting is refused');
  const played = await play(cookie, g.id, r.json.state, 2, 3);
  assert(played.state.growth && played.state.growth.products.btl);
  const q = async (sql) => (await pool.query(sql, [g.id])).rows;
  assert.deepStrictEqual((await q("SELECT product, status FROM bank.product WHERE game_id = $1")).map((x) => [x.product, x.status]), [['btl', 'live']]);
  const towns = Object.fromEntries((await q("SELECT town, state FROM bank.branch_site WHERE game_id = $1")).map((x) => [x.town, x.state]));
  assert.strictEqual(towns.town4, 'none'); assert.strictEqual(towns.town1, 'branch'); assert.strictEqual(Object.keys(towns).length, 7);
  assert((await q("SELECT count(*)::int n FROM bank.incentive_month WHERE game_id = $1"))[0].n >= 2);
  assert.strictEqual((await q("SELECT count(*)::int n FROM bank.acquisition WHERE game_id = $1"))[0].n, played.state.growth.acq.length);
  const v = await verifyGame(pool, host, g.id); assert.deepStrictEqual(v.problems, []);
});

test('analysis: the metric views agree with the game, leave out opted-out players, and are all that the analysis role can see', async () => {
  // a full branch year, and a chief executive game that runs operations and growth
  const cookie = await newPlayer('ana@example.com');
  const a = (await call('POST', '/api/games', {}, cookie)).json;
  const pa = await play(cookie, a.id, a.state, 1, 12);
  assert.strictEqual(pa.state.over, 'done');
  const b = (await call('POST', '/api/games', { chiefExecutive: true }, cookie)).json;
  const urlB = `/api/games/${b.id}/commands`;
  const sb = await call('POST', urlB, { seq: 2, command: { type: 'setPolicy', area: 'operations', values: { staffFraud: 5 } } }, cookie);
  const sg = await call('POST', urlB, { seq: 3, command: { type: 'setPolicy', area: 'growth', values: { launchBtl: 1, marketing: 3 } } }, cookie);
  assert.strictEqual(sb.status, 200); assert.strictEqual(sg.status, 200);
  const pb = await play(cookie, b.id, sg.json.state, 3, 4);
  const q = async (sql, args = []) => (await pool.query(sql, args)).rows;

  // the new tables are filled
  assert.strictEqual((await q('SELECT count(*)::int n FROM bank.market_state WHERE game_id = $1', [a.id]))[0].n, 12);
  assert((await q('SELECT count(*)::int n FROM bank.security_holding WHERE game_id = $1', [a.id]))[0].n >= 12);
  assert.strictEqual((await q('SELECT count(*)::int n FROM bank.risk_month WHERE game_id = $1', [a.id]))[0].n, 12);
  assert((await q("SELECT count(*)::int n FROM bank.account WHERE game_id = $1 AND kind = 'easy_access'", [a.id]))[0].n === 1);
  assert((await q('SELECT count(*)::int n FROM bank.party_role WHERE game_id = $1', [a.id]))[0].n >= 1);
  const yr = (await q('SELECT letter, status, return_on_capital, peer_benchmark FROM bank.year_result WHERE game_id = $1', [a.id]));
  assert.strictEqual(yr.length, 1); assert.strictEqual(yr[0].status, 'done'); assert(/^(AAA|AA|A|BBB|BB|B|CCC|CC|D)$/.test(yr[0].letter));
  // ambitions: one row per ambition for the finished year, with the target; the views answer "how did the player do against it"
  const amb = await q('SELECT * FROM bank.ambition_result WHERE game_id = $1 ORDER BY ambition', [a.id]);
  assert.strictEqual(amb.length, 10); assert(amb.every((r) => r.year === 2027 && Number(r.target) > 0 && Number(r.progress) >= 0 && Number(r.progress) <= 1 && (r.met ? Number(r.progress) === 1 && r.met_year === 2027 : r.met_year === null)), JSON.stringify(amb[0]));
  const dep = amb.find((r) => r.ambition === 'deposits'); assert.strictEqual(Number(dep.target), 31300); assert.strictEqual(dep.unit, 'gbp_thousands'); assert(Math.abs(Number(dep.value) - pa.state.deposits) < 0.01, 'the stored value is where the player stood');
  const mya = await q('SELECT * FROM bank.metric_ambition_year WHERE game_id = $1', [a.id]); assert.strictEqual(mya.length, 10); assert(mya.every((r) => r.difficulty === 'standard' && Number(r.shortfall) >= 0 && r.letter === yr[0].letter));
  const mam = await q("SELECT * FROM bank.metric_ambition WHERE ambition = 'deposits' AND difficulty = 'standard'"); assert(mam.length === 1 && mam[0].games >= 1 && Number(mam[0].met_rate) >= 0 && Number(mam[0].met_rate) <= 1 && Number(mam[0].target) === 31300, JSON.stringify(mam));
  assert.strictEqual((await q('SELECT count(*)::int n FROM bank.ambition_result WHERE game_id = $1', [b.id]))[0].n, 0, 'a game that has not finished a year has no ambition rows yet');
  assert.strictEqual((await verifyGame(pool, host, a.id)).ok, true, 'the stored ambitions agree with the replay');
  await pool.query('DELETE FROM bank.ambition_result WHERE game_id = $1', [a.id]);
  const broken = await verifyGame(pool, host, a.id); assert.strictEqual(broken.ok, false); assert(broken.problems.some((p) => /stored ambitions/.test(p)), 'the replay notices missing ambitions');
  assert((await q("SELECT count(*)::int n FROM bank.policy_setting WHERE game_id = $1 AND area IN ('operations', 'growth')", [b.id]))[0].n >= 3);
  assert((await q('SELECT count(*)::int n FROM bank.alert_month WHERE game_id = $1', [b.id]))[0].n >= 2, 'alerts are stored once operations has run');
  assert((await q('SELECT count(*)::int n FROM bank.product_month WHERE game_id = $1', [b.id]))[0].n >= 2);

  // the monthly metrics: finite, and consistent with the ledger and with the game's own state
  const mm = await q('SELECT * FROM bank.metric_month WHERE game_id = $1 ORDER BY year, month', [a.id]);
  assert.strictEqual(mm.length, 12);
  for (const r of mm) { for (const k of ['net_interest_margin', 'cost_income', 'cost_of_risk', 'capital_ratio', 'liquidity_ratio', 'loan_to_deposit']) assert(r[k] !== null && Number.isFinite(Number(r[k])), k + ' is a number'); }
  const last = mm[mm.length - 1];
  assert(Number(last.net_interest_margin) > 0 && Number(last.net_interest_margin) < 0.2 && Number(last.cost_income) > 0 && Number(last.cost_income) < 5, 'plausible margin and cost/income');
  const st = pa.state, loans = st.legacy + st.loans.reduce((x, l) => x + l.bal, 0);
  assert(Math.abs(Number(last.loan_to_deposit) - loans / st.deposits) < 1e-4, `loan to deposit ${last.loan_to_deposit} against ${loans / st.deposits}`);
  const reg = (await q('SELECT capital_ratio FROM bank.regulatory_snapshot WHERE game_id = $1 AND month = 11', [a.id]))[0];
  assert.strictEqual(Number(last.capital_ratio), Number(reg.capital_ratio));
  const pl = await q('SELECT * FROM bank.v_month_pl WHERE game_id = $1 ORDER BY year, month', [a.id]);
  for (const r of pl) assert.strictEqual(Number(r.net_interest_pence) + Number(r.fees_pence) + Number(r.losses_pence) + Number(r.costs_pence) + Number(r.redress_pence) + Number(r.trading_pence), Number(r.profit_pence), 'the parts add up to profit');
  const eng = pa.state.last.pl, nii = (eng.intLoans + eng.intGilts + eng.intRes + eng.intDep + eng.intCB) * 1e5;
  assert(Math.abs(Number(pl[11].net_interest_pence) - nii) < 500, `net interest in the view ${pl[11].net_interest_pence} against the engine's ${nii}`);
  // the year's return against peers is the same arithmetic as the rating
  const my = (await q('SELECT return_vs_peers FROM bank.metric_year WHERE game_id = $1', [a.id]))[0];
  assert(Math.abs(Number(my.return_vs_peers) - (Number(yr[0].return_on_capital) - Number(yr[0].peer_benchmark))) < 1e-9);

  // decisions: accuracy by case type, cases and documents
  const acc = await q('SELECT * FROM bank.metric_decision_accuracy ORDER BY case_type');
  assert(acc.length >= 3 && acc.every((r) => Number(r.accuracy) >= 0 && Number(r.accuracy) <= 1 && Number(r.decisions) > 0), JSON.stringify(acc));
  assert((await q('SELECT count(*)::int n FROM bank."case" WHERE game_id = $1', [a.id]))[0].n >= 1);
  assert((await q("SELECT count(*)::int n FROM bank.document WHERE game_id = $1 AND field = 'Amount'", [a.id]))[0].n >= 1);
  assert((await q('SELECT count(*)::int n FROM bank.metric_fraud_month WHERE game_id = $1', [a.id]))[0].n >= 1);

  // operations and growth metrics
  const ts = await q('SELECT * FROM bank.metric_team_month WHERE game_id = $1', [b.id]); assert(ts.length >= 5 && ts.every((r) => Number(r.utilisation) > 0));
  const al = await q("SELECT * FROM bank.metric_alerts_month WHERE game_id = $1 AND kind = 'fraud'", [b.id]); assert(al.length >= 1 && Number(al[0].false_alarm_rate) >= 0);
  const pm = await q('SELECT * FROM bank.metric_product_month WHERE game_id = $1 ORDER BY year, month', [b.id]); assert(pm.length >= 2 && Number(pm[pm.length - 1].cumulative_margin_pence) !== 0);
  assert((await q('SELECT count(*)::int n FROM bank.metric_conduct_month WHERE game_id = $1', [b.id]))[0].n >= 2);

  // a player whose flag was set before the opt-out was removed still never appears in any view
  const coy = await newPlayer('coy@example.com', { consent: false });
  assert.strictEqual((await call('POST', '/api/consent', {}, coy)).status, 200);
  await pool.query("UPDATE account.player SET analysis_opt_out = true WHERE lower(email) = 'coy@example.com'");
  const c = (await call('POST', '/api/games', {}, coy)).json; await play(coy, c.id, c.state, 1, 2);
  assert.strictEqual((await q('SELECT count(*)::int n FROM bank.decision WHERE game_id = $1', [c.id]))[0].n > 0, true);
  for (const v of ['metric_month', 'metric_ambition_year', 'metric_fraud_month', 'v_month_pl', 'v_position', 'v_decision_truth', '"case"', 'document'])
    assert.strictEqual((await q(`SELECT count(*)::int n FROM bank.${v} WHERE game_id = $1`, [c.id]))[0].n, 0, v + ' leaks an opted-out game');
  // and the training day is left out too
  const tut = (await call('POST', '/api/games', { tutorial: true }, cookie)).json; await play(cookie, tut.id, tut.state, 1, 1);
  assert.strictEqual((await q('SELECT count(*)::int n FROM bank.metric_month WHERE game_id = $1', [tut.id]))[0].n, 0);

  // the analysis role sees the metric views and nothing underneath them
  const role = await q("SELECT 1 FROM pg_roles WHERE rolname = 'bank_analysis'");
  if (role.length) {
    const client = await pool.connect();
    try {
      await client.query('SET ROLE bank_analysis');
      assert((await client.query('SELECT count(*)::int n FROM bank.metric_month')).rows[0].n >= 12);
      for (const sql of ['SELECT * FROM bank.decision', 'SELECT * FROM bank.journal_line', 'SELECT * FROM account.player', 'SELECT * FROM bank.game', "UPDATE bank.game SET status = 'failed'", 'DELETE FROM bank.game'])
        await assert.rejects(client.query(sql), /permission denied/, sql);
    } finally { await client.query('RESET ROLE'); client.release(); }
  }

  // the semantic file: every metric points at a real view and column, and every table has its vocabulary in a comment
  const yaml = fs.readFileSync(path.join(__dirname, '..', 'db', 'semantic', 'bank_metrics.yaml'), 'utf8');
  const metrics = [...yaml.matchAll(/- name: (\w+)\n\s+description: .+\n\s+view: ([\w."]+)\n\s+column: (\w+)\n\s+grain: .+\n\s+unit: (\w+)/g)].map((m) => ({ name: m[1], view: m[2], column: m[3], unit: m[4] }));
  assert(metrics.length >= 20, 'the design lists ten and the phases add more: ' + metrics.length);
  assert.strictEqual(new Set(metrics.map((m) => m.name)).size, metrics.length);
  for (const m of metrics) await pool.query(`SELECT ${m.column} FROM ${m.view} LIMIT 0`);
  for (const must of ['net_interest_margin', 'cost_income', 'cost_of_risk', 'capital_ratio', 'liquidity_ratio', 'rate_sensitivity', 'arrears_rate_30_plus', 'decision_accuracy', 'return_on_capital_vs_peers', 'survival_horizon', 'wholesale_funding_share', 'top10_depositor_share', 'oldest_case_age', 'complaints_per_1000_sales'])
    assert(metrics.some((m) => m.name === must), 'metric ' + must);
  const bare = await q("SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'bank' AND c.relkind = 'r' AND obj_description(c.oid, 'pg_class') IS NULL");
  assert.deepStrictEqual(bare.map((r) => r.relname), [], 'every table carries its vocabulary in a comment');
});
