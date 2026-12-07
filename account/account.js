// K7 Arcade accounts: Google sign-in via Firebase, a public nickname,
// and authenticated calls to /api. Shared by every game on the site.
// Only the nickname is ever shown; the Google profile is never read.
const FIREBASE = 'https://www.gstatic.com/firebasejs/12.6.0';
const WAS_IN = 'kg.signedIn';
const DEV_UID = 'kg.devUid';

let config = null;
let fb = null; // { auth, mod }
let state = { status: 'loading', nickname: null };
const listeners = new Set();

function set(next) {
  state = { ...state, ...next };
  listeners.forEach((fn) => fn(state));
}

const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} },
};

async function loadConfig() {
  if (!config) {
    try {
      const res = await fetch('/api/config');
      config = res.ok ? await res.json() : {};
    } catch (e) {
      config = {};
    }
  }
  return config;
}

async function firebase() {
  if (fb) return fb;
  const [app, mod] = await Promise.all([import(`${FIREBASE}/firebase-app.js`), import(`${FIREBASE}/firebase-auth.js`)]);
  const auth = mod.getAuth(app.initializeApp(config.firebase));
  await auth.authStateReady();
  fb = { auth, mod };
  return fb;
}

async function token() {
  if (config?.devAuth) {
    const uid = store.get(DEV_UID);
    return uid ? `dev:${uid}` : null;
  }
  if (!fb?.auth.currentUser) return null;
  return fb.auth.currentUser.getIdToken();
}

export async function api(path, { method = 'GET', body } = {}) {
  const t = await token();
  const res = await fetch(path, {
    method,
    headers: { ...(t ? { authorization: `Bearer ${t}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `http ${res.status}`), { status: res.status, data });
  return data;
}

async function refreshProfile() {
  try {
    const { player } = await api('/api/me');
    set({ status: player ? 'in' : 'needs-nickname', nickname: player?.nickname || null });
  } catch (e) {
    set({ status: e.status === 401 ? 'out' : 'error', nickname: null });
  }
  return state;
}

export function available() {
  return !!(config && (config.firebase || config.devAuth));
}

let starting = null;
// Resolves once the sign-in state is known. Firebase only loads for people
// who have signed in before, so guests don't pay for it.
export function ready() {
  starting ||= (async () => {
    await loadConfig();
    if (!available()) return set({ status: 'unavailable' }), state;
    if (config.devAuth) return store.get(DEV_UID) ? refreshProfile() : (set({ status: 'out' }), state);
    if (!store.get(WAS_IN)) return set({ status: 'out' }), state;
    try {
      await firebase();
    } catch (e) {
      return set({ status: 'error' }), state;
    }
    if (!fb.auth.currentUser) {
      store.set(WAS_IN, null);
      return set({ status: 'out' }), state;
    }
    return refreshProfile();
  })();
  return starting;
}

// Call when a sign-in button appears: the popup must open within the tap's
// user activation, so the SDK should already be loaded by then.
export function prepare() {
  ready().then(() => { if (config.firebase && !config.devAuth) firebase().catch(() => {}); });
}

export function getState() { return state; }

export function onChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// Google sign-in, then a nickname if this account has none yet.
// Resolves true once signed in with a nickname, false if cancelled.
export async function signIn() {
  await ready();
  if (!available()) return false;
  if (state.status !== 'in' && state.status !== 'needs-nickname') {
    if (config.devAuth) {
      const uid = window.prompt('Dev sign-in: any name (letters, digits, - _)');
      if (!uid || !/^[\w-]{1,32}$/.test(uid)) return false;
      store.set(DEV_UID, uid);
    } else {
      await firebase();
      const provider = new fb.mod.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      try {
        await fb.mod.signInWithPopup(fb.auth, provider);
      } catch (e) {
        if (/popup-closed|cancelled-popup/.test(e.code || '')) return false;
        throw e;
      }
      store.set(WAS_IN, '1');
    }
    await refreshProfile();
  }
  if (state.status === 'needs-nickname') {
    const nick = await pickNickname();
    if (!nick) {
      await signOut();
      return false;
    }
    set({ status: 'in', nickname: nick });
  }
  return state.status === 'in';
}

export async function signOut() {
  store.set(DEV_UID, null);
  store.set(WAS_IN, null);
  if (fb) await fb.mod.signOut(fb.auth);
  set({ status: 'out', nickname: null });
}

// ---- Turnstile ------------------------------------------------------------
let turnstileLoad = null;
function loadTurnstile() {
  turnstileLoad ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = () => resolve(window.turnstile);
    s.onerror = () => { turnstileLoad = null; reject(new Error('turnstile load')); };
    document.head.appendChild(s);
  });
  return turnstileLoad;
}

// A fresh single-use token. The widget stays invisible unless Cloudflare
// wants an interaction, in which case it appears inside `container`.
export async function turnstileToken(container, action) {
  await loadConfig();
  const ts = await loadTurnstile();
  return new Promise((resolve, reject) => {
    const box = document.createElement('div');
    container.appendChild(box);
    const timer = setTimeout(() => done(reject, new Error('turnstile timeout')), 60000);
    const done = (fn, v) => { clearTimeout(timer); try { ts.remove(id); } catch (e) {} box.remove(); fn(v); };
    const id = ts.render(box, {
      sitekey: config.turnstileSiteKey,
      appearance: 'interaction-only',
      theme: 'dark',
      ...(action ? { action } : {}),
      callback: (t) => done(resolve, t),
      'error-callback': () => done(reject, new Error('turnstile')),
      'timeout-callback': () => done(reject, new Error('turnstile timeout')),
    });
  });
}

// ---- Nickname dialog --------------------------------------------------------
const NICK = /^[A-Za-z0-9_-]{3,16}$/;
const ERRORS = {
  'invalid-nickname': '3 to 16 letters, digits, - or _.',
  taken: 'That name is taken. Try another.',
};

function ensureStyles() {
  if (document.getElementById('kg-account-css')) return;
  const link = document.createElement('link');
  link.id = 'kg-account-css';
  link.rel = 'stylesheet';
  link.href = '/account/account.css';
  document.head.appendChild(link);
}

function pickNickname() {
  ensureStyles();
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'kg-dialog';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-labelledby', 'kg-nick-title');
    el.innerHTML = `
      <form class="kg-card">
        <section class="kg-above">
          <h2 id="kg-nick-title">Pick a nickname</h2>
          <p>It's your name on every K7 Arcade leaderboard, and the only thing other players see.</p>
        </section>
        <section class="kg-below">
          <label for="kg-nick">Nickname</label>
          <input id="kg-nick" name="nickname" autocomplete="nickname" autocapitalize="off" spellcheck="false"
            maxlength="16" required pattern="[A-Za-z0-9_\\-]{3,16}" aria-describedby="kg-nick-msg">
          <p class="kg-msg" id="kg-nick-msg" aria-live="polite">3 to 16 letters, digits, - or _.</p>
          <div class="kg-actions">
            <button type="submit" class="kg-primary">Save</button>
            <button type="button" data-cancel>Cancel</button>
          </div>
        </section>
      </form>`;
    const form = el.querySelector('form');
    const input = el.querySelector('input');
    const msg = el.querySelector('.kg-msg');
    const save = el.querySelector('[type=submit]');
    const close = (v) => { el.remove(); resolve(v); };
    // Keep the game's keyboard shortcuts out of the text field.
    el.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') close(null);
    });
    el.addEventListener('keyup', (e) => e.stopPropagation());
    el.querySelector('[data-cancel]').addEventListener('click', () => close(null));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nickname = input.value.trim();
      if (!NICK.test(nickname)) { msg.textContent = ERRORS['invalid-nickname']; msg.classList.add('kg-error'); return; }
      save.disabled = true;
      msg.classList.remove('kg-error');
      msg.textContent = 'Saving…';
      try {
        const { player } = await api('/api/players', { method: 'POST', body: { nickname } });
        close(player.nickname);
      } catch (err) {
        if (err.message === 'exists') return close(err.data.player.nickname);
        msg.textContent = ERRORS[err.message] || "Couldn't save. Try again.";
        msg.classList.add('kg-error');
        save.disabled = false;
        input.focus();
      }
    });
    document.body.appendChild(el);
    input.focus();
  });
}

window.kgAccount = { ready, prepare, getState, onChange, signIn, signOut, api, turnstileToken, available };
