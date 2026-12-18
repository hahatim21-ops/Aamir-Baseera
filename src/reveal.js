import { gsap } from "gsap";
import { asset, el, placeBox, rand, reducedMotion, vibrate, STAR_SVG } from "./util.js";

// Page 3/4: "Move the petals to reveal the date".
// Base = 04 (date). Cover = 03 (petals) drawn into a canvas over the whole page (03 also differs
// outside the oval, so the full plate crossfades to 04 once revealed). Erasing is clipped to the oval.

const CW = 1080;
const CH = 1920;
const GRID = 32;
const HAND_SVG =
  '<svg viewBox="0 0 24 24"><path fill="rgba(255,250,242,.92)" stroke="rgba(150,95,70,.55)" stroke-width=".5" d="M9 11.24V7.5C9 6.12 10.12 5 11.5 5S14 6.12 14 7.5v3.74c1.21-.81 2-2.18 2-3.74C16 5.01 13.99 3 11.5 3S7 5.01 7 7.5c0 1.56.79 2.93 2 3.74zm9.84 4.63l-4.54-2.26c-.17-.07-.35-.11-.54-.11H13v-6c0-.83-.67-1.5-1.5-1.5S10 6.67 10 7.5v10.74l-3.43-.72c-.08-.01-.15-.03-.24-.03-.31 0-.59.13-.79.33l-.79.8 4.94 4.94c.27.27.65.44 1.06.44h6.79c.75 0 1.33-.55 1.44-1.28l.75-5.27c.01-.07.02-.14.02-.2 0-.62-.38-1.16-.91-1.38z"/></svg>';

export class Reveal {
  constructor({ page, data, coverImg, petals, onRevealed }) {
    this.page = page;
    this.data = data;
    this.petals = petals;
    this.onRevealed = onRevealed;
    this.revealed = false;
    this.armed = false;
    this.inner = page.querySelector(".page-inner");
    const o = data.oval; // cx, rx in % of width; cy, ry in % of height
    this.ex = (o.cx / 100) * CW;
    this.ey = (o.cy / 100) * CH;
    this.erx = (o.rx / 100) * CW * 1.03;
    this.ery = (o.ry / 100) * CH * 1.03;
    this.R = 0.09 * CW; // brush radius 9cqw

    // cover canvas
    this.canvas = el("canvas", "cover-canvas", this.inner, { "aria-hidden": "true" });
    this.canvas.width = CW;
    this.canvas.height = CH;
    this.canvas.style.zIndex = "5";
    this.ctx = this.canvas.getContext("2d");
    this.ctx.drawImage(coverImg, 0, 0, CW, CH);
    this.ctx.save();
    this.ctx.beginPath();
    this.ctx.ellipse(this.ex, this.ey, this.erx, this.ery, 0, 0, Math.PI * 2);
    this.ctx.clip();
    this.ctx.globalCompositeOperation = "destination-out";
    this.brush = makeBrush(this.R);
    this.gust = makeBrush(this.R * 1.9);

    // progress grid inside the oval
    this.cells = [];
    for (let j = 0; j < GRID; j++) {
      for (let i = 0; i < GRID; i++) {
        const x = this.ex - this.erx + ((i + 0.5) / GRID) * 2 * this.erx;
        const y = this.ey - this.ery + ((j + 0.5) / GRID) * 2 * this.ery;
        const u = (x - this.ex) / this.erx;
        const v = (y - this.ey) / this.ery;
        if (u * u + v * v < 0.92) this.cells.push({ x, y, clear: false });
      }
    }
    this.cleared = 0;

    // interactive oval (does not capture touches until the button is tapped)
    this.oval = el("div", "oval-hit", this.inner, { "aria-hidden": "true" });
    placeBox(this.oval, { l: o.cx - o.rx, t: o.cy - o.ry, w: o.rx * 2, h: o.ry * 2 });

    // instruction only (not a button): the oval is live straight away
    this.label = el("p", "hint-plate reveal-label", this.inner);
    this.label.innerHTML = '<span class="orn" aria-hidden="true">✿</span><span>Move the petals to reveal the date</span>';

    this.hand = el("div", "ghost-hand", this.inner, { "aria-hidden": "true" });
    this.hand.innerHTML = '<span class="dot"></span>' + HAND_SVG;

    const dm = data.dateMask;
    this.sheen = el("div", "date-sheen", this.inner, { "aria-hidden": "true" });
    placeBox(this.sheen, dm);
    const mu = `url(${asset("img/fx/date-mask.webp")})`;
    this.sheen.style.webkitMaskImage = mu;
    this.sheen.style.maskImage = mu;

    this.sparkles = [];
    for (let k = 0; k < 14; k++) {
      const s = el("div", "sparkle", this.inner, { "aria-hidden": "true" });
      s.innerHTML = STAR_SVG;
      const a = (k / 14) * Math.PI * 2 + rand(-0.15, 0.15);
      const f = rand(1.02, 1.16);
      s.style.left = `${o.cx + Math.cos(a) * o.rx * f}%`;
      s.style.top = `${o.cy + Math.sin(a) * o.ry * f}%`;
      this.sparkles.push(s);
    }

    this.coverVariants = [...page.querySelectorAll(".cover-variant")];
    this.bindPointer();
    this.arm();
    // the ghost hand shows the gesture when the page first comes into view (and once more if untouched)
    this.touched = false;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting) || this.revealed || this.touched) return;
        io.disconnect();
        gsap.delayedCall(0.5, () => !this.touched && !this.revealed && this.ghostHint());
        gsap.delayedCall(7, () => !this.touched && !this.revealed && this.ghostHint());
      },
      { threshold: 0.6 },
    );
    io.observe(this.oval);
  }

  // ---------------------------------------------------------------- arm + hint
  arm() {
    if (this.armed || this.revealed) return;
    this.armed = true;
    this.oval.classList.add("armed");
    this.timer = setInterval(() => this.checkProgress(), 200);
  }

  hideLabel() {
    if (this.labelHidden) return;
    this.labelHidden = true;
    gsap.to(this.label, { opacity: 0, y: "1.5cqw", duration: 0.6, ease: "power2.out", onComplete: () => (this.label.style.visibility = "hidden") });
  }

  ghostHint() {
    if (this.handTl && this.handTl.isActive()) return;
    const W = this.page.clientWidth;
    const H = this.page.clientHeight;
    const o = this.data.oval;
    const p0 = { x: ((o.cx - o.rx * 0.6) / 100) * W, y: ((o.cy + o.ry * 0.35) / 100) * H };
    const p1 = { x: (o.cx / 100) * W, y: ((o.cy - o.ry * 0.35) / 100) * H };
    const p2 = { x: ((o.cx + o.rx * 0.6) / 100) * W, y: ((o.cy + o.ry * 0.05) / 100) * H };
    const t = { v: 0 };
    const place = () => {
      const u = t.v % 1;
      const a = (1 - u) * (1 - u);
      const b = 2 * (1 - u) * u;
      const c = u * u;
      gsap.set(this.hand, { x: a * p0.x + b * p1.x + c * p2.x, y: a * p0.y + b * p1.y + c * p2.y, rotation: -12 + 24 * u });
    };
    place();
    const tl = gsap.timeline();
    tl.to(this.hand, { opacity: 1, duration: 0.2 });
    tl.to(t, { v: 0.999, duration: 0.8, ease: "sine.inOut", onUpdate: place }, 0.05);
    tl.set(t, { v: 0 });
    tl.to(t, { v: 0.999, duration: 0.8, ease: "sine.inOut", onUpdate: place });
    tl.to(this.hand, { opacity: 0, duration: 0.3 }, "-=0.25");
    this.handTl = tl;
  }

  // ---------------------------------------------------------------- drag physics
  bindPointer() {
    let last = null;
    let vx = 0;
    let vy = 0;
    let lastBuzz = 0;
    const toCanvas = (e) => {
      const r = this.canvas.getBoundingClientRect();
      return { x: ((e.clientX - r.left) / r.width) * CW, y: ((e.clientY - r.top) / r.height) * CH, cx: e.clientX, cy: e.clientY, t: e.timeStamp, scale: r.width / CW };
    };
    const down = (e) => {
      if (!this.armed || this.revealed) return;
      e.preventDefault();
      this.touched = true;
      this.hideLabel();
      if (reducedMotion()) {
        this.finish(true);
        return;
      }
      this.oval.setPointerCapture?.(e.pointerId);
      if (this.handTl && this.handTl.isActive()) {
        this.handTl.progress(1);
      }
      last = toCanvas(e);
      vx = vy = 0;
      this.segment(last, last, 0, 0, () => {});
    };
    const move = (e) => {
      if (!last || !this.armed) return;
      e.preventDefault();
      const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      for (const ev of events.length ? events : [e]) {
        const p = toCanvas(ev);
        const dt = Math.max(1, p.t - last.t) / 1000;
        vx = vx * 0.5 + ((p.cx - last.cx) / dt) * 0.5;
        vy = vy * 0.5 + ((p.cy - last.cy) / dt) * 0.5;
        this.segment(last, p, vx, vy, (fresh) => {
          const now = performance.now();
          if (fresh && now - lastBuzz > 120) {
            lastBuzz = now;
            vibrate(8);
          }
        });
        last = p;
      }
    };
    const up = (e) => {
      if (last) this.oval.releasePointerCapture?.(e.pointerId);
      last = null;
    };
    this.oval.addEventListener("pointerdown", down);
    this.oval.addEventListener("pointermove", move);
    this.oval.addEventListener("pointerup", up);
    this.oval.addEventListener("pointercancel", up);
    this.oval.addEventListener("lostpointercapture", () => (last = null));
  }

  /** erase from a to b (canvas px) with interpolated soft stamps, throw petals from the cleared area */
  segment(a, b, vx, vy, buzz) {
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const step = this.R * 0.28;
    const n = Math.max(1, Math.ceil(dist / step));
    let fresh = 0;
    for (let i = 1; i <= n; i++) {
      const x = a.x + ((b.x - a.x) * i) / n;
      const y = a.y + ((b.y - a.y) * i) / n;
      this.ctx.drawImage(this.brush, x - this.R, y - this.R);
      fresh += this.mark(x, y, this.R * 0.62);
    }
    buzz(fresh > 0);
    // 2-5 real petal sprites per segment, sampled near the brush, inheriting the pointer velocity
    const count = fresh > 0 ? 2 + ((Math.random() * 4) | 0) : Math.random() < 0.35 ? 1 : 0;
    const scale = b.scale || 0.36;
    for (let k = 0; k < count; k++) {
      const ang = Math.random() * Math.PI * 2;
      const rr = Math.sqrt(Math.random()) * this.R * 0.85;
      const px = b.x + Math.cos(ang) * rr;
      const py = b.y + Math.sin(ang) * rr;
      if (!this.insideOval(px, py)) continue;
      const r = this.canvas.getBoundingClientRect();
      const f = rand(0.6, 1.1);
      this.petals.spawn(r.left + px * scale, r.top + py * scale, vx * f + rand(-90, 90), vy * f + rand(-140, 40));
    }
  }

  insideOval(x, y) {
    const u = (x - this.ex) / this.erx;
    const v = (y - this.ey) / this.ery;
    return u * u + v * v < 1;
  }

  mark(x, y, r) {
    let fresh = 0;
    const r2 = r * r;
    for (const c of this.cells) {
      if (c.clear) continue;
      const dx = c.x - x;
      const dy = c.y - y;
      if (dx * dx + dy * dy < r2) {
        c.clear = true;
        this.cleared++;
        fresh++;
      }
    }
    return fresh;
  }

  progress() {
    return this.cleared / this.cells.length;
  }

  checkProgress() {
    if (this.revealed) return;
    if (this.progress() >= 0.55) this.autoFinish();
  }

  // ---------------------------------------------------------------- finish
  autoFinish() {
    if (this.revealed) return;
    this.revealed = true;
    this.hideLabel();
    clearInterval(this.timer);
    this.oval.classList.remove("armed");
    const g = { u: 0 };
    const x0 = this.ex - this.erx * 1.25;
    const y0 = this.ey + this.ery * 1.15;
    const x1 = this.ex + this.erx * 1.25;
    const y1 = this.ey - this.ery * 1.15;
    let lu = 0;
    const r = this.canvas.getBoundingClientRect();
    const scale = r.width / CW;
    const k = r.width / 400;
    this.petals.burst(10, 3);
    const tl = gsap.timeline({ onComplete: () => this.afterReveal() });
    // gust from the bottom-left sweeps the rest away
    tl.to(g, {
      u: 1,
      duration: 1.2,
      ease: "sine.inOut",
      onUpdate: () => {
        const steps = 6;
        for (let s = 1; s <= steps; s++) {
          const u = lu + ((g.u - lu) * s) / steps;
          for (const off of [-0.55, 0, 0.55]) {
            // a wide front: three stamps across the sweep direction
            const x = x0 + (x1 - x0) * u + off * this.erx * 0.9;
            const y = y0 + (y1 - y0) * u + off * this.ery * 0.7;
            this.ctx.drawImage(this.gust, x - this.R * 1.9, y - this.R * 1.9);
          }
        }
        lu = g.u;
        for (let s = 0; s < 4; s++) {
          const ang = Math.random() * Math.PI * 2;
          const px = this.ex + Math.cos(ang) * this.erx * Math.sqrt(Math.random());
          const py = this.ey + Math.sin(ang) * this.ery * Math.sqrt(Math.random());
          if (Math.random() < 0.6) this.petals.spawn(r.left + px * scale, r.top + py * scale, rand(250, 620) * k, rand(-520, -180) * k);
        }
      },
    });
    tl.to(this.canvas, { opacity: 0, duration: 0.9, ease: "sine.inOut" }, 0.55);
    tl.to(this.coverVariants, { opacity: 0, duration: 0.9, ease: "sine.inOut" }, 0.55);
    tl.call(() => this.onRevealed && this.onRevealed(), null, 0.7);
  }

  afterReveal() {
    this.canvas.style.display = "none";
    this.oval.style.display = "none";
    vibrate([20, 40, 20]);
    gsap.fromTo(this.sheen, { opacity: 1, backgroundPosition: "130% 0" }, { backgroundPosition: "-30% 0", duration: 1.3, ease: "sine.inOut" });
    gsap.to(this.sheen, { opacity: 0, duration: 0.4, delay: 1.1 });
    this.sparkles.forEach((s, i) => {
      gsap.fromTo(
        s,
        { opacity: 0, scale: 0.1, rotation: -40 },
        { opacity: 1, scale: rand(0.6, 1.1), rotation: 30, duration: 0.35, ease: "power2.out", yoyo: true, repeat: 1, delay: 0.15 + i * 0.05 + rand(0, 0.1) },
      );
    });
  }

  /** reduced motion (or a forced finish): crossfade the cover away */
  finish(fade) {
    this.revealed = true;
    clearInterval(this.timer);
    this.oval.classList.remove("armed");
    gsap.to([this.canvas, ...this.coverVariants], {
      opacity: 0,
      duration: fade ? 1 : 0,
      ease: "sine.inOut",
      onComplete: () => {
        this.canvas.style.display = "none";
        this.oval.style.display = "none";
      },
    });
    this.onRevealed && this.onRevealed();
  }
}

function makeBrush(R) {
  const c = document.createElement("canvas");
  c.width = c.height = Math.ceil(R * 2);
  const x = c.getContext("2d");
  const g = x.createRadialGradient(R, R, 0, R, R, R);
  g.addColorStop(0, "rgba(0,0,0,1)");
  g.addColorStop(0.5, "rgba(0,0,0,0.95)");
  g.addColorStop(0.78, "rgba(0,0,0,0.45)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  x.fillStyle = g;
  x.fillRect(0, 0, c.width, c.height);
  return c;
}
