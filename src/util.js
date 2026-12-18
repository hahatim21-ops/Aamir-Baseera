export const BASE = import.meta.env.BASE_URL || "./";
export const asset = (p) => BASE + p.replace(/^\//, "");

export const rand = (a, b) => a + Math.random() * (b - a);
export const pick = (arr) => arr[(Math.random() * arr.length) | 0];
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function vibrate(pattern) {
  try {
    if (navigator.vibrate) navigator.vibrate(pattern);
  } catch {
    /* unsupported */
  }
}

export function el(tag, cls, parent, attrs) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (attrs) for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
}

/** box in % of the page -> inline style */
export function placeBox(node, b) {
  node.style.left = `${b.l}%`;
  node.style.top = `${b.t}%`;
  node.style.width = `${b.w}%`;
  node.style.height = `${b.h}%`;
}

/** load + decode an image; resolves even on error so one bad file never blocks the invite */
export function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      (img.decode ? img.decode() : Promise.resolve()).catch(() => {}).then(() => resolve(img));
    };
    img.onerror = () => resolve(img);
    img.src = src;
  });
}

export const STAR_SVG =
  '<svg viewBox="-10 -10 20 20"><path d="M0-10C.8-2.4 2.4-.8 10 0 2.4.8.8 2.4 0 10-.8 2.4-2.4.8-10 0-2.4-.8-.8-2.4 0-10z" fill="#fff8e6"/><circle r="2.2" fill="#fff"/></svg>';
