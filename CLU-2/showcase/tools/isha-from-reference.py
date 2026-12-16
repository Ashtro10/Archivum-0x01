# CLU: builds ISHA's particle face (roamies/isha-face-data.js) from the owner's references, as clu-head-from-reference.py
# does for CLU: art/isha-reference.png (her portrait) and art/isha-expression-chart.png (30 expressions, 6 x 5).
# - The portrait is sampled into a G x G grid: each cell's brightness becomes one particle's (the face, the code-rain
#   hair, the forehead mark and the circuit lines are all particles).
# - Each chart cell is aligned to the portrait (a search over scale and offset for the best correlation), and its
#   difference from the chart's NEUTRAL cell, inside a soft face mask (eyes, brows, nose, mouth, cheeks), is stored as
#   that expression's change. The renderer adds the change to the portrait, so expressions keep the portrait's detail and
#   the hair (which differs from cell to cell in the chart) doesn't flicker.
# python3 tools/isha-from-reference.py   (needs Pillow and numpy)
import base64
import json
import os
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))  # CLU-2
ART = os.path.join(ROOT, 'art')
OUT = os.path.join(ROOT, 'showcase', 'roamies', 'isha-face-data.js')
G = 160
NAMES = ['neutral', 'smile', 'playful', 'serious', 'angry', 'sad', 'happy', 'laughing', 'surprised', 'shocked', 'confused', 'curious',
         'flirty', 'amused', 'depressed', 'thinking', 'distracted', 'tired', 'determined', 'furious', 'hurt', 'teasing', 'scared',
         'affectionate', 'proud', 'disgusted', 'annoyed', 'excited', 'hopeful', 'goodbye']
X0, X1 = 11, 1302
YS = [50, 285, 514, 742, 947]
CELL_H = 205


def lum(im):
    a = np.asarray(im.convert('RGB')).astype(np.float32) / 255.0
    return 0.2 * a[..., 0] + 0.35 * a[..., 1] + 0.45 * a[..., 2]  # the art is blue: weight blue a little more


def grid(img, box, n=G):
    """Mean brightness of an n x n grid over box (x0, y0, x1, y1) in img (float array)."""
    x0, y0, x1, y1 = box
    crop = Image.fromarray((np.clip(img, 0, 1) * 255).astype(np.uint8)).crop((int(x0), int(y0), int(x1), int(y1)))
    return np.asarray(crop.resize((n, n), Image.BOX)).astype(np.float32) / 255.0


def main():
    ref = lum(Image.open(os.path.join(ART, 'isha-reference.png')))
    chart = lum(Image.open(os.path.join(ART, 'isha-expression-chart.png')))
    H, W = ref.shape
    base = grid(ref, (0, 0, W, H))
    # A soft mask over the face (eyes, brows, nose, mouth, cheeks), in grid units.
    yy, xx = np.mgrid[0:G, 0:G] / (G - 1)
    # Only the features: the brows and eyes, the nose, the mouth (where the portrait has them), each a soft ellipse, so
    # the chart's hair (different in every cell) never leaks onto the face.
    def ell(cx, cy, rx, ry):
        d = ((xx - cx) / rx) ** 2 + ((yy - cy) / ry) ** 2
        return np.clip((1.0 - d) / 0.35, 0, 1)
    mask = np.maximum.reduce([ell(0.5, 0.4, 0.2, 0.085), ell(0.5, 0.56, 0.06, 0.05), ell(0.5, 0.665, 0.11, 0.065)])
    # Align each chart cell to the portrait: the cell's face box that best matches the portrait at 64 x 64.
    ref64 = grid(ref, (0, 0, W, H), 64)
    cw = (X1 - X0) / 6
    cells = []
    target = ref64  # the neutral cell is matched to the portrait; every other cell to the neutral cell (same style)
    for i, name in enumerate(NAMES):
        r, c = divmod(i, 6)
        cx0, cy0 = X0 + c * cw + 3, YS[r]
        best = None
        for s in np.linspace(0.86, 1.14, 15):
            side = CELL_H * s
            for dx in range(-14, 15, 2):
                for dy in range(-14, 15, 2):
                    bx0 = cx0 + (cw - 6 - side) / 2 + dx
                    by0 = cy0 + (CELL_H - side) / 2 + dy
                    g = grid(chart, (bx0, by0, bx0 + side, by0 + side), 64)
                    a, b = g - g.mean(), target - target.mean()
                    score = float((a * b).sum() / (np.sqrt((a * a).sum() * (b * b).sum()) + 1e-6))
                    if best is None or score > best[0]:
                        best = (score, (bx0, by0, bx0 + side, by0 + side))
        g = grid(chart, best[1])
        cells.append((name, g, best[0]))
        if i == 0: target = grid(chart, best[1], 64)
        print(f'{name:12s} match {best[0]:.3f}')
    neutral = cells[0][1]
    idx = np.flatnonzero(mask.ravel() > 0.02)
    deltas = {}
    for name, g, _ in cells[1:]:
        # The change from the chart's neutral, scaled to the portrait's contrast, inside the mask.
        raw = g - neutral
        soft = (raw + np.roll(raw, 1, 0) + np.roll(raw, -1, 0) + np.roll(raw, 1, 1) + np.roll(raw, -1, 1)) / 5  # a light blur
        dlt = np.clip(soft * 1.7, -0.55, 0.55) * mask
        q = np.clip(np.round(dlt.ravel()[idx] * 127), -127, 127).astype(np.int8)
        deltas[name] = base64.b64encode(q.tobytes()).decode()
    data = {
        'G': G, 'names': NAMES,
        'base': base64.b64encode(np.clip(np.round(base * 255), 0, 255).astype(np.uint8).tobytes()).decode(),
        'idx': base64.b64encode(idx.astype(np.uint16).tobytes()).decode(),
        'deltas': deltas,
        'match': {n: round(m, 3) for n, _, m in cells},
    }
    with open(OUT, 'w') as f:
        f.write('// CLU: ISHA\'s particle face, made by tools/isha-from-reference.py from art/isha-reference.png and\n')
        f.write('// art/isha-expression-chart.png (the owner\'s references). Do not edit by hand: run the script.\n')
        f.write('window.ISHA_FACE = ' + json.dumps(data, separators=(',', ':')) + ';\n')
    print('wrote', OUT, os.path.getsize(OUT), 'bytes,', len(idx), 'masked cells')


if __name__ == '__main__':
    main()
