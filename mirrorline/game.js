// Mirrorline.
// The ball rides a line. Above the line (white) it is black and gravity
// pulls it down; below the line (black) it is white and gravity pulls it up.
// Space flips sides, so a hill you can't climb becomes a valley you can.

// ---- Tuning ---------------------------------------------------------------
const WORLD_H = 600;    // world units visible vertically
const INK = '#1c1c1c';  // the dark world: a soft black, easier on the eye
const G = 1000;         // gravity
const DRIVE = 300;      // roll force from arrows; climbs up to asin(DRIVE/G) = 17deg
const DAMP = 0.6;       // rolling resistance (per second)
const MAX_V = 360;      // speed cap along the line
const R = 22;           // ball radius
const FLIP_TIME = 0.42; // seconds for the flip jump
const HOP = 1.1;        // how far (in radii) the ball hops away before diving through
const FAR_ABOVE = -5000, FAR_BELOW = WORLD_H + 5000; // fill edges past any screen

// ---- Track ----------------------------------------------------------------
// The line is drawn left to right as a chain of pieces. Heights are in world
// units with y growing downward; "up" arguments below are positive up. Curved
// pieces use a smooth cosine shape; straight pieces keep sharp corners.
// Things on the line live in one world only: side 1 = above, -1 = below.
class Track {
  constructor(y = 300) { this.x = 0; this.y = y; this.pts = [[0, y]]; this.items = []; this.swaps = []; }
  to(dx, up, straight) {
    this.x += dx; this.y -= up;
    this.pts.push(straight ? [this.x, this.y, 'l'] : [this.x, this.y]);
    return this;
  }
  flat(len) { return this.to(len, 0, true); }
  waves(n, amp = 15, len = 200) {
    for (let i = 0; i < n; i++) this.to(len / 2, i % 2 ? -amp : amp).to(len / 2, i % 2 ? amp : -amp);
    return this;
  }
  hill(w, h) { return this.to(w / 2, h).to(w / 2, -h); }   // curvy hill
  pit(w, d) { return this.to(w / 2, -d).to(w / 2, d); }     // curvy pit
  ramp(dx, up) { return this.to(dx, up, true); }             // straight slope
  // Endless-mode things: a hazard, gate or pickup at x on one side.
  put(kind, side, extra = {}, dx = 0, y = this.y) {
    if (kind === 'cactus' && side < 0) kind = 'saw'; // cactus only grows up; below the line it's a blade
    this.items.push({ kind, side, x: this.x + dx, y, ...extra });
    return this;
  }
  spot(len, kind, side, extra) { return this.flat(len / 2).put(kind, side, extra).flat(len / 2); }
  swap(w) { this.swaps.push({ x0: this.x, x1: this.x + w }); return this.flat(w); }
}

// ---- Line geometry --------------------------------------------------------
// The track becomes a dense polyline P with cumulative distance s along it.
// The ball moves by s, so it can roll up and down steep walls.
let P, sMin, sMax;

function buildP(pts) {
  const first = pts[0], lastPt = pts[pts.length - 1];
  P = [{ x: first[0] - 3000, y: first[1] }, { x: first[0], y: first[1] }];
  for (let k = 1; k < pts.length; k++) {
    const [x0, y0] = pts[k - 1];
    const [x1, y1, kind] = pts[k];
    if (kind === 'l') { P.push({ x: x1, y: y1 }); continue; }
    const n = Math.max(2, Math.ceil((x1 - x0) / 4));
    for (let j = 1; j <= n; j++) {
      const t = j / n;
      P.push({ x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * (1 - Math.cos(Math.PI * t)) / 2 });
    }
  }
  P.push({ x: lastPt[0] + 3000, y: lastPt[1] });
  P[0].s = 0;
  for (let k = 1; k < P.length; k++) P[k].s = P[k - 1].s + Math.hypot(P[k].x - P[k - 1].x, P[k].y - P[k - 1].y);

  sMin = sFromX(first[0] + R);
  sMax = sFromX(lastPt[0] - R);
}

// Index k such that P[k].s <= s < P[k+1].s.
function segAt(s) {
  let lo = 0, hi = P.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (P[mid].s <= s) lo = mid; else hi = mid - 1;
  }
  return lo;
}

function posAt(s) {
  const k = segAt(s);
  const a = P[k], b = P[k + 1];
  const t = (s - a.s) / (b.s - a.s || 1);
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

// Unit direction of the line at s (direction of increasing s).
function tanAt(s) {
  const k = segAt(s);
  const a = P[k], b = P[k + 1];
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
}

// First segment k whose far end reaches x.
function segFromX(x) {
  let lo = 0, hi = P.length - 2;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (P[mid + 1].x < x) lo = mid + 1; else hi = mid;
  }
  return lo;
}

function sFromX(x) {
  const k = segFromX(x);
  const a = P[k], b = P[k + 1];
  const t = b.x === a.x ? 0 : (x - a.x) / (b.x - a.x);
  return a.s + (b.s - a.s) * Math.max(0, Math.min(1, t));
}

// Where a circle of radius r resting at s sits, offset by off radii (+ above).
// The normal is smoothed around corners, then the circle is pushed out of
// any part of the line it overlaps, so it hugs corners without sinking in.
function centerAt(s, r, off) {
  const h = r * 0.5;
  const p0 = posAt(s - h), p1 = posAt(s + h), p = posAt(s);
  let tx = p1.x - p0.x, ty = p1.y - p0.y;
  const tl = Math.hypot(tx, ty) || 1;
  tx /= tl; ty /= tl;
  const c = { x: p.x + ty * r * off, y: p.y - tx * r * off };
  if (Math.abs(off) >= 1) pushOut(c, r, s);
  return c;
}

function pushOut(c, r, s) {
  const k0 = segAt(Math.max(0, s - r * 4)), k1 = segAt(s + r * 4);
  for (let pass = 0; pass < 3; pass++) {
    for (let k = k0; k <= k1; k++) {
      const a = P[k], b = P[k + 1];
      const dx = b.x - a.x, dy = b.y - a.y;
      const l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((c.x - a.x) * dx + (c.y - a.y) * dy) / l2));
      const qx = a.x + dx * t, qy = a.y + dy * t;
      const d = Math.hypot(c.x - qx, c.y - qy);
      if (d > 1e-6 && d < r) {
        c.x = qx + (c.x - qx) / d * r;
        c.y = qy + (c.y - qy) / d * r;
      }
    }
  }
}

// ---- State ----------------------------------------------------------------
const keys = { left: false, right: false };
let ball;

function reset() {
  ball = {
    s: sFromX(80),
    v: 0,          // speed along the line, + is rightward
    side: 1,       // 1 = above (white side), -1 = below (black side)
    flipFrom: 1,
    flipT: 1,      // 0..1 progress of the current flip animation
    spin: 0,       // roll angle; the notch shows it
    time: 0,
    energy: 1,     // endless: 0..1, spent by the arrows
    tokens: START_TOKENS, // endless: flips left
    stall: 0,      // endless: seconds stuck with no energy
    maxX: -Infinity, // endless: furthest point reached
    idle: 0,       // endless: seconds since maxX last grew
    dead: null,    // endless: { kind, t, x, y, side } once the run has ended
    dist: 0,       // endless: metres travelled
  };
}

function flip() {
  if (ball.dead) return;
  if (ball.tokens <= 0) { ball.wantFlip = 0; denyFlip(); return; }
  // Pressed in the air or mid-flip: do it as soon as the ball can.
  if (ball.flipT < 1 || ball.air) { ball.wantFlip = FLIP_BUFFER; return; }
  ball.wantFlip = 0;
  ball.tokens--;
  forceFlip();
}

function denyFlip() {
  sfx('deny');
  hud.tokens.classList.remove('deny');
  void hud.tokens.offsetWidth; // restart the animation
  hud.tokens.classList.add('deny');
}

function forceFlip() {
  ball.flipFrom = ball.side;
  ball.side = -ball.side;
  ball.flipT = 0;
}

// Where the ball's centre sits relative to the line, in radii: +1 resting
// above, -1 resting below. A flip hops away from the line, then dives through
// it and lands on the other side with a small bounce.
const HOP_END = 0.35;
const FLIP_BUFFER = 0.45; // seconds a flip pressed too early waits to happen
function currentOffset() {
  const t = Math.min(ball.flipT, 1);
  if (t >= 1) return ball.side;
  return ball.flipFrom * flipOffset(t);
}

// Offset in radii from the starting side, for flip progress t in 0..1.
function flipOffset(t) {
  let d;
  if (t < HOP_END) {
    d = 1 + HOP * Math.sin((t / HOP_END) * Math.PI / 2);
  } else {
    const u = (t - HOP_END) / (1 - HOP_END);
    const e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    d = 1 + HOP - (2 + HOP) * e;          // 1+HOP down to -1
    d -= 0.25 * Math.sin(u * Math.PI);    // slight overshoot past the line
  }
  return d;
}

function ballCenter() {
  if (ball.air) return { x: ball.air.x, y: ball.air.y };
  return centerAt(ball.s, R, currentOffset());
}

// ---- Physics --------------------------------------------------------------
function step(dt) {
  if (paused()) return;
  if (ball.dead) { ball.dead.t += dt; return; }
  record(false);
  ball.flipT += dt / FLIP_TIME;
  if (ball.wantFlip > 0) {
    ball.wantFlip -= dt;
    if (!ball.air && ball.flipT >= 1) flip();
  }
  ball.time += dt;

  if (ball.air) {
    const before = ballCenter().x;
    airStep(dt);
    if (ball.air) ball.spin += ball.air.vx * dt / R * ball.side;
    endlessStep(dt, null, before);
    return;
  }

  const t = tanAt(ball.s);
  const input = pushInput(dt);
  // Gravity along the line: above, a segment heading down-screen pulls you
  // forward; below, gravity is reversed so the same segment pulls you back.
  const grav = ball.side * G * t.y;
  const a = grav + input * DRIVE;
  // Only new ground pays: rocking in a pit doesn't refill energy.
  if (grav * ball.v > 0 && ballCenter().x >= ball.maxX - 5) ball.energy = Math.min(1, ball.energy + REFILL * grav * ball.v * dt);
  ball.v += a * dt;
  ball.v *= Math.exp(-DAMP * dt);
  ball.v = Math.max(-MAX_V, Math.min(MAX_V, ball.v));
  const prev = ball.s;
  ball.s += ball.v * dt;
  ball.spin += ball.v * dt / R * ball.side;

  hitCorners(prev, ball.s);
  if (ball.air) return;
  if (ball.flipT >= 1 && inSwap(ballCenter().x)) {
    // Both worlds swap here, so gravity points away from the line on either
    // side: the ball lifts off and only its speed carries it across.
    const c = ballCenter();
    ball.air = { x: c.x, y: c.y, vx: t.x * ball.v, vy: t.y * ball.v, swap: true };
    ball.trail = [];
    return;
  }

  if (ball.s < sMin) { ball.s = sMin; ball.v = 0; }
  if (ball.s > sMax) { ball.s = sMax; ball.v = 0; }

  endlessStep(dt, prev);
}

// The arrows, gated by energy.
function pushInput(dt) {
  const input = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
  if (!input) return input;
  if (ball.energy <= 0) return 0;
  ball.energy = Math.max(0, ball.energy - DRAIN * dt);
  return input;
}

// Corners. Rolling over an outside corner (the edge of a step, a cliff, a
// box) with some speed launches the ball into the air, so it flies off in an
// arc instead of hugging the wall. Rolling into an inside corner (the foot
// of a wall or ramp) costs speed: the sharper the turn, the more is lost,
// but some always carries through (CORNER_KEEP).
const CORNER_KEEP = 0.45;
const LAUNCH_MIN = 40;   // slower than this, the ball just rolls over the edge
const AIR_CONTROL = 0.3; // share of the arrow keys' push that works in the air
const AIR_GRAVITY = 1.6; // extra pull while flying, for shorter, snappier hops

function hitCorners(from, to) {
  let k = segAt(from);
  const kEnd = segAt(to);
  const dir = Math.sign(to - from);
  while (k !== kEnd) {
    const v = dir > 0 ? k + 1 : k; // the vertex being crossed
    const a = segDir(v - 1), b = segDir(v);
    const cross = a.x * b.y - a.y * b.x;
    const turn = cross * ball.side; // > 0: outside corner for this side, either direction
    const dot = a.x * b.x + a.y * b.y;
    if (turn > 0 && dot < 0.97 && Math.abs(ball.v) > LAUNCH_MIN && ball.flipT >= 1) {
      // Leave the line at the edge, moving the way you were going.
      ball.s = P[v].s;
      const c = centerAt(ball.s, R, ball.side);
      ball.air = { x: c.x, y: c.y, vx: a.x * ball.v, vy: a.y * ball.v };
      return;
    }
    if (turn < 0) ball.v *= Math.max(CORNER_KEEP, dot);
    k += dir;
  }
}

// Flying: gravity pulls toward the line (down above it, up below it) until
// the ball touches the line again. On landing it keeps the part of its
// velocity that runs along the line.
function airStep(dt) {
  const A = ball.air;
  const input = ball.energy <= 0 ? 0 : (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
  A.vx += input * DRIVE * AIR_CONTROL * dt;
  const flipped = inSwap(A.x);
  if (flipped && !A.swap) { A.swap = true; ball.trail = []; }
  A.vy += (flipped ? -1 : 1) * ball.side * G * AIR_GRAVITY * dt;
  A.x += A.vx * dt;
  A.y += A.vy * dt;

  // Closest point on the line near the ball, and which side the ball is on.
  let best = null;
  for (let k = segIndexAtX(A.x - R * 3); k < P.length - 1 && P[k].x <= A.x + R * 3; k++) {
    const p = P[k], q = P[k + 1];
    const dx = q.x - p.x, dy = q.y - p.y;
    const l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((A.x - p.x) * dx + (A.y - p.y) * dy) / l2));
    const cx = p.x + dx * t, cy = p.y + dy * t;
    const d = Math.hypot(A.x - cx, A.y - cy);
    if (!best || d < best.d) {
      const len = Math.sqrt(l2);
      const above = (dy * (A.x - cx) - dx * (A.y - cy)) / len; // + above the line
      best = { d, k, t, above };
    }
  }
  if (A.swap && ball.trail && ball.trail.length < 400) ball.trail.push(A.x, A.y);
  if (best && !flipped && (best.d < R || best.above * ball.side < 0)) {
    const p = P[best.k], q = P[best.k + 1];
    ball.s = p.s + (q.s - p.s) * best.t;
    const tg = tanAt(ball.s);
    ball.v = Math.max(-MAX_V, Math.min(MAX_V, A.vx * tg.x + A.vy * tg.y));
    ball.air = null;
    ball.trailEnd = ball.time;
  }
  if (A.x < P[1].x + R) { A.x = P[1].x + R; A.vx = 0; }
}

function inSwap(x) {
  if (!world) return false;
  for (const z of world.swaps) if (x >= z.x0 && x <= z.x1) return true;
  return false;
}

function segIndexAtX(x) {
  let lo = 0, hi = P.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (P[mid].x <= x) lo = mid; else hi = mid - 1;
  }
  return lo;
}

function segDir(k) {
  const a = P[k], b = P[k + 1];
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
}

// ---- Endless --------------------------------------------------------------
// A run built from chunks picked by a seeded generator, harder with distance.
// Energy pays for the arrows, tokens pay for flips; hazards end the run.
let mode = 'endless'; // or 'tutorial'
let world = null; // { track, rng, items, swaps, lastChunk, best, startX }

const START_TOKENS = 8;
const MAX_TOKENS = 10;
const DRAIN = 0.08;      // energy per second of pushing
const REFILL = 1.2e-6;    // energy per unit of gravity's work
const LOST_AT = 320;      // this far from the line, flung by a swap zone, and the ball is gone
const M_PER_UNIT = 1 / 20;
const DEATH_TIME = 1.2;
const STUCK_TIME = 6;     // seconds without progress, out of flips, before game over   // seconds of fail animation before the banner
const HARD_AT = 50000;    // world x where difficulty tops out

function mulberry32(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Each chunk: unlocks at difficulty `min`, moves the line by `dy` (screen y).
const CHUNKS = [
  { id: 'waves', min: 0, w: 2, dy: 0, make: (t) => t.waves(2) },
  { id: 'hill', min: 0, w: 3, dy: 0, make: (t, r) => t.flat(80).hill(480 + r() * 160, 140 + r() * 50).flat(60) },
  { id: 'pit', min: 0, w: 2, dy: 0, make: (t, r) => t.flat(80).pit(480 + r() * 160, 140 + r() * 50).flat(60) },
  { id: 'cactus', min: 0, w: 3, dy: 0, make: (t, r) => t.spot(380, 'cactus', side(r)) },
  { id: 'bomb', min: 0, w: 2, dy: 0, make: (t, r) => t.spot(340, 'bomb', side(r)) },
  { id: 'cactus2', min: 0.15, w: 2, dy: 0, make: (t, r) => { const sd = side(r); t.flat(140).put('cactus', sd).flat(260).put('cactus', -sd).flat(140); } },
  { id: 'saw', min: 0.2, w: 3, dy: 0, make: (t, r) => t.spot(400, 'saw', side(r)) },
  { id: 'swap', min: 0.25, w: 2, dy: 70, make: (t, r) => t.ramp(220, -70).flat(80).swap(70 + 40 * r()).flat(420) },
  { id: 'shutter', min: 0.25, w: 2, dy: 0, make: (t, r) => t.spot(380, 'shutter', 1, { phase: r() }) },
  { id: 'toll', min: 0.3, w: 2, dy: 0, make: (t) => t.spot(360, 'toll', 1) },
  { id: 'turnstile', min: 0.3, w: 2, dy: 0, make: (t, r) => t.spot(300, 'turnstile', 1).spot(300, 'cactus', side(r)) },
  { id: 'runup', min: 0.45, w: 2, dy: 90, make: (t) => t.ramp(260, -90).flat(60).put('saw', -1, {}, 190, t.y - 90).hill(380, 90).flat(100) },
  { id: 'rockfall', min: 0.45, w: 2, dy: -130, make: (t) => t.flat(160).ramp(340, 130).put('roller', 1, {}, -30).flat(260) },
];

function side(r) { return r() < 0.5 ? 1 : -1; }

function difficulty(x) { return Math.min(1, x / HARD_AT); }

function addChunk() {
  const t = world.track, r = world.rng, d = difficulty(t.x);
  const pool = CHUNKS.filter((c) => c.min <= d && c.id !== world.lastChunk &&
    t.y + c.dy >= 170 && t.y + c.dy <= 430);
  let pick = r() * pool.reduce((n, c) => n + c.w, 0);
  const want = world.forced.shift();
  const forced = want && CHUNKS.find((c) => c.id === want);
  const chunk = forced || pool.find((c) => (pick -= c.w) < 0) || pool[0];
  // A pickup before most chunks early on, mostly flips; rarer as it gets harder.
  if (r() < 0.8 - 0.45 * d) t.spot(160, r() < 0.65 - 0.25 * d ? 'token' : 'energy', side(r));
  chunk.make(t, r);
  // Early hills and pits pay back a flip, so learning to cross them isn't a dead end.
  if ((chunk.id === 'hill' || chunk.id === 'pit') && d < 0.4) t.spot(120, 'token', side(r));
  world.lastChunk = chunk.id;
}

function extendWorld(toX) {
  if (world.track.x >= toX) return;
  while (world.track.x < toX) addChunk();
  world.items = world.track.items;
  world.swaps = world.track.swaps;
  buildP(world.track.pts);
}

// `forced` lists chunk ids to start with, for trying out a chunk.
function playEndless(seed, forced = []) {
  // A leaderboard run plays the server's seed; without one the run is local only.
  const run = seed == null && !forced.length && !onTitle() ? window.mirrorlineRuns?.take() : null;
  if (seed == null) seed = run ? run.seed : (Math.random() * 2 ** 32) >>> 0;
  mode = 'endless';
  toast = null;
  const track = new Track().flat(700);
  world = { track, seed, runId: run?.runId || null, rng: mulberry32(seed), items: [], swaps: [], lastChunk: null, best: loadBest(), forced: [...forced] };
  rec = { n: 0, keys: 0, log: [] };
  buildP(track.pts);
  extendWorld(6000);
  reset();
  world.startX = ballCenter().x;
  keys.left = keys.right = false;
  last = performance.now();
}

// Inputs per physics substep, so a run can be replayed from seed + log.
// Each entry is "<substep in base 36>.<bits>": 1 left, 2 right, 4 flip pressed.
let rec = null;
function record(flipped) {
  if (!rec || mode !== 'endless') return;
  const k = (keys.left ? 1 : 0) | (keys.right ? 2 : 0);
  if (flipped || k !== rec.keys) rec.log.push(`${rec.n.toString(36)}.${k | (flipped ? 4 : 0)}`);
  rec.keys = k;
  if (!flipped) rec.n++;
}
function pressFlip() {
  record(true);
  flip();
}

function loadBest() {
  try { return parseFloat(localStorage.getItem('mirrorline.best')) || 0; } catch (e) { return 0; }
}
function saveBest(m) {
  try { localStorage.setItem('mirrorline.best', String(m)); } catch (e) {}
}

// Hazard shapes as circles in "up" units (away from the line on its side).
const SHAPES = {
  cactus: [[0, 22, 13], [0, 46, 13], [0, 62, 10], [-17, 40, 8], [17, 46, 8]],
  bomb: [[0, 24, 22]],
};
const SAW_R = 34, ROLLER_R = 34, GATE_HALF = 8;

function endlessStep(dt, prevS, prevX) {
  if (mode !== 'tutorial') extendWorld(ballCenter().x + 5000);
  const c = ballCenter();
  ball.dist = Math.max(ball.dist, (c.x - world.startX) * M_PER_UNIT);

  for (const it of world.items) {
    if (it.taken || Math.abs(it.x - c.x) > 900) continue;
    if (it.kind === 'roller') { rollerStep(it, dt, c); if (ball.dead) return; continue; }
    if (Math.abs(it.x - c.x) > 120) continue;
    const up = (dx, h) => ({ x: it.x + dx, y: it.y - it.side * h });
    const near = (p, r) => Math.hypot(c.x - p.x, c.y - p.y) < R + r - 3;
    switch (it.kind) {
      case 'energy':
      case 'token':
        if (near(up(0, R), 12)) {
          it.taken = true;
          if (it.kind === 'energy') ball.energy = Math.min(1, ball.energy + 0.4);
          else ball.tokens = Math.min(MAX_TOKENS, ball.tokens + 1);
          pickupHint(it.kind);
        }
        break;
      case 'cactus':
      case 'bomb':
        if (SHAPES[it.kind].some(([dx, h, r]) => near(up(dx, h), r))) return die(it.kind === 'bomb' ? 'boom' : 'pop');
        break;
      case 'saw':
        if ((it.y - c.y) * it.side > -R * 0.3 && near({ x: it.x, y: it.y }, SAW_R)) return die('pop');
        break;
      case 'shutter':
        if (shutterOpen(it) < 0.5) block(it, prevS, prevX);
        break;
      case 'toll':
        if (!it.paid && Math.abs(c.x - it.x) < R + GATE_HALF + 2) {
          if (ball.tokens > 0) { ball.tokens--; it.paid = true; } else block(it, prevS, prevX);
        }
        break;
      case 'turnstile':
        // Every pass through it, either way, swaps your side.
        if (prevS != null && ball.flipT >= 1) {
          const ts = it.s ?? (it.s = sFromX(it.x));
          if ((prevS - ts) * (ball.s - ts) < 0) forceFlip();
        }
        break;
    }
  }

  if (ball.air?.swap) {
    if (Math.abs(c.y - posAt(sFromX(c.x)).y) > LOST_AT) return die(ball.side > 0 ? 'up' : 'down');
  }

  if (mode === 'tutorial') return tutorialStep(c);
  ball.stall = !ball.air && Math.abs(ball.v) < 20 && ball.energy <= 0 ? ball.stall + dt : 0;
  if (ball.stall > 3) return die('stall');
  const ahead = c.x > ball.maxX + 1;
  if (ahead) ball.maxX = c.x;
  // Only time spent with no flips counts: going back for a token is fine.
  ball.idle = ahead || ball.tokens > 0 || ball.flipT < 1 ? 0 : ball.idle + dt;
  // Out of flips and getting nowhere: no way forward is left.
  if (ball.tokens === 0 && ball.idle > STUCK_TIME) die('stuck');
}

// Open fraction of a timed shutter, 0..1, on a 2.6 s beat.
function shutterOpen(it) {
  const u = (ball.time / 2.6 + it.phase) % 1;
  return u < 0.45 ? 1 : u < 0.55 ? 1 - (u - 0.45) / 0.1 : u < 0.9 ? 0 : (u - 0.9) / 0.1;
}

// A closed gate is a wall across both worlds.
function block(it, prevS, prevX) {
  const gap = R + GATE_HALF;
  if (ball.air) {
    const A = ball.air;
    if (Math.abs(A.x - it.x) < gap) { A.x = it.x + (prevX < it.x ? -gap : gap); A.vx = -A.vx * 0.3; }
    return;
  }
  const gs = it.s ?? (it.s = sFromX(it.x));
  if (Math.abs(ball.s - gs) < gap) {
    ball.s = prevS <= gs ? gs - gap : gs + gap;
    ball.v = -ball.v * 0.2;
  }
}

// Rolling rock: wakes when the ball comes near, then rolls under its own
// world's gravity along the line.
function rollerStep(it, dt, c) {
  if (it.s == null) { it.s = sFromX(it.x); it.v = 0; }
  if (!it.awake && it.x - c.x < 700) it.awake = true;
  if (!it.awake) return;
  const t = tanAt(it.s);
  it.v += (it.side * G * t.y) * dt;
  it.v *= Math.exp(-0.3 * dt);
  it.s += it.v * dt;
  if (it.s < sMin) { it.taken = true; return; }
  const p = centerAt(it.s, ROLLER_R, it.side);
  it.x = p.x;
  it.spin = (it.spin || 0) + it.v * dt / ROLLER_R * it.side;
  if (Math.hypot(c.x - p.x, c.y - p.y) < R + ROLLER_R - 3) die('flat');
}

// ---- Tutorial -------------------------------------------------------------
// A short practice track with a hint at each spot. Nothing can end it; energy
// and flips are topped up so the player can't get stuck.
const TUTORIAL_DONE = 'mirrorline.tutorial';
let hints = [];

function playTutorial() {
  mode = 'tutorial';
  const flipKey = matchMedia('(pointer: coarse)').matches ? 'Tap Flip' : 'Press Space';
  const t = new Track().flat(700);
  hints = [{ x: 0, text: 'Hold → to roll. Rolling uses energy.' }];
  t.flat(300);
  hints.push({ x: t.x, text: 'Roll downhill and gravity gives energy back.' });
  t.ramp(320, -110).flat(120);
  hints.push({ x: t.x, text: 'Diamonds refill energy.' });
  t.spot(320, 'energy', 1).flat(120);
  hints.push({ x: t.x - 120, text: `Too steep. ${flipKey} to flip under: below the line, gravity pulls up.` });
  const peak = t.x + 300;
  t.hill(600, 180);
  hints.push({ x: peak - 40, text: 'Now flip back on top and roll down.' });
  t.flat(160);
  hints.push({ x: t.x, text: 'Each flip costs one of these. Pick up more on the way.' });
  t.spot(320, 'token', 1).flat(200);
  hints.push({ x: t.x, text: 'That’s it. Go as far as you can.' });
  t.flat(500);
  world = { track: t, rng: mulberry32(1), items: t.items, swaps: t.swaps, lastChunk: null, best: loadBest(), forced: [], endX: t.x - 200 };
  buildP(t.pts);
  reset();
  ball.tokens = 2;
  world.startX = ballCenter().x;
  keys.left = keys.right = false;
  last = performance.now();
}

function tutorialStep(c) {
  ball.energy = Math.max(ball.energy, 0.2);
  if (ball.tokens < 1 && ball.flipT >= 1) ball.tokens = 1;
  if (c.x > world.endX) finishTutorial();
}

function finishTutorial() {
  try { localStorage.setItem(TUTORIAL_DONE, '1'); } catch (e) {}
  playEndless();
}

function tutorialSeen() {
  try { return localStorage.getItem(TUTORIAL_DONE) === '1'; } catch (e) { return false; }
}

function currentHint() {
  const x = ballCenter().x;
  let text = '';
  for (const h of hints) if (x >= h.x) text = h.text;
  return text;
}

// The first few pickups of each kind say what they gave you.
const PICKUP_HINTS = { energy: 'Energy refilled', token: '+1 flip' };
const PICKUP_HINT_COUNT = 3;
const HINT_TIME = 1.8;
let toast = null; // { text, until } in ball.time

function pickupHint(kind) {
  if (mode === 'tutorial') return;
  let seen = {};
  try { seen = JSON.parse(localStorage.getItem('mirrorline.hints')) || {}; } catch (e) {}
  const n = seen[kind] || 0;
  if (n >= PICKUP_HINT_COUNT) return;
  seen[kind] = n + 1;
  try { localStorage.setItem('mirrorline.hints', JSON.stringify(seen)); } catch (e) {}
  toast = { text: PICKUP_HINTS[kind], until: ball.time + HINT_TIME };
}

function die(kind) {
  const c = ballCenter();
  ball.dead = { kind, t: 0, x: c.x, y: c.y, side: ball.side };
  ball.v = 0;
  ball.air = null;
  keys.left = keys.right = false;
  if (ball.dist > world.best) { world.newBest = true; saveBest(ball.dist); }
  if (mode === 'endless' && rec) {
    window.dispatchEvent(new CustomEvent('mirrorline:run', {
      detail: { distance: ball.dist, duration: ball.time, seed: world.seed, runId: world.runId, inputs: rec.log.join(' ') },
    }));
  }
}

// ---- Rendering ------------------------------------------------------------
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
let W, H, scale;

function resize() {
  const dpr = window.devicePixelRatio || 1;
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  // Fit the world's height, but on narrow (portrait) screens keep at least
  // MIN_VIEW_W of the line in view and centre the world vertically.
  scale = Math.min(H / WORLD_H, W / MIN_VIEW_W) * dpr;
}
const MIN_VIEW_W = 560;
window.addEventListener('resize', resize);

// Trace the line from x0 to x1, then close the shape off at y = edge.
function traceSide(x0, x1, edge) {
  const k0 = segFromX(x0);
  let k1 = k0;
  while (k1 < P.length - 1 && P[k1].x <= x1) k1++;
  ctx.beginPath();
  ctx.moveTo(P[k0].x, P[k0].y);
  for (let k = k0 + 1; k <= k1; k++) ctx.lineTo(P[k].x, P[k].y);
  ctx.lineTo(P[k1].x, edge);
  ctx.lineTo(P[k0].x, edge);
  ctx.closePath();
}

// ---- Camera ---------------------------------------------------------------
// Render-only: eases ahead of the ball and zooms out a little with speed, and
// shakes on flips, near misses and deaths. It watches the ball's state from
// here so step() never touches it and replays stay exact.
const SHAKE_PX = [0, 6, 14];
const cam = { x: 0, y: WORLD_H / 2, zoom: 1, trauma: 0, t: 0, last: 0, world: null, side: 1, dead: false, near: new WeakSet() };
const NEAR_KINDS = new Set(['cactus', 'bomb', 'saw']);
const DEATH_SHAKE = { boom: 1, pop: 0.8, flat: 0.6, fall: 0.35, up: 0.35, down: 0.35 };

function kick(amount) { cam.trauma = Math.min(1, cam.trauma + amount); }
const sfx = (name) => window.mirrorlineAudio?.sfx(name);
const DEATH_SOUND = { pop: 'pop', boom: 'boom', flat: 'flat', fall: 'fall', up: 'fall', down: 'fall', stall: 'fizzle', stuck: 'fizzle' };

function updateCamera(c) {
  const now = performance.now();
  const dt = Math.min(0.05, Math.max(0, (now - cam.last) / 1000));
  cam.last = now;
  cam.dt = dt;
  cam.t += dt;
  const rm = reducedMotion();
  const vn = ball.dead ? 0 : Math.max(0, Math.min(1, (ball.v - 120) / 240));
  const zoom = rm ? 1 : 1 - 0.1 * vn;
  const viewW = canvas.width / (scale * zoom);
  const tx = Math.max(0, Math.min(c.x - viewW * 0.35 + viewW * 0.12 * vn, world.track.x - viewW));
  const ty = rm ? WORLD_H / 2 : WORLD_H / 2 + (c.y - WORLD_H / 2) * 0.3;
  if (cam.world !== world) {
    Object.assign(cam, { world, x: tx, y: ty, zoom, trauma: 0, side: ball.side, dead: false });
  } else {
    const k = 1 - Math.exp(-dt * (rm ? 2 : 4));
    cam.x += (tx - cam.x) * k;
    cam.y += (ty - cam.y) * k;
    cam.zoom += (zoom - cam.zoom) * k;
  }
  if (ball.side !== cam.side) { cam.side = ball.side; kick(0.15); sfx(ball.side > 0 ? 'flipUp' : 'flipDown'); }
  if (cam.flipT < 1 && ball.flipT >= 1 && !ball.dead) sfx('land');
  cam.flipT = ball.flipT;
  if (ball.dead && !cam.dead) { cam.dead = true; kick(DEATH_SHAKE[ball.dead.kind] || 0); sfx(DEATH_SOUND[ball.dead.kind]); }
  if (!ball.dead) {
    cam.dead = false;
    for (const it of world.items) {
      if (it.taken || it.side === ball.side || !NEAR_KINDS.has(it.kind) || cam.near.has(it)) continue;
      if (Math.abs(it.x - c.x) < 12) { cam.near.add(it); kick(0.3); sfx('near'); }
    }
  }
  cam.trauma = Math.max(0, cam.trauma - dt * 1.5);
}

function render() {
  const c = ballCenter();
  updateCamera(c);
  const s = scale * cam.zoom;
  const viewW = canvas.width / s;
  const camX = cam.x;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const tr = cam.trauma * cam.trauma, level = shakeLevel();
  const amp = SHAKE_PX[level] * (window.devicePixelRatio || 1) * tr;
  const sx = amp * Math.sin(cam.t * 71), sy = amp * Math.sin(cam.t * 53 + 1);
  const rot = 0.004 * level * tr * Math.sin(cam.t * 37);
  ctx.setTransform(1, 0, 0, 1, canvas.width / 2 + sx, canvas.height / 2 + sy);
  ctx.rotate(rot);
  ctx.transform(s, 0, 0, s, -(camX + viewW / 2) * s, -cam.y * s);

  const x0 = camX - 50, x1 = camX + viewW + 50;
  drawEchoes(x0, x1, 1);
  // Black side: everything below the line.
  traceSide(x0, x1, FAR_BELOW);
  ctx.fillStyle = INK;
  ctx.fill();
  drawEchoes(x0, x1, -1);
  updateFx(c, x0, x1);
  drawFx(true);

  drawEndless(camX, camX + viewW);

  // Draw each side clipped to its own world, so while crossing the line the
  // ball is black in the white world and white in the black world.
  if (ball.dead) drawDead();
  else if (!onTitle()) { // the ball arrives when play starts
    drawLiveBall(c);
    if (ball.stall > 0.8 || (ball.tokens === 0 && ball.idle > 2)) {
      ctx.strokeStyle = '#8a8a8a';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(c.x, c.y, R + 8 + 4 * Math.sin(ball.time * 14), 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  drawFx(false);
  window.mirrorlineAudio?.music(!paused() || onTitle(), ball.side < 0, ball.dist);
  window.mirrorlineAudio?.roll(!onTitle() && !paused() && !ball.dead && !ball.air ? Math.min(1, Math.abs(ball.v) / MAX_V) : 0);

  updateHud();
}

// ---- Depth and particles --------------------------------------------------
// Two faint copies of the track drift behind each world at slower speeds, and
// particles obey the world they're in: dust falls above the line and rises
// below it. All render-only, and random numbers come from Math.random: the
// seeded world.rng builds the track and must never be called from here.
const ECHOES = [[0.3, 150, 0.035], [0.55, 80, 0.05]]; // [speed, offset from the line, tint]
const ECHO_STEP = 10;

function drawEchoes(x0, x1, side) {
  const mid = WORLD_H / 2;
  ctx.save();
  traceSide(x0, x1, side > 0 ? FAR_ABOVE : FAR_BELOW);
  ctx.clip();
  for (const [speed, off, tint] of ECHOES) {
    const f = reducedMotion() ? 1 : speed;
    const lag = cam.x * (1 - f);
    ctx.beginPath();
    for (let x = x0; x <= x1 + ECHO_STEP; x += ECHO_STEP) {
      const y = mid + (posAt(sFromX(x - lag + 400 * speed)).y - mid) * 0.7 - side * off + (cam.y - mid) * (1 - f);
      if (x === x0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.lineTo(x1 + ECHO_STEP, side > 0 ? FAR_ABOVE : FAR_BELOW);
    ctx.lineTo(x0, side > 0 ? FAR_ABOVE : FAR_BELOW);
    ctx.closePath();
    ctx.fillStyle = side > 0 ? `rgba(28,28,28,${tint})` : `rgba(255,255,255,${tint})`;
    ctx.fill();
  }
  ctx.restore();
}

const COARSE = matchMedia('(pointer: coarse)').matches;
const FX_MAX = COARSE ? 80 : 160;
const DUST = COARSE ? 20 : 40;
const fx = { parts: [], prevOff: 1, dead: false, world: null };

function lineYAt(x) { return posAt(sFromX(x)).y; }

function spawn(p) { if (fx.parts.length < FX_MAX) fx.parts.push(p); }

function burst(x, y, n, speed, life) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = speed * (0.4 + Math.random() * 0.6);
    const vy = Math.sin(a) * v, above = y + vy * 0.05 < lineYAt(x);
    spawn({ x, y, vx: Math.cos(a) * v, vy, g: above ? 900 : -900, life: life * (0.7 + Math.random() * 0.5), r: 2.5 + Math.random() * 3, c: above ? INK : '#fff' });
  }
}

function updateFx(c, x0, x1) {
  const dt = cam.dt || 0;
  if (fx.world !== world) { fx.world = world; fx.parts.length = 0; fx.dead = false; }
  const rm = reducedMotion();
  const off = ball.air ? ball.side : currentOffset();
  if (!ball.dead && ball.flipT < 1 && Math.sign(off) !== Math.sign(fx.prevOff)) {
    const y = lineYAt(c.x), n = rm ? 6 : 14;
    for (let i = 0; i < n; i++) {
      const up = i % 2 === 0, v = 80 + Math.random() * 220;
      spawn({ x: c.x, y, vx: (Math.random() < 0.5 ? -1 : 1) * v, vy: (up ? -1 : 1) * (30 + Math.random() * 140), g: up ? 900 : -900, life: 0.3 + Math.random() * 0.3, c: up ? INK : '#fff', spark: true });
    }
  }
  fx.prevOff = off;
  if (ball.dead && !fx.dead) {
    fx.dead = true;
    const k = ball.dead.kind;
    if (k === 'boom' || k === 'pop') burst(ball.dead.x, ball.dead.y, rm ? 14 : k === 'boom' ? 40 : 26, k === 'boom' ? 420 : 300, 1);
  }
  if (!ball.dead) fx.dead = false;

  let dust = 0;
  for (const p of fx.parts) {
    p.life -= dt;
    if (p.dust) {
      if (rm || p.x < x0 - 100 || p.x > x1 + 100 || Math.sign(lineYAt(p.x) - p.y) !== p.side) p.life = 0;
      dust++;
    }
    p.vy += (p.g || 0) * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
  }
  fx.parts = fx.parts.filter((p) => p.life > 0);
  if (rm) return;
  for (; dust < DUST && fx.parts.length < FX_MAX; dust++) {
    const x = x0 + Math.random() * (x1 - x0), y = cam.y - WORLD_H * 0.7 + Math.random() * WORLD_H * 1.4;
    const side = Math.sign(lineYAt(x) - y) || 1;
    spawn({ dust: true, x, y, side, vx: -12 - Math.random() * 10, vy: side * (14 + Math.random() * 16), g: 0, life: 3 + Math.random() * 5, r: 1.2 + Math.random() * 2, c: side > 0 ? '#c9c9c9' : '#4d4d4d' });
  }
}

function drawFx(back) {
  for (const p of fx.parts) {
    if (!!p.dust !== back) continue;
    ctx.globalAlpha = Math.min(1, p.dust ? p.life : p.life * 3);
    ctx.fillStyle = ctx.strokeStyle = p.c;
    if (p.spark) {
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - p.vx * 0.04, p.y - p.vy * 0.04);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

function drawBallInSide(cx, cy, side, rx = R, ry = R, notch = true) {
  // Inside a swap zone the worlds trade colours, so the ball does too.
  const z = world?.swaps.find((z) => cx + rx > z.x0 && cx - rx < z.x1);
  if (z) {
    drawBallPart(cx, cy, side, rx, ry, notch, side, (c) => { c.rect(z.x0, FAR_ABOVE, z.x1 - z.x0, FAR_BELOW - FAR_ABOVE); });
    drawBallPart(cx, cy, side, rx, ry, notch, -side, (c) => {
      c.rect(FAR_ABOVE, FAR_ABOVE, z.x0 - FAR_ABOVE, FAR_BELOW - FAR_ABOVE);
      c.rect(z.x1, FAR_ABOVE, 1e6, FAR_BELOW - FAR_ABOVE);
    });
    return;
  }
  drawBallPart(cx, cy, side, rx, ry, notch, -side, null);
}

// Flip juice, drawn only: stretch along the dive, squash on landing, a short
// trail and a ripple where the ball crosses the line. It reads the ball's
// state each frame and never writes it.
let ballTilt = 0;
const juice = { last: 0, prevOff: 1, prevFlipT: 1, sq: 0, trail: [], ripples: [] };

function drawLiveBall(c) {
  const now = performance.now(), dt = Math.min(0.05, Math.max(0, (now - juice.last) / 1000));
  juice.last = now;
  if (reducedMotion() || ball.air) {
    juice.trail.length = 0;
    juice.ripples.length = 0;
    juice.prevFlipT = ball.flipT;
    drawBallInSide(c.x, c.y, 1);
    drawBallInSide(c.x, c.y, -1);
    return;
  }
  const off = currentOffset();
  if (ball.flipT < 1 && Math.sign(off) !== Math.sign(juice.prevOff)) juice.ripples.push({ x: c.x, t: 0 });
  if (juice.prevFlipT < 1 && ball.flipT >= 1) juice.sq = 1;
  juice.prevOff = off;
  juice.prevFlipT = ball.flipT;
  juice.sq = Math.max(0, juice.sq - dt / 0.12);
  drawRipples(dt);

  const tg = tanAt(ball.s), nx = tg.y, ny = -tg.x;
  let rx = R, ry = R, cx = c.x, cy = c.y;
  if (ball.flipT < 1) {
    const t = ball.flipT, h = 0.02;
    const speed = Math.abs(flipOffset(Math.min(1, t + h)) - flipOffset(Math.max(0, t - h))) / (2 * h * FLIP_TIME);
    const k = 1 + Math.min(0.3, speed * 0.03);
    ry = R * k; rx = R / k;
    juice.trail.push(cx, cy);
    if (juice.trail.length > 8) juice.trail.splice(0, 2);
  } else {
    juice.trail.length = 0;
    if (juice.sq > 0) {
      ry = R * (1 - 0.22 * juice.sq); rx = R * (1 + 0.22 * juice.sq);
      cx += nx * ball.side * (ry - R); cy += ny * ball.side * (ry - R);
    }
  }
  ballTilt = Math.atan2(tg.y, tg.x);
  for (let i = 0; i < juice.trail.length; i += 2) {
    ctx.globalAlpha = 0.07 * (i / 2 + 1);
    drawBallInSide(juice.trail[i], juice.trail[i + 1], 1, R * 0.92, R * 0.92, false);
    drawBallInSide(juice.trail[i], juice.trail[i + 1], -1, R * 0.92, R * 0.92, false);
  }
  ctx.globalAlpha = 1;
  drawBallInSide(cx, cy, 1, rx, ry);
  drawBallInSide(cx, cy, -1, rx, ry);
  ballTilt = 0;
}

function drawRipples(dt) {
  const LIFE = 0.6;
  juice.ripples = juice.ripples.filter((r) => (r.t += dt) < LIFE);
  for (const r of juice.ripples) {
    const fade = 1 - r.t / LIFE;
    ctx.strokeStyle = GREY;
    ctx.lineWidth = 3;
    ctx.globalAlpha = fade;
    ctx.beginPath();
    for (let dx = -72; dx <= 72; dx += 4) {
      const s = sFromX(r.x + dx), p = posAt(s), tg = tanAt(s);
      const a = 7 * fade * Math.exp(-dx * dx / 1500) * Math.sin(r.t * 28 - Math.abs(dx) * 0.09);
      const x = p.x + tg.y * a, y = p.y - tg.x * a;
      if (dx === -72) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

// `look` is the side whose colours to use; `area` limits drawing along x.
function drawBallPart(cx, cy, side, rx, ry, notch, look, area) {
  ctx.save();
  if (area) { ctx.beginPath(); area(ctx); ctx.clip(); }
  traceSide(cx - R * 4, cx + R * 4, side > 0 ? FAR_ABOVE : FAR_BELOW);
  ctx.clip();
  ctx.fillStyle = look < 0 ? INK : '#fff';
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, ballTilt, 0, Math.PI * 2);
  ctx.fill();
  if (!notch) { ctx.restore(); return; }
  ctx.fillStyle = look < 0 ? '#fff' : INK;
  ctx.beginPath();
  ctx.arc(cx + Math.sin(ball.spin) * R * 0.58, cy - Math.cos(ball.spin) * R * 0.58, R * 0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// ---- Endless drawing ------------------------------------------------------
const GREY = '#8a8a8a';

// The arc through a swap zone: dashed where the ball flew, and ahead of a
// zone a faint preview of where its current speed would take it.
function drawSwapPath() {
  ctx.save();
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.strokeStyle = GREY;
  const tr = ball.trail;
  if (tr && tr.length > 3) {
    ctx.globalAlpha = ball.air || ball.dead ? 0.9 : Math.max(0, 0.9 - (ball.time - ball.trailEnd) * 0.9);
    ctx.setLineDash([8, 9]);
    ctx.beginPath();
    ctx.moveTo(tr[0], tr[1]);
    for (let i = 2; i < tr.length; i += 2) ctx.lineTo(tr[i], tr[i + 1]);
    ctx.stroke();
  }
  const pv = !ball.air && !ball.dead && ball.flipT >= 1 && previewSwap();
  if (pv) {
    ctx.globalAlpha = 0.45;
    ctx.setLineDash([3, 9]);
    ctx.beginPath();
    ctx.moveTo(pv[0], pv[1]);
    for (let i = 2; i < pv.length; i += 2) ctx.lineTo(pv[i], pv[i + 1]);
    ctx.stroke();
  }
  ctx.restore();
}

function previewSwap() {
  const c = ballCenter();
  const z = world.swaps.find((z) => z.x0 > c.x && z.x0 - c.x < 380);
  if (!z || ball.v < 60) return null;
  const v = Math.min(MAX_V, ball.v);
  const y0 = posAt(sFromX(z.x0)).y - ball.side * R;
  const pts = [z.x0, y0];
  let x = z.x0, y = y0, vy = 0;
  for (let i = 0; i < 120; i++) {
    const dt = 1 / 60;
    vy += (x <= z.x1 ? -1 : 1) * ball.side * G * AIR_GRAVITY * dt;
    x += v * dt; y += vy * dt;
    pts.push(x, y);
    const ly = posAt(sFromX(x)).y;
    if (x > z.x1 && (y - ly) * ball.side > -R) break;
    if (Math.abs(y - ly) > LOST_AT) break;
  }
  return pts;
}

function drawEndless(x0, x1) {
  const t = ball.time;
  for (const z of world.swaps) {
    if (z.x1 < x0 - 400 || z.x0 > x1) continue;
    // The worlds swap colours: dark above the line, light below it.
    ctx.save();
    ctx.beginPath();
    ctx.rect(z.x0, FAR_ABOVE, z.x1 - z.x0, FAR_BELOW - FAR_ABOVE);
    ctx.clip();
    ctx.fillStyle = '#fff';
    ctx.fillRect(z.x0, FAR_ABOVE, z.x1 - z.x0, FAR_BELOW - FAR_ABOVE);
    traceSide(z.x0 - 10, z.x1 + 10, FAR_ABOVE);
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.restore();
  }
  drawSwapPath();
  if (world.best > 0) {
    const bx = world.startX + world.best / M_PER_UNIT;
    if (bx > x0 && bx < x1 + 200) {
      ctx.strokeStyle = GREY;
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 8]);
      ctx.beginPath();
      ctx.moveTo(bx, FAR_ABOVE);
      ctx.lineTo(bx, FAR_BELOW);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = GREY;
      ctx.font = '600 15px "Instrument Sans", sans-serif';
      ctx.fillText(`best ${Math.floor(world.best)} m`, bx + 8, 90);
    }
  }
  for (const it of world.items) {
    if (it.taken || it.x < x0 - 200 || it.x > x1 + 200) continue;
    const fg = it.side > 0 ? INK : '#fff', bg = it.side > 0 ? '#fff' : INK;
    ctx.save();
    if (it.kind === 'roller') { drawRoller(it); ctx.restore(); continue; }
    ctx.translate(it.x, it.y);
    ctx.scale(1, -it.side); // local +y points away from the line, into its world
    switch (it.kind) {
      case 'cactus': drawCactus(fg); break;
      case 'bomb': drawBomb(fg, bg, t); break;
      case 'saw': drawSaw(fg, bg, t); break;
      case 'energy': {
        const b = R + 3 * Math.sin(t * 4 + it.x);
        ctx.fillStyle = fg;
        diamond(0, b, 13); ctx.fill();
        ctx.fillStyle = bg;
        diamond(0, b, 6); ctx.fill();
        break;
      }
      case 'token': {
        const b = R + 3 * Math.sin(t * 4 + it.x);
        ctx.fillStyle = bg;
        ctx.beginPath(); ctx.arc(0, b, 12, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = fg;
        ctx.beginPath(); ctx.arc(0, b, 12, 0, Math.PI); ctx.fill();
        ctx.strokeStyle = fg; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(0, b, 12, 0, Math.PI * 2); ctx.stroke();
        break;
      }
      case 'shutter': {
        const o = shutterOpen(it) * 150;
        ctx.fillStyle = GREY;
        ctx.fillRect(-GATE_HALF, o, GATE_HALF * 2, 170);
        ctx.fillRect(-GATE_HALF, -o - 170, GATE_HALF * 2, 170);
        break;
      }
      case 'toll': {
        ctx.fillStyle = GREY;
        ctx.globalAlpha = it.paid ? 0.25 : 1;
        ctx.fillRect(-GATE_HALF, -190, GATE_HALF * 2, 380);
        ctx.globalAlpha = 1;
        if (!it.paid) {
          ctx.fillStyle = '#fff';
          ctx.beginPath(); ctx.arc(0, 110, 13, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = INK;
          ctx.beginPath(); ctx.arc(0, 110, 13, Math.PI, Math.PI * 2); ctx.fill();
        }
        break;
      }
      case 'turnstile': {
        ctx.rotate(t * 2);
        ctx.fillStyle = GREY;
        ctx.fillRect(-4, -70, 8, 140);
        ctx.fillRect(-70, -4, 140, 8);
        ctx.beginPath(); ctx.arc(0, 0, 9, 0, Math.PI * 2); ctx.fill();
        break;
      }
    }
    ctx.restore();
  }
}

function diamond(x, y, r) {
  ctx.beginPath();
  ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y);
  ctx.closePath();
}

function drawCactus(fg) {
  ctx.fillStyle = fg;
  ctx.beginPath();
  ctx.roundRect(-12, 0, 24, 70, [0, 0, 12, 12]);
  ctx.roundRect(-30, 30, 10, 26, [0, 0, 5, 5]);
  ctx.rect(-22, 30, 10, 10);
  ctx.roundRect(20, 38, 10, 22, [0, 0, 5, 5]);
  ctx.rect(12, 38, 10, 10);
  ctx.fill();
  ctx.strokeStyle = fg;
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (const [x, y, dx, dy] of [[-12, 20, -6, 2], [-12, 52, -6, 2], [12, 26, 6, 2], [12, 62, 6, 2], [0, 70, 0, 6], [-30, 50, -6, 2], [30, 54, 6, 2]]) {
    ctx.moveTo(x, y); ctx.lineTo(x + dx, y + dy);
  }
  ctx.stroke();
}

function drawBomb(fg, bg, t) {
  ctx.fillStyle = fg;
  ctx.beginPath(); ctx.arc(0, 24, 22, 0, Math.PI * 2); ctx.fill();
  ctx.fillRect(4, 40, 10, 9);
  ctx.strokeStyle = fg; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.moveTo(10, 48); ctx.quadraticCurveTo(16, 60, 24, 58); ctx.stroke();
  ctx.fillStyle = bg; ctx.globalAlpha = 0.35;
  ctx.beginPath(); ctx.arc(-8, 32, 5, 0, Math.PI * 2); ctx.fill();
  const f = 0.6 + 0.4 * Math.sin(t * 40);
  ctx.fillStyle = GREY; ctx.globalAlpha = 0.25 + 0.2 * f;
  ctx.beginPath(); ctx.arc(25, 59, 9 * f + 4, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = fg; ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3 + t * 9, len = 4 + 5 * ((Math.sin(t * 31 + i * 7) + 1) / 2);
    ctx.moveTo(25 + Math.cos(a) * 3, 59 + Math.sin(a) * 3);
    ctx.lineTo(25 + Math.cos(a) * len * 1.6, 59 + Math.sin(a) * len * 1.6);
  }
  ctx.stroke();
}

function drawSaw(fg, bg, t) {
  ctx.beginPath(); ctx.rect(-SAW_R - 4, 0, SAW_R * 2 + 8, SAW_R + 4); ctx.clip();
  ctx.rotate(t * 7);
  ctx.fillStyle = fg;
  ctx.beginPath();
  for (let i = 0; i < 24; i++) {
    const a = i * Math.PI / 12, r = i % 2 ? SAW_R - 8 : SAW_R;
    ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = bg;
  ctx.beginPath(); ctx.arc(0, 0, 7, 0, Math.PI * 2); ctx.fill();
}

function drawRoller(it) {
  if (it.s == null) { it.s = sFromX(it.x); it.v = 0; }
  const p = centerAt(it.s, ROLLER_R, it.side);
  ctx.fillStyle = '#7d7d7d';
  ctx.beginPath(); ctx.arc(p.x, p.y, ROLLER_R, 0, Math.PI * 2); ctx.fill();
  const a = it.spin || 0;
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(p.x + Math.sin(a) * 22, p.y - Math.cos(a) * 22, 5, 0, Math.PI * 2); ctx.fill();
}

// The run's end: go flat, blow up, fall through, or fade out.
function drawDead() {
  const d = ball.dead, sd = d.side, t = d.t;
  if (d.kind === 'flat') {
    const e = Math.min(1, t / 0.7);
    const rx = R * (1 + 0.9 * e), ry = R * Math.max(0.15, 1 - 0.85 * e);
    const cy = d.y + sd * (R - ry);
    drawBallInSide(d.x, cy, 1, rx, ry, false);
    drawBallInSide(d.x, cy, -1, rx, ry, false);
    if (t < 1) {
      ctx.fillStyle = GREY;
      for (let i = 0; i < 5; i++) {
        const u = Math.min(1, t * 1.4 + i * 0.08);
        ctx.globalAlpha = 1 - u;
        ctx.beginPath();
        ctx.arc(d.x - R * 0.8 - u * (20 + i * 8), d.y - sd * (u * (18 + i * 7)), 4 + u * 6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  } else if (d.kind === 'boom' || d.kind === 'pop') {
    ctx.strokeStyle = GREY;
    ctx.fillStyle = GREY;
    ctx.globalAlpha = Math.max(0, 1 - t);
    ctx.lineWidth = 6;
    ctx.beginPath(); ctx.arc(d.x, d.y, 20 + t * 260, 0, Math.PI * 2); ctx.stroke();
    for (let i = 0; i < 12; i++) {
      const a = i * Math.PI / 6 + 0.3;
      ctx.beginPath(); ctx.arc(d.x + Math.cos(a) * t * 180, d.y + Math.sin(a) * t * 180, 5, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  } else if (d.kind === 'up' || d.kind === 'down') {
    const k = Math.max(0.2, 1 - t * 0.6);
    const y = d.y - sd * 700 * t * t;
    drawBallInSide(d.x, y, sd, R * k, R * k, false);
  } else if (d.kind === 'fall') {
    const k = Math.max(0.2, 1 - t * 0.6);
    const y = d.y + sd * 700 * t * t;
    drawBallInSide(d.x, y, 1, R * k, R * k, false);
    drawBallInSide(d.x, y, -1, R * k, R * k, false);
  } else {
    ctx.globalAlpha = Math.max(0.25, 1 - t);
    drawBallInSide(d.x, d.y, 1);
    drawBallInSide(d.x, d.y, -1);
    ctx.globalAlpha = 1;
  }
}

// ---- HUD ------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const hud = {
  time: $('time'),
  levelName: $('level-name'),
  levelNum: $('level-num'),
  help: $('help'),
  helpBtn: $('help-btn'),
  pause: $('pause'),
  pauseBtn: $('pause-btn'),
  done: $('done'),
  doneTitle: $('done-title'),
  doneDist: $('done-dist'),
  doneBest: $('done-best'),
  doneTime: $('done-time'),
  energy: $('energy'),
  energyFill: $('energy-fill'),
  tokens: $('tokens'),
  hint: $('hint'),
  skip: $('skip'),
};
const TOKENS_SHOWN = 6; // more than this shows as +N
const TOKEN_ICON = '<svg width="22" height="22" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" stroke-width="2.5"/><path d="M2 10a8 8 0 0 1 16 0z" fill="currentColor"/></svg>';
const NO_TOKEN_ICON = '<svg width="22" height="22" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="3 3" opacity="0.6"/></svg>';
const DEATH_TITLES = { pop: 'Popped', flat: 'Flattened', boom: 'Blown up', fall: 'Fell through', up: 'Fell up', down: 'Fell down', stall: 'Out of energy', stuck: 'Stuck' };
let shown = {};

function formatTime(s) {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}

function setText(el, key, value) {
  if (shown[key] !== value) { el.textContent = value; shown[key] = value; }
}

function updateHud() {
  const tut = mode === 'tutorial';
  hud.skip.hidden = !tut;
  const text = tut ? currentHint() : toast && ball.time < toast.until && !ball.dead ? toast.text : '';
  hud.hint.hidden = !text;
  setText(hud.hint, 'hint', text);
  hud.energyFill.style.width = `${Math.round(ball.energy * 100)}%`;
  if (shown.tokens !== ball.tokens) {
    const n = ball.tokens, shownIcons = Math.min(n, TOKENS_SHOWN), was = shown.tokens;
    if (was != null && n === was + 1 && !ball.dead) sfx('token');
    const icons = Array.from({ length: shownIcons }, (_, i) => (i === shownIcons - 1 && was != null && n > was && n <= TOKENS_SHOWN ? `<span class="gain">${TOKEN_ICON}</span>` : TOKEN_ICON));
    const spent = was != null && n < was && n < TOKENS_SHOWN ? `<span class="spend">${TOKEN_ICON}</span>` : '';
    hud.tokens.innerHTML = n ? icons.join('') + spent + (n > TOKENS_SHOWN ? `<span class="more">+${n - TOKENS_SHOWN}</span>` : '') : NO_TOKEN_ICON + spent;
    hud.tokens.setAttribute('aria-label', `${n} flip${n === 1 ? '' : 's'}`);
    shown.tokens = ball.tokens;
  }
  setText(hud.time, 'time', formatTime(ball.time));
  if (mode === 'tutorial') {
    setText(hud.levelName, 'levelName', 'Practice');
    setText(hud.levelNum, 'levelNum', 'how to play');
  } else {
    const m = Math.floor(ball.dist), beat = world.best > 0 && ball.dist > world.best;
    if (shown.hundreds != null && Math.floor(m / 100) > shown.hundreds && !ball.dead) { retrigger(hud.levelName, 'ms'); if (!beat) sfx('mile'); }
    shown.hundreds = Math.floor(m / 100);
    setText(hud.levelName, 'levelName', `${m} m`);
    if (beat && !shown.beat && !ball.dead) {
      retrigger(hud.levelNum, 'nb');
      sfx('best');
      const ring = document.createElement('div');
      ring.className = 'best-ring';
      ring.addEventListener('animationend', () => ring.remove());
      document.body.appendChild(ring);
      setTimeout(() => ring.remove(), 1000);
    }
    shown.beat = beat;
    setText(hud.levelNum, 'levelNum', beat ? 'new best' : `best ${Math.floor(world.best)} m`);
  }
  if (shown.energyWorld === world && ball.energy - shown.energy > 0.15) { retrigger(hud.energy.querySelector('.bar'), 'flash'); sfx('energy'); }
  shown.energy = ball.energy;
  shown.energyWorld = world;
  const done = !!ball.dead && ball.dead.t > DEATH_TIME;
  if (shown.done !== done) {
    hud.done.hidden = !done;
    shown.done = done;
    if (done) {
      hud.doneTitle.textContent = DEATH_TITLES[ball.dead.kind];
      hud.doneTime.textContent = formatTime(ball.time);
      countUp(hud.doneDist, Math.floor(ball.dist));
      hud.done.style.setProperty('--split', `${hud.done.querySelector('.above').offsetHeight}px`);
      hud.doneBest.textContent = world.newBest ? 'new best' : `best ${Math.floor(world.best)} m`;
    }
  }
}

function retrigger(el, cls) {
  el.classList.remove(cls);
  void el.offsetWidth; // restart the animation
  el.classList.add(cls);
}

// The banner's distance counts up once the halves have opened.
function countUp(el, target) {
  if (reducedMotion() || target < 1) { el.textContent = `${target} m`; return; }
  const t0 = performance.now() + 250, dur = 600;
  el.textContent = '0 m';
  const tick = (now) => {
    const u = Math.max(0, Math.min(1, (now - t0) / dur));
    el.textContent = `${Math.floor(target * (1 - (1 - u) ** 3))} m`;
    if (u < 1 && !hud.done.hidden) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

const title = $('title');
function onTitle() { return !title.hidden; }
function playing() { return !onTitle() && !title.classList.contains('leaving'); }
function paused() { return !hud.help.hidden || !hud.pause.hidden || !playing(); }

function start(tutorial = !tutorialSeen()) {
  if (title.classList.contains('leaving')) return;
  title.classList.add('leaving');
  document.body.classList.add('playing');
  let begun = false;
  const begin = () => {
    if (begun) return;
    begun = true;
    title.hidden = true;
    title.classList.remove('leaving');
    if (tutorial) playTutorial(); else playEndless();
  };
  title.addEventListener('animationend', begin, { once: true });
  setTimeout(begin, 600); // in case the animation never runs
}

function toggleHelp(open = hud.help.hidden) {
  hud.help.hidden = !open;
  hud.helpBtn.setAttribute('aria-expanded', String(open));
  keys.left = keys.right = false;
  last = performance.now();
}

function togglePause(open = hud.pause.hidden) {
  if (open && (!playing() || ball.dead)) return;
  hud.pause.hidden = !open;
  hud.pauseBtn.setAttribute('aria-pressed', String(open));
  keys.left = keys.right = false;
  last = performance.now();
}

function restart() {
  togglePause(false);
  if (mode === 'tutorial') playTutorial(); else playEndless();
}

// Blur after clicking so Space flips the ball instead of re-pressing the button.
function onClick(id, fn) {
  $(id).addEventListener('click', (e) => { e.currentTarget.blur(); sfx('ui'); fn(); });
}
onClick('start', () => start());
onClick('title-help', () => start(true));
onClick('skip', finishTutorial);
onClick('help-btn', () => toggleHelp());
onClick('help-close', () => toggleHelp(false));
onClick('pause-btn', () => togglePause());
onClick('resume', () => togglePause(false));
onClick('pause-restart', restart);
onClick('replay', restart);

// ---- Settings -------------------------------------------------------------
// Sound, music, screen shake (0 off, 1 low, 2 full) and motion. Motion starts
// reduced when the OS asks for it; reduced motion also turns shake off.
const SETTINGS_KEY = 'mirrorline.settings';
const settings = {
  sound: true, music: true, shake: 1,
  motion: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'reduced' : 'full',
};
try { Object.assign(settings, JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}); } catch (e) {}
const reducedMotion = () => settings.motion === 'reduced';
const shakeLevel = () => (reducedMotion() ? 0 : settings.shake);

function applySettings() {
  document.body.classList.toggle('rm', reducedMotion());
  for (const seg of document.querySelectorAll('#settings .seg')) {
    const val = settings[seg.dataset.set];
    const v = typeof val === 'boolean' ? (val ? '1' : '0') : String(val);
    for (const b of seg.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === v));
  }
  window.dispatchEvent(new CustomEvent('mirrorline:settings', { detail: { ...settings } }));
}

function setSetting(key, value) {
  settings[key] = value;
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) {}
  applySettings();
}

for (const seg of document.querySelectorAll('#settings .seg')) {
  seg.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    b.blur();
    const key = seg.dataset.set, v = b.dataset.v;
    setSetting(key, key === 'motion' ? v : key === 'shake' ? +v : v === '1');
    sfx('ui');
  });
}
applySettings();

// ---- Input ----------------------------------------------------------------
window.addEventListener('keydown', (e) => {
  if (onTitle() && e.code === 'KeyH') { start(true); e.preventDefault(); return; }
  if (e.code === 'KeyH' || e.key === '?') { toggleHelp(); e.preventDefault(); return; }
  if (!hud.help.hidden) {
    if (e.code === 'Escape' || e.code === 'Space' || e.code === 'Enter') { toggleHelp(false); e.preventDefault(); }
    return;
  }
  if (onTitle()) {
    if (e.code === 'Space' || e.code === 'Enter') { e.preventDefault(); start(); }
    return;
  }
  if (e.code === 'KeyM') {
    setSetting('sound', !settings.sound);
    if (ball && !ball.dead && hud.pause.hidden) toast = { text: settings.sound ? 'Sound on' : 'Sound off', until: ball.time + 1.2 };
    e.preventDefault();
    return;
  }
  if (e.code === 'KeyP' || e.code === 'Escape') { togglePause(); e.preventDefault(); return; }
  if (e.code === 'KeyR') { restart(); e.preventDefault(); return; }
  if (mode === 'tutorial' && e.code === 'KeyS') { finishTutorial(); e.preventDefault(); return; }
  if (!hud.pause.hidden) return;
  if (ball.dead && ball.dead.t > DEATH_TIME && (e.code === 'Enter' || e.code === 'Space')) { restart(); e.preventDefault(); return; }
  if (e.code === 'ArrowLeft') keys.left = true;
  else if (e.code === 'ArrowRight') keys.right = true;
  else if (e.code === 'Space') { if (!e.repeat) pressFlip(); }
  else return;
  e.preventDefault();
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'ArrowLeft') keys.left = false;
  else if (e.code === 'ArrowRight') keys.right = false;
});
// Touch controls: hold the arrows to roll, tap Flip to flip.
// Uses touch events (with a mouse fallback) rather than pointer events, which
// some phone browsers don't deliver reliably to held buttons.
function press(el, onDown, onUp = () => {}) {
  el.addEventListener('touchstart', (e) => { e.preventDefault(); onDown(); }, { passive: false });
  el.addEventListener('touchend', (e) => { e.preventDefault(); onUp(); }, { passive: false });
  el.addEventListener('touchcancel', () => onUp());
  el.addEventListener('mousedown', (e) => {
    e.preventDefault();
    onDown();
    window.addEventListener('mouseup', () => onUp(), { once: true });
  });
}
function holdButton(id, key) {
  const el = $(id);
  const set = (on) => {
    keys[key] = on && !paused();
    el.classList.toggle('held', keys[key]);
  };
  press(el, () => set(true), () => set(false));
}
holdButton('touch-left', 'left');
holdButton('touch-right', 'right');
press($('touch-flip'), () => { if (!paused()) pressFlip(); });
$('game').addEventListener('contextmenu', (e) => e.preventDefault());

// Pause when the tab is hidden.
document.addEventListener('visibilitychange', () => { if (document.hidden) togglePause(true); });

// ---- Loop -----------------------------------------------------------------
const SUBSTEP = 1 / 240;
let last = performance.now();
let acc = 0;
function frame(now) {
  acc += Math.min((now - last) / 1000, 0.1);
  last = now;
  while (acc >= SUBSTEP) { step(SUBSTEP); acc -= SUBSTEP; }
  render();
  requestAnimationFrame(frame);
}

resize();
playEndless();
requestAnimationFrame(frame);

// Exposed for quick tweaking from the console.
window.mirrorline = { get ball() { return ball; }, get world() { return world; }, get cam() { return cam; }, settings, playEndless, playTutorial, reset, step, flip, pressFlip, keys, ballCenter, sFromX };
