// Share card: runs of SHARE_MIN m or more can be shared as a 1080x1350 image.
// Reads game.js globals (ball, world, P, mode); doesn't touch gameplay.
(() => {
  const SHARE_MIN = 1000;
  const URL_TEXT = 'games.kanushka.com/mirrorline';
  const URL_FULL = 'https://games.kanushka.com/mirrorline/';
  const CW = 1080, CH = 1350, LINE_Y = 820, K = 0.65;
  const PAPER = '#fff', GREY = '#8a8a8a', DISPLAY = 'Unbounded, sans-serif', TEXT = '"Instrument Sans", sans-serif';

  const btn = document.getElementById('share');
  const done = document.getElementById('done');
  let card = null; // { file, blob, name, text } for the run on screen

  function fitFont(ctx, text, weight, size, family, maxW) {
    ctx.font = `${weight} ${size}px ${family}`;
    const w = ctx.measureText(text).width;
    if (w > maxW) ctx.font = `${weight} ${Math.floor(size * maxW / w)}px ${family}`;
  }

  function drawCard() {
    const d = ball.dead;
    const cv = document.createElement('canvas');
    cv.width = CW; cv.height = CH;
    const ctx = cv.getContext('2d');

    // The line around where the run ended, the ball at 70% across.
    const x0 = d.x - (CW * 0.7) / K, x1 = x0 + CW / K;
    const pts = [];
    for (let x = x0 - 8; x <= x1 + 8; x += 4) pts.push(posAt(sFromX(x)));
    const ys = pts.map((p) => p.y);
    const yRef = (Math.min(...ys) + Math.max(...ys)) / 2;
    const tx = (x) => (x - x0) * K, ty = (y) => LINE_Y + (y - yRef) * K;

    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, CW, CH);
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo : ctx.moveTo).call(ctx, tx(p.x), ty(p.y)));
    ctx.lineTo(CW + 20, CH + 20);
    ctx.lineTo(-20, CH + 20);
    ctx.closePath();
    ctx.fillStyle = INK;
    ctx.fill();

    for (const g of world.gaps) {
      if (g.x1 < x0 || g.x0 > x1) continue;
      ctx.fillStyle = '#b9b9b6';
      const gy = ty(posAt(sFromX(g.x0)).y);
      ctx.fillRect(tx(g.x0), gy - 120, (g.x1 - g.x0) * K, 240);
    }

    const r = R * K * 1.8;
    const c = d.kind === 'fall' ? { x: d.x, y: d.y } : centerAt(sFromX(d.x), r / K, d.side);
    ctx.fillStyle = d.side > 0 ? INK : PAPER;
    ctx.beginPath(); ctx.arc(tx(c.x), ty(c.y), r, 0, Math.PI * 2); ctx.fill();

    // Top: name and distance in ink on white.
    const pad = 80;
    ctx.fillStyle = INK;
    ctx.font = `700 60px ${DISPLAY}`;
    ctx.fillText('Mirrorline', pad, 140);
    ctx.fillStyle = GREY;
    ctx.font = `600 32px ${TEXT}`;
    ctx.fillText('Two worlds. One line.', pad + 2, 192);
    const m = Math.floor(ball.dist).toLocaleString('en');
    ctx.fillStyle = INK;
    fitFont(ctx, m, 700, 230, DISPLAY, CW - pad * 2);
    ctx.fillText(m, pad - 8, 470);
    ctx.font = `400 56px ${DISPLAY}`;
    ctx.fillText(world.newBest ? 'metres · new best' : 'metres', pad, 560);

    // Bottom: time and the url in white on black.
    const lowest = Math.max(...pts.map((p) => ty(p.y)));
    const tY = Math.max(1100, lowest + 140);
    ctx.fillStyle = PAPER;
    ctx.font = `400 72px ${DISPLAY}`;
    ctx.fillText(formatTime(ball.time), pad, tY);
    ctx.fillStyle = GREY;
    ctx.font = `600 32px ${TEXT}`;
    ctx.fillText(`time · ${DEATH_TITLES[d.kind].toLowerCase()}`, pad + 2, tY + 52);
    ctx.fillStyle = PAPER;
    ctx.font = `600 34px ${TEXT}`;
    ctx.fillText(URL_TEXT, pad + 2, CH - 72);
    return cv;
  }

  async function prepare() {
    card = null;
    const m = Math.floor(ball.dist);
    await Promise.all([`700 60px ${DISPLAY}`, `400 60px ${DISPLAY}`, `600 32px ${TEXT}`].map((f) => document.fonts.load(f)));
    const blob = await new Promise((res) => drawCard().toBlob(res, 'image/png'));
    if (!blob || done.hidden) return;
    const name = `mirrorline-${m}m.png`;
    card = {
      blob, name,
      file: new File([blob], name, { type: 'image/png' }),
      text: `I rolled ${m.toLocaleString('en')} m in Mirrorline. ${URL_FULL}`,
    };
  }

  function flash(label) {
    btn.textContent = label;
    setTimeout(() => { btn.textContent = 'Share'; }, 2500);
  }

  async function share() {
    if (!card) return;
    const data = { files: [card.file], text: card.text };
    if (navigator.canShare && navigator.canShare(data)) {
      try { await navigator.share(data); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(card.blob);
    a.download = card.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    let copied = false;
    try { await navigator.clipboard.writeText(URL_FULL); copied = true; } catch (e) {}
    flash(copied ? 'Saved · link copied' : 'Image saved');
  }

  new MutationObserver(() => {
    const show = !done.hidden && mode === 'endless' && ball.dead && ball.dist >= SHARE_MIN;
    btn.hidden = !show;
    btn.textContent = 'Share';
    if (show) prepare(); else card = null;
  }).observe(done, { attributes: true, attributeFilter: ['hidden'] });

  btn.addEventListener('click', (e) => { e.currentTarget.blur(); share(); });
  window.mirrorlineShareCard = drawCard;
})();
