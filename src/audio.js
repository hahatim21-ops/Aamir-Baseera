import { gsap } from "gsap";

// Background music. Started inside the seal tap (a user gesture) so autoplay is allowed,
// including iOS Safari. A Web Audio gain node does the fade because iOS ignores element.volume.
let audio = null;
let ctx = null;
let gain = null;
let target = 0.55;
let muted = false;
let started = false;

export function initAudio(src) {
  audio = new Audio();
  audio.preload = "none"; // warmAudio() starts the download once the first pages are in
  audio.loop = true;
  audio.src = src;
  audio.setAttribute("playsinline", "");
  audio.addEventListener("error", () => (audio = null));
  document.addEventListener("visibilitychange", () => {
    if (!audio || !started) return;
    if (document.hidden) audio.pause();
    else if (!muted) audio.play().catch(() => {});
  });
}

export function warmAudio() {
  if (!audio || started) return;
  audio.preload = "auto";
  audio.load();
}

export function startMusic(volume) {
  target = volume;
  if (!audio) return;
  if (started) {
    if (!muted) fadeTo(target, 1.5);
    return;
  }
  started = true;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC();
    const node = ctx.createMediaElementSource(audio);
    gain = ctx.createGain();
    gain.gain.value = 0;
    node.connect(gain).connect(ctx.destination);
    if (ctx.state === "suspended") ctx.resume();
  } catch {
    ctx = null;
    gain = null;
    audio.volume = 0;
  }
  const p = audio.play();
  if (p && p.catch) p.catch(() => {});
  fadeTo(target, 3);
}

function fadeTo(v, seconds) {
  if (gain && ctx) {
    const t = ctx.currentTime;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setValueAtTime(gain.gain.value, t);
    gain.gain.linearRampToValueAtTime(v, t + seconds);
  } else if (audio) {
    gsap.to(audio, { volume: v, duration: seconds, ease: "sine.inOut" });
  }
}

export function setMuted(m) {
  muted = m;
  if (!audio) return;
  if (m) {
    fadeTo(0, 0.4);
    gsap.delayedCall(0.45, () => muted && audio && audio.pause());
  } else {
    if (ctx && ctx.state === "suspended") ctx.resume();
    audio.play().catch(() => {});
    fadeTo(target, 1);
  }
}

export const isMuted = () => muted;
