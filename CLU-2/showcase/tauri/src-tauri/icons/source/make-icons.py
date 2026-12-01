# CLU 2: draws the app icon (a dark tile with a teal LED-dot grid spelling "CLU 2", in the style of the original
# Roamies icon) and writes every size and format tauri.conf.json and the bundles use, over the files in icons/.
# python3 make-icons.py   (needs Pillow)
import os
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.dirname(HERE)
S = 1024
BG, DOT_OFF, DOT_ON, DOT_HI = (12, 29, 30, 255), (23, 51, 50, 255), (47, 219, 205, 255), (190, 255, 246, 255)

# 5x7 pixel glyphs.
GLYPHS = {
    'C': ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
    'L': ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
    'U': ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
    '2': ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
}

def draw(size=S):
    im = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    m = size * 0.09  # margin like the original's rounded tile
    d.rounded_rectangle([m, m, size - m, size - m], radius=size * 0.2, fill=BG)
    # LED grid: 23 columns x 23 rows inside the tile.
    n = 23
    inner = size - 2 * m
    cell = inner / n
    lit = set()
    def put(text, row0):
        width = sum(5 for _ in text) + (len(text) - 1)
        col = (n - width) // 2
        for ch in text:
            for r, line in enumerate(GLYPHS[ch]):
                for c, bit in enumerate(line):
                    if bit == '1':
                        lit.add((row0 + r, col + c))
            col += 6
    put('CLU', 4)
    put('2', 12)
    glow = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    g = ImageDraw.Draw(glow)
    for r in range(n):
        for c in range(n):
            x0, y0 = m + c * cell, m + r * cell
            pad = cell * 0.14
            box = [x0 + pad, y0 + pad, x0 + cell - pad, y0 + cell - pad]
            on = (r, c) in lit
            # Inside the tile's rounded corners only.
            cx, cy = x0 + cell / 2, y0 + cell / 2
            rr = size * 0.2
            def outside(px, py):
                for (ax, ay) in [(m + rr, m + rr), (size - m - rr, m + rr), (m + rr, size - m - rr), (size - m - rr, size - m - rr)]:
                    if ((px < m + rr and ax == m + rr) or (px > size - m - rr and ax == size - m - rr)) and \
                       ((py < m + rr and ay == m + rr) or (py > size - m - rr and ay == size - m - rr)):
                        if (px - ax) ** 2 + (py - ay) ** 2 > (rr - cell * 0.6) ** 2:
                            return True
                return False
            if outside(cx, cy):
                continue
            # A highlight toward the top left, as on the original globe.
            col = DOT_ON if on else DOT_OFF
            if on and r < 7 and c < 9:
                col = tuple(int(a + (b - a) * 0.35) for a, b in zip(DOT_ON, DOT_HI))
            d.rectangle(box, fill=col)
            if on:
                g.rectangle(box, fill=(47, 219, 205, 120))
    glow = glow.filter(ImageFilter.GaussianBlur(size * 0.012))
    return Image.alpha_composite(glow, im) if False else Image.alpha_composite(im, glow)

big = draw(S)
def save(name, px):
    big.resize((px, px), Image.LANCZOS).save(os.path.join(OUT, name))
for name, px in [('icon.png', 512), ('32x32.png', 32), ('64x64.png', 64), ('128x128.png', 128), ('128x128@2x.png', 256),
                 ('Square30x30Logo.png', 30), ('Square44x44Logo.png', 44), ('Square71x71Logo.png', 71), ('Square89x89Logo.png', 89),
                 ('Square107x107Logo.png', 107), ('Square142x142Logo.png', 142), ('Square150x150Logo.png', 150),
                 ('Square284x284Logo.png', 284), ('Square310x310Logo.png', 310), ('StoreLogo.png', 50)]:
    save(name, px)
big.save(os.path.join(OUT, 'icon.ico'), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
big.save(os.path.join(OUT, 'icon.icns'))
big.save(os.path.join(HERE, 'icon-1024.png'))
print('icons written')
