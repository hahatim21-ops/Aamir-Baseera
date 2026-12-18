"""
Asset pipeline for the Aamir & Baseera invitation.

Run once:  python scripts/prepare_assets.py
Outputs (commit them):
  public/img/pages/*.webp|jpg     normalised 1080x1920 base plates (layer holes inpainted)
  public/img/layers/*.webp        transparent animation layers, cropped to their box
  public/img/sprites/petal-*.webp petal sprites for the drag reveal and the ambient petals
  public/img/fx/*.webp            blurred side backgrounds, leaf shadow, date-text mask
  public/favicon.png, apple-touch-icon.png, og.jpg
  public/audio/music.mp3          silent placeholder, only written if missing
  src/layers.json                 every box / pivot / motion / detected geometry
  src/palette.css                 colours sampled from the art

Layers are cut with hand-tuned shapes refined by colour keying (no ML model needed):
"wall" keys anything that differs from a smooth estimate of the plain wall behind it,
"pink" keys saturated pink blossom against cream arches / curtains.
Each layer keeps a thin ring of its surroundings (as wide as its largest motion) and
the base plate is inpainted (OpenCV TELEA) under exactly that ring, so at rest the page
is pixel-identical to the original and nothing doubles while it sways.
Regions that overlap baked-in text, the frames, the bride and groom, etc. are protected:
they are never cut, never moved and never inpainted.
"""
from __future__ import annotations

import json
import math
import random
import struct
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageEnhance, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "source"
PUB = ROOT / "public"
IMG = PUB / "img"
W, H = 1080, 1920
DEBUG = ROOT / "scripts" / "_debug"

random.seed(7)
np.random.seed(7)

# --------------------------------------------------------------------------- io


def load_norm(name: str) -> np.ndarray:
    """Cover-crop to exactly 1080x1920, centred (the crops are a few px of plain edge)."""
    im = Image.open(SRC / name).convert("RGB")
    w, h = im.size
    s = max(W / w, H / h)
    nw, nh = round(w * s), round(h * s)
    im = im.resize((nw, nh), Image.LANCZOS)
    l, t = (nw - W) // 2, (nh - H) // 2
    return np.array(im.crop((l, t, l + W, t + H)))


def save_webp(arr: np.ndarray, path: Path, q=82, max_kb=None, lossless_alpha=False):
    path.parent.mkdir(parents=True, exist_ok=True)
    mode = "RGBA" if arr.shape[2] == 4 else "RGB"
    im = Image.fromarray(arr, mode)
    while True:
        im.save(path, "WEBP", quality=q, method=6, alpha_quality=90 if lossless_alpha is False else 100)
        kb = path.stat().st_size / 1024
        if max_kb is None or kb <= max_kb or q <= 60:
            return kb
        q -= 4


def save_jpg(arr: np.ndarray, path: Path, q=84, max_kb=350):
    im = Image.fromarray(arr[:, :, :3], "RGB")
    while True:
        im.save(path, "JPEG", quality=q, optimize=True, progressive=True)
        if path.stat().st_size / 1024 <= max_kb or q <= 60:
            return
        q -= 4


# ----------------------------------------------------------------------- shapes


def shape_mask(shapes, h=H, w=W) -> np.ndarray:
    m = np.zeros((h, w), np.uint8)
    for s in shapes:
        if "poly" in s:
            cv2.fillPoly(m, [np.array(s["poly"], np.int32)], 255)
        elif "rect" in s:
            x0, y0, x1, y1 = s["rect"]
            cv2.rectangle(m, (int(x0), int(y0)), (int(x1), int(y1)), 255, -1)
        elif "ellipse" in s:
            cx, cy, rx, ry = s["ellipse"]
            cv2.ellipse(m, (int(cx), int(cy)), (int(rx), int(ry)), 0, 0, 360, 255, -1)
    return m


def disk(r):
    r = max(1, int(round(r)))
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))


def dilate(m, r):
    return cv2.dilate(m, disk(r)) if r > 0 else m.copy()


def bbox(m, pad=0):
    ys, xs = np.where(m > 0)
    if len(xs) == 0:
        return None
    return (max(0, xs.min() - pad), max(0, ys.min() - pad), min(m.shape[1], xs.max() + 1 + pad), min(m.shape[0], ys.max() + 1 + pad))


# ----------------------------------------------------------------------- keying


def key_wall(img: np.ndarray, region: np.ndarray, thr=11.0) -> np.ndarray:
    """Pixels that differ from a smooth estimate of the plain wall behind them."""
    b = bbox(region, pad=90)
    x0, y0, x1, y1 = b
    crop = img[y0:y1, x0:x1]
    lab = cv2.cvtColor(crop, cv2.COLOR_RGB2LAB).astype(np.float32)
    small = cv2.resize(crop, None, fx=0.25, fy=0.25, interpolation=cv2.INTER_AREA)
    bg = cv2.medianBlur(small, 21)
    for _ in range(2):
        bgl = cv2.cvtColor(cv2.resize(bg, (crop.shape[1], crop.shape[0]), interpolation=cv2.INTER_CUBIC), cv2.COLOR_RGB2LAB).astype(np.float32)
        d = np.linalg.norm(lab - bgl, axis=2)
        obj = (d > thr).astype(np.uint8) * 255
        objs = cv2.resize(dilate(obj, 6), (small.shape[1], small.shape[0]), interpolation=cv2.INTER_NEAREST)
        bg = cv2.inpaint(small, objs, 5, cv2.INPAINT_TELEA)
        bg = cv2.GaussianBlur(bg, (0, 0), 3)
    bgl = cv2.cvtColor(cv2.resize(bg, (crop.shape[1], crop.shape[0]), interpolation=cv2.INTER_CUBIC), cv2.COLOR_RGB2LAB).astype(np.float32)
    d = np.linalg.norm(lab - bgl, axis=2)
    obj = (d > thr).astype(np.uint8) * 255
    out = np.zeros(region.shape, np.uint8)
    out[y0:y1, x0:x1] = obj
    return out


def key_pink(img: np.ndarray) -> np.ndarray:
    """Saturated pink blossom (and its white florets right next to it) vs cream / peach."""
    hsv = cv2.cvtColor(img, cv2.COLOR_RGB2HSV)
    h, s, v = hsv[..., 0].astype(int), hsv[..., 1].astype(int), hsv[..., 2].astype(int)
    pink = (((h >= 140) | (h <= 6)) & (s >= 38) & (v >= 105))
    stem = ((h >= 12) & (h <= 40) & (s >= 110) & (v >= 60) & (v <= 190))  # olive / bronze stems + leaves
    m = (pink | stem).astype(np.uint8) * 255
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, disk(4))
    return m


def clean(m, close=4, min_area=60):
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, disk(close))
    n, lab, stats, _ = cv2.connectedComponentsWithStats((m > 0).astype(np.uint8), 8)
    out = np.zeros_like(m)
    for i in range(1, n):
        if stats[i, cv2.CC_STAT_AREA] >= min_area:
            out[lab == i] = 255
    return out


# ------------------------------------------------------------------- layer cut


def max_displacement(mask, pivot, motion, parallax_px):
    ys, xs = np.where(mask > 0)
    if len(xs) == 0:
        return 0
    px, py = pivot
    r = np.sqrt((xs - px) ** 2 + (ys - py) ** 2).max()
    d = 0.0
    for m in motion:
        t = m["type"]
        if t in ("sway", "pendulum", "swing"):
            d += r * math.radians(m["amp"])
        if t == "skewX":
            d += abs(ys - py).max() * math.tan(math.radians(m["amp"]))
        if t == "skewY":
            d += abs(xs - px).max() * math.tan(math.radians(m["amp"]))
        if t == "breathe":
            d += r * (m["amp"] - 1)
        if t == "billow":
            d += abs(ys - py).max() * abs(math.tan(math.radians(m["skew"]))) + abs(xs - px).max() * (m["scaleX"] - 1)
    return d + parallax_px


PAD = 48  # reflection padding for layers that touch the page edge


def cut_layer(spec, bases: dict, protect: np.ndarray, out_dir: Path, debug_list):
    """Cut one layer from every base in `bases` (same mask), inpaint those bases in place."""
    region = shape_mask(spec["shapes"])
    if spec.get("exclude"):
        region[shape_mask(spec["exclude"]) > 0] = 0
    region[protect > 0] = 0

    key = spec.get("key", "wall")
    obj = np.zeros((H, W), np.uint8)
    for name, img in bases.items():
        if key == "wall":
            k = key_wall(img, region, spec.get("thr", 11.0))
        elif key == "pink":
            k = key_pink(img)
        elif key == "pink+wall":
            k = cv2.bitwise_or(key_pink(img), key_wall(img, region, spec.get("thr", 11.0)))
        else:
            k = np.full((H, W), 255, np.uint8)
        obj = cv2.bitwise_or(obj, k)
    obj[region == 0] = 0
    obj = clean(obj, spec.get("close", 4), spec.get("min_area", 60))
    obj[region == 0] = 0

    pivot = spec["pivot"]
    disp = max_displacement(obj, pivot, spec["motion"], spec.get("parallax_px", 0))
    margin = int(min(16, math.ceil(disp) + 3))
    ring = dilate(obj, margin)
    ring[protect > 0] = 0
    hole = dilate(obj, margin + 2)
    hole[protect > 0] = 0
    if spec.get("ring_clip"):  # keep the moving ring inside the allowed area (e.g. off the arches)
        allowed = shape_mask(spec["ring_clip"])
        ring[allowed == 0] = 0
        hole[allowed == 0] = 0
        ring = cv2.bitwise_or(ring, obj)
        hole = cv2.bitwise_or(hole, dilate(obj, 2))
        hole[protect > 0] = 0

    alpha = cv2.GaussianBlur(ring.astype(np.float32) / 255.0, (0, 0), 1.3)
    alpha *= (1 - cv2.GaussianBlur((protect > 0).astype(np.float32), (0, 0), 1.0))

    # reflect-pad so a rotating layer never uncovers a gap at the page edge
    a_p = cv2.copyMakeBorder(alpha, PAD, PAD, PAD, PAD, cv2.BORDER_REFLECT)
    edge = np.zeros_like(a_p)
    edge[PAD:-PAD, PAD:-PAD] = 1
    # only keep the reflected part where the mask actually touches that edge
    a_p = np.where(edge > 0, a_p, a_p * 1.0)
    bb = bbox((a_p > 0.01).astype(np.uint8))
    x0, y0, x1, y1 = bb
    # trim reflection on sides the layer does not touch
    touch = {
        "l": alpha[:, :3].max() > 0.5,
        "r": alpha[:, -3:].max() > 0.5,
        "t": alpha[:3, :].max() > 0.5,
        "b": alpha[-3:, :].max() > 0.5,
    }
    if not touch["l"]:
        x0 = max(x0, PAD)
    if not touch["t"]:
        y0 = max(y0, PAD)
    if not touch["r"]:
        x1 = min(x1, PAD + W)
    if not touch["b"]:
        y1 = min(y1, PAD + H)

    files = {}
    for name, img in bases.items():
        rgb_p = cv2.copyMakeBorder(img, PAD, PAD, PAD, PAD, cv2.BORDER_REFLECT)
        rgba = np.dstack([rgb_p, (np.clip(a_p, 0, 1) * 255).astype(np.uint8)])[y0:y1, x0:x1]
        # zero-alpha pixels: smear colour so WebP edges stay clean
        fname = f"{spec['id']}{'' if name == 'main' else '--' + name}.webp"
        save_webp(rgba, out_dir / fname, q=84)
        files[name] = fname
        # inpaint the base plate under the hole
        bgr = cv2.cvtColor(img, cv2.COLOR_RGB2BGR)
        fixed = cv2.inpaint(bgr, hole, 7, cv2.INPAINT_TELEA)
        img[:] = cv2.cvtColor(fixed, cv2.COLOR_BGR2RGB)

    box = {
        "l": (x0 - PAD) / W * 100,
        "t": (y0 - PAD) / H * 100,
        "w": (x1 - x0) / W * 100,
        "h": (y1 - y0) / H * 100,
    }
    debug_list.append((spec["id"], obj, ring, hole))
    print(f"  layer {spec['id']:<24} box {x1-x0:4d}x{y1-y0:<4d} disp {disp:5.1f}px margin {margin}px")
    entry = {
        "id": spec["id"],
        "src": files["main"],
        "box": box,
        "pivot": {"x": pivot[0] / W * 100, "y": pivot[1] / H * 100},
        "motion": spec["motion"],
        "depth": spec.get("depth", 0),
    }
    if "cover" in files:
        entry["srcCover"] = files["cover"]
    for k in ("parent", "z"):
        if k in spec:
            entry[k] = spec[k]
    if spec.get("flames"):
        entry["flames"] = [{"x": x / W * 100, "y": y / H * 100, "s": s} for x, y, s in spec["flames"]]
    if spec.get("glints"):
        x0g, y0g, x1g, y1g = spec["glints"]
        entry["glints"] = {"l": x0g / W * 100, "t": y0g / H * 100, "w": (x1g - x0g) / W * 100, "h": (y1g - y0g) / H * 100}
    return entry


# ------------------------------------------------------------------- page specs
def chandelier(page, poly, pivot, flames, crystals_y, x_range, parallax=11):
    """Chandelier = crystals child (micro sway) + body (pendulum from the chain)."""
    x0, x1 = x_range
    cid = f"{page}-crystals"
    return [
        {
            "id": cid,
            "parent": f"{page}-chandelier",
            "shapes": [{"poly": poly}],
            "exclude": [{"rect": [0, 0, W, crystals_y]}],
            "key": "wall",
            "thr": 9.0,
            "pivot": ((x0 + x1) / 2, crystals_y),
            "motion": [{"type": "sway", "amp": 0.9, "dur": [2.4, 3.2]}],
            "parallax_px": parallax,
        },
        {
            "id": f"{page}-chandelier",
            "shapes": [{"poly": poly}],
            "key": "wall",
            "thr": 9.0,
            "pivot": pivot,
            "motion": [{"type": "pendulum", "amp": 1.2, "dur": [5, 6]}],
            "depth": 1,
            "parallax_px": parallax,
            "flames": flames,
            "glints": [x0, crystals_y - 10, x1, poly_max_y(poly)],
        },
    ]


def poly_max_y(poly):
    return max(p[1] for p in poly)


def strands(id_, shapes, pivot, amp=2.0, dur=(4, 7), key="wall", exclude=None, ring_clip=None, thr=11.0):
    s = {
        "id": id_,
        "shapes": shapes,
        "key": key,
        "thr": thr,
        "pivot": pivot,
        "motion": [{"type": "sway", "amp": amp, "dur": list(dur)}, {"type": "skewX", "amp": 1.2, "dur": [3.2, 4.6]}],
    }
    if exclude:
        s["exclude"] = exclude
    if ring_clip:
        s["ring_clip"] = ring_clip
    return s


PAGES = {
    "p2": {
        "file": "02-invite.jpg",
        "protect": [
            # the big frame (outer edge) and everything inside it
            {"poly": [[252, 250], [1000, 250], [1000, 1712], [205, 1712], [205, 522], [252, 522]]},
            {"rect": [370, 1712, 815, 1782]},  # frame plinth bar
            # bride & groom
            {"poly": [[96, 1205], [170, 1210], [215, 1250], [252, 1300], [252, 1560], [330, 1650], [445, 1770], [445, 1920], [0, 1920], [0, 1330], [45, 1270]]},
            # watermark
            {"rect": [450, 1595, 775, 1670]},
        ],
        "layers": [
            *chandelier(
                "p2",
                [[588, 0], [620, 0], [634, 36], [700, 70], [724, 100], [724, 190], [700, 214], [620, 244], [586, 244], [500, 214], [484, 190], [484, 100], [508, 70], [572, 36]],
                (603, 0),
                [(511, 72, 1.0), (557, 62, 1.0), (652, 63, 1.0), (696, 72, 1.0)],
                176,
                (486, 722),
            ),
            # ribbon tails flutter inside the monogram oval's swing
            {
                "id": "p2-ribbon",
                "parent": "p2-monogram",
                "shapes": [{"poly": [[46, 492], [204, 492], [204, 728], [46, 728]]}],
                "key": "wall",
                "pivot": (138, 492),
                "motion": [{"type": "skewY", "amp": 2.0, "dur": [2.8, 3.4]}],
            },
            {
                "id": "p2-monogram",
                "shapes": [
                    {"ellipse": [137, 284, 119, 168]},
                    {"rect": [112, 112, 166, 130]},
                    {"poly": [[36, 420], [250, 420], [250, 512], [36, 512]]},
                    {"poly": [[46, 492], [204, 492], [204, 728], [46, 728]]},
                ],
                "key": "none",
                "pivot": (139, 118),
                "motion": [{"type": "swing", "amp": 0.8, "dur": [4.2, 5.2]}],
                "z": 3,
            },
            strands("p2-wisteria-l1", [{"poly": [[150, 0], [440, 0], [440, 310], [150, 310]]}], (300, 0)),
            strands(
                "p2-wisteria-l2",
                [{"poly": [[0, 0], [150, 0], [150, 300], [0, 300]]}],
                (70, 0),
                amp=1.5,
                exclude=[{"ellipse": [137, 284, 124, 174]}, {"rect": [104, 104, 176, 134]}],
            ),
            strands("p2-wisteria-r1", [{"poly": [[750, 0], [945, 0], [945, 282], [750, 282]]}], (850, 0)),
            strands(
                "p2-wisteria-r2",
                [{"poly": [[945, 0], [1080, 0], [1080, 640], [1001, 640], [1001, 282], [945, 282]]}],
                (1012, 0),
                amp=1.4,
            ),
            {
                "id": "p2-branch-bl",
                "shapes": [{"poly": [[0, 1125], [130, 1125], [130, 1215], [60, 1300], [0, 1310]]}],
                "key": "wall",
                "pivot": (8, 1300),
                "motion": [{"type": "sway", "amp": 1.5, "dur": [4.5, 6]}],
            },
            {
                "id": "p2-flowers-br",
                "shapes": [{"poly": [[740, 1712], [1000, 1712], [1000, 1520], [1080, 1520], [1080, 1920], [740, 1920]]}],
                "key": "wall",
                "pivot": (990, 1920),
                "motion": [{"type": "breathe", "amp": 1.015, "dur": [5, 6.5]}, {"type": "sway", "amp": 0.6, "dur": [6, 7.5]}],
                "depth": -1,
            },
        ],
        "lanterns": [],
        "text_zone": [250, 380, 960, 1680],
    },
    "p3": {
        "file": "04-date.png",
        "cover": "03-petals.png",
        "protect": [
            {"ellipse": [524, 800, 338, 440]},  # oval frame
            {"rect": [92, 430, 420, 830]},  # left floral spray on the frame
            {"rect": [630, 770, 975, 1270]},  # right floral spray on the frame
            {"rect": [370, 1100, 680, 1520]},  # bow
            {"rect": [80, 1500, 205, 1790]},  # left lantern
            {"rect": [840, 1510, 1045, 1790]},  # right lanterns
        ],
        "layers": [
            *chandelier(
                "p3",
                [[528, 0], [556, 0], [566, 50], [600, 70], [660, 150], [684, 190], [684, 290], [640, 312], [566, 344], [514, 344], [440, 312], [398, 290], [398, 190], [420, 150], [480, 70], [516, 50]],
                (541, 0),
                [(431, 110, 1.0), (452, 131, 0.8), (497, 94, 1.1), (605, 94, 1.1), (651, 110, 1.0)],
                238,
                (400, 682),
            ),
            strands("p3-wisteria-l1", [{"poly": [[0, 0], [205, 0], [205, 580], [0, 580]]}], (100, 0), amp=1.2, key="pink"),
            strands("p3-wisteria-l2", [{"poly": [[205, 0], [440, 0], [440, 400], [205, 400]]}], (320, 0), amp=2.0, key="pink+wall"),
            strands("p3-wisteria-r1", [{"poly": [[690, 0], [885, 0], [885, 360], [690, 360]]}], (790, 0), amp=2.0, key="pink+wall"),
            strands("p3-wisteria-r2", [{"poly": [[885, 0], [1080, 0], [1080, 720], [885, 720]]}], (990, 0), amp=1.2, key="pink"),
            {
                "id": "p3-spray-l",
                "shapes": [{"poly": [[0, 1110], [300, 1110], [300, 1470], [0, 1470]]}],
                "key": "pink+wall",
                "pivot": (52, 1462),
                "motion": [{"type": "sway", "amp": 1.5, "dur": [4.5, 6]}],
                "depth": -1,
            },
            {
                "id": "p3-spray-r",
                "shapes": [{"poly": [[800, 1160], [1080, 1160], [1080, 1505], [800, 1505]]}],
                "key": "pink+wall",
                "pivot": (1030, 1500),
                "motion": [{"type": "sway", "amp": 1.5, "dur": [4.5, 6]}],
                "depth": -1,
            },
        ],
        "lanterns": [(145, 1688, 1.3), (910, 1700, 1.3), (1000, 1662, 0.9)],
        "floor": [0, 1745, 1080, 1920],
        "text_zone": [300, 600, 780, 1100],
    },
    "p5": {
        "file": "05-reception.png",
        "protect": [
            {"rect": [415, 405, 705, 512]},  # Insha Allah
            {"rect": [395, 535, 705, 575]},
            {"rect": [128, 578, 835, 808]},  # Reception
            {"rect": [340, 878, 620, 925]},
            {"rect": [185, 952, 795, 1038]},  # date
            {"rect": [340, 1075, 620, 1120]},
            {"rect": [168, 1125, 800, 1345]},  # venue
            {"rect": [0, 1370, 400, 1920]},  # sofa + left lantern
            {"rect": [840, 1225, 1080, 1920]},  # right lanterns
            {"rect": [0, 460, 90, 1000]},  # left pillar capital
            {"rect": [985, 470, 1080, 1000]},  # right pillar capital
        ],
        "layers": [
            *chandelier(
                "p5",
                [[548, 0], [578, 0], [586, 40], [600, 56], [700, 110], [732, 170], [732, 270], [680, 300], [600, 362], [520, 362], [440, 300], [396, 270], [396, 170], [430, 110], [530, 56], [542, 40]],
                (563, 0),
                [(429, 134, 1.0), (454, 150, 0.9), (495, 106, 1.1), (524, 137, 0.9), (615, 106, 1.1), (668, 143, 1.0), (693, 140, 1.0)],
                250,
                (398, 730),
            ),
            strands("p5-strands-l", [{"poly": [[250, 30], [345, 30], [345, 470], [150, 470], [212, 300], [238, 150]]}], (290, 30), amp=1.6),
            strands("p5-strands-r", [{"poly": [[700, 30], [790, 30], [848, 150], [878, 300], [915, 470], [700, 470]]}], (770, 30), amp=1.6),
            {
                "id": "p5-curtain-l",
                "shapes": [{"poly": [[0, 0], [380, 0], [330, 70], [240, 150], [215, 300], [175, 455], [60, 480], [0, 470]]}],
                "key": "none",
                "pivot": (0, 0),
                "motion": [{"type": "billow", "skew": 0.6, "scaleX": 1.01, "dur": [6.5, 7.5]}],
                "z": -1,
            },
            {
                "id": "p5-curtain-r",
                "shapes": [{"poly": [[1080, 0], [700, 0], [760, 70], [850, 150], [880, 300], [915, 455], [1020, 480], [1080, 470]]}],
                "key": "none",
                "pivot": (1080, 0),
                "motion": [{"type": "billow", "skew": -0.6, "scaleX": 1.01, "dur": [6.5, 7.5]}],
                "z": -1,
            },
            {
                "id": "p5-branch-l",
                "shapes": [{"poly": [[40, 478], [280, 478], [280, 576], [128, 576], [128, 780], [40, 780]]}],
                "key": "wall",
                "pivot": (60, 600),
                "motion": [{"type": "sway", "amp": 1.5, "dur": [4.5, 6]}],
            },
            {
                "id": "p5-branch-r",
                "shapes": [{"poly": [[800, 780], [985, 780], [985, 1040], [800, 1040]]}],
                "key": "wall",
                "pivot": (960, 1020),
                "motion": [{"type": "sway", "amp": 1.5, "dur": [4.5, 6]}],
            },
            {
                "id": "p5-branch-r2",
                "shapes": [{"poly": [[805, 1040], [1080, 1040], [1080, 1222], [805, 1222]]}],
                "key": "wall",
                "pivot": (1070, 1215),
                "motion": [{"type": "sway", "amp": 1.3, "dur": [5, 6.5]}],
            },
            {
                "id": "p5-sofa-florals",
                "shapes": [{"poly": [[400, 1345], [600, 1345], [600, 1600], [400, 1600]]}],
                "key": "wall",
                "pivot": (470, 1600),
                "motion": [{"type": "sway", "amp": 1.0, "dur": [5, 6.5]}, {"type": "breathe", "amp": 1.012, "dur": [4.5, 6]}],
                "depth": -1,
            },
        ],
        "text_zone": [100, 380, 1000, 1370],
        "lanterns": [(36, 1785, 1.2), (110, 1845, 0.7), (160, 1838, 0.7), (1000, 1615, 1.4), (904, 1752, 1.0), (1043, 1640, 0.8)],
    },
    "p6": {
        "file": "06-regards.png",
        "protect": [
            {"rect": [120, 640, 860, 1150]},  # Regards Attarwala's
            {"rect": [380, 1690, 700, 1760]},  # watermark
            {"rect": [0, 1380, 300, 1920]},  # bench + drape
        ],
        "layers": [
            {
                "id": "p6-branch-tl",
                "shapes": [{"poly": [[170, 0], [820, 0], [820, 110], [620, 330], [400, 440], [250, 440], [190, 250], [170, 150]]}],
                "key": "wall",
                "pivot": (175, 0),
                "motion": [{"type": "sway", "amp": 1.5, "dur": [5, 7]}],
            },
            {
                "id": "p6-flowers-br",
                "shapes": [{"poly": [[700, 1560], [1080, 1560], [1080, 1920], [700, 1920]]}],
                "key": "wall",
                "pivot": (1075, 1915),
                "motion": [{"type": "sway", "amp": 1.5, "dur": [5, 7]}],
                "depth": -1,
            },
        ],
        "lanterns": [],
        "leafShadow": [560, 0, 1080, 700],
        "text_zone": [100, 600, 1000, 1200],
    },
}


def text_mask(img, zone):
    """Baked-in maroon lettering inside `zone`, dilated: never cut, moved or inpainted."""
    x0, y0, x1, y1 = zone
    lab = cv2.cvtColor(img, cv2.COLOR_RGB2LAB).astype(np.int32)
    L, a, b = lab[..., 0], lab[..., 1] - 128, lab[..., 2] - 128
    t = ((L < 140) & (a > 14) & (b < a * 1.3)).astype(np.uint8) * 255
    z = np.zeros_like(t)
    z[y0:y1, x0:x1] = 1
    t = t * z
    return dilate(clean(t, 2, 12), 14)


# --------------------------------------------------------------- detections


def detect_seal(img):
    g = cv2.medianBlur(cv2.cvtColor(img, cv2.COLOR_RGB2GRAY), 5)
    c = cv2.HoughCircles(g, cv2.HOUGH_GRADIENT, dp=1.2, minDist=400, param1=90, param2=30, minRadius=104, maxRadius=140)
    best = None
    if c is not None:
        for x, y, r in c[0]:
            d = math.hypot(x - 556, y - 1004)
            if d < 40 and (best is None or d < best[3]):
                best = (x, y, r, d)
    if best is None:
        print("  seal: Hough found nothing near the expected centre, using defaults")
        return {"cx": 48.0, "cy": 50.5, "d": 16.5}
    x, y, r, _ = best
    print(f"  seal: centre ({x:.0f},{y:.0f}) r={r:.0f}")
    return {"cx": x / W * 100, "cy": y / H * 100, "d": 2 * r / W * 100}


def detect_oval(img):
    """Inner opening of the gold oval: rays from the centre to the first gold run, robust ellipse fit."""
    hsv = cv2.cvtColor(img, cv2.COLOR_RGB2HSV)
    h, s, v = hsv[..., 0].astype(int), hsv[..., 1].astype(int), hsv[..., 2].astype(int)
    gold = ((h >= 13) & (h <= 30) & (s >= 110) & (v >= 110)).astype(np.uint8)
    cx, cy = 524, 810
    pts = []
    for a in np.linspace(0, 2 * np.pi, 360, endpoint=False):
        if math.radians(35) < a < math.radians(145):
            continue  # the bow hides the bottom of the frame
        run = 0
        for r in range(150, 560):
            x = int(cx + r * math.cos(a))
            y = int(cy + r * math.sin(a))
            if not (0 <= x < W and 0 <= y < H):
                break
            if gold[y, x]:
                run += 1
                if run >= 5:
                    pts.append((x - 4 * math.cos(a), y - 4 * math.sin(a)))
                    break
            else:
                run = 0
    pts = np.array(pts, np.float32)
    for _ in range(4):
        (ex, ey), (ma, mb), ang = cv2.fitEllipse(pts)
        rx, ry = ma / 2, mb / 2
        t = math.radians(ang)
        dx, dy = pts[:, 0] - ex, pts[:, 1] - ey
        u = (dx * math.cos(t) + dy * math.sin(t)) / rx
        w_ = (-dx * math.sin(t) + dy * math.cos(t)) / ry
        res = np.abs(np.sqrt(u * u + w_ * w_) - 1)
        keep = res < np.percentile(res, 75)
        pts = pts[keep]
    (ex, ey), (ma, mb), ang = cv2.fitEllipse(pts)
    # cv2 returns full axes; angle ~0 or ~180 means axis a is horizontal
    a1, a2 = ma / 2, mb / 2
    if 45 < ang % 180 < 135:
        rx, ry = a2, a1
    else:
        rx, ry = a1, a2
    print(f"  oval opening: centre ({ex:.0f},{ey:.0f}) rx={rx:.0f} ry={ry:.0f} angle={ang:.1f}")
    return {"cx": ex / W * 100, "cy": ey / H * 100, "rx": rx / W * 100, "ry": ry / H * 100, "px": [float(ex), float(ey), float(rx), float(ry)]}


# ------------------------------------------------------------------- sprites


def petal_shape(size, kind):
    """Alpha of a single petal drawn with beziers (notched rose petal / cherry petal / round)."""
    m = Image.new("L", (size * 4, size * 4), 0)
    from PIL import ImageDraw

    d = ImageDraw.Draw(m)
    S = size * 4
    pts = []
    for i in range(200):
        t = i / 199 * 2 * math.pi
        # base teardrop
        r = 0.42 * S * (1 - 0.55 * (math.sin(t / 2) ** 6)) if kind == 0 else 0.4 * S
        x = math.sin(t) * r * (0.78 if kind != 2 else 0.9)
        y = -math.cos(t) * r
        if kind == 1:  # cherry petal: notch at the top
            notch = math.exp(-((t - 0) ** 2) / 0.02) + math.exp(-((t - 2 * math.pi) ** 2) / 0.02)
            y += notch * 0.1 * S
            y = y * (1.0 if y < 0 else 0.86)
        if kind == 0:
            y = y * (1.0 if y < 0 else 0.8)
        pts.append((S / 2 + x, S / 2 + y + 0.04 * S))
    d.polygon(pts, fill=255)
    m = m.filter(ImageFilter.GaussianBlur(S * 0.006)).resize((size, size), Image.LANCZOS)
    return np.array(m).astype(np.float32) / 255


def make_sprites(img03, oval_px, out_dir):
    """12 petal sprites built from 03: colours sampled from the petals in the oval, real petal
    texture (softened) laid into rose / cherry / round petal shapes, tinted blush, rose, peach."""
    out_dir.mkdir(parents=True, exist_ok=True)
    ex, ey, rx, ry = oval_px
    m = np.zeros((H, W), np.uint8)
    cv2.ellipse(m, (int(ex), int(ey)), (int(rx * 0.8), int(ry * 0.8)), 0, 0, 360, 255, -1)
    px = img03[m > 0].reshape(-1, 3).astype(np.float32)
    lum = px.mean(1)
    light = np.median(px[lum > np.percentile(lum, 80)], 0)
    mid = np.median(px[(lum > np.percentile(lum, 40)) & (lum < np.percentile(lum, 60))], 0)
    deep = np.median(px[lum < np.percentile(lum, 12)], 0)
    print(f"  petal colours light {hexc(light)} mid {hexc(mid)} deep {hexc(deep)}")
    tints = [("blush", np.array([1.04, 1.0, 1.0])), ("rose", np.array([0.98, 0.84, 0.9])), ("peach", np.array([1.03, 0.97, 0.86]))]
    rng = np.random.default_rng(5)
    out = []
    for i in range(12):
        name, mul = tints[i % 3]
        kind = (i // 3) % 3
        size = int(96 + (i * 11) % 60)
        al = petal_shape(size, kind)
        yy, xx = np.mgrid[0:size, 0:size].astype(np.float32) / size
        # base of the petal (bottom) deeper, rim lighter, soft lengthwise highlight
        t = np.clip((0.95 - yy) * 1.15, 0, 1)[..., None]
        col = deep * (1 - t) * 0.35 + mid * (1 - t) * 0.65 + light * t
        col = col * 0.55 + (mid * 0.45 + light * 0.55) * 0.45
        hl = np.exp(-((xx - 0.42) ** 2) / 0.02) * np.clip(1 - yy, 0, 1) * 18
        col = col + hl[..., None]
        # real petal texture from the oval, very softened, for organic variation
        for _ in range(40):
            cx = int(ex + rng.uniform(-0.55, 0.55) * rx)
            cy = int(ey + rng.uniform(-0.55, 0.55) * ry)
            tex = img03[cy - size // 2 : cy - size // 2 + size, cx - size // 2 : cx - size // 2 + size].astype(np.float32)
            if tex.shape[:2] == (size, size):
                break
        tex = cv2.GaussianBlur(tex, (0, 0), size * 0.05)
        col = col + (tex - tex.mean((0, 1))) * 0.35
        # fine veins
        veins = np.sin((xx - 0.5) * 60 + np.sin(yy * 6) * 2) * 2.2 * np.clip(1 - yy, 0, 1)
        col = col - veins[..., None]
        # rim darkening for a hint of thickness
        edge = cv2.GaussianBlur(al, (0, 0), size * 0.04)
        col = col * (0.9 + 0.1 * np.clip(edge * 1.6, 0, 1))[..., None]
        col = np.clip(col * mul, 0, 255).astype(np.uint8)
        rgba = np.dstack([col, (np.clip(al, 0, 1) * 255).astype(np.uint8)])
        ys, xs = np.where(al > 0.02)
        rgba = rgba[ys.min() : ys.max() + 1, xs.min() : xs.max() + 1]
        fn = f"petal-{i:02d}.webp"
        save_webp(rgba, out_dir / fn, q=88)
        out.append({"src": fn, "w": int(rgba.shape[1]), "h": int(rgba.shape[0]), "tint": name})
    return out


# -------------------------------------------------------------------- extras


def leaf_shadow(out):
    S = 640
    rng = np.random.default_rng(11)
    m = np.zeros((S, S), np.float32)
    for _ in range(70):
        cx, cy = rng.uniform(0, S), rng.uniform(0, S)
        a = rng.uniform(0, 180)
        l = rng.uniform(26, 70)
        cv2.ellipse(m, (int(cx), int(cy)), (int(l), int(l * 0.36)), a, 0, 360, rng.uniform(0.5, 1.0), -1)
    for _ in range(8):
        x0, y0 = rng.uniform(0, S), rng.uniform(0, S)
        cv2.line(m, (int(x0), int(y0)), (int(x0 + rng.uniform(-200, 200)), int(y0 + rng.uniform(80, 260))), 0.7, 5)
    m = cv2.GaussianBlur(m, (0, 0), 9)
    yy, xx = np.mgrid[0:S, 0:S] / S
    m *= np.clip(1.25 - np.hypot(xx - 0.7, yy - 0.3) * 1.5, 0, 1)
    m = np.clip(m / max(m.max(), 1e-6), 0, 1)
    rgba = np.dstack([np.full((S, S), 150, np.uint8), np.full((S, S), 96, np.uint8), np.full((S, S), 70, np.uint8), (m * 255).astype(np.uint8)])
    save_webp(rgba, out, q=80)


def date_mask(img04, oval_px, out):
    ex, ey, rx, ry = oval_px
    x0, y0, x1, y1 = int(ex - rx * 0.82), int(ey - ry * 0.5), int(ex + rx * 0.82), int(ey + ry * 0.5)
    crop = img04[y0:y1, x0:x1]
    lab = cv2.cvtColor(crop, cv2.COLOR_RGB2LAB).astype(np.float32)
    L = lab[..., 0]
    bgL = cv2.medianBlur(crop, 31)
    bgL = cv2.cvtColor(bgL, cv2.COLOR_RGB2LAB).astype(np.float32)[..., 0]
    a = np.clip((bgL - L - 12) / 40, 0, 1)
    a = cv2.GaussianBlur(a, (0, 0), 0.8)
    rgba = np.dstack([np.full(a.shape, 255, np.uint8)] * 3 + [(a * 255).astype(np.uint8)])
    save_webp(rgba, out, q=90)
    return {"l": x0 / W * 100, "t": y0 / H * 100, "w": (x1 - x0) / W * 100, "h": (y1 - y0) / H * 100}


def blurred_bg(img, out):
    im = Image.fromarray(img).resize((216, 384), Image.LANCZOS).filter(ImageFilter.GaussianBlur(9))
    im = ImageEnhance.Brightness(im).enhance(1.07)
    im = ImageEnhance.Color(im).enhance(0.92)
    im.save(out, "WEBP", quality=70)


def silent_mp3(path: Path, seconds=4):
    """A valid MPEG-1 Layer III stream of silent frames (128 kbps, 44.1 kHz, mono)."""
    header = bytes([0xFF, 0xFB, 0x90, 0xC4])
    frame_len = 417
    frame = header + bytes(frame_len - 4)
    n = int(seconds * 44100 / 1152)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(frame * n)


def edge_colour(img, top: bool):
    band = img[: int(H * 0.02)] if top else img[-int(H * 0.02) :]
    return [int(c) for c in np.median(band.reshape(-1, 3), 0)]


def edge_busy(img, top: bool):
    """Is the outer 5% band plain background? (std of luminance after removing the gradient)"""
    band = img[: int(H * 0.05)] if top else img[-int(H * 0.05) :]
    g = cv2.cvtColor(band, cv2.COLOR_RGB2GRAY).astype(np.float32)
    hp = g - cv2.GaussianBlur(g, (0, 0), 25)
    return float(np.abs(hp).mean())


def sample_palette(p5, p2):
    crop = p5[585:800, 140:830].reshape(-1, 3).astype(np.float32)
    lum = crop.mean(1)
    text = np.median(crop[lum < np.percentile(lum, 4)], 0)
    hsv = cv2.cvtColor(p2[260:1700, 205:1000], cv2.COLOR_RGB2HSV).reshape(-1, 3)
    rgb = p2[260:1700, 205:1000].reshape(-1, 3)
    g = (hsv[:, 0] >= 14) & (hsv[:, 0] <= 28) & (hsv[:, 1] > 90) & (hsv[:, 2] > 150)
    gold = np.median(rgb[g], 0)
    blush = np.median(p2[1720:1900, 500:760].reshape(-1, 3), 0)
    seal_bg = np.median(load_norm("01-seal.png")[20:120, 300:780].reshape(-1, 3), 0)
    return {"maroon": text, "gold": gold, "blush": blush, "sealBg": seal_bg}


def hexc(c):
    return "#%02x%02x%02x" % tuple(int(round(x)) for x in c)


# ---------------------------------------------------------------------- main


def main():
    (IMG / "pages").mkdir(parents=True, exist_ok=True)
    (IMG / "layers").mkdir(parents=True, exist_ok=True)
    (IMG / "fx").mkdir(parents=True, exist_ok=True)
    DEBUG.mkdir(parents=True, exist_ok=True)
    data = {"page": {"w": W, "h": H}, "pages": {}}

    print("seal")
    seal = load_norm("01-seal.png")
    data["pages"]["seal"] = {"img": "01-seal", "soft": "01-seal-soft", "seal": detect_seal(seal)}
    save_webp(seal, IMG / "pages" / "01-seal.webp", max_kb=350)
    save_jpg(seal, IMG / "pages" / "01-seal.jpg")
    soft = Image.fromarray(seal).filter(ImageFilter.GaussianBlur(6))
    soft = np.array(ImageEnhance.Brightness(soft).enhance(1.06))
    save_webp(soft, IMG / "pages" / "01-seal-soft.webp", q=70, max_kb=200)
    blurred_bg(seal, IMG / "fx" / "bg-01.webp")

    originals = {}
    for pid, spec in PAGES.items():
        print(pid)
        img = load_norm(spec["file"])
        originals[pid] = img.copy()
        bases = {"main": img}
        if spec.get("cover"):
            cov = load_norm(spec["cover"])
            originals[pid + "-cover"] = cov.copy()
            bases["cover"] = cov
        protect = shape_mask(spec["protect"])
        if spec.get("text_zone"):
            protect = cv2.bitwise_or(protect, text_mask(img, spec["text_zone"]))
        page = {"img": Path(spec["file"]).stem, "layers": []}
        dbg = []
        for ls in spec["layers"]:
            page["layers"].append(cut_layer(ls, bases, protect, IMG / "layers", dbg))
        page["lanterns"] = [{"x": x / W * 100, "y": y / H * 100, "s": s} for x, y, s in spec.get("lanterns", [])]
        if spec.get("floor"):
            x0, y0, x1, y1 = spec["floor"]
            page["floor"] = {"l": x0 / W * 100, "t": y0 / H * 100, "w": (x1 - x0) / W * 100, "h": (y1 - y0) / H * 100}
        if spec.get("leafShadow"):
            x0, y0, x1, y1 = spec["leafShadow"]
            page["leafShadow"] = {"l": x0 / W * 100, "t": y0 / H * 100, "w": (x1 - x0) / W * 100, "h": (y1 - y0) / H * 100}
        stem = Path(spec["file"]).stem
        kb = save_webp(bases["main"], IMG / "pages" / f"{stem}.webp", max_kb=350)
        save_jpg(bases["main"], IMG / "pages" / f"{stem}.jpg")
        print(f"  base {stem}.webp {kb:.0f} KB")
        blurred_bg(originals[pid], IMG / "fx" / f"bg-{stem[:2]}.webp")
        page["bg"] = f"bg-{stem[:2]}.webp"
        if "cover" in bases:
            cstem = Path(spec["cover"]).stem
            kb = save_webp(bases["cover"], IMG / "pages" / f"{cstem}.webp", max_kb=350)
            save_jpg(bases["cover"], IMG / "pages" / f"{cstem}.jpg")
            print(f"  cover {cstem}.webp {kb:.0f} KB")
            page["cover"] = cstem
            blurred_bg(originals[pid + "-cover"], IMG / "fx" / f"bg-{cstem[:2]}.webp")
            page["coverBg"] = f"bg-{cstem[:2]}.webp"
        # debug overlay: red = moving object, yellow = ring carried along, blue = protected
        ov = originals[pid].astype(np.float32).copy()
        for _, obj, ring, hole in dbg:
            ov[ring > 0] = ov[ring > 0] * 0.55 + np.array([255, 230, 0]) * 0.45
            ov[obj > 0] = ov[obj > 0] * 0.5 + np.array([255, 0, 40]) * 0.5
        ov[protect > 0] = ov[protect > 0] * 0.8 + np.array([0, 90, 255]) * 0.2
        Image.fromarray(ov.astype(np.uint8)).save(DEBUG / f"mask-{pid}.jpg", quality=85)
        Image.fromarray(bases["main"]).save(DEBUG / f"base-{pid}.jpg", quality=88)
        if "cover" in bases:
            Image.fromarray(bases["cover"]).save(DEBUG / f"base-{pid}-cover.jpg", quality=88)
        data["pages"][pid] = page

    # page 3/4 geometry
    print("oval / sprites / fx")
    oval = detect_oval(originals["p3"])
    data["pages"]["p3"]["oval"] = {k: oval[k] for k in ("cx", "cy", "rx", "ry")}
    d = np.abs(originals["p3"].astype(int) - originals["p3-cover"].astype(int)).sum(2)
    outside = np.ones((H, W), np.uint8)
    ex, ey, rx, ry = oval["px"]
    cv2.ellipse(outside, (int(ex), int(ey)), (int(rx * 1.05), int(ry * 1.05)), 0, 0, 360, 0, -1)
    diff_out = float((d[outside > 0] > 60).mean())
    data["pages"]["p3"]["coverDiffersOutside"] = bool(diff_out > 0.01)
    print(f"  03 vs 04 outside the oval: {diff_out*100:.1f}% of pixels differ noticeably")
    data["pages"]["p3"]["dateMask"] = date_mask(originals["p3"], oval["px"], IMG / "fx" / "date-mask.webp")
    data["sprites"] = make_sprites(originals["p3-cover"], oval["px"], IMG / "sprites")
    leaf_shadow(IMG / "fx" / "leaf-shadow.webp")

    # oval check image
    chk = originals["p3-cover"].copy()
    cv2.ellipse(chk, (int(ex), int(ey)), (int(rx), int(ry)), 0, 0, 360, (0, 255, 0), 2)
    chk2 = originals["p3"].copy()
    cv2.ellipse(chk2, (int(ex), int(ey)), (int(rx), int(ry)), 0, 0, 360, (0, 255, 0), 2)
    Image.fromarray(np.hstack([chk, chk2])).resize((1080, 960)).save(DEBUG / "oval-check.jpg")

    # seams between consecutive pages
    order = ["p2", "p3", "p5", "p6"]
    seams = []
    for a, b in zip(order, order[1:]):
        ia, ib = originals[a], originals[b]
        busy = max(edge_busy(ia, False), edge_busy(ib, True))
        seams.append({"after": a, "top": edge_colour(ia, False), "bottom": edge_colour(ib, True), "plain": busy < 2.0, "busy": round(busy, 2)})
    data["seams"] = seams
    print("  seams:", [(s["after"], s["busy"], s["plain"]) for s in seams])

    # palette
    pal = sample_palette(originals["p5"], originals["p2"])
    data["palette"] = {k: hexc(v) for k, v in pal.items()}
    print("  palette:", data["palette"])
    (ROOT / "src" / "palette.css").write_text(
        ":root {\n"
        f"  --maroon: {data['palette']['maroon']};\n"
        f"  --gold: {data['palette']['gold']};\n"
        f"  --blush: {data['palette']['blush']};\n"
        f"  --seal-bg: {data['palette']['sealBg']};\n"
        "}\n",
        encoding="utf-8",
    )

    # favicon + og
    s = data["pages"]["seal"]["seal"]
    cx, cy, r = s["cx"] / 100 * W, s["cy"] / 100 * H, s["d"] / 100 * W / 2 * 1.06
    crop = Image.fromarray(seal).crop((int(cx - r), int(cy - r), int(cx + r), int(cy + r)))
    for size, name, bg in ((64, "favicon.png", None), (180, "apple-touch-icon.png", pal["sealBg"])):
        c = crop.resize((size * 4, size * 4), Image.LANCZOS)
        m = Image.new("L", c.size, 0)
        from PIL import ImageDraw

        ImageDraw.Draw(m).ellipse((2, 2, c.size[0] - 3, c.size[1] - 3), fill=255)
        rgba = c.convert("RGBA")
        rgba.putalpha(m)
        if bg is not None:
            base = Image.new("RGBA", c.size, tuple(int(x) for x in bg) + (255,))
            inner = rgba.resize((int(c.size[0] * 0.84),) * 2, Image.LANCZOS)
            o = (c.size[0] - inner.size[0]) // 2
            base.alpha_composite(inner, (o, o))
            rgba = base
        rgba.resize((size, size), Image.LANCZOS).save(PUB / name)
    og = Image.fromarray(seal).resize((1200, 2133)).crop((0, 750, 1200, 1380)).filter(ImageFilter.GaussianBlur(16))
    og = ImageEnhance.Brightness(og).enhance(1.05)
    card = Image.fromarray(seal).resize((354, 630), Image.LANCZOS)
    og.paste(card, ((1200 - 354) // 2, 0))
    og.convert("RGB").save(PUB / "og.jpg", quality=86)

    music = PUB / "audio" / "music.mp3"
    if not music.exists():
        silent_mp3(music)
        print("  wrote silent placeholder public/audio/music.mp3 (replace with the real track)")

    (ROOT / "src" / "layers.json").write_text(json.dumps(data, indent=1, default=float), encoding="utf-8")
    print("done -> src/layers.json")


if __name__ == "__main__":
    main()
