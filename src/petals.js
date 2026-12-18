import { rand, pick } from "./util.js";

// One fixed canvas above the stage: sparse ambient falling petals + the physical petals
// thrown off the oval on page 3. Small custom integrator, no physics library.
const MAX = 220;

export class Petals {
  constructor(canvas, sprites) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.front = sprites.filter((s) => s.naturalWidth > 0);
    this.back = this.front.map((img) => darken(img));
    this.list = [];
    this.ambientOn = false;
    this.extra = 0;
    this.extraUntil = 0;
    this.wind = 0;
    this.windTarget = 0;
    this.nextGust = 3;
    this.t = 0;
    this.running = false;
    this.last = 0;
    this.resize();
    window.addEventListener("resize", () => this.resize());
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.stop();
      else this.start();
    });
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    this.w = r.width || window.innerWidth;
    this.h = r.height || window.innerHeight;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.k = this.w / 400; // physics scale: tuned on a ~400px wide stage
  }

  get target() {
    const base = this.w < 520 ? 12 : 16;
    return (this.ambientOn ? base : 0) + (performance.now() < this.extraUntil ? this.extra : 0);
  }

  setAmbient(on) {
    this.ambientOn = on;
    if (on && !this.list.some((p) => p.ambient)) {
      // seed a few already mid-air so it doesn't start empty
      for (let i = 0; i < 6; i++) this.addAmbient(rand(0.05, 0.7) * this.h);
    }
    this.start();
  }

  /** briefly raise the density (transitions) */
  burst(n = 14, seconds = 3.5) {
    this.extra = n;
    this.extraUntil = performance.now() + seconds * 1000;
    this.start();
  }

  addAmbient(y = null) {
    if (this.list.length >= MAX || !this.front.length) return;
    const i = (Math.random() * this.front.length) | 0;
    const size = rand(0.042, 0.068) * this.w;
    this.list.push({
      ambient: true,
      i,
      x: rand(-0.05, 1.05) * this.w,
      y: y ?? -size - rand(0, 0.15) * this.h,
      vx: 0,
      vy: rand(30, 60) * this.k,
      rot: rand(0, Math.PI * 2),
      vr: rand(-0.9, 0.9),
      tumble: rand(0, Math.PI * 2),
      vt: rand(1.2, 3.2) * (Math.random() < 0.5 ? -1 : 1),
      sway: rand(10, 26) * this.k,
      freq: rand(0.5, 1.2),
      phase: rand(0, 6.28),
      size,
      alpha: 0,
      age: 0,
    });
  }

  /** a petal thrown off the oval: x/y in client px, velocity in px/s */
  spawn(cx, cy, vx, vy, opts = {}) {
    if (!this.front.length) return;
    const r = this.canvas.getBoundingClientRect();
    if (this.list.length >= MAX) {
      // recycle the oldest physical petal
      const idx = this.list.findIndex((p) => !p.ambient);
      if (idx < 0) return;
      this.list.splice(idx, 1);
    }
    const size = (opts.size ?? rand(0.036, 0.058)) * this.w;
    this.list.push({
      ambient: false,
      i: (Math.random() * this.front.length) | 0,
      x: cx - r.left,
      y: cy - r.top,
      vx,
      vy,
      rot: rand(0, Math.PI * 2),
      vr: rand(-7, 7),
      tumble: rand(0, Math.PI * 2),
      vt: rand(4, 11) * (Math.random() < 0.5 ? -1 : 1),
      flutter: rand(140, 320) * this.k,
      freq: rand(5, 9),
      phase: rand(0, 6.28),
      size,
      alpha: opts.alpha ?? 1,
      age: 0,
    });
    this.start();
  }

  start() {
    if (this.running || document.hidden) return;
    this.running = true;
    this.last = performance.now();
    const loop = (now) => {
      if (!this.running) return;
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      this.step(dt);
      this.draw();
      if (!this.list.length && this.target === 0) {
        this.running = false;
        this.ctx.setTransform(1, 0, 0, 1, 0, 0);
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        return;
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
  }

  step(dt) {
    this.t += dt;
    // wind: calm drift with an occasional gust
    this.nextGust -= dt;
    if (this.nextGust <= 0) {
      const gust = Math.random() < 0.55;
      this.windTarget = (gust ? rand(25, 70) * (Math.random() < 0.7 ? 1 : -1) : rand(-8, 8)) * this.k;
      this.nextGust = gust ? rand(1.2, 2.2) : rand(4, 9);
    }
    this.wind += (this.windTarget - this.wind) * Math.min(1, dt * 0.9);

    const ambientCount = this.list.reduce((n, p) => n + (p.ambient ? 1 : 0), 0);
    if (ambientCount < this.target && Math.random() < dt * 2.2) this.addAmbient();

    const g = 900 * this.k;
    const H = this.h;
    for (let n = this.list.length - 1; n >= 0; n--) {
      const p = this.list[n];
      p.age += dt;
      p.rot += p.vr * dt;
      p.tumble += p.vt * dt;
      if (p.ambient) {
        p.vx = Math.sin(this.t * p.freq + p.phase) * p.sway + this.wind;
        p.x += p.vx * dt;
        p.y += p.vy * dt * (0.85 + 0.3 * Math.abs(Math.cos(p.tumble)));
        const fy = p.y / H;
        const fin = Math.min(1, p.age / 1.2, (fy + 0.05) / 0.12);
        const fout = fy > 0.86 ? Math.max(0, 1 - (fy - 0.86) / 0.12) : 1;
        p.alpha = Math.max(0, Math.min(fin, fout)) * 0.92;
        if (p.y > H + p.size || p.x < -0.2 * this.w || p.x > 1.2 * this.w) this.list.splice(n, 1);
      } else {
        // gravity, air drag, sideways flutter
        p.vy += g * dt;
        const drag = Math.exp(-2.6 * dt);
        p.vx = p.vx * drag + Math.sin(p.age * p.freq + p.phase) * p.flutter * dt + this.wind * 0.6 * dt;
        p.vy *= drag;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vr *= Math.exp(-0.5 * dt);
        const fy = p.y / H;
        if (fy > 0.9) p.alpha = Math.max(0, p.alpha - dt * 2.2);
        if (p.age > 3.2) p.alpha = Math.max(0, p.alpha - dt * 1.2);
        if (p.y > H + p.size * 2 || p.alpha <= 0) this.list.splice(n, 1);
      }
    }
  }

  draw() {
    const { ctx, dpr } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    for (const p of this.list) {
      if (p.alpha <= 0.01) continue;
      const ct = Math.cos(p.tumble);
      const sy = Math.max(0.12, Math.abs(ct)); // 3D tumble
      const img = ct >= 0 ? this.front[p.i] : this.back[p.i]; // back side slightly darker
      const c = Math.cos(p.rot);
      const s = Math.sin(p.rot);
      const w = p.size;
      const h = (p.size * (img.height || img.naturalHeight)) / (img.width || img.naturalWidth);
      ctx.globalAlpha = p.alpha;
      ctx.setTransform(dpr * c, dpr * s, -dpr * s * sy, dpr * c * sy, dpr * p.x, dpr * p.y);
      ctx.drawImage(img, -w / 2, -h / 2, w, h);
    }
    ctx.globalAlpha = 1;
  }
}

function darken(img) {
  const c = document.createElement("canvas");
  c.width = img.naturalWidth || 1;
  c.height = img.naturalHeight || 1;
  const x = c.getContext("2d");
  x.drawImage(img, 0, 0);
  x.globalCompositeOperation = "source-atop";
  x.fillStyle = "rgba(122, 40, 52, 0.2)";
  x.fillRect(0, 0, c.width, c.height);
  return c;
}

export { pick };
