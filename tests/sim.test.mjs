import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SRC = readFileSync(new URL('../mirrorline/game.js', import.meta.url), 'utf8');
const SUBSTEP = 1 / 240;

// Anything the game touches in the DOM: a no-op that answers every property and call.
function stub() {
  const fn = function () {};
  const store = { hidden: true, width: 0, height: 0, textContent: '', innerHTML: '' };
  return new Proxy(fn, {
    get(_, k) {
      if (k in store) return store[k];
      if (k === 'classList') return { add() {}, remove() {}, toggle() {}, contains: () => false };
      if (k === 'style') return {};
      if (k === Symbol.toPrimitive) return () => 0;
      return stub();
    },
    set(_, k, v) { store[k] = v; return true; },
    apply: () => stub(),
  });
}

function load() {
  const events = [];
  const win = {
    innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1,
    addEventListener() {}, removeEventListener() {},
    dispatchEvent: (e) => { events.push(e); return true; },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
  };
  const ctx = {
    window: win, document: { getElementById: () => stub(), addEventListener() {}, querySelector: () => stub(), querySelectorAll: () => [], body: stub(), documentElement: stub(), hidden: false, createElement: () => stub() },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    matchMedia: win.matchMedia, performance: { now: () => 0 }, requestAnimationFrame() {}, setTimeout() {}, clearTimeout() {},
    CustomEvent: class { constructor(type, o) { this.type = type; this.detail = o?.detail; } },
    AudioContext: undefined, navigator: {}, console, Math, JSON, Path2D: class { moveTo() {} lineTo() {} closePath() {} },
  };
  ctx.window.document = ctx.document;
  Object.assign(win, ctx, { window: win });
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  return { ml: ctx.window.mirrorline, events };
}

// A fixed bot: hold right, flip away from hazards ahead and under hills it can't climb.
const DANGER = new Set(['cactus', 'bomb', 'saw']);
function botRun(seed, seconds = 90) {
  const { ml, events } = load();
  ml.playEndless(seed);
  ml.keys.right = true;
  let slow = 0;
  for (let n = 0; n < seconds * 240 && !ml.ball.dead; n++) {
    const b = ml.ball, x = ml.ballCenter().x;
    slow = Math.abs(b.v) < 25 && !b.air ? slow + 1 : 0;
    const threat = ml.world.items.some((it) => !it.taken && DANGER.has(it.kind) && it.side === b.side && it.x - x > 30 && it.x - x < 150);
    if (b.flipT >= 1 && !b.air && (threat || slow > 120)) { ml.pressFlip(); slow = 0; }
    ml.step(SUBSTEP);
  }
  const run = events.find((e) => e.type === 'mirrorline:run')?.detail;
  return { dist: +ml.ball.dist.toFixed(6), time: +ml.ball.time.toFixed(6), dead: ml.ball.dead?.kind ?? null, inputs: run?.inputs ?? null };
}

// Replays a logged run: entries are "<substep base36>.<bits>" (1 left, 2 right, 4 flip).
function replay(seed, inputs, seconds = 90) {
  const { ml } = load();
  ml.playEndless(seed);
  const log = inputs ? inputs.split(' ').map((e) => { const [n, b] = e.split('.'); return { n: parseInt(n, 36), b: +b }; }) : [];
  let i = 0;
  for (let n = 0; n < seconds * 240 && !ml.ball.dead; n++) {
    while (i < log.length && log[i].n === n) {
      const { b } = log[i++];
      ml.keys.left = !!(b & 1); ml.keys.right = !!(b & 2);
      if (b & 4) ml.pressFlip();
    }
    ml.step(SUBSTEP);
  }
  return { dist: +ml.ball.dist.toFixed(6), time: +ml.ball.time.toFixed(6), dead: ml.ball.dead?.kind ?? null };
}

// Physics 2 (faster flip). Visual-only changes must not move these; a physics
// change must bump PHYSICS in game.js and re-record them.
const GOLDEN = {
  1: { dist: 93.964673, time: 37.925, dead: 'stuck' },
  7: { dist: 119.339364, time: 22.3625, dead: 'stall' },
  42: { dist: 144.646585, time: 24.0625, dead: 'stall' },
  2024: { dist: 144.893627, time: 56.616667, dead: 'stuck' },
};

for (const seed of Object.keys(GOLDEN).map(Number)) {
  test(`sim: seed ${seed} bot run matches golden`, () => {
    const r = botRun(seed);
    const { inputs, ...summary } = r;
    if (process.env.PRINT_GOLDEN) console.log(seed, JSON.stringify(summary));
    assert.deepEqual(summary, GOLDEN[seed]);
  });
  test(`sim: seed ${seed} replays from its input log`, () => {
    const r = botRun(seed);
    assert.ok(r.dead, 'bot run should end');
    const again = replay(seed, r.inputs);
    assert.deepEqual(again, { dist: r.dist, time: r.time, dead: r.dead });
  });
}
