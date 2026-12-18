"""Compare the at-rest screenshots (layers frozen) from verify.mjs with the source art."""
import sys
import numpy as np, cv2
from PIL import Image
sys.path.insert(0, "scripts")
from prepare_assets import load_norm
size = sys.argv[1] if len(sys.argv) > 1 else "390x844"
src = {"p2": "02-invite.jpg", "p3": "04-date.png", "p5": "05-reception.png", "p6": "06-regards.png"}
rows = []
for pid, f in src.items():
    shot = np.array(Image.open(f"scripts/_shots/{size}/rest-{pid}.png").convert("RGB")).astype(np.float32)
    h, w = shot.shape[:2]
    orig = cv2.resize(load_norm(f), (w, h), interpolation=cv2.INTER_AREA).astype(np.float32)
    d = np.abs(cv2.GaussianBlur(shot, (0, 0), 1) - cv2.GaussianBlur(orig, (0, 0), 1)).mean(2)
    print(pid, f"mean {d.mean():.2f}  >20: {(d > 20).mean() * 100:.2f}%")
    heat = cv2.cvtColor(np.clip(d * 8, 0, 255).astype(np.uint8), cv2.COLOR_GRAY2RGB)
    r = np.hstack([shot.astype(np.uint8), heat])
    rows.append(cv2.resize(r, (r.shape[1] // 2, 694)))
Image.fromarray(np.hstack(rows)).save(f"scripts/_shots/align-{size}.jpg", quality=80)
