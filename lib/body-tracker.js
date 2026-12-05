// body-tracker.js: reusable building blocks for camera body tracking in the browser.
// Uses MediaPipe Pose (lite) and reports, per person, a face circle and two hand circles
// in MIRRORED video pixels (x = 0 is the left edge of a mirror view, as players expect).
//
//   import { Camera, loadPose, BodyTracker, fit, drawVideoCircle } from '../lib/body-tracker.js';
//   const cam = await new Camera(videoEl).start();
//   const tracker = new BodyTracker(cam, await loadPose({ numPoses: 2 }));
//   requestAnimationFrame(function loop(now) { tracker.update(now); ...draw tracker.people...; requestAnimationFrame(loop); });

const LIB = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';

/* Jitter filter: smooth when still, responsive when moving fast. */
export class OneEuro {
  constructor(minCut = 1.0, beta = 0.006, dCut = 1) { this.minCut = minCut; this.beta = beta; this.dCut = dCut; this.t = null; }
  static a(cut, dt) { const tau = 1 / (2 * Math.PI * cut); return 1 / (1 + tau / dt); }
  f(x, t) {
    if (this.t === null || t - this.t > 500) { this.t = t; this.x = x; this.dx = 0; return x; }
    const dt = Math.max(1e-3, (t - this.t) / 1000); this.t = t;
    this.dx += OneEuro.a(this.dCut, dt) * ((x - this.x) / dt - this.dx);
    this.x += OneEuro.a(this.minCut + this.beta * Math.abs(this.dx), dt) * (x - this.x);
    return this.x;
  }
}

/* Camera: opens the back camera, prefers the ultra-wide lens, can cycle lenses. */
export class Camera {
  constructor(video) { this.video = video; this.stream = null; }
  async start(deviceId) {
    if (this.stream) this.stream.getTracks().forEach(t => t.stop());
    const base = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
    const video = deviceId ? { ...base, deviceId: { exact: deviceId } } : { ...base, facingMode: { ideal: 'environment' } };
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video });
    this.video.srcObject = this.stream;
    await this.video.play();
    return this;
  }
  get deviceId() { return this.stream?.getVideoTracks()[0]?.getSettings().deviceId; }
  get width() { return this.video.videoWidth; }
  get height() { return this.video.videoHeight; }
  async list() { return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput'); }
  async preferUltraWide() {
    const u = (await this.list()).find(d => /ultra/i.test(d.label));
    if (u && u.deviceId !== this.deviceId) { await this.start(u.deviceId); return u.label; }
    return null;
  }
  async next() {
    const l = await this.list();
    if (l.length < 2) return null;
    const i = (l.findIndex(d => d.deviceId === this.deviceId) + 1) % l.length;
    await this.start(l[i].deviceId);
    return l[i].label || `Camera ${i + 1}`;
  }
}

/* Loads the pose model (GPU if possible, CPU otherwise). */
export async function loadPose({ numPoses = 2 } = {}) {
  const lib = await import(LIB + '/vision_bundle.mjs');
  const files = await lib.FilesetResolver.forVisionTasks(LIB + '/wasm');
  const opts = d => ({ baseOptions: { modelAssetPath: MODEL, delegate: d }, runningMode: 'VIDEO', numPoses });
  try { return await lib.PoseLandmarker.createFromOptions(files, opts('GPU')); }
  catch (e) { return await lib.PoseLandmarker.createFromOptions(files, opts('CPU')); }
}

const vis = p => p.visibility ?? 1;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/* Turns one pose (33 landmarks) into a face circle and hand circles, in mirrored video pixels. */
export function measure(lm, vw, vh) {
  const P = i => ({ x: (1 - lm[i].x) * vw, y: lm[i].y * vh, v: vis(lm[i]) });
  const nose = P(0), le = P(2), re = P(5), lEar = P(7), rEar = P(8), ls = P(11), rs = P(12);
  const head = [nose, le, re, lEar, rEar].filter(p => p.v > .5);
  if (head.length < 2) return null;
  let r = 0;
  if (lEar.v > .5 && rEar.v > .5) r = Math.max(r, .8 * dist(lEar, rEar));
  if (le.v > .5 && re.v > .5) r = Math.max(r, 1.7 * dist(le, re));
  if (ls.v > .5 && rs.v > .5) r = Math.max(r, .38 * dist(ls, rs));
  if (!r) return null;
  const eyesY = le.v > .5 && re.v > .5 ? (le.y + re.y) / 2 : nose.y;
  const face = {
    x: head.reduce((s, p) => s + p.x, 0) / head.length,
    y: (eyesY + (nose.v > .5 ? nose.y : eyesY)) / 2 + .1 * r,
    r,
  };
  // Hand centre: average of wrist, pinky and index knuckles; falls back to a point past the wrist.
  const hand = (w, e, a, b) => {
    const W = P(w); if (W.v < .4) return null;
    const pts = [W, P(a), P(b)].filter(p => p.v > .4);
    let x = pts.reduce((s, p) => s + p.x, 0) / pts.length, y = pts.reduce((s, p) => s + p.y, 0) / pts.length;
    if (pts.length === 1) { const E = P(e); if (E.v > .4) { x = W.x + .3 * (W.x - E.x); y = W.y + .3 * (W.y - E.y); } }
    return { x, y };
  };
  return { face, hands: { left: hand(15, 13, 17, 19), right: hand(16, 14, 18, 20) }, landmarks: lm };
}

/* Middle value of the last three readings: one bad frame (a wrist swap, a glitch) can't move the point.
   Readings older than 300 ms are dropped, so a point that reappears starts fresh. */
function median3(hist, p, now) {
  while (hist.length && now - hist[hist.length - 1].t > 300) hist.length = 0;
  hist.push({ x: p.x, y: p.y, t: now }); if (hist.length > 3) hist.shift();
  if (hist.length < 3) return p;
  const mid = (a, b, c) => Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
  return { x: mid(hist[0].x, hist[1].x, hist[2].x), y: mid(hist[0].y, hist[1].y, hist[2].y) };
}

/* One tracked person, with smoothing and a stable id across frames. */
class Person {
  constructor(id) {
    this.id = id; this.face = null; this.hands = { left: null, right: null };
    this.raw = null; this.firstSeen = 0; this.lastSeen = 0; this.landmarks = null; this.streak = 0; this.ok = false;
    this.ff = { x: new OneEuro(), y: new OneEuro(), r: new OneEuro(.5, .002), hist: [] };
    this.hf = { left: { x: new OneEuro(), y: new OneEuro(), seen: 0, hist: [] }, right: { x: new OneEuro(), y: new OneEuro(), seen: 0, hist: [] } };
  }
  apply(m, now) {
    if (!this.firstSeen) this.firstSeen = now;
    this.lastSeen = now; this.raw = m.face; this.landmarks = m.landmarks;
    const f = this.ff, fm = median3(f.hist, m.face, now);
    this.face = { x: f.x.f(fm.x, now), y: f.y.f(fm.y, now), r: f.r.f(m.face.r, now) };
    for (const side of ['left', 'right']) {
      const hm = m.hands[side], hs = this.hf[side];
      if (hm) { hs.seen = now; const md = median3(hs.hist, hm, now); this.hands[side] = { x: hs.x.f(md.x, now), y: hs.y.f(md.y, now), r: this.face.r * .6 }; }
      else if (now - hs.seen > 250) this.hands[side] = null;
    }
  }
}

/* Runs the model on each new camera frame and keeps a list of people. */
export class BodyTracker {
  constructor(camera, landmarker, { settleFrames = 6 } = {}) { this.cam = camera; this.model = landmarker; this.all = []; this.settleFrames = settleFrames; this.lastVT = -1; this.nextId = 1; this.fps = 0; this._n = 0; this._t = 0; }
  // People seen in settleFrames camera frames in a row (about 0.2 s). Flickering "ghost" detections,
  // such as a poster or a reflection that is picked up now and then, never show up here.
  get people() { return this.all.filter(p => p.ok); }
  // Call every animation frame. Returns true when a new camera frame was analysed.
  update(now) {
    if (now - this._t > 1000) { this.fps = this._n; this._n = 0; this._t = now; }
    const v = this.cam.video;
    if (v.readyState < 2 || v.currentTime === this.lastVT) return false;
    this.lastVT = v.currentTime;
    let res = null;
    try { res = this.model.detectForVideo(v, now); } catch (e) { return false; }
    this._n++;
    const found = (res?.landmarks || []).map(lm => measure(lm, v.videoWidth, v.videoHeight)).filter(Boolean);
    const used = new Set();
    for (const m of found) {
      let best = null, bd = Infinity;
      for (const p of this.all) {
        if (used.has(p) || !p.raw) continue;
        const d = dist(p.raw, m.face);
        if (d < bd) { bd = d; best = p; }
      }
      if (!best || bd > 4 * m.face.r) { best = new Person(this.nextId++); this.all.push(best); }
      used.add(best); best.apply(m, now);
      if (++best.streak >= this.settleFrames) best.ok = true;
    }
    for (const p of this.all) if (!used.has(p)) p.streak = 0;
    this.all = this.all.filter(p => now - p.lastSeen < 600);
    return true;
  }
  reset() { this.all = []; this.lastVT = -1; }
}

/* Maps mirrored video pixels to screen pixels. mode 'contain' shows the whole camera view; 'cover' fills the screen. */
export function fit(vw, vh, W, H, mode = 'contain') {
  const s = (mode === 'cover' ? Math.max : Math.min)(W / vw, H / vh);
  const ox = (W - vw * s) / 2, oy = (H - vh * s) / 2;
  return { s, ox, oy, w: vw * s, h: vh * s, x: v => ox + v * s, y: v => oy + v * s, len: v => v * s };
}

/* Draws a circle of live video. (cx, cy, sr) is the source circle in mirrored video pixels;
   (dx, dy, dr) is where it goes on screen. Clamps the source rect, which Safari requires. */
export function drawVideoCircle(ctx, video, cx, cy, sr, dx, dy, dr) {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || sr <= 0) return;
  const sx = vw - cx, sy = cy, k = dr / sr;
  const x0 = Math.max(0, sx - sr), x1 = Math.min(vw, sx + sr), y0 = Math.max(0, sy - sr), y1 = Math.min(vh, sy + sr);
  if (x1 - x0 < 1 || y1 - y0 < 1) return;
  ctx.save();
  ctx.beginPath(); ctx.arc(dx, dy, dr, 0, Math.PI * 2); ctx.clip();
  ctx.translate(dx, dy); ctx.scale(-1, 1);
  ctx.drawImage(video, x0, y0, x1 - x0, y1 - y0, (x0 - sx) * k, (y0 - sy) * k, (x1 - x0) * k, (y1 - y0) * k);
  ctx.restore();
}
