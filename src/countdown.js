import { gsap } from "gsap";
import { el, reducedMotion } from "./util.js";

// Page 6: Days · Hours · Minutes · Seconds to CONFIG.eventISO, digits roll as they change.

const UNITS = [
  ["d", "Days"],
  ["h", "Hours"],
  ["m", "Minutes"],
  ["s", "Seconds"],
];

export function buildCountdown(host, iso, onWatchAgain) {
  const target = new Date(iso).getTime();
  const box = el("div", "countdown", host);
  box.setAttribute("role", "timer");
  box.setAttribute("aria-label", "Countdown to the reception");
  const heading = el("p", "cd-heading", box);
  heading.textContent = "Counting down to the big day";
  const row = el("div", "cd-row", box);
  const nums = {};
  UNITS.forEach(([k, label], i) => {
    if (i) el("i", "cd-div", row, { "aria-hidden": "true" });
    const u = el("div", "cd-unit", row);
    nums[k] = { node: el("div", "cd-num", u, { "data-unit": k }), digits: [] };
    el("span", "cd-label", u).textContent = label;
  });
  const done = el("p", "cd-done", box);
  done.textContent = "Alhamdulillah — today is the day ♡";
  done.hidden = true;

  const again = el("button", "watch-again", host, { type: "button" });
  again.innerHTML = '<span aria-hidden="true">↺</span> Watch again';
  again.addEventListener("click", onWatchAgain);

  const sr = el("span", "sr-only", box, { "aria-live": "off" });
  const roll = !reducedMotion();

  function setDigits(unit, str) {
    const u = nums[unit];
    while (u.digits.length < str.length) {
      const d = el("span", "cd-digit", u.node);
      const s = el("span", "", d);
      s.textContent = "";
      u.digits.push({ d, cur: s, val: "" });
    }
    while (u.digits.length > str.length) u.digits.shift().d.remove();
    str.split("").forEach((ch, i) => {
      const dg = u.digits[i];
      if (dg.val === ch) return;
      const first = dg.val === "";
      dg.val = ch;
      if (first || !roll) {
        dg.cur.textContent = ch;
        return;
      }
      const old = dg.cur;
      const nu = el("span", "", dg.d);
      nu.textContent = ch;
      dg.cur = nu;
      gsap.to(old, { yPercent: -100, opacity: 0, duration: 0.45, ease: "power2.in", onComplete: () => old.remove() });
      gsap.fromTo(nu, { yPercent: 100, opacity: 0 }, { yPercent: 0, opacity: 1, duration: 0.5, ease: "power2.out", delay: 0.08 });
    });
  }

  function tick() {
    const diff = target - Date.now();
    if (diff <= 0) {
      row.hidden = true;
      heading.hidden = true;
      done.hidden = false;
      return false;
    }
    const s = Math.floor(diff / 1000);
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    setDigits("d", String(d).padStart(2, "0"));
    setDigits("h", String(h).padStart(2, "0"));
    setDigits("m", String(m).padStart(2, "0"));
    setDigits("s", String(sec).padStart(2, "0"));
    sr.textContent = `${d} days, ${h} hours, ${m} minutes to go`;
    return true;
  }
  if (tick()) {
    const id = setInterval(() => {
      if (document.hidden) return;
      if (!tick()) clearInterval(id);
    }, 1000);
  }
  return box;
}
