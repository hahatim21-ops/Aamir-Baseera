# Build: "Aamir & Baseera" wedding invitation website (9:16, one seamless scroll)

You are building a mobile-first, single-page, 9:16 animated wedding invitation website. It should feel like a luxury motion piece, not a slideshow. Work in this repo, build it fully, test it in a headless browser, and get it ready to deploy on Vercel.

## 0. Inputs (already in `./source/`)

| File | Role |
|---|---|
| `01-seal.png` (944×1667) | Opening: blush petal envelope with an ivory wax seal "A&B" |
| `02-invite.jpg` (1080×1920) | Main invitation text inside a gold frame. **The text is baked into the image.** |
| `03-petals.png` (941×1670) | Gold oval frame **filled with pink petals** (date hidden) |
| `04-date.png` (941×1671) | Same scene, oval now shows "31st December 2026" |
| `05-reception.png` (941×1672) | Reception · 31st December 2026 · Richardson & Cruddas (Annex Ground), Byculla, Mumbai |
| `06-regards.png` (941×1672) | "Regards Attarwala's" + @BESPOKEDESIGNS._ |
| `music.mp3` | Background music track (I'll provide this; use a silent placeholder if it's missing) |

Put every editable value in `src/config.js`:
```js
export const CONFIG = {
  monogram: "A & B",
  title: "Aamir & Baseera · Reception · 31 December 2026",
  eventISO: "2026-12-31T20:00:00+05:30",   // TODO: confirm the reception time
  mapUrl: "https://www.google.com/maps/search/?api=1&query=Richardson+%26+Cruddas+Annex+Ground+Byculla+Mumbai", // TODO: replace with the exact pin link
  music: "/audio/music.mp3",
  musicVolume: 0.55,
};
```

## 1. Stack

- Vite + vanilla JS (no framework), **GSAP 3 + ScrollTrigger**, **Lenis** for smooth scrolling. Use a canvas for the petals. Pull in a physics library only if you truly need one; a small custom particle integrator is preferred.
- Fonts (Google): **Cinzel** (caps and numbers), **Cormorant Garamond** (italic UI text), **Pinyon Script** (script accents). Sample the deep rose-maroon text colour and the champagne gold directly from the images and use them as CSS variables.
- Deploy target: Vercel (static). Add OG/meta tags, a theme colour that matches the blush background, `viewport-fit=cover`, and a favicon built from the A&B seal.

## 2. Asset preparation pipeline (`scripts/prepare_assets.py`, run once, commit the outputs)

1. **Normalise** every image to exactly **1080×1920**. Use a cover-crop centred on the content, and never crop baked-in text. Export as WebP (quality ~82) plus a JPG fallback. Target ≤ 350 KB each.
2. **Cut animation layers out of the flat images.** For each layer listed in §6:
   - Segment it with `rembg`/`u2net` or SAM. Hand-tune the polygon masks if needed, and feather the mask edges by 1–2 px.
   - Export the layer as a transparent WebP **cropped to its bounding box**, and record its box (`left/top/width/height` as % of the 1080×1920 page) plus its **pivot point** (also in %) into `src/layers.json`.
   - **Inpaint the hole** that the layer leaves in the base plate (OpenCV `INPAINT_TELEA`, or LaMa if it's available) so that nothing doubles or shows a ghost when the layer sways. Only inpaint a slightly dilated margin. Motion stays small (≤ 3°), so the patch only needs to hold up near the edges.
   - **Never cut or move any region that overlaps baked-in text.** On page 2 that means the bride-and-groom figure, the frame, the Arabic calligraphy and all the text stay static.
3. Make a **soft/blurred version** of the seal image (`01-seal-soft.webp`, Gaussian blur ~6 px, slightly brighter) for the opening transition.
4. Make **petal sprites**: extract 10–14 individual petals from `03-petals.png` (or build them from it), each a transparent WebP of ~96–160 px. Vary the tint across blush, rose and peach. These sprites are used both for the drag-reveal and for the ambient falling petals.
5. Detect the **wax seal circle** in `01-seal.png` with a Hough circle and save its centre and diameter as % of the page. The rough values are centre x≈48%, y≈50.5%, diameter ≈16–17% of the width. Also detect the **inner opening of the gold oval** in `03-petals.png`/`04-date.png` (an ellipse fit) and save it.
6. Diff `03` against `04` *outside* the oval. If they differ, note it; §7 handles that case.

## 3. Layout and the "stage"

- Everything lives on a 9:16 **stage**: `width: min(100vw, var(--view-h) * 9/16); aspect-ratio: 9/16; container-type: size;`. Set `--view-h` from `window.innerHeight` (and update it on resize/visualViewport) so mobile URL bars don't cause jumps. Size everything inside with `cqw/cqh` units so **every layer, button and text stays locked to its pixel on the base image at any screen size**.
- On desktop or wide screens: centre the stage. Fill the sides with a heavily blurred (40 px), slightly lightened cover copy of the page currently in view, and crossfade it as pages change.
- Safe areas: respect `env(safe-area-inset-*)` for the floating controls.

## 4. Loader

Full-screen, blush radial gradient. Show the "A & B" monogram in Cinzel (~74 px, letter-spacing 4 px) as SVG text, **drawn with its stroke** (stroke champagne gold, 0.9 px, `stroke-dasharray` draw over 2.4 s `cubic-bezier(.55,.1,.3,1)`), then **filled in** over 1.2 s. Under it, a thin gold line scales from 0 to 1 with the real preload progress. Preload **and `decode()`** every image and sprite before you allow interaction. Then fade the loader out (0.8 s).

## 5. Opening: seal → page 2 (replicate this exactly; it's the zainab-mohammed.vercel.app opening)

**Idle state (seal scene, fixed overlay above the page):**
- Full-bleed `01-seal`. Run a slow Ken Burns on the art wrapper: `scale 1 → 1.03`, `transform-origin` = the seal centre, 14 s, `sine.inOut`, yoyo, infinite.
- **Pulsing gold ring** centred on the seal: diameter = seal × 1.12, border 0.35cqw `rgba(214,186,128,.55)`, outer glow `0 0 3cqw 1cqw rgba(226,196,132,.45)` plus an inner glow. Keyframes 2.6 s ease-in-out infinite: `scale .96 / opacity .55 → scale 1.08 / opacity 1`.
- Hint text **"Tap the seal to open"**: Cormorant Garamond italic 500, ~5.6cqw, at 88% height, with a soft ivory text-shadow halo and a "breathe" animation (3.2 s, opacity .55↔1, scale .985↔1.015).
- An invisible circular hit button 1.6× the seal diameter, with an accessible label.
- Page 2 already sits underneath, fully rendered, with a hidden reveal mask.

**On tap (one GSAP timeline, t = seconds):**
- `navigator.vibrate(30)` (in a try/catch). **Start the music** here: volume 0 → `musicVolume` over 3 s. This user gesture is what makes autoplay allowed.
- t=0: the ring and hint fade out (0.5 s).
- A **clipped copy of just the seal** (`clip-path: circle(...)` on a duplicate of the plate) presses in: scale −0.05 over 0.18 s `power2.in`. Then at t=0.18 it **lifts**: scale +0.2 and y −6% of the stage width over 1.3 s `power2.out`. It fades out from t=0.95 (0.8 s).
- **Flower-shaped mask reveal of page 2**, centred on the seal. Build the mask image once on a 768 px canvas: an **8-petal rosette**. That's 8 ellipses arranged in a ring (angle = i/8·2π + 0.2, radius ≈ 0.2·size·(1+0.06·sin(i·2.3)), ellipse radii 0.62r × 0.4r, rotated to the angle) plus a central circle of 0.17·size. Draw it twice with a shadow-only trick so the edges are **soft and feathered** (blur 6% then 3.5%). Apply it as `mask-image` on page 2, with `mask-size`/`mask-position` driven by a tweened size `s`:
  - t=0.12: `s` 0 → 0.42 × stage width (0.45 s, `power2.out`)
  - t=0.57: `s` → 2 × 1.9 × the distance to the farthest viewport corner (2.1 s, `power2.in`)
- t=0.35: the seal scene zooms `scale → 1.22` (2.4 s, `power1.in`).
- t=0.5: crossfade the seal plate to `01-seal-soft` (2 s).
- t=1.0: fade the blurred side backgrounds (1.4 s).
- Page 2 settles from `scale 1.08 → 1` while it's revealed.
- When it's done: clear the mask styles, remove the overlay, enable scrolling (Lenis), and land exactly on page 2.
- After the opening, show a small round **mute/unmute** button (gold outline, music-note icon) fixed at the top-right of the stage.
- `prefers-reduced-motion`: replace all of this with a 1 s crossfade.

## 6. One seamless scroll + living scenery

**Scroll structure (free, continuous, not snapped):** page 2 → page 3/4 (interactive, one slot) → page 5 → page 6. Stack them in one column of 9:16 pages and smooth the scroll with Lenis (`lerp ≈ 0.08`).
- **No overlaps:** text and key art from one page must never sit over another page. Pages meet edge to edge. To hide the seam, blend only a thin band (≤ 4% of page height) with a `linear-gradient` mask at each join, and **only if** that band is plain background on both pages. Check the top and bottom 5% of every page. If text or a key object is in the band, use a colour-matched gradient seam instead of an overlap.
- **Keep everything in sync:** every layer, button, canvas and overlay is positioned in the page's own `cqw/cqh` space, so it can never drift from the base image while scrolling or resizing. Ambient animations for a page start when it's ≥ 20% in view and pause when it leaves (ScrollTrigger `onToggle`), so off-screen pages cost nothing. Add a subtle scroll parallax per layer depth (chandeliers 2–3% slower, foreground flowers 2% faster), capped so nothing ever leaves its inpainted region.
- A small "Scroll" hint (thin gold chevron, gentle bob) appears on page 2 and hides after the first scroll.

**Ambient motion (GSAP, transforms and opacity only, sine easing, random phase per element so nothing moves in lockstep):**

| Page | Layer | Motion |
|---|---|---|
| 2, 3/4, 5 | **Chandelier** | Pendulum from the top of the chain: ±1.2°, 5–6 s. Crystals get extra micro-sway (separate layer if possible). **Candle flames flicker** (an additive radial glow with noise-driven opacity .7–1 and scale .95–1.05, 80–160 ms random steps, smoothed). Occasional **sparkle glints** (4-point star sprites) on the crystals. |
| 2, 3/4, 5 | **Hanging wisteria / flower strands** (top corners) | Each strand group sways from its top: ±2°, 4–7 s, plus a light `skewX` wave so the tips move more than the roots. |
| 2 | **Monogram oval + pink bow** | Oval swings ±0.8° from its top. Ribbon tails flutter (skewY ±2°, 3 s). |
| 2 | Bottom-left blossom branch, bottom-right big flowers | Branch sways ±1.5°. Flowers "breathe" scale 1 → 1.015. |
| 3/4 | Side vases' blossom sprays, floor lanterns | Sprays sway ±1.5°. Lantern candles flicker as above. The marble floor gets a slow shimmer (a moving soft highlight, 8 s). |
| 5 | Curtains, side branches, lanterns, sofa florals | Curtains billow gently (skewX ±0.6°, scaleX 1↔1.01, 7 s). Branches sway. Lanterns flicker. |
| 6 | Top-left blossom branch, bottom-right flowers | Sway ±1.5°. Add a **drifting leaf-shadow** overlay in the top-right (soft dappled shadow, multiply, 10 s slow drift). |

**Falling petals (global):** one fixed `<canvas>` above the stage with `pointer-events: none` and DPR capped at 2. Keep it sparse and elegant: 10–16 petals on screen on mobile, using the petal sprites. Each petal gets a slow fall (30–60 px/s), horizontal sine drift and wind gusts, rotation, and a **3D tumble** (scaleY = |cos(θ)| with a slight tint darkening on the back side). Petals fade in at the top and fade out near the bottom. The density rises briefly during transitions. Pause it when the tab is hidden.

## 7. Page 3/4: "Move the petals to reveal the date" (the hero interaction)

- **Base layer = `04-date`** (the date is underneath). **Cover = `03-petals`, clipped to the oval opening** and drawn into a canvas exactly over the oval. If §2.6 found differences outside the oval, draw the full `03` outside and crossfade it to `04` when the reveal completes.
- A **button** sits just below the bow (~82% height): an ivory pill with a gold hairline border and soft shadow, Cormorant Garamond italic, reading "✿ Move the petals to reveal the date". It has a slow shimmer sweep. When tapped: the button fades, and a **ghost hand/finger hint** traces one swipe arc across the oval twice (1.6 s), then disappears. The oval becomes interactive.
- **Drag physics (must feel real):**
  - Pointer Events. Inside the oval, `touch-action: none`, so dragging there moves petals while scrolling still works everywhere else. Before the button is tapped, the oval does not capture touches.
  - Erase the cover canvas with a **soft radial brush** (`destination-out`, radius ≈ 9cqw, feathered). Interpolate along the pointer path so fast swipes don't leave gaps.
  - From the erased area, spawn **2–5 real petal sprites per movement segment**, sampled near the brush. Each one inherits the pointer velocity (×0.6–1.1 with random spread), gets random spin and a 3D tumble, gravity ≈ 900 px/s², air drag, and a sideways flutter oscillation. They tumble off the bottom of the stage and fade out. Cap the live particles (~220) and recycle them.
  - Petals just *outside* the brush get nudged (a short-lived displacement of nearby cover pixels is optional; spawning petals at the edge is enough).
  - Light `navigator.vibrate(8)` ticks at most every 120 ms while erasing, on supported devices.
- **Progress:** every 200 ms, sample the cover alpha on a 32×32 grid inside the oval. When ≥ 55% is clear, play the **auto-finish**: a gust from bottom-left sweeps the remaining petals away over 1.2 s, spawning a burst of sprites. Then a **gold sheen sweep** passes across "31st December 2026", a small sparkle burst plays around the frame, and `vibrate([20,40,20])` fires. Remember the revealed state; scrolling away and back doesn't reset it.
- Mouse works the same on desktop. With reduced motion, tapping the button crossfades the cover away.

## 8. Page 5: Reception + "Tap for location"

- Below "Byculla, Mumbai" (≈76% height, clear of all text) put a pill button in the same style as §7: a gold **map-pin icon** that does a small drop-bounce every 4 s, and the label "Tap for location". It opens `CONFIG.mapUrl` in a new tab (`rel="noopener"`), with a pressed state and a ripple.
- If `eventISO` has a confirmed time, optionally show it as a small Cinzel line under the venue. Keep it hidden until the TODO is resolved.

## 9. Page 6: Regards + Countdown

- In the empty space between "Attarwala's" and the @BESPOKEDESIGNS._ watermark (≈64–80% height), show the **countdown** to `CONFIG.eventISO`: four units, **Days · Hours · Minutes · Seconds**. Numbers in Cinzel (maroon), labels in tiny letter-spaced Cormorant caps, with thin gold dividers. Digits change with a soft **roll/flip** (old digit slides up and fades, new one slides in). Optional small heading in Pinyon Script: "Counting down to the big day".
- When the time passes, show "Alhamdulillah — today is the day ♡".
- Below that, add a subtle "↺ Watch again" text button that scrolls smoothly back to the top and replays the seal opening.
- **Don't cover or move the @BESPOKEDESIGNS._ watermark** on page 2 or page 6.

## 10. Quality bar and performance

- 60 fps on a mid-range Android phone. Animate `transform`/`opacity` only. Use `will-change` only on elements that are animating. No layout thrash. Pause everything off-screen and when `document.hidden`.
- Images are lazy-decoded ahead of the scroll position, and the first two pages load eagerly.
- Accessibility: alt text on every page image that repeats its baked-in text (for screen readers), focusable buttons, `prefers-reduced-motion` support everywhere.
- iOS Safari: handle the audio unlock on tap, `svh`/`--view-h`, no rubber-band jank under Lenis, and pointer capture during the drag.

## 11. Verify before you say it's done

Use Playwright to take screenshots at **360×640, 390×844, 412×915 and 1440×900**:
1. the loader, the seal idle, and mid-reveal (t≈1.2 s, the flower mask clearly visible),
2. each page in view, checking that layers line up with the base image (no ghosting or doubled chandeliers) and that no text overlaps across a seam,
3. page 3 with a scripted drag (simulate 3 swipes) and the after-auto-finish state,
4. the countdown ticking, and the location button's link.

Fix anything misaligned. Then give me a short summary, the list of TODOs (time, map link, music), and the steps to deploy to Vercel.
