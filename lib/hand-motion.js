// hand-motion.js: the "touch and swipe" building block.
// Follows every hand on screen, works out its speed and direction, keeps a short trail,
// and tests hands against round objects: a slow hand TOUCHES, a fast hand SLICES.
//
//   const hands = new HandMotion();
//   // after tracker.update(now) returns true (a new camera frame):
//   hands.fromPeople(tracker.people, map, now);      // map = fit(...) from body-tracker.js
//   // or, for touch/mouse testing: hands.setVirtual('pointer', x, y, now) / hands.dropVirtual('pointer')
//   for (const h of hands.list) { const hit = hands.hit(h, { x, y, r }); if (hit) ... }   // 'touch' | 'slice' | null

const TRAIL_MS = 180;
const SPEED_WINDOW_MS = 140;   // speed is measured over this much time, not frame to frame

export class HandMotion {
  constructor({ fastSpeed = 1.6, minTravel = .15 } = {}) {
    this.fastSpeed = fastSpeed;          // in screen-heights per second; above this a hand slices
    this.minTravel = minTravel;          // and it must also have moved this many screen-heights within the window
    this.map = new Map();                 // key -> hand
    this.list = [];
    this.size = 600; this.wide = 800;    // min and max of the screen's sides, set by setScreen
  }
  setScreen(W, H) { this.size = Math.max(1, Math.min(W, H)); this.wide = Math.max(1, W, H); }

  // People from BodyTracker, mapped to screen pixels with fit().
  fromPeople(people, m, now) {
    const seen = new Set();
    for (const p of people) {
      for (const side of ['left', 'right']) {
        const h = p.hands[side];
        if (!h) continue;
        const key = p.id + ':' + side;
        seen.add(key);
        this._sample(key, { personId: p.id, side, face: p.face }, m.x(h.x), m.y(h.y), Math.max(14, m.len(h.r)), now);
      }
    }
    for (const [k, h] of this.map) if (!h.virtual && !seen.has(k)) this.map.delete(k);
    this._list();
  }

  // A pointer, mouse or test script acting as a hand.
  setVirtual(key, x, y, now, r = 28) { this._sample(key, { personId: 0, side: 'pointer', virtual: true }, x, y, r, now); this._list(); }
  dropVirtual(key) { this.map.delete(key); this._list(); }

  _sample(key, info, x, y, r, now) {
    let h = this.map.get(key);
    if (!h) { h = { key, x, y, r, px: x, py: y, vx: 0, vy: 0, speed: 0, fast: false, trail: [], t: now, hits: new Map() }; this.map.set(key, h); }
    Object.assign(h, info);
    const dt = Math.max(1, now - h.t) / 1000;
    // A jump of 60% of the screen's width in one frame is a tracking glitch, not a swipe: start fresh there.
    if (Math.hypot(x - h.x, y - h.y) > this.wide * .6 && dt < .2) { h.x = x; h.y = y; h.vx = 0; h.vy = 0; h.trail = []; }
    h.px = h.x; h.py = h.y;
    h.x = x; h.y = y; h.r = r; h.t = now;
    h.trail.push({ x, y, t: now, fast: false });
    while (h.trail.length && now - h.trail[0].t > TRAIL_MS) h.trail.shift();
    // Velocity over the last ~140 ms: shaking in place cancels out, real movement adds up.
    const ref = h.trail.find(p => now - p.t <= SPEED_WINDOW_MS) || h.trail[0];
    const span = (now - ref.t) / 1000;
    if (span > .02) { h.vx = (x - ref.x) / span; h.vy = (y - ref.y) / span; } else { h.vx = 0; h.vy = 0; }
    h.travel = Math.hypot(x - ref.x, y - ref.y) / this.size;   // screen-heights moved within the window
    h.speed = Math.hypot(h.vx, h.vy) / this.size;              // screen-heights per second
    h.fast = h.speed > this.fastSpeed && h.travel > this.minTravel;
    h.angle = Math.atan2(h.vy, h.vx);
    h.trail[h.trail.length - 1].fast = h.fast;
  }
  _list() { this.list = [...this.map.values()]; }

  // Is this hand touching or slicing a round object {x, y, r, id?}?
  // A fast hand checks the whole path since the last frame, so quick swipes never skip over things.
  hit(h, o) {
    if (h.fast) {
      const d = segDist(h.px, h.py, h.x, h.y, o.x, o.y);
      if (d < o.r + h.r * .35) return 'slice';
    }
    if (Math.hypot(h.x - o.x, h.y - o.y) < o.r + h.r * .6) return 'touch';
    return null;
  }
}

// Distance from point (x, y) to the segment (ax, ay)-(bx, by).
export function segDist(ax, ay, bx, by, x, y) {
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  let t = L ? ((x - ax) * dx + (y - ay) * dy) / L : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(ax + t * dx - x, ay + t * dy - y);
}

// Draws a hand: a faint circle, brighter and with a streak when it is moving fast.
export function drawHand(ctx, h, color, now) {
  if (h.trail.length > 1) {
    ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (let i = 1; i < h.trail.length; i++) {
      const a = h.trail[i - 1], b = h.trail[i];
      if (!b.fast) continue;
      const age = 1 - (now - b.t) / TRAIL_MS;
      if (age <= 0) continue;
      ctx.globalAlpha = .55 * age; ctx.strokeStyle = '#fff';
      ctx.lineWidth = h.r * 1.1 * age;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    ctx.restore();
  }
  ctx.save();
  ctx.globalAlpha = h.fast ? .45 : .22; ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(h.x, h.y, h.r, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = h.fast ? .9 : .55; ctx.lineWidth = 3; ctx.strokeStyle = color; ctx.stroke();
  ctx.restore();
}
