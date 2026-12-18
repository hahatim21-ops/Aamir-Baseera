import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { asset, el, placeBox, rand, clamp, reducedMotion, STAR_SVG } from "./util.js";

// Builds the "living scenery" of every page from src/layers.json:
// cut-out layers on their pivots, flame flicker, crystal glints, lantern glow, floor shimmer,
// leaf shadow, scroll parallax, and pauses each page's ambience when it is off screen.

const pages = new Map(); // id -> { node, anims: [], flickers: [], active, parallax: [] }

export function buildScenery(data) {
  const reduce = reducedMotion();
  for (const [pid, page] of Object.entries(data.pages)) {
    if (pid === "seal") continue;
    const node = document.getElementById(pid);
    if (!node) continue;
    const inner = node.querySelector(".page-inner");
    const state = { id: pid, node, anims: [], flickers: [], glints: [], active: false, parallax: [] };
    pages.set(pid, state);

    // layers: the list is in cut order (top-most first) -> append in reverse so the first is on top
    const made = new Map();
    const layers = [...page.layers].reverse();
    // parents before children
    layers.sort((a, b) => (a.parent ? 1 : 0) - (b.parent ? 1 : 0));
    for (const L of layers) {
      const parent = L.parent ? made.get(L.parent) : null;
      const host = parent ? parent.motion : inner;
      const wrap = el("div", "layer", host, { "data-layer": L.id });
      if (parent) {
        const P = parent.L.box;
        placeBox(wrap, {
          l: ((L.box.l - P.l) / P.w) * 100,
          t: ((L.box.t - P.t) / P.h) * 100,
          w: (L.box.w / P.w) * 100,
          h: (L.box.h / P.h) * 100,
        });
      } else {
        placeBox(wrap, L.box);
        wrap.style.zIndex = String(10 + (L.z || 0));
      }
      const motion = el("div", "layer-motion", wrap);
      const ox = ((L.pivot.x - L.box.l) / L.box.w) * 100;
      const oy = ((L.pivot.y - L.box.t) / L.box.h) * 100;
      motion.style.transformOrigin = `${ox}% ${oy}%`;
      const img = el("img", "", motion, { alt: "", decoding: "async", draggable: "false" });
      img.src = asset(`img/layers/${L.src}`);
      if (L.srcCover) {
        const ci = el("img", "cover-variant", motion, { alt: "", decoding: "async", draggable: "false" });
        ci.src = asset(`img/layers/${L.srcCover}`);
      }
      made.set(L.id, { L, wrap, motion });

      // flames ride on the chandelier
      for (const f of L.flames || []) {
        const g = el("div", "glow", motion);
        g.style.left = `${((f.x - L.box.l) / L.box.w) * 100}%`;
        g.style.top = `${((f.y - L.box.t) / L.box.h) * 100}%`;
        g.style.setProperty("--s", f.s);
        state.flickers.push(g);
      }
      if (L.glints) {
        for (let i = 0; i < 3; i++) {
          const s = el("div", "glint", motion);
          s.innerHTML = STAR_SVG;
          state.glints.push({ node: s, zone: L.glints, box: L.box });
        }
      }
      if (!reduce) {
        for (const m of L.motion) state.anims.push(...makeMotion(motion, m));
        if (L.depth && !parent) state.parallax.push({ node: wrap, depth: L.depth, set: gsap.quickSetter(wrap, "y", "px") });
      }
    }

    for (const lp of page.lanterns || []) {
      const g = el("div", "glow lantern", inner);
      g.style.left = `${lp.x}%`;
      g.style.top = `${lp.y}%`;
      g.style.setProperty("--s", lp.s);
      g.style.zIndex = "20";
      state.flickers.push(g);
    }
    if (page.floor) {
      const f = el("div", "floor-shimmer", inner);
      placeBox(f, page.floor);
      f.style.zIndex = "6";
      const i = el("i", "", f);
      if (!reduce) state.anims.push(gsap.fromTo(i, { xPercent: 0 }, { xPercent: 290, duration: 8, ease: "sine.inOut", repeat: -1, yoyo: true, paused: true }));
    }
    if (page.leafShadow) {
      const f = el("div", "leaf-shadow", inner);
      placeBox(f, page.leafShadow);
      f.style.zIndex = "20";
      const i = el("img", "", f, { alt: "" });
      i.src = asset("img/fx/leaf-shadow.webp");
      if (!reduce) {
        state.anims.push(
          gsap.fromTo(i, { x: "-3%", y: "-2%", rotation: -1.5 }, { x: "3%", y: "2.5%", rotation: 1.5, duration: 10, ease: "sine.inOut", repeat: -1, yoyo: true, paused: true }),
        );
      }
    }
    state.anims.forEach((a) => a.pause());
  }

  // colour-matched seams where pages meet
  for (const s of data.seams || []) {
    const a = document.getElementById(s.after);
    const b = a && a.nextElementSibling;
    if (!a || !b) continue;
    const mix = s.top.map((v, i) => Math.round((v + s.bottom[i]) / 2));
    const rgb = mix.join(",");
    const bottom = el("div", "seam bottom", a.querySelector(".page-inner"), { "aria-hidden": "true" });
    bottom.style.background = `linear-gradient(to bottom, rgba(${rgb},0), rgba(${rgb},0.8))`;
    const top = el("div", "seam top", b.querySelector(".page-inner"), { "aria-hidden": "true" });
    top.style.background = `linear-gradient(to top, rgba(${rgb},0), rgba(${rgb},0.8))`;
  }
}

function makeMotion(node, m) {
  const d = Array.isArray(m.dur) ? rand(m.dur[0], m.dur[1]) : m.dur || 5;
  const half = d / 2; // one swing each way = one full period
  const base = { duration: half, ease: "sine.inOut", repeat: -1, yoyo: true, paused: true };
  const out = [];
  const amp = m.amp ?? 1;
  switch (m.type) {
    case "sway":
    case "pendulum":
    case "swing":
      out.push(gsap.fromTo(node, { rotation: -amp }, { ...base, rotation: amp }));
      break;
    case "skewX":
      out.push(gsap.fromTo(node, { skewX: -amp }, { ...base, skewX: amp }));
      break;
    case "skewY":
      out.push(gsap.fromTo(node, { skewY: -amp }, { ...base, skewY: amp }));
      break;
    case "breathe":
      out.push(gsap.fromTo(node, { scale: 1 }, { ...base, scale: amp }));
      break;
    case "billow":
      out.push(gsap.fromTo(node, { skewX: -m.skew }, { ...base, skewX: m.skew }));
      out.push(gsap.fromTo(node, { scaleX: 1 }, { ...base, duration: half * 0.83, scaleX: m.scaleX }));
      break;
  }
  // random phase so nothing moves in lockstep
  for (const t of out) t.totalTime(rand(0, half * 2));
  return out;
}

// ---------------------------------------------------------------- flicker + glints

function flicker(state, g) {
  if (!state.active) return;
  const step = rand(0.08, 0.16);
  gsap.to(g, {
    opacity: rand(0.7, 1),
    scale: rand(0.95, 1.05),
    duration: step,
    ease: "sine.inOut",
    overwrite: true,
    onComplete: () => flicker(state, g),
  });
}

function glintLoop(state) {
  if (!state.active || !state.glints.length) return;
  state.glintCall = gsap.delayedCall(rand(0.9, 2.6), () => {
    if (!state.active) return;
    const free = state.glints.filter((g) => !gsap.isTweening(g.node));
    if (free.length) {
      const g = free[(Math.random() * free.length) | 0];
      const z = g.zone;
      const b = g.box;
      const x = z.l + Math.random() * z.w;
      const y = z.t + Math.random() * z.h;
      g.node.style.left = `${((x - b.l) / b.w) * 100}%`;
      g.node.style.top = `${((y - b.t) / b.h) * 100}%`;
      gsap.fromTo(
        g.node,
        { opacity: 0, scale: 0.1, rotation: -30 },
        { opacity: 1, scale: rand(0.6, 1.1), rotation: 20, duration: 0.32, ease: "power2.out", yoyo: true, repeat: 1 },
      );
    }
    glintLoop(state);
  });
}

function setActive(state, on) {
  if (state.active === on) return;
  state.active = on;
  if (reducedMotion()) return;
  for (const a of state.anims) on ? a.resume() : a.pause();
  state.node.querySelectorAll(".layer-motion").forEach((n) => n.classList.toggle("is-animating", on));
  if (on) {
    state.flickers.forEach((g) => flicker(state, g));
    glintLoop(state);
  } else {
    state.flickers.forEach((g) => gsap.killTweensOf(g));
    if (state.glintCall) state.glintCall.kill();
  }
}

/** ScrollTrigger: a page's ambience runs while >= ~20% of it is in view */
export function watchPages(onPageChange) {
  for (const state of pages.values()) {
    ScrollTrigger.create({
      trigger: state.node,
      start: "top 80%",
      end: "bottom 20%",
      onToggle: (self) => setActive(state, self.isActive),
    });
    ScrollTrigger.create({
      trigger: state.node,
      start: "top 50%",
      end: "bottom 50%",
      onToggle: (self) => self.isActive && onPageChange && onPageChange(state.id),
    });
  }
}

export function pauseAll() {
  for (const s of pages.values()) setActive(s, false);
}

/** subtle depth parallax, capped so nothing leaves its inpainted margin */
export function updateParallax(scrollY) {
  if (document.body.dataset.frozen) return;
  for (const state of pages.values()) {
    if (!state.parallax.length) continue;
    const top = state.node.offsetTop;
    const h = state.node.offsetHeight;
    const cap = state.node.offsetWidth / 100; // 1cqw
    const rel = scrollY - top;
    if (rel < -window.innerHeight * 1.2 || rel > h * 1.2) continue;
    for (const p of state.parallax) {
      // depth 1 (chandeliers): 2.5% slower, only drifts down once the page top is off screen
      // depth -1 (foreground flowers): 2% faster while the page rises into view
      const y = p.depth > 0 ? clamp(rel * 0.025, 0, cap) : clamp(-rel * 0.02, 0, cap * 0.8);
      p.set(y);
    }
  }
}

export function pageState(id) {
  return pages.get(id);
}
