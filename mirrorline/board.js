import '/account/account.js';

const acct = window.kgAccount;
const GAME = 'mirrorline';
const $ = (id) => document.getElementById(id);
const line = $('done-board');
line.innerHTML = '<div class="board-msg"></div><button class="board-open" hidden>Leaderboard</button><a class="nav-link" href="/">← Games</a><div class="board-ts"></div>';
const msg = line.querySelector('.board-msg');
const tsBox = line.querySelector('.board-ts');
const openers = document.querySelectorAll('.board-open');
const m = (d) => `${Math.floor(d)} m`;

let run = null; // the run on the game-over banner: { distance, duration, seed, inputs, status, result, error }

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
};

function renderLine() {
  const st = acct.getState().status;
  if (!run || st === 'unavailable' || st === 'loading') {
    line.hidden = true;
    return;
  }
  line.hidden = false;
  let html;
  if (run.status === 'posting') {
    html = `<span>Posting your ${m(run.distance)} run…</span>`;
  } else if (run.status === 'posted') {
    const { week, all } = run.result;
    html = run.distance >= week.best
      ? `<span>On the leaderboard: <b>#${week.rank}</b> this week · <b>#${all.rank}</b> all time</span>`
      : `<span>Posted. Your best this week is ${m(week.best)} (<b>#${week.rank}</b>)</span>`;
  } else if (run.status === 'failed') {
    html = FAIL_TEXT[run.error]
      ? `<span>${FAIL_TEXT[run.error]}</span>`
      : `<span>Couldn't post this run.</span><button data-act="retry">Retry</button>`;
  } else if (st === 'in' || run.distance < 1) {
    html = '';
  } else {
    acct.prepare();
    html = `<span>Sign up to put this ${m(run.distance)} run on the leaderboard</span><button data-act="signup">Sign up</button>`;
  }
  msg.innerHTML = html;
}

async function post() {
  if (!run || run.status === 'posting' || run.status === 'posted') return;
  const r = run;
  r.status = 'posting';
  renderLine();
  try {
    const turnstile = await acct.turnstileToken(tsBox);
    r.result = await acct.api('/api/scores', {
      method: 'POST',
      body: { game: GAME, distance: r.distance, duration: r.duration, seed: r.seed, inputs: r.inputs, turnstile },
    });
    r.status = 'posted';
    if (board.el && !board.el.hidden) loadBoard();
  } catch (e) {
    r.status = 'failed';
    r.error = e.message;
  }
  if (r === run) renderLine();
}

line.addEventListener('click', async (e) => {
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
  if (acct.getState().status === 'in') post();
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
          <button data-act="account"></button>
          <button data-act="close" class="primary">Close</button>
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
      if (acct.getState().status === 'in') {
        await acct.signOut();
      } else {
        try {
          if (await acct.signIn() && onGameOver() && run && run.status === 'new') post();
        } catch (err) {}
      }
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
  el.querySelector('[data-act=account]').textContent = st.status === 'in' ? 'Sign out' : 'Sign in';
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
    chip.innerHTML = `${who}<button data-act="signout">Sign out</button>`;
    pauseLine.innerHTML = `${who}<button class="link-btn" data-act="signout">Sign out</button>`;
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
    if (btn.dataset.act === 'signout') await acct.signOut();
    else if (await acct.signIn() && onGameOver() && run && run.status === 'new') post();
  } catch (err) {}
}
chip.addEventListener('click', accountAction);
pauseLine.addEventListener('click', accountAction);

acct.onChange(() => { renderLine(); renderAccount(); });
acct.ready().then((st) => {
  const on = st.status !== 'unavailable';
  openers.forEach((b) => { b.hidden = !on; });
  renderLine();
  renderAccount();
});
