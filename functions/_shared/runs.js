export const GAMES = {
  mirrorline: {
    speed: 18,
    slack: 20,
    maxDuration: 3600,
    stepsPerSecond: 240,
    metresPerFlip: 400,
    logCharsPerSecond: 120,
    physics: [1, 2],
  },
};

export const gameRules = (game) => (typeof game === 'string' && Object.hasOwn(GAMES, game) ? GAMES[game] : null);

export const RUN_TTL_MS = 24 * 3600 * 1000;
export const RUN_CLOCK_SLACK_MS = 5000;
export const MAX_OPEN_RUNS = 5;
export const RUN_ID = /^[A-Za-z0-9_-]{22}$/;

export function newRunId() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0];

// Mirrorline's input log: "<substep base36>.<bits>" joined by spaces; bits 1 left, 2 right, 4 flip.
// Returns null when the log is plausible for the claim, otherwise an error code.
export function checkInputs(rules, inputs, duration, distance) {
  if (typeof inputs !== 'string') return 'bad-inputs';
  if (inputs.length > 1000 + duration * rules.logCharsPerSecond) return 'bad-inputs';
  const steps = Math.ceil(duration * rules.stepsPerSecond) + 1;
  let last = 0, keys = 0, flips = 0, right = false;
  if (inputs) {
    for (const entry of inputs.split(' ')) {
      const m = /^([0-9a-z]{1,7})\.([0-7])$/.exec(entry);
      if (!m) return 'bad-inputs';
      const n = parseInt(m[1], 36), bits = +m[2];
      if (n < last || n > steps) return 'bad-inputs';
      const k = bits & 3;
      if (bits & 4) flips++;
      else if (k === keys) return 'bad-inputs';
      if (k & 2) right = true;
      keys = k;
      last = n;
    }
  }
  if (distance >= 5 && !right) return 'implausible';
  if (flips < Math.floor(distance / rules.metresPerFlip)) return 'implausible';
  return null;
}
