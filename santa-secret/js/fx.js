// Santa Secret — décor et effets : neige, guirlande, confettis, petits sons.
// Rien ici n'est indispensable au tirage : tout échoue en silence.

const MUTE_KEY = 'santa-secret:muet';

export function prefersReducedMotion() {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Neige                                                              */
/* ------------------------------------------------------------------ */

export function startSnow(canvas) {
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const still = prefersReducedMotion();
  let w = 0;
  let h = 0;
  let flakes = [];
  let raf = 0;
  let last = 0;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = canvas.clientWidth || window.innerWidth;
    h = canvas.clientHeight || window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const wanted = Math.max(36, Math.min(130, Math.round((w * h) / 9000)));
    while (flakes.length < wanted) flakes.push(makeFlake(true));
    flakes.length = wanted;
    if (still) draw(0);
  }

  function makeFlake(anywhere) {
    const r = 1 + Math.random() * 2.6;
    return {
      x: Math.random() * (w || 400),
      y: anywhere ? Math.random() * (h || 800) : -8,
      r,
      vy: 18 + r * 14 + Math.random() * 14,
      sway: 8 + Math.random() * 22,
      phase: Math.random() * Math.PI * 2,
      speed: 0.4 + Math.random() * 0.9,
      alpha: 0.45 + Math.random() * 0.5,
    };
  }

  function draw(dt) {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#fff';
    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i];
      f.y += f.vy * dt;
      f.phase += f.speed * dt;
      if (f.y > h + 8) flakes[i] = makeFlake(false);
      ctx.globalAlpha = f.alpha;
      ctx.beginPath();
      ctx.arc(f.x + Math.sin(f.phase) * f.sway, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function frame(t) {
    const dt = Math.min(0.05, (t - last) / 1000 || 0);
    last = t;
    draw(dt);
    raf = requestAnimationFrame(frame);
  }

  function play() {
    if (still || raf) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }

  function pause() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  resize();
  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', () => (document.hidden ? pause() : play()));
  if (!document.hidden) play();
}

/* ------------------------------------------------------------------ */
/* Guirlande                                                          */
/* ------------------------------------------------------------------ */

const BULB_COLORS = ['#ff4d5e', '#ffd24a', '#3ddc84', '#58b6ff', '#ff8ad1'];

export function mountGarland(el) {
  if (!el) return;
  const fill = () => {
    const n = Math.max(8, Math.min(26, Math.round(window.innerWidth / 44)));
    if (el.childElementCount === n) return;
    el.textContent = '';
    for (let i = 0; i < n; i++) {
      const b = document.createElement('span');
      b.className = 'bulb';
      const t = n === 1 ? 0.5 : i / (n - 1);
      // la guirlande pend légèrement : plus bas aux extrémités du fil courbe
      const drop = Math.round(10 * (1 - Math.pow(2 * t - 1, 2)));
      b.style.setProperty('--c', BULB_COLORS[i % BULB_COLORS.length]);
      b.style.setProperty('--d', `${(i % 5) * 0.36}s`);
      b.style.setProperty('--drop', `${drop}px`);
      el.appendChild(b);
    }
  };
  fill();
  window.addEventListener('resize', fill);
}

/* ------------------------------------------------------------------ */
/* Confettis                                                          */
/* ------------------------------------------------------------------ */

const CONFETTI_COLORS = ['#d62839', '#1f8a55', '#f6c453', '#ffffff', '#58b6ff'];

export function confettiBurst({ count = 150, duration = 3200 } = {}) {
  if (prefersReducedMotion()) return;
  let canvas;
  let ctx;
  try {
    canvas = document.createElement('canvas');
    canvas.className = 'confetti-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(canvas);
    ctx = canvas.getContext('2d');
  } catch {
    return;
  }
  if (!ctx) {
    canvas.remove();
    return;
  }
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const parts = [];
  for (let i = 0; i < count; i++) {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.1;
    const speed = 260 + Math.random() * 520;
    parts.push({
      x: w / 2 + (Math.random() - 0.5) * 60,
      y: h * 0.42,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size: 5 + Math.random() * 7,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 12,
      color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
      round: Math.random() < 0.3,
    });
  }

  const start = performance.now();
  let last = start;
  function frame(t) {
    const dt = Math.min(0.05, (t - last) / 1000);
    last = t;
    const age = t - start;
    ctx.clearRect(0, 0, w, h);
    const fade = Math.max(0, Math.min(1, (duration - age) / 700));
    for (const p of parts) {
      p.vy += 900 * dt;
      p.vx *= 1 - 0.9 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.round) {
        ctx.beginPath();
        ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      }
      ctx.restore();
    }
    if (age < duration && !document.hidden) requestAnimationFrame(frame);
    else canvas.remove();
  }
  requestAnimationFrame(frame);
}

/* ------------------------------------------------------------------ */
/* Sons (WebAudio, aucun fichier)                                     */
/* ------------------------------------------------------------------ */

let audioCtx = null;
let muted = false;
try {
  muted = window.localStorage.getItem(MUTE_KEY) === '1';
} catch {
  /* stockage indisponible : son activé par défaut */
}

function audio() {
  if (muted) return null;
  try {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      audioCtx = new AC();
    }
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx.state === 'running' ? audioCtx : null;
  } catch {
    return null;
  }
}

function tone(ctx, { freq, at = 0, dur = 0.2, type = 'sine', gain = 0.1 }) {
  const t0 = ctx.currentTime + at;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g);
  g.connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

function bell(ctx, freq, at, dur = 0.9, gain = 0.12) {
  tone(ctx, { freq, at, dur, type: 'sine', gain });
  tone(ctx, { freq: freq * 2.01, at, dur: dur * 0.6, type: 'sine', gain: gain * 0.4 });
  tone(ctx, { freq: freq * 3.02, at, dur: dur * 0.3, type: 'triangle', gain: gain * 0.15 });
}

export const sound = {
  get muted() {
    return muted;
  },
  setMuted(value) {
    muted = !!value;
    try {
      window.localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
    } catch {
      /* tant pis */
    }
    if (!muted) this.unlock();
  },
  /** À appeler dans un geste utilisateur (clic) pour autoriser le son. */
  unlock() {
    try {
      const ctx = audio();
      if (!ctx && audioCtx && !muted) audioCtx.resume().catch(() => {});
    } catch {
      /* pas de son, pas grave */
    }
  },
  tick() {
    try {
      const ctx = audio();
      if (ctx) tone(ctx, { freq: 1250, dur: 0.035, type: 'square', gain: 0.03 });
    } catch { /* silence */ }
  },
  beep(step) {
    try {
      const ctx = audio();
      if (ctx) bell(ctx, step === 0 ? 1046.5 : 659.25, 0, 0.5, 0.1);
    } catch { /* silence */ }
  },
  /** « Vive le vent » (Jingle Bells, domaine public) : la première phrase. */
  jingle() {
    try {
      const ctx = audio();
      if (!ctx) return;
      const E = 659.25, G = 783.99, C = 523.25, D = 587.33;
      const beat = 0.2;
      const notes = [
        [E, 1], [E, 1], [E, 2],
        [E, 1], [E, 1], [E, 2],
        [E, 1], [G, 1], [C, 1.5], [D, 0.5], [E, 3],
      ];
      let t = 0.02;
      for (const [f, len] of notes) {
        bell(ctx, f, t, Math.max(0.35, len * beat * 1.6), 0.11);
        t += len * beat;
      }
    } catch { /* silence */ }
  },
};

let decorMounted = false;

/** Installe le décor commun aux deux pages (une seule fois). */
export function mountDecor() {
  if (decorMounted) return;
  decorMounted = true;
  try {
    startSnow(document.getElementById('snow'));
    mountGarland(document.querySelector('.garland'));
    const btn = document.getElementById('sound-toggle');
    if (btn) {
      const paint = () => {
        btn.textContent = sound.muted ? '🔕' : '🔔';
        btn.setAttribute('aria-label', sound.muted ? 'Activer le son' : 'Couper le son');
        btn.setAttribute('aria-pressed', sound.muted ? 'true' : 'false');
      };
      paint();
      btn.addEventListener('click', () => {
        sound.setMuted(!sound.muted);
        paint();
        if (!sound.muted) sound.beep(0);
      });
    }
    // Premier geste : on déverrouille l'audio pour pouvoir jouer la musique au tirage.
    const unlockOnce = () => sound.unlock();
    document.addEventListener('pointerdown', unlockOnce, { passive: true });
    document.addEventListener('keydown', unlockOnce, { passive: true });
  } catch {
    /* le décor ne doit jamais empêcher le tirage */
  }
}
