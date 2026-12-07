// Mirrorline sound: every effect is synthesised with WebAudio, no files.
// The game calls sfx(name), roll(speed) and music(...) from its render loop; nothing here
// feeds back into the simulation.
(() => {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) { window.mirrorlineAudio = { sfx() {}, roll() {} }; return; }
  let ac = null, master = null, sfxBus = null, noiseBuf = null, rollNode = null;
  const settings = () => window.mirrorline?.settings || { sound: true };

  // Browsers only allow audio after a user gesture.
  function unlock() {
    if (!ac) {
      ac = new AC();
      master = ac.createGain();
      master.connect(ac.destination);
      sfxBus = ac.createGain();
      sfxBus.connect(master);
      noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
      const ch = noiseBuf.getChannelData(0);
      for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
      apply();
    }
    if (ac.state === 'suspended' && !document.hidden) ac.resume();
  }
  for (const ev of ['keydown', 'pointerdown', 'touchstart']) window.addEventListener(ev, unlock, { passive: true });

  function apply() {
    if (!ac) return;
    sfxBus.gain.setTargetAtTime(settings().sound ? 0.5 : 0, ac.currentTime, 0.02);
  }
  window.addEventListener('mirrorline:settings', apply);
  document.addEventListener('visibilitychange', () => {
    if (!ac) return;
    if (document.hidden) ac.suspend(); else ac.resume();
  });

  function tone(f, d, o = {}) {
    const t = ac.currentTime + (o.at || 0), osc = ac.createOscillator(), v = ac.createGain();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(f, t);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + d);
    v.gain.setValueAtTime(0.0001, t);
    v.gain.exponentialRampToValueAtTime(o.g || 0.25, t + (o.atk || 0.005));
    v.gain.exponentialRampToValueAtTime(0.0001, t + d);
    osc.connect(v).connect(o.dest || sfxBus);
    osc.start(t);
    osc.stop(t + d + 0.05);
  }

  function noise(d, o = {}) {
    const t = ac.currentTime + (o.at || 0), src = ac.createBufferSource(), fl = ac.createBiquadFilter(), v = ac.createGain();
    src.buffer = noiseBuf;
    src.loop = true;
    fl.type = o.type || 'bandpass';
    fl.Q.value = o.q || 1;
    fl.frequency.setValueAtTime(o.f || 1000, t);
    if (o.to) fl.frequency.exponentialRampToValueAtTime(o.to, t + d);
    v.gain.setValueAtTime(o.g || 0.3, t);
    v.gain.exponentialRampToValueAtTime(0.0001, t + d);
    src.connect(fl).connect(v).connect(o.dest || sfxBus);
    src.start(t);
    src.stop(t + d + 0.05);
  }

  const SOUNDS = {
    flipDown: () => { noise(0.22, { f: 600, to: 3000, q: 2, g: 0.18 }); tone(740, 0.12, { to: 370, g: 0.12 }); },
    flipUp: () => { noise(0.22, { f: 600, to: 3000, q: 2, g: 0.18 }); tone(370, 0.12, { to: 740, g: 0.12 }); },
    land: () => tone(190, 0.06, { type: 'triangle', g: 0.3 }),
    token: () => { tone(880, 0.08, { type: 'square', g: 0.06 }); tone(1320, 0.12, { type: 'square', g: 0.06, at: 0.07 }); },
    energy: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.12, { g: 0.12, at: i * 0.045 })),
    deny: () => { tone(110, 0.09, { type: 'square', g: 0.08 }); tone(104, 0.09, { type: 'square', g: 0.08, at: 0.11 }); },
    near: () => noise(0.18, { f: 4000, to: 700, q: 4, g: 0.25 }),
    mile: () => { tone(784, 0.25, { type: 'triangle', g: 0.08 }); tone(1047, 0.3, { type: 'triangle', g: 0.07, at: 0.09 }); },
    best: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.22, { type: 'triangle', g: 0.13, at: i * 0.09 })),
    pop: () => { noise(0.08, { type: 'highpass', f: 1500, g: 0.4 }); tone(1100, 0.15, { to: 200, g: 0.2 }); },
    boom: () => { noise(0.8, { type: 'lowpass', f: 900, to: 80, g: 0.6 }); tone(70, 0.5, { to: 35, g: 0.5 }); },
    flat: () => tone(220, 0.45, { type: 'sawtooth', to: 55, g: 0.1 }),
    fall: () => tone(660, 0.9, { to: 110, g: 0.12 }),
    fizzle: () => tone(300, 0.6, { type: 'triangle', to: 90, g: 0.1 }),
    ui: () => tone(1500, 0.03, { g: 0.08 }),
  };

  function sfx(name) {
    if (!ac || ac.state !== 'running' || !settings().sound) return;
    SOUNDS[name]?.();
  }

  // A low rolling hum whose pitch and level follow the ball's speed (0..1).
  function roll(speed) {
    if (!ac || ac.state !== 'running') return;
    if (!rollNode) {
      const src = ac.createBufferSource(), fl = ac.createBiquadFilter(), v = ac.createGain();
      src.buffer = noiseBuf;
      src.loop = true;
      fl.type = 'lowpass';
      fl.Q.value = 3;
      v.gain.value = 0;
      src.connect(fl).connect(v).connect(sfxBus);
      src.start();
      rollNode = { fl, v };
    }
    const t = ac.currentTime;
    rollNode.fl.frequency.setTargetAtTime(150 + 600 * speed, t, 0.05);
    rollNode.v.gain.setTargetAtTime(speed > 0.02 ? 0.04 + 0.1 * speed : 0, t, 0.08);
  }

  // Music: a slow minor-pentatonic pulse. Below the line it is muffled and an
  // octave down, so a flip is heard as well as seen. It picks up after 1000 m.
  const SCALE = [0, 3, 5, 7, 10];
  let mus = null;

  function startMusic() {
    const bus = ac.createGain(), lp = ac.createBiquadFilter();
    bus.gain.value = 0;
    bus.gain.setTargetAtTime(0.5, ac.currentTime, 0.4);
    lp.type = 'lowpass';
    lp.frequency.value = 5000;
    bus.connect(lp).connect(master);
    mus = { bus, lp, n: 0, next: ac.currentTime + 0.1, seed: 7, below: false, bpm: 100 };
    mus.timer = setInterval(schedule, 25);
  }

  function stopMusic() {
    const m = mus;
    mus = null;
    clearInterval(m.timer);
    m.bus.gain.setTargetAtTime(0, ac.currentTime, 0.15);
    setTimeout(() => m.bus.disconnect(), 1000);
  }

  function schedule() {
    if (!mus || ac.state !== 'running') return;
    const rnd = () => (mus.seed = mus.seed * 16807 % 2147483647) / 2147483647;
    const sixteenth = 60 / mus.bpm / 4;
    while (mus.next < ac.currentTime + 0.15) {
      const n = mus.n, at = mus.next - ac.currentTime, oct = mus.below ? 0.5 : 1, dest = mus.bus;
      if (n % 4 === 0) tone(110 * oct * (Math.floor(n / 32) % 2 ? 0.75 : 1), 0.22, { type: 'triangle', g: 0.16, at, dest });
      if (n % 2 === 1 && rnd() < 0.45) {
        const st = SCALE[Math.floor(rnd() * 5)] + 12 * Math.floor(rnd() * 2);
        tone(440 * oct * 2 ** (st / 12), 0.3, { g: 0.05, at, dest });
      }
      if (n % 4 === 2) noise(0.04, { type: 'highpass', f: 7000, g: 0.05, at, dest });
      mus.next += sixteenth;
      mus.n++;
    }
  }

  // Called every frame with what the game is doing.
  function music(on, below, dist) {
    if (!ac || ac.state !== 'running') return;
    const want = on && settings().music;
    if (want && !mus) startMusic();
    if (!want && mus) stopMusic();
    if (!mus) return;
    if (mus.below !== below) {
      mus.below = below;
      mus.lp.frequency.setTargetAtTime(below ? 650 : 5000, ac.currentTime, 0.08);
    }
    mus.bpm = dist > 1000 ? 108 : 100;
  }

  window.mirrorlineAudio = { sfx, roll, music, get context() { return ac; }, get master() { return master; }, tone, noise };
})();
