// Headless check of the whole flow at four sizes. Needs a running server:
//   npm run build && npm run preview      (then)   npm run verify
// Screenshots go to scripts/_shots/<size>/
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.BASE_URL || "http://127.0.0.1:4173/";
const OUT = path.resolve("scripts/_shots");
const sizes = [
  { name: "360x640", width: 360, height: 640, mobile: true },
  { name: "390x844", width: 390, height: 844, mobile: true },
  { name: "412x915", width: 412, height: 915, mobile: true },
  { name: "1440x900", width: 1440, height: 900, mobile: false },
];
const only = process.argv[2];
const report = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
for (const s of sizes) {
  if (only && s.name !== only) continue;
  const dir = path.join(OUT, s.name);
  fs.mkdirSync(dir, { recursive: true });
  const ctx = await browser.newContext({
    viewport: { width: s.width, height: s.height },
    deviceScaleFactor: s.mobile ? 2 : 1,
    isMobile: s.mobile,
    hasTouch: s.mobile,
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  const shot = (n) => page.screenshot({ path: path.join(dir, `${n}.png`) });

  const t0 = Date.now();
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await sleep(1300);
  await shot("01-loader");
  await page.waitForSelector("#loader", { state: "detached", timeout: 30000 });
  report.push({ size: s.name, loaderGoneMs: Date.now() - t0 });
  await sleep(600);
  await shot("02-seal-idle");

  // tap the seal
  const hit = await page.$(".seal-hit");
  const hb = await hit.boundingBox();
  if (s.mobile) await page.touchscreen.tap(hb.x + hb.width / 2, hb.y + hb.height / 2);
  else await page.mouse.click(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await sleep(1200);
  await shot("03-mid-reveal");
  await page.waitForFunction(() => document.getElementById("opening").classList.contains("gone"), null, { timeout: 8000 });
  await sleep(700);
  await shot("04-page2");

  const goTo = async (id, offset = 0) => {
    await page.evaluate(
      ([id, offset]) => {
        const el = document.getElementById(id);
        window.__invite.lenis.scrollTo(el.offsetTop + offset, { immediate: true, force: true });
      },
      [id, offset],
    );
    await sleep(900);
  };

  // seams: put each join in the middle of the screen
  for (const id of ["p3", "p5", "p6"]) {
    await goTo(id, -s.height / 2);
    await shot(`05-seam-before-${id}`);
  }

  // page 3/4 interaction
  await page.waitForFunction(() => window.__invite.reveal, null, { timeout: 15000 });
  await goTo("p3");
  await shot("06-page3");
  await sleep(300);
  await shot("07-ghost-hand");
  await sleep(1400);
  const oval = await (await page.$(".oval-hit")).boundingBox();
  const swipe = async (y0, y1, x0 = 0.12, x1 = 0.88) => {
    await page.mouse.move(oval.x + oval.width * x0, oval.y + oval.height * y0);
    await page.mouse.down();
    await page.mouse.move(oval.x + oval.width * x1, oval.y + oval.height * y1, { steps: 14 });
    await page.mouse.up();
  };
  await swipe(0.35, 0.3);
  await swipe(0.5, 0.55, 0.85, 0.15);
  await sleep(120);
  await shot("08-dragging");
  await swipe(0.68, 0.62);
  await sleep(450);
  const prog3 = await page.evaluate(() => window.__invite.reveal.progress());
  await shot("09-after-3-swipes");
  let k = 0;
  while (!(await page.evaluate(() => window.__invite.reveal.revealed)) && k < 6) {
    await swipe(0.2 + k * 0.12, 0.25 + k * 0.12, k % 2 ? 0.85 : 0.15, k % 2 ? 0.15 : 0.85);
    await sleep(300);
    k++;
  }
  await sleep(700);
  await shot("10-auto-finish");
  await sleep(1800);
  await shot("11-revealed");

  // page 5 + location
  await goTo("p5");
  await shot("12-page5");
  const href = await page.$eval(".map-btn", (a) => ({ href: a.href, target: a.target, rel: a.rel }));

  // page 6 + countdown ticking
  await goTo("p6", 0);
  await page.evaluate(() => window.__invite.lenis.scrollTo(document.body.scrollHeight, { immediate: true, force: true }));
  await sleep(900);
  const cd1 = await page.$eval(".countdown", (n) => n.innerText.replace(/\s+/g, " "));
  await shot("13-page6");
  await sleep(2100);
  const cd2 = await page.$eval(".countdown", (n) => n.innerText.replace(/\s+/g, " "));
  await shot("14-page6-tick");

  // alignment: freeze every layer at rest and photograph each page (compared to the source in Python)
  await page.evaluate(() => {
    document.body.dataset.frozen = "1";
    window.__invite.gsap.globalTimeline.pause();
    document.querySelectorAll(".layer, .layer-motion").forEach((n) => (n.style.transform = "none"));
    document.querySelectorAll(".glow, .glint, .floor-shimmer, .leaf-shadow, .seam, .pill, .countdown, .watch-again, #scroll-cue, .hint-plate, .sparkle, .date-sheen").forEach((n) => (n.style.visibility = "hidden"));
    document.getElementById("petals").style.visibility = "hidden";
    document.getElementById("hud").style.visibility = "hidden";
  });
  for (const id of ["p2", "p3", "p5", "p6"]) {
    const el = await page.$(`#${id}`);
    await el.screenshot({ path: path.join(dir, `rest-${id}.png`) });
  }

  report.push({ size: s.name, progressAfter3Swipes: +prog3.toFixed(3), extraSwipes: k, countdown: [cd1, cd2], mapLink: href, errors });
  await ctx.close();
}
await browser.close();
fs.writeFileSync(path.join(OUT, "report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
