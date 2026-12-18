import { gsap } from "gsap";
import { reducedMotion, vibrate } from "./util.js";

// The seal -> page 2 opening: Ken Burns idle, pulsing ring, press + lift of the seal,
// and an 8-petal feathered rosette mask that blooms page 2 open from the seal.

let rosetteURL = null;

function buildRosette() {
  if (rosetteURL) return rosetteURL;
  const size = 768;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const x = c.getContext("2d");
  const off = size * 4; // draw the shape far off-canvas; only its shadow lands on the canvas
  const shape = () => {
    x.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.2;
      const r = 0.2 * size * (1 + 0.06 * Math.sin(i * 2.3));
      x.ellipse(size / 2 + Math.cos(a) * r - off, size / 2 + Math.sin(a) * r, 0.62 * r, 0.4 * r, a, 0, Math.PI * 2);
      x.closePath();
    }
    x.moveTo(size / 2 + 0.17 * size - off, size / 2);
    x.arc(size / 2 - off, size / 2, 0.17 * size, 0, Math.PI * 2);
    x.fillStyle = "#000";
    x.fill("nonzero");
  };
  x.shadowColor = "#000";
  x.shadowOffsetX = off;
  for (const blur of [0.06, 0.035]) {
    x.shadowBlur = blur * size;
    shape();
  }
  rosetteURL = c.toDataURL("image/png");
  return rosetteURL;
}

export class Opening {
  constructor({ seal, onStart, onDone, sideBg, ready }) {
    this.ready = ready || Promise.resolve();
    this.isReady = false;
    this.ready.then(() => (this.isReady = true));
    this.seal = seal; // {cx, cy, d} in % of the seal page
    this.onStart = onStart;
    this.onDone = onDone;
    this.sideBg = sideBg;
    this.overlay = document.getElementById("opening");
    this.fx = document.getElementById("opening-fx");
    this.page2 = document.getElementById("p2");
    this.inner2 = this.page2.querySelector(".page-inner");
    this.arts = [...document.querySelectorAll(".seal-art")];
    this.plate = this.overlay.querySelector(".seal-plate");
    this.soft = this.overlay.querySelector(".seal-soft");
    this.copy = this.fx.querySelector(".seal-copy");
    this.shadow = this.fx.querySelector(".seal-shadow");
    this.ring = this.fx.querySelector(".seal-ring");
    this.hint = this.fx.querySelector(".seal-hint");
    this.hit = this.fx.querySelector(".seal-hit");
    this.playing = false;
    this.layout();
    this.hit.addEventListener("click", () => this.play());
    buildRosette();
  }

  /** place ring / hit area / clipped seal copy from the detected seal circle */
  layout() {
    const { cx, cy, d } = this.seal; // cx,d in % of width (cqw), cy in % of height (cqh)
    const origin = `${cx}cqw ${cy}cqh`;
    this.arts.forEach((a) => (a.style.transformOrigin = origin));
    this.copy.style.clipPath = `circle(${(d / 2) * 1.04}cqw at ${cx}cqw ${cy}cqh)`;
    this.copy.style.transformOrigin = origin;
    const ring = d * 1.12;
    Object.assign(this.ring.style, { width: `${ring}cqw`, height: `${ring}cqw`, left: `calc(${cx}cqw - ${ring / 2}cqw)`, top: `calc(${cy}cqh - ${ring / 2}cqw)` });
    const hit = d * 1.6;
    Object.assign(this.hit.style, { width: `${hit}cqw`, height: `${hit}cqw`, left: `calc(${cx}cqw - ${hit / 2}cqw)`, top: `calc(${cy}cqh - ${hit / 2}cqw)` });
    const sh = d * 1.2;
    Object.assign(this.shadow.style, { width: `${sh}cqw`, height: `${sh * 0.8}cqw`, left: `calc(${cx}cqw - ${sh / 2}cqw)`, top: `calc(${cy}cqh - ${sh * 0.25}cqw)` });
  }

  idle() {
    this.overlay.classList.remove("gone");
    this.fx.classList.remove("gone");
    gsap.set(this.arts, { scale: 1, clearProps: "opacity" });
    gsap.set([this.overlay, this.fx], { opacity: 1 });
    gsap.set(this.soft, { opacity: 0 });
    gsap.set(this.copy, { scale: 1, y: 0, opacity: 1 });
    gsap.set(this.shadow, { opacity: 0, scale: 1, y: 0 });
    gsap.set([this.ring, this.hint], { opacity: 1, clearProps: "opacity" });
    this.hit.disabled = false;
    if (this.kb) this.kb.kill();
    if (!reducedMotion()) {
      this.kb = gsap.to(this.arts, { scale: 1.03, duration: 14, ease: "sine.inOut", yoyo: true, repeat: -1 });
    }
    this.playing = false;
  }

  play() {
    if (this.playing) return;
    this.playing = true;
    this.hit.disabled = true;
    if (this.autoCall) this.autoCall.kill();
    vibrate(30);
    this.onStart && this.onStart();
    if (!this.isReady) {
      // tapped before page 2 finished loading: hold the seal pressed until it has
      gsap.to(this.copy, { scale: 0.96, duration: 0.25, ease: "power2.out" });
      this.ready.then(() => this.run());
      return;
    }
    this.run();
  }

  run() {

    if (reducedMotion()) {
      gsap.to([this.overlay, this.fx], { opacity: 0, duration: 1, ease: "sine.inOut", onComplete: () => this.finish() });
      this.sideBg && this.sideBg("p2");
      return;
    }

    if (this.kb) this.kb.kill();
    const stage = this.overlay.querySelector(".seal-stage").getBoundingClientRect();
    const stageW = stage.width;
    // seal centre in viewport px -> page 2 local px
    const sx = stage.left + (this.seal.cx / 100) * stage.width;
    const sy = stage.top + (this.seal.cy / 100) * stage.height;
    const p2 = this.page2.getBoundingClientRect();
    const cx = sx - p2.left;
    const cy = sy - p2.top;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const far = Math.max(Math.hypot(sx, sy), Math.hypot(vw - sx, sy), Math.hypot(sx, vh - sy), Math.hypot(vw - sx, vh - sy));

    const m = this.page2.style;
    const url = `url(${buildRosette()})`;
    m.webkitMaskImage = url;
    m.maskImage = url;
    m.webkitMaskRepeat = "no-repeat";
    m.maskRepeat = "no-repeat";
    const mask = { s: 0 };
    const applyMask = () => {
      const s = mask.s;
      m.webkitMaskSize = m.maskSize = `${s}px ${s}px`;
      m.webkitMaskPosition = m.maskPosition = `${cx - s / 2}px ${cy - s / 2}px`;
    };
    applyMask();
    this.page2.classList.add("revealing");
    gsap.set(this.inner2, { scale: 1.08, transformOrigin: `${cx}px ${cy}px` });

    const tl = gsap.timeline({ onComplete: () => this.finish() });
    this.tl = tl;
    tl.to([this.ring, this.hint], { opacity: 0, duration: 0.5, ease: "sine.out" }, 0);
    // the seal presses in, then lifts off
    tl.to(this.copy, { scale: 0.95, duration: 0.18, ease: "power2.in" }, 0);
    tl.to(this.copy, { scale: 1.15, y: -0.06 * stageW, duration: 1.3, ease: "power2.out" }, 0.18);
    tl.to(this.shadow, { opacity: 1, scale: 1.25, y: 0.02 * stageW, duration: 1.0, ease: "power2.out" }, 0.18);
    tl.to([this.copy, this.shadow], { opacity: 0, duration: 0.8, ease: "sine.in" }, 0.95);
    // rosette bloom
    tl.to(mask, { s: 0.42 * stageW, duration: 0.45, ease: "power2.out", onUpdate: applyMask }, 0.12);
    tl.to(mask, { s: 2 * 1.9 * far, duration: 2.1, ease: "power2.in", onUpdate: applyMask }, 0.57);
    // the scene pushes in and goes soft
    tl.to(this.arts, { scale: 1.22, duration: 2.4, ease: "power1.in" }, 0.35);
    tl.to(this.soft, { opacity: 1, duration: 2, ease: "sine.inOut" }, 0.5);
    tl.call(() => this.sideBg && this.sideBg("p2"), null, 1.0);
    tl.to(this.inner2, { scale: 1, duration: 2.4, ease: "power2.out" }, 0.3);
    // the strip of the scene that page 2 doesn't cover on tall phones
    tl.to(this.overlay, { opacity: 0, duration: 0.55, ease: "sine.inOut" }, 2.15);
  }

  finish() {
    const m = this.page2.style;
    for (const k of ["maskImage", "webkitMaskImage", "maskSize", "webkitMaskSize", "maskPosition", "webkitMaskPosition", "maskRepeat", "webkitMaskRepeat"]) m[k] = "";
    this.page2.classList.remove("revealing");
    gsap.set(this.inner2, { clearProps: "transform,transformOrigin" });
    this.overlay.classList.add("gone");
    this.fx.classList.add("gone");
    if (this.kb) this.kb.kill();
    this.onDone && this.onDone();
  }

  /** "Watch again": back to the idle seal, then replay on its own after a beat (or on tap) */
  replay() {
    this.idle();
    gsap.fromTo([this.overlay, this.fx], { opacity: 0 }, { opacity: 1, duration: 0.6, ease: "sine.out" });
    this.autoCall = gsap.delayedCall(1.8, () => this.play());
  }
}
