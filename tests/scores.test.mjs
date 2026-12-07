import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { onRequestPost as postScore, turnstileOk } from '../functions/api/scores.js';
import { onRequestPost as postRun } from '../functions/api/runs.js';
import { onRequestGet as getBoard } from '../functions/api/leaderboard.js';
import { GAMES, checkInputs } from '../functions/_shared/runs.js';

// Minimal D1 over node:sqlite: prepare/bind/first/all/run and a transactional batch.
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(new URL('../migrations/', import.meta.url)).sort()) {
    db.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8'));
  }
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    runSync: () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
    run: async () => stmt(sql, args).runSync(),
  });
  return {
    raw: db,
    prepare: (sql) => stmt(sql),
    async batch(list) {
      db.exec('BEGIN');
      try {
        const out = [];
        for (const s of list) out.push(s.runSync());
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
}

let turnstileReply = { success: true, hostname: 'localhost' };
globalThis.fetch = async () => new Response(JSON.stringify(turnstileReply));

function setup() {
  const DB = d1();
  for (const [i, name] of ['alice', 'bob'].entries()) {
    DB.raw.prepare('INSERT INTO players (id, uid, nickname, nickname_key, created_at) VALUES (?, ?, ?, ?, 0)')
      .run(i + 1, `dev:${name}`, name, name);
  }
  return { DB, DEV_AUTH: '1', TURNSTILE_SECRET: 'test' };
}

const req = (path, who, body, init = {}) => new Request(`http://localhost${path}`, {
  method: body === undefined ? 'GET' : 'POST',
  headers: { ...(who ? { authorization: `Bearer dev:${who}` } : {}), 'content-type': 'application/json' },
  body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  ...init,
});

async function call(fn, env, request) {
  const res = await fn({ request, env });
  return { status: res.status, body: await res.json() };
}

async function newRun(env, who = 'alice', ageMs = 120000) {
  const { status, body } = await call(postRun, env, req('/api/runs', who, { game: 'mirrorline' }));
  assert.equal(status, 201);
  assert.match(body.runId, /^[A-Za-z0-9_-]{22}$/);
  assert.ok(Number.isInteger(body.seed));
  env.DB.raw.prepare('UPDATE runs SET started_at = started_at - ? WHERE id = ?').run(ageMs, body.runId);
  return body;
}

// 60 s of play: right held from the start, a flip every few seconds.
const steps = (s) => (s * 240).toString(36);
const LOG = ['0.2', ...Array.from({ length: 12 }, (_, i) => `${steps(4 + i * 4)}.6`), `${steps(59)}.0`].join(' ');
const legit = (runId, extra = {}) => ({ game: 'mirrorline', runId, distance: 420, duration: 60, inputs: LOG, turnstile: 't', ...extra });
const score = (env, who, body) => call(postScore, env, req('/api/scores', who, body));

test('a legitimate run posts once and shows on the board', async () => {
  const env = setup();
  const run = await newRun(env);
  const ok = await score(env, 'alice', legit(run.runId, { seed: 999 }));
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal(ok.body.all.rank, 1);
  const row = env.DB.raw.prepare('SELECT seed, run_id, hidden FROM scores').get();
  assert.equal(row.seed, run.seed);
  assert.equal(row.run_id, run.runId);
  assert.equal(row.hidden, 0);
  const board = await call(getBoard, env, req('/api/leaderboard?game=mirrorline', null));
  assert.equal(board.body.rows.length, 1);
  assert.equal(board.body.rows[0].nickname, 'alice');
  assert.ok(!JSON.stringify(board.body).includes('dev:'));
});

test('forged submission without a run is rejected', async () => {
  const env = setup();
  const r = await score(env, 'alice', { game: 'mirrorline', distance: 388840, duration: 21600, seed: 1, inputs: null, turnstile: 't' });
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'no-run');
  const made = await score(env, 'alice', legit('A'.repeat(22)));
  assert.equal(made.status, 403);
  assert.equal(made.body.error, 'bad-run');
});

test('a run can be submitted only once', async () => {
  const env = setup();
  const run = await newRun(env);
  assert.equal((await score(env, 'alice', legit(run.runId))).status, 201);
  env.DB.raw.exec('UPDATE scores SET created_at = created_at - 60000');
  const again = await score(env, 'alice', legit(run.runId));
  assert.equal(again.status, 409);
  assert.equal(again.body.error, 'run-used');
});

test("another player's run is rejected", async () => {
  const env = setup();
  const run = await newRun(env, 'bob');
  const r = await score(env, 'alice', legit(run.runId));
  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'bad-run');
});

test('duration longer than the wall clock since the run started is rejected', async () => {
  const env = setup();
  const run = await newRun(env, 'alice', 30000);
  const r = await score(env, 'alice', legit(run.runId));
  assert.equal(r.status, 422);
  assert.equal(r.body.error, 'implausible');
  assert.equal(env.DB.raw.prepare('SELECT used_at FROM runs').get().used_at, null);
});

test('null, garbage and implausible input logs are rejected', async () => {
  const env = setup();
  const run = await newRun(env);
  for (const inputs of [null, undefined, 42, ['0.2'], 'garbage', '0.2  1.0', '0.9', 'zz.2 1.0', '0.2 0.2', `0.2 ${steps(61)}.0`, '0.2 ' + '1.6 '.repeat(20000)]) {
    const r = await score(env, 'alice', legit(run.runId, { inputs }));
    assert.equal(r.status, 400, `inputs ${String(inputs).slice(0, 30)}`);
    assert.equal(r.body.error, 'bad-inputs');
  }
  for (const inputs of ['', '0.1 5.0', '0.2']) {
    const r = await score(env, 'alice', legit(run.runId, { inputs }));
    assert.equal(r.status, 422, `inputs ${inputs}`);
    assert.equal(r.body.error, 'implausible');
  }
  const fast = await score(env, 'alice', legit(run.runId, { distance: 60 * 18 + 21 }));
  assert.equal(fast.body.error, 'implausible');
  const long = await score(env, 'alice', legit(run.runId, { duration: 3601 }));
  assert.equal(long.body.error, 'bad-duration');
});

test('input check follows the game log rules', () => {
  const rules = GAMES.mirrorline;
  assert.equal(checkInputs(rules, '', 1, 0), null);
  assert.equal(checkInputs(rules, '0.2 0.6 0.2', 10, 30), 'bad-inputs');
  assert.equal(checkInputs(rules, '0.2 0.6 5.6 a.0', 10, 30), null);
  assert.equal(checkInputs(rules, '0.6', 10, 30), null);
  assert.equal(checkInputs(rules, '0.2 1.6', 100, 800), 'implausible');
  assert.equal(checkInputs(rules, '0.2 1.6 2.6', 100, 800), null);
});

test('oversized body is rejected before parsing', async () => {
  const env = setup();
  const run = await newRun(env);
  const big = JSON.stringify(legit(run.runId, { pad: 'x'.repeat(310 * 1024) }));
  const r = await score(env, 'alice', big);
  assert.equal(r.status, 413);
  const stream = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(big)); c.close(); } });
  const r2 = await call(postScore, env, req('/api/scores', 'alice', undefined, { method: 'POST', body: stream, duplex: 'half' }));
  assert.equal(r2.status, 413);
});

test('prototype keys are not games', async () => {
  const env = setup();
  for (const game of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    assert.equal((await score(env, 'alice', { ...legit('A'.repeat(22)), game })).status, 404);
    assert.equal((await call(postRun, env, req('/api/runs', 'alice', { game }))).status, 404);
  }
});

test('runs need a signed-in player, expire, and are capped per player', async () => {
  const env = setup();
  assert.equal((await call(postRun, env, req('/api/runs', null, { game: 'mirrorline' }))).status, 401);
  const old = await newRun(env, 'alice', 25 * 3600 * 1000);
  for (let i = 0; i < 7; i++) await newRun(env, 'alice', 1000 * (7 - i));
  const open = env.DB.raw.prepare('SELECT COUNT(*) AS n FROM runs WHERE player_id = 1 AND used_at IS NULL').get().n;
  assert.equal(open, 5);
  assert.equal(env.DB.raw.prepare('SELECT 1 FROM runs WHERE id = ?').get(old.runId), undefined);
});

test('parallel posts cannot beat the gap', async () => {
  const env = setup();
  const runs = await Promise.all([newRun(env), newRun(env), newRun(env)]);
  const out = await Promise.all(runs.map((r) => score(env, 'alice', legit(r.runId))));
  assert.deepEqual(out.map((o) => o.status).sort(), [201, 429, 429]);
});

test('turnstile must come from an allowed host', async () => {
  const env = setup();
  const run = await newRun(env);
  turnstileReply = { success: true, hostname: 'evil.example' };
  try {
    assert.equal((await score(env, 'alice', legit(run.runId))).body.error, 'turnstile');
  } finally {
    turnstileReply = { success: true, hostname: 'localhost' };
  }
  const prod = (reply) => {
    turnstileReply = reply;
    return turnstileOk(new Request('https://games.kanushka.com/api/scores'), { TURNSTILE_SECRET: 's' }, 't');
  };
  try {
    assert.equal(await prod({ success: true, hostname: 'games.kanushka.com', action: 'score' }), true);
    assert.equal(await prod({ success: true, hostname: 'games.kanushka.com', action: '' }), false);
    assert.equal(await prod({ success: true, hostname: 'localhost', action: 'score' }), false);
    assert.equal(await prod({ success: false, hostname: 'games.kanushka.com', action: 'score' }), false);
  } finally {
    turnstileReply = { success: true, hostname: 'localhost' };
  }
});

test('hidden scores leave the board', async () => {
  const env = setup();
  const run = await newRun(env);
  assert.equal((await score(env, 'alice', legit(run.runId))).status, 201);
  env.DB.raw.exec('UPDATE scores SET hidden = 1');
  const board = await call(getBoard, env, req('/api/leaderboard?game=mirrorline', null));
  assert.equal(board.body.rows.length, 0);
});
