# CLU: draws the app icon, an original hexagonal emblem (CLU's own design): a dark metal hexagon with bevelled, lit
# edges; three nested plates separated by thin seams; cyan circuit traces running out from the core along the six
# spokes with nodes where they turn; and a lit hexagonal core. Bold silhouette and few large shapes, so it still reads
# at 16-32 px. Writes every size and format tauri.conf.json and the bundles use, over the files in icons/.
# python3 make-icons.py   (needs Pillow)
import math
import os
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.dirname(HERE)
S = 1024
CYAN, CYAN_HI, ICE = (63, 224, 255), (150, 240, 255), (230, 252, 255)


def hexagon(cx, cy, r, rot=math.pi / 6):
    return [(cx + r * math.cos(rot + k * math.pi / 3), cy + r * math.sin(rot + k * math.pi / 3)) for k in range(6)]


def plate(size, r, top, bottom):
    """A hexagon filled with a vertical metal gradient (top colour to bottom colour)."""
    grad = Image.new('RGBA', (size, size))
    gd = ImageDraw.Draw(grad)
    for y in range(size):
        u = y / size
        gd.line([(0, y), (size, y)], fill=tuple(int(top[i] + (bottom[i] - top[i]) * u) for i in range(3)) + (255,))
    mask = Image.new('L', (size, size), 0)
    ImageDraw.Draw(mask).polygon(hexagon(size / 2, size / 2, r), fill=255)
    out = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    out.paste(grad, (0, 0), mask)
    return out


def draw(size=S):
    c = size / 2
    im = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    R = size * 0.47
    # Outer body and bevel: a lighter rim, then the dark body.
    im.alpha_composite(plate(size, R, (58, 74, 86), (16, 22, 28)))
    im.alpha_composite(plate(size, R * 0.93, (20, 28, 36), (6, 10, 14)))
    # Nested plates with seams.
    for k, (r, top, bot) in enumerate([(R * 0.78, (30, 42, 52), (9, 14, 19)), (R * 0.58, (24, 34, 44), (7, 11, 15))]):
        im.alpha_composite(plate(size, r, top, bot))
    glow = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    g = ImageDraw.Draw(glow)
    d = ImageDraw.Draw(im)
    w = max(1, round(size * 0.012))
    # Lit edges: the rim and the plate seams.
    seams = [(R * 0.995, CYAN_HI, w), (R * 0.93, CYAN, w), (R * 0.78, CYAN, max(1, w // 2 + 1)), (R * 0.58, CYAN, max(1, w // 2 + 1))]
    for r, col, lw in (seams if size > 48 else [(R * 0.97, CYAN_HI, max(1, round(size * 0.06)))]):
        pts = hexagon(c, c, r)
        d.line(pts + [pts[0]], fill=col + (255,), width=lw, joint='curve')
        g.line(pts + [pts[0]], fill=col + (200,), width=lw * 3, joint='curve')
    # Circuit traces: out along each spoke, a turn, and a node at each bend and end (not at 48 px and under, where
    # they'd only blur: there the silhouette, the rim and the core carry it).
    for k in range(6 if size > 48 else 0):
        a = math.pi / 6 + k * math.pi / 3
        b = a + math.pi / 6
        p0 = (c + R * 0.26 * math.cos(a), c + R * 0.26 * math.sin(a))
        p1 = (c + R * 0.5 * math.cos(a), c + R * 0.5 * math.sin(a))
        p2 = (c + R * 0.68 * math.cos(b - 0.12), c + R * 0.68 * math.sin(b - 0.12))
        p3 = (c + R * 0.86 * math.cos(b - 0.12), c + R * 0.86 * math.sin(b - 0.12))
        for q in [(p0, p1), (p1, p2), (p2, p3)]:
            d.line(q, fill=CYAN + (255,), width=w)
            g.line(q, fill=CYAN + (170,), width=w * 4)
        for q, rr in [(p1, 0.022), (p2, 0.018), (p3, 0.026)]:
            e = size * rr
            d.ellipse([q[0] - e, q[1] - e, q[0] + e, q[1] + e], fill=ICE + (255,))
            g.ellipse([q[0] - e * 2.4, q[1] - e * 2.4, q[0] + e * 2.4, q[1] + e * 2.4], fill=CYAN + (160,))
    # The core: a lit hexagon in a dark socket, with a bright centre.
    d.polygon(hexagon(c, c, R * 0.3), fill=(4, 8, 12, 255))
    d.polygon(hexagon(c, c, R * 0.22, 0), fill=CYAN + (255,))
    d.polygon(hexagon(c, c, R * 0.13, 0), fill=ICE + (255,))
    g.polygon(hexagon(c, c, R * 0.32, 0), fill=CYAN + (230,))
    pts = hexagon(c, c, R * 0.3)
    d.line(pts + [pts[0]], fill=CYAN_HI + (255,), width=w, joint='curve')
    glow = glow.filter(ImageFilter.GaussianBlur(size * 0.018))
    out = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    mask = Image.new('L', (size, size), 0)
    ImageDraw.Draw(mask).polygon(hexagon(c, c, R * 1.06), fill=255)  # the glow stays near the silhouette
    clipped = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    clipped.paste(glow, (0, 0), mask)
    out.alpha_composite(clipped)
    out.alpha_composite(im)
    return out


def main():
    big = draw(S)
    os.makedirs(HERE, exist_ok=True)
    big.save(os.path.join(HERE, 'icon-1024.png'))
    # Small sizes are drawn at their own size (lines stay crisp), the rest scaled from 1024.
    def at(n):
        return draw(n) if n <= 64 else big.resize((n, n), Image.LANCZOS)
    sizes = {'32x32.png': 32, '64x64.png': 64, '128x128.png': 128, '128x128@2x.png': 256, 'icon.png': 512,
             'Square30x30Logo.png': 30, 'Square44x44Logo.png': 44, 'Square71x71Logo.png': 71, 'Square89x89Logo.png': 89,
             'Square107x107Logo.png': 107, 'Square142x142Logo.png': 142, 'Square150x150Logo.png': 150,
             'Square284x284Logo.png': 284, 'Square310x310Logo.png': 310, 'StoreLogo.png': 50}
    for name, n in sizes.items():
        at(n).save(os.path.join(OUT, name))
    ico = [at(n) for n in (16, 24, 32, 48, 64, 128, 256)]
    ico[-1].save(os.path.join(OUT, 'icon.ico'), sizes=[(i.width, i.height) for i in ico], append_images=ico[:-1])
    big.resize((512, 512), Image.LANCZOS).save(os.path.join(OUT, 'icon.icns'))
    print('icons written to', OUT)


if __name__ == '__main__':
    main()
