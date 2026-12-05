// game-kit.js: the pieces every game needs that aren't about the body.
// Sounds made on the fly (no audio files), particle bursts, floating score text,
// and a round flow: waiting -> 3-2-1 -> play -> over.

/* ---------- Sound ---------- */
export class Sfx {
  constructor() { this.ctx = null; this.on = true; }
  // Call from a tap or click: browsers only allow sound after a gesture.
  unlock() {
    try {
      if (!this.ctx) { const AC = window.AudioContext || window.webkitAudioContext; if (AC) this.ctx = new AC(); }
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
    } catch (e) {}
  }
  _ok() { return this.on && this.ctx && this.ctx.state === 'running'; }
  tone(freq, dur, { type = 'sine', gain = .2, to = null, delay = 0 } = {}) {
    if (!this._ok()) return;
    const c = this.ctx, t = c.currentTime + delay, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
    o.connect(g).connect(c.destination); o.start(t); o.stop(t + dur + .02);
  }
  noise(dur, { gain = .25, from = 800, to = 3000, q = 1.2 } = {}) {
    if (!this._ok()) return;
    const c = this.ctx, t = c.currentTime, n = Math.floor(c.sampleRate * dur);
    const buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = buf; f.type = 'bandpass'; f.Q.value = q;
    f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
    s.connect(f).connect(g).connect(c.destination); s.start(t);
  }
  pop(pitch = 1) { this.tone(520 * pitch, .09, { gain: .28, to: 1100 * pitch }); this.noise(.05, { gain: .08, from: 2500, to: 5000 }); }
  slice() { this.noise(.18, { gain: .3, from: 600, to: 4500, q: .8 }); this.tone(900, .12, { type: 'triangle', gain: .12, to: 1800 }); }
  bonus() { [660, 880, 1320].forEach((f, i) => this.tone(f, .14, { type: 'triangle', gain: .18, delay: i * .07 })); }
  bad() { this.tone(180, .35, { type: 'sawtooth', gain: .15, to: 90 }); }
  beep(high = false) { this.tone(high ? 1046 : 523, high ? .4 : .15, { type: 'square', gain: .1 }); }
  fanfare() { [523, 659, 784, 1046].forEach((f, i) => this.tone(f, .22, { type: 'triangle', gain: .16, delay: i * .12 })); }
}

/* ---------- Particles ---------- */
export class Particles {
  constructor() { this.list = []; }
  burst(x, y, color, { n = 12, speed = 260, size = 6, life = .6, ring = true } = {}) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = speed * (.4 + Math.random() * .8);
      this.list.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, r: size * (.5 + Math.random()), life, max: life, color, kind: 'dot' });
    }
    if (ring) this.list.push({ x, y, vx: 0, vy: 0, r: size * 3, grow: speed * .9, life: life * .7, max: life * .7, color, kind: 'ring' });
  }
  // Two halves flying apart along a slice direction.
  split(x, y, r, angle, color) {
    const nx = -Math.sin(angle), ny = Math.cos(angle);
    for (const s of [1, -1]) this.list.push({ x, y, vx: nx * s * 180 + Math.cos(angle) * 120, vy: ny * s * 180 + Math.sin(angle) * 120, r, angle, half: s, life: .5, max: .5, color, kind: 'half' });
  }
  update(dt) {
    for (const p of this.list) {
      p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.kind === 'dot') { p.vy += 500 * dt; p.vx *= .98; }
      if (p.kind === 'ring') p.r += p.grow * dt;
      if (p.kind === 'half') p.vy += 400 * dt;
    }
    this.list = this.list.filter(p => p.life > 0);
  }
  draw(ctx) {
    for (const p of this.list) {
      const a = Math.max(0, p.life / p.max);
      ctx.globalAlpha = a;
      if (p.kind === 'dot') { ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (.5 + a * .5), 0, Math.PI * 2); ctx.fill(); }
      else if (p.kind === 'ring') { ctx.strokeStyle = p.color; ctx.lineWidth = 4 * a + 1; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.stroke(); }
      else if (p.kind === 'half') {
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.angle);
        ctx.strokeStyle = p.color; ctx.lineWidth = 4;
        ctx.beginPath(); p.half > 0 ? ctx.arc(0, 0, p.r, Math.PI, 0) : ctx.arc(0, 0, p.r, 0, Math.PI); ctx.stroke();
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
  }
}

/* ---------- Floating text ("+1", "Slice!") ---------- */
export class Popups {
  constructor(font = "800 28px 'Baloo 2', system-ui, sans-serif") { this.list = []; this.font = font; }
  add(x, y, text, color = '#fff', size = 1) { this.list.push({ x, y, text, color, size, life: .9, max: .9 }); }
  update(dt) { for (const p of this.list) { p.life -= dt; p.y -= 70 * dt; } this.list = this.list.filter(p => p.life > 0); }
  draw(ctx, scale = 1) {
    ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const p of this.list) {
      const a = Math.min(1, p.life / p.max * 1.6), s = scale * p.size * (1 + (1 - p.life / p.max) * .25);
      ctx.globalAlpha = a; ctx.font = this.font.replace(/\d+px/, Math.round(28 * s) + 'px');
      ctx.lineWidth = 6 * s; ctx.strokeStyle = 'rgba(20,26,51,.7)'; ctx.strokeText(p.text, p.x, p.y);
      ctx.fillStyle = p.color; ctx.fillText(p.text, p.x, p.y);
    }
    ctx.restore();
  }
}

/* ---------- Round flow ---------- */
// waiting -> countdown (3, 2, 1) -> play (seconds) -> over. Call tick(now) each frame.
export class Round {
  constructor({ seconds = 60, onBeep = () => {}, onStart = () => {}, onEnd = () => {} } = {}) {
    Object.assign(this, { seconds, onBeep, onStart, onEnd });
    this.state = 'waiting'; this.t0 = 0; this.lastBeep = null;
  }
  countdown(now) { this.state = 'countdown'; this.t0 = now; this.lastBeep = null; }
  tick(now) {
    if (this.state === 'countdown') {
      const left = 3 - Math.floor((now - this.t0) / 1000);
      if (left !== this.lastBeep) { this.lastBeep = left; this.onBeep(left); }
      if (left <= 0) { this.state = 'play'; this.t0 = now; this.onStart(); }
    } else if (this.state === 'play' && now - this.t0 >= this.seconds * 1000) {
      this.state = 'over'; this.onEnd();
    }
  }
  get countdownNumber() { return Math.max(1, 3 - Math.floor((performance.now() - this.t0) / 1000)); }
  timeLeft(now) { return this.state === 'play' ? Math.max(0, this.seconds - (now - this.t0) / 1000) : this.seconds; }
  elapsed(now) { return this.state === 'play' ? (now - this.t0) / 1000 : 0; }
}
