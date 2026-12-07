import '/account/account.js';

const acct = window.kgAccount;
const GAME = 'mirrorline';
const $ = (id) => document.getElementById(id);
const msg = $('done-msg');
const tsBox = $('done-ts');
const openers = document.querySelectorAll('.board-open');
const m = (d) => `${Math.floor(d)} m`;

let run = null; // the run on the game-over banner: { distance, duration, seed, runId, inputs, status, result, error }

// ---- Server-issued runs -----------------------------------------------------
// One run id is fetched ahead, so a new game never waits on the network. A game
// started without one (signed out, offline) just isn't posted.
const RUN_MAX_AGE = 20 * 3600 * 1000;
let nextRun = null;
let fetchingRun = null;

function prefetchRun() {
  if (nextRun || fetchingRun || acct.getState().status !== 'in') return;
  fetchingRun = acct.api('/api/runs', { method: 'POST', body: { game: GAME } })
    .then((r) => { if (acct.getState().status === 'in') nextRun = { runId: r.runId, seed: r.seed, at: Date.now() }; })
    .catch(() => {})
    .finally(() => { fetchingRun = null; });
}

window.mirrorlineRuns = {
  take() {
    const r = nextRun;
    nextRun = null;
    prefetchRun();
    return r && Date.now() - r.at < RUN_MAX_AGE ? { runId: r.runId, seed: r.seed } : null;
  },
};

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function onGameOver() {
  return !!window.mirrorline?.ball?.dead;
}

// ---- Game-over line ---------------------------------------------------------
const FAIL_TEXT = {
  implausible: "This run couldn't be verified, so it wasn't posted.",
  'slow-down': 'Too many runs at once. This one wasn\'t posted.',
  'bad-run': "This run couldn't be verified, so it wasn't posted.",
  'run-used': 'This run was already posted.',
};

function renderLine() {
  const st = acct.getState().status;
  if (!run || st === 'unavailable' || st === 'loading') {
    msg.hidden = true;
    return;
  }
  let html;
  if (run.status === 'posting') {
    html = `<span>Posting your ${m(run.distance)} run…</span>`;
  } else if (run.status === 'posted') {
    const { week, all } = run.result;
    html = run.distance >= week.best
      ? `<b>#${week.rank}</b> this week · <b>#${all.rank}</b> all time`
      : `Posted · your best is <b>#${week.rank}</b> this week`;
  } else if (run.status === 'failed') {
    html = FAIL_TEXT[run.error] || `Couldn't post this run · <button class="link-btn" data-act="retry">Retry</button>`;
  } else if (run.distance < 1) {
    html = '';
  } else if (st === 'in') {
    html = run.runId ? '' : 'This run wasn\'t set up for the leaderboard. Your next one will be.';
  } else {
    acct.prepare();
    html = `<button class="link-btn" data-act="signup">Sign in</button> to post your next runs`;
  }
  msg.innerHTML = html;
  msg.hidden = !html;
}

async function post() {
  if (!run || !run.runId || run.status === 'posting' || run.status === 'posted') return;
  const r = run;
  r.status = 'posting';
  renderLine();
  try {
    const turnstile = await acct.turnstileToken(tsBox, 'score');
    r.result = await acct.api('/api/scores', {
      method: 'POST',
      body: { game: GAME, runId: r.runId, distance: r.distance, duration: r.duration, inputs: r.inputs, turnstile },
    });
    r.status = 'posted';
    if (board.el && !board.el.hidden) loadBoard();
  } catch (e) {
    r.status = 'failed';
    r.error = e.message;
  }
  if (r === run) renderLine();
}

msg.addEventListener('click', async (e) => {
  const act = e.target.closest('button')?.dataset.act;
  e.target.blur?.();
  if (act === 'retry') post();
  if (act === 'signup') {
    try {
      if (await acct.signIn() && onGameOver()) post();
    } catch (err) {
      run.status = 'failed';
      run.error = 'sign-in';
    }
    renderLine();
  }
});

window.addEventListener('mirrorline:run', (e) => {
  run = { ...e.detail, status: 'new' };
  renderLine();
  if (acct.getState().status === 'in' && run.runId) post();
});

// ---- Leaderboard overlay ----------------------------------------------------
const board = { el: null, period: 'week', opener: null, seq: 0 };

function buildBoard() {
  const el = document.createElement('div');
  el.className = 'board';
  el.hidden = true;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-labelledby', 'board-title');
  el.innerHTML = `
    <div class="card board-card">
      <section class="above">
        <button class="board-x" data-act="close" aria-label="Close"><svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5 L15 15 M15 5 L5 15" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg></button>
        <h2 id="board-title">Leaderboard</h2>
        <div class="board-tabs" role="tablist">
          <button role="tab" data-period="week">This week</button>
          <button role="tab" data-period="all">All time</button>
        </div>
      </section>
      <section class="below">
        <ol class="board-rows" aria-live="polite"></ol>
        <div class="board-foot">
          <span class="board-who"></span>
          <button data-act="account" class="primary">Sign in</button>
        </div>
      </section>
    </div>`;
  el.addEventListener('click', async (e) => {
    if (e.target === el) return closeBoard();
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.period) { board.period = btn.dataset.period; loadBoard(); }
    if (btn.dataset.act === 'close') closeBoard();
    if (btn.dataset.act === 'account') {
      try {
        if (await acct.signIn() && onGameOver() && run && run.status === 'new') post();
      } catch (err) {}
      loadBoard();
    }
  });
  document.body.appendChild(el);
  board.el = el;
}

function row(r) {
  return `<li${r.me ? ' class="me"' : ''}><span class="rank">${r.rank}</span><span class="nick">${esc(r.nickname)}</span><span class="dist">${m(r.distance)}</span></li>`;
}

async function loadBoard() {
  const el = board.el;
  const seq = ++board.seq;
  el.querySelectorAll('[data-period]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.period === board.period)));
  const st = acct.getState();
  el.querySelector('.board-who').textContent = st.status === 'in' ? `Signed in as ${st.nickname}` : 'Sign in to get on the board';
  el.querySelector('[data-act=account]').hidden = st.status === 'in';
  const rows = el.querySelector('.board-rows');
  rows.innerHTML = '<li class="board-note">Loading…</li>';
  try {
    const data = await acct.api(`/api/leaderboard?game=${GAME}&period=${board.period}`);
    if (seq !== board.seq) return;
    let html = data.rows.map(row).join('');
    if (data.me && !data.rows.some((r) => r.me)) html += `<li class="board-gap" aria-hidden="true">···</li>${row({ ...data.me, me: true })}`;
    rows.innerHTML = html || `<li class="board-note">No runs yet${board.period === 'week' ? ' this week' : ''}. Be the first.</li>`;
  } catch (e) {
    if (seq === board.seq) rows.innerHTML = '<li class="board-note">Couldn\'t load the leaderboard.</li>';
  }
}

function openBoard(opener) {
  if (!board.el) buildBoard();
  board.opener = opener || document.activeElement;
  board.el.hidden = false;
  if (acct.getState().status !== 'in') acct.prepare();
  loadBoard();
  board.el.querySelector('[data-act=close]').focus();
}

function closeBoard() {
  board.el.hidden = true;
  board.opener?.focus?.();
}

const boardOpen = () => board.el && !board.el.hidden;
const canOpen = () => !$('title').hidden || !$('done').hidden || !$('pause').hidden;

// While the board is open the game gets no keys.
window.addEventListener('keydown', (e) => {
  if (e.target.closest?.('.kg-dialog')) return;
  if (boardOpen()) {
    if (e.code === 'Escape' || e.code === 'KeyL') { closeBoard(); e.preventDefault(); }
    e.stopImmediatePropagation();
  } else if (e.code === 'KeyL' && !openers[0].hidden && canOpen()) {
    openBoard();
    e.preventDefault();
    e.stopImmediatePropagation();
  }
}, true);
window.addEventListener('keyup', (e) => { if (boardOpen()) e.stopImmediatePropagation(); }, true);

openers.forEach((b) => b.addEventListener('click', () => openBoard(b)));

// ---- Account entry points: title screen and pause menu ----------------------
const chip = $('title-account');
const pauseLine = $('pause-account');

function renderAccount() {
  const st = acct.getState();
  const known = st.status !== 'loading' && st.status !== 'unavailable';
  chip.hidden = pauseLine.hidden = !known;
  if (!known) return;
  if (st.status === 'in') {
    const who = `<span><i class="who-label">Signed in as </i><b>${esc(st.nickname)}</b></span>`;
    chip.innerHTML = who;
    pauseLine.innerHTML = who;
  } else {
    acct.prepare();
    chip.innerHTML = '<button class="primary" data-act="signin">Sign in</button>';
    pauseLine.innerHTML = '<span>Sign in to put your runs on the leaderboard</span><button class="link-btn" data-act="signin">Sign in</button>';
  }
}

async function accountAction(e) {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  btn.blur();
  try {
    if (await acct.signIn() && onGameOver() && run && run.status === 'new') post();
  } catch (err) {}
}
chip.addEventListener('click', accountAction);
pauseLine.addEventListener('click', accountAction);

acct.onChange((st) => {
  if (st.status === 'in') prefetchRun(); else nextRun = null;
  renderLine();
  renderAccount();
});
acct.ready().then((st) => {
  const on = st.status !== 'unavailable';
  openers.forEach((b) => { b.hidden = !on; });
  renderLine();
  renderAccount();
  prefetchRun();
});
