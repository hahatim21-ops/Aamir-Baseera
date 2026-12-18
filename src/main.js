import "./style.css";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";
import data from "./layers.json";
import { CONFIG } from "./config.js";
import { asset, el, loadImage, reducedMotion, vibrate } from "./util.js";
import { initAudio, startMusic, setMuted, isMuted } from "./audio.js";
import { Petals } from "./petals.js";
import { buildScenery, watchPages, updateParallax } from "./scenery.js";
import { Opening } from "./opening.js";
import { Reveal } from "./reveal.js";
import { buildCountdown } from "./countdown.js";

gsap.registerPlugin(ScrollTrigger);
document.title = CONFIG.title;
const reduce = reducedMotion();

// ---------------------------------------------------------------- stage size (mobile URL bars)
const root = document.documentElement;
let lastH = 0;
function setViewH() {
  const h = window.visualViewport ? Math.round(window.visualViewport.height) : window.innerHeight;
  const ih = window.innerHeight;
  const v = Math.max(h, ih);
  if (Math.abs(v - lastH) < 2) return;
  lastH = v;
  root.style.setProperty("--view-h", `${v}px`);
}
setViewH();
window.addEventListener("resize", () => requestAnimationFrame(setViewH));
window.visualViewport?.addEventListener("resize", () => requestAnimationFrame(setViewH));

// ---------------------------------------------------------------- loader
const loader = document.getElementById("loader");
const mono = loader.querySelector(".loader-mono");
const line = loader.querySelector(".loader-line i");
mono.querySelector("text").textContent = CONFIG.monogram;
const fontsReady = Promise.race([document.fonts ? document.fonts.load('74px "Cinzel"') : Promise.resolve(), new Promise((r) => setTimeout(r, 1500))]);
const drawDone = fontsReady.then(() => {
  mono.classList.add("draw");
  return new Promise((r) => setTimeout(r, reduce ? 700 : 3650));
});

const urls = new Set([
  "img/pages/01-seal.webp",
  "img/pages/01-seal-soft.webp",
  "img/pages/02-invite.webp",
  `img/pages/${data.pages.p3.cover}.webp`,
  "img/pages/04-date.webp",
  "img/pages/05-reception.webp",
  "img/pages/06-regards.webp",
  "img/fx/leaf-shadow.webp",
  "img/fx/date-mask.webp",
]);
for (const [pid, p] of Object.entries(data.pages)) {
  if (pid === "seal") continue;
  for (const L of p.layers) {
    urls.add(`img/layers/${L.src}`);
    if (L.srcCover) urls.add(`img/layers/${L.srcCover}`);
  }
  if (p.bg) urls.add(`img/fx/${p.bg}`);
  if (p.coverBg) urls.add(`img/fx/${p.coverBg}`);
}
urls.add("img/fx/bg-01.webp");
for (const s of data.sprites) urls.add(`img/sprites/${s.src}`);

const images = new Map();
let loaded = 0;
const total = urls.size;
const preload = Promise.all(
  [...urls].map((u) =>
    loadImage(asset(u)).then((img) => {
      images.set(u, img);
      loaded++;
      line.style.transform = `scaleX(${loaded / total})`;
    }),
  ),
);

// ---------------------------------------------------------------- side background
const sb = [...document.querySelectorAll("#sidebg .sb")];
let sbFront = 0;
let sbCurrent = "";
function setSideBg(file) {
  if (!file || file === sbCurrent) return;
  sbCurrent = file;
  sbFront = 1 - sbFront;
  sb[sbFront].style.backgroundImage = `url(${asset(`img/fx/${file}`)})`;
  sb[sbFront].classList.add("on");
  sb[1 - sbFront].classList.remove("on");
}
setSideBg("bg-01.webp");

// ---------------------------------------------------------------- smooth scroll
const lenis = new Lenis({ lerp: 0.08, smoothWheel: true });
lenis.stop();
document.body.classList.add("locked");
gsap.ticker.add((t) => lenis.raf(t * 1000));
gsap.ticker.lagSmoothing(0);
let hintHidden = false;
let scrollHint = null;
lenis.on("scroll", () => {
  ScrollTrigger.update();
  updateParallax(window.scrollY);
  if (!hintHidden && scrollHint && window.scrollY > 12) {
    hintHidden = true;
    gsap.to(scrollHint, { opacity: 0, duration: 0.5 });
  }
});

// ---------------------------------------------------------------- build
initAudio(asset(CONFIG.music));
const muteBtn = document.querySelector(".mute-btn");
muteBtn.addEventListener("click", () => {
  const m = !isMuted();
  setMuted(m);
  muteBtn.setAttribute("aria-pressed", String(m));
  muteBtn.setAttribute("aria-label", m ? "Play music" : "Mute music");
});

let petals;
let reveal;
let opening;

function pageBg(id) {
  const p = data.pages[id];
  if (id === "p3" && reveal && !reveal.revealed) return p.coverBg;
  return p.bg;
}

function buildPage2() {
  const inner = document.querySelector("#p2 .page-inner");
  scrollHint = el("div", "scroll-hint", inner, { "aria-hidden": "true" });
  scrollHint.innerHTML = '<span>Scroll</span><svg viewBox="0 0 20 12"><path d="M1 1l9 9 9-9" fill="none" stroke="#b8925a" stroke-width="1.2" stroke-linecap="round"/></svg>';
}

function buildPage5() {
  const inner = document.querySelector("#p5 .page-inner");
  const a = el("a", "pill map-btn", inner, { href: CONFIG.mapUrl, target: "_blank", rel: "noopener", "aria-label": "Tap for location: open the venue in Google Maps" });
  a.innerHTML =
    '<svg class="pin" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.6A2.6 2.6 0 1 1 12 6.4a2.6 2.6 0 0 1 0 5.2z"/></svg><span>Tap for location</span>';
  const pin = a.querySelector(".pin");
  if (!reduce) {
    gsap
      .timeline({ repeat: -1, repeatDelay: 3.1 })
      .to(pin, { y: "-38%", duration: 0.28, ease: "power2.out" })
      .to(pin, { y: "0%", duration: 0.5, ease: "bounce.out" });
  }
  a.addEventListener("pointerdown", (e) => {
    a.classList.add("pressed");
    const r = a.getBoundingClientRect();
    const size = Math.max(r.width, r.height) * 2.2;
    const rip = el("span", "ripple", a);
    Object.assign(rip.style, { width: `${size}px`, height: `${size}px`, left: `${e.clientX - r.left - size / 2}px`, top: `${e.clientY - r.top - size / 2}px` });
    gsap.fromTo(rip, { scale: 0, opacity: 1 }, { scale: 1, opacity: 0, duration: 0.7, ease: "power2.out", onComplete: () => rip.remove() });
    vibrate(10);
  });
  const release = () => a.classList.remove("pressed");
  a.addEventListener("pointerup", release);
  a.addEventListener("pointerleave", release);
  a.addEventListener("pointercancel", release);

  if (CONFIG.timeConfirmed) {
    const t = new Date(CONFIG.eventISO);
    const s = t.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }).toUpperCase();
    el("p", "event-time", inner).textContent = `${s} onwards`;
  }
}

function buildPage6() {
  const inner = document.querySelector("#p6 .page-inner");
  buildCountdown(inner, CONFIG.eventISO, watchAgain);
}

function watchAgain() {
  lenis.scrollTo(0, {
    duration: reduce ? 0.01 : 1.8,
    easing: (t) => 1 - Math.pow(1 - t, 3),
    onComplete: () => {
      lenis.stop();
      document.body.classList.add("locked");
      setSideBg("bg-01.webp");
      opening.replay();
    },
  });
}

function onOpeningStart() {
  startMusic(CONFIG.musicVolume);
  if (petals && !reduce) petals.burst(12, 4);
}

function onOpeningDone() {
  document.body.classList.remove("locked");
  window.scrollTo(0, 0);
  lenis.scrollTo(0, { immediate: true, force: true });
  lenis.start();
  muteBtn.hidden = false;
  gsap.fromTo(muteBtn, { opacity: 0, scale: 0.8 }, { opacity: 1, scale: 1, duration: 0.6, ease: "back.out(2)" });
  if (scrollHint && !hintHidden) gsap.to(scrollHint, { opacity: 1, duration: 0.8, delay: 0.3 });
  if (petals && !reduce) petals.setAmbient(true);
  ScrollTrigger.refresh();
}

async function boot() {
  await preload;
  buildScenery(data);
  buildPage2();
  buildPage5();
  buildPage6();

  const sprites = data.sprites.map((s) => images.get(`img/sprites/${s.src}`));
  petals = new Petals(document.getElementById("petals"), sprites);

  reveal = new Reveal({
    page: document.getElementById("p3"),
    data: data.pages.p3,
    coverImg: images.get(`img/pages/${data.pages.p3.cover}.webp`),
    petals,
    onRevealed: () => setSideBg(data.pages.p3.bg),
  });

  opening = new Opening({
    seal: data.pages.seal.seal,
    onStart: onOpeningStart,
    onDone: onOpeningDone,
    sideBg: (id) => setSideBg(pageBg(id)),
  });
  opening.idle();
  watchPages((id) => setSideBg(pageBg(id)));

  await drawDone;
  gsap.to(loader, {
    opacity: 0,
    duration: 0.8,
    ease: "sine.inOut",
    onComplete: () => {
      loader.remove();
      document.body.classList.remove("is-loading");
    },
  });

  // test / debugging hook
  window.__invite = { opening, reveal, lenis, petals, gsap };
}

boot();
