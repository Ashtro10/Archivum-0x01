# CLU 2: makes roamies/clu-head-data.js, CLU's face as a structure of particles, from Ashtro's references in CLU-2/art
# (kept in the repository, not shipped): clu-reference-neutral.png (the face) and clu-reference-expression.png (the lit
# band across the lower face that becomes the grin, CLU's scare).
#
# The face is not a sampled picture. It is an architecture of armour plates authored below in face coordinates (x
# right, y up, -1..1; the left half, mirrored, so CLU is exactly symmetric): crown, forehead, temple fins, brows, the
# central ridge, the recessed eye sockets, cheeks, muzzle, jaw and chin. Each plate is a flat facet of the head's
# curved surface (its own depth and normal), set forward or back (the brows overhang the sockets), with a thin dark seam
# where it meets the next and a lit rim along its edges. Its outline is the reference's silhouette (cleaned: the
# floating debris around the reference is left out; the renderer adds a few drifting fragments of its own). Its
# colour and the lit structure lines come from the reference at the same point. The eye apertures are not here: the
# renderer builds them (their shape is the expression).
#   python3 tools/clu-head-from-reference.py   (from CLU-2/showcase; needs Pillow, NumPy and SciPy)
import base64, os
import numpy as np
from PIL import Image
from scipy import ndimage as nd

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ART = os.path.join(HERE, '..', 'art')
G = 220  # the face grid: a particle per cell

# Half-face plates (x <= 0): name, region, polygon. Regions move together in expressions (clu-avatar.js).
PLATES = [
    # The temple fins: blocks standing out at the outer ends of the brows (a plate can stand out further than its region).
    ('fin', 'temple', [(-0.4, 0.47), (-0.5, 0.51), (-0.535, 0.3), (-0.46, 0.21), (-0.4, 0.27)], {'lift': 0.1, 'tilt': (-0.35, 0.55)}),
    ('crown', 'crown', [(0, 0.95), (-0.23, 0.93), (-0.2, 0.55), (0, 0.5)]),
    ('crownside', 'forehead', [(-0.23, 0.93), (-0.36, 0.85), (-0.38, 0.62), (-0.2, 0.55)]),
    ('foreout', 'forehead', [(-0.36, 0.85), (-0.55, 0.62), (-0.5, 0.5), (-0.38, 0.62)]),
    ('forehead', 'forehead', [(-0.2, 0.55), (-0.38, 0.62), (-0.33, 0.32), (-0.06, 0.38), (0, 0.5)]),
    ('temple', 'temple', [(-0.55, 0.62), (-0.68, 0.45), (-0.62, 0.22), (-0.42, 0.2), (-0.35, 0.32), (-0.5, 0.5)]),
    ('brow', 'brow', [(-0.06, 0.38), (-0.33, 0.32), (-0.42, 0.2), (-0.4, 0.14), (-0.05, 0.08)]),
    ('ridge', 'ridge', [(0, 0.5), (-0.06, 0.38), (-0.05, 0.08), (-0.04, -0.06), (0, -0.08)]),
    ('socket', 'socket', [(-0.05, 0.08), (-0.4, 0.14), (-0.46, 0.06), (-0.4, -0.05), (-0.06, -0.08)]),
    ('cheekup', 'cheekout', [(-0.42, 0.2), (-0.62, 0.22), (-0.64, 0.0), (-0.52, -0.1), (-0.46, 0.06), (-0.4, 0.14)]),
    ('cheek', 'cheek', [(-0.06, -0.08), (-0.4, -0.05), (-0.37, -0.25), (-0.25, -0.42), (-0.1, -0.3), (-0.04, -0.06)]),
    ('cheekout', 'cheekout', [(-0.46, 0.06), (-0.52, -0.1), (-0.58, -0.32), (-0.42, -0.5), (-0.37, -0.25), (-0.4, -0.05)]),
    ('muzzle', 'muzzle', [(0, -0.08), (-0.04, -0.06), (-0.1, -0.3), (-0.12, -0.55), (0, -0.6)]),
    ('jawside', 'jaw', [(-0.1, -0.3), (-0.25, -0.42), (-0.3, -0.6), (-0.12, -0.55)]),
    ('jawout', 'jaw', [(-0.25, -0.42), (-0.42, -0.5), (-0.44, -0.62), (-0.3, -0.78), (-0.3, -0.6)]),
    ('chin', 'chin', [(0, -0.6), (-0.12, -0.55), (-0.3, -0.6), (-0.3, -0.78), (-0.15, -0.92), (0, -0.99)]),
]
REGIONS = ['crown', 'forehead', 'ridge', 'brow', 'temple', 'socket', 'cheek', 'cheekout', 'muzzle', 'jaw', 'chin']
# How far each region stands forward of the head's curved surface (the brows overhang the recessed sockets).
LIFT = {'crown': 0.08, 'forehead': 0.04, 'ridge': 0.08, 'brow': 0.08, 'temple': -0.03, 'socket': -0.09, 'cheek': 0.03,
        'cheekout': -0.01, 'muzzle': 0.05, 'jaw': 0.0, 'chin': 0.03}
# Extra tilt of a region's facet (dz/dx outward, dz/dy), so the planes read as separate pieces of armour.
TILT = {'temple': (0.5, 0.1), 'cheekout': (0.45, 0.0), 'brow': (0.1, -0.35), 'forehead': (0.15, 0.25), 'cheek': (0.2, 0.15),
        'jaw': (0.3, 0.25), 'chin': (0.1, 0.35), 'socket': (0.0, 0.0), 'crown': (0.0, 0.2), 'ridge': (0.0, 0.0), 'muzzle': (0.05, 0.2)}

def inside(px, py, poly):
    c = False
    j = len(poly) - 1
    for i in range(len(poly)):
        xi, yi = poly[i]; xj, yj = poly[j]
        if (yi > py) != (yj > py) and px < (xj - xi) * (py - yi) / (yj - yi + 1e-12) + xi:
            c = not c
        j = i
    return c

def load(name):
    a = np.asarray(Image.open(os.path.join(ART, name)).convert('RGB')).astype(float)
    n = a.shape[0]; mid = n // 2; xs = np.arange(n)
    return a[:, np.where(xs <= mid, xs, 2 * mid - xs), :]  # symmetric: the left half mirrored

A, B = load('clu-reference-neutral.png'), load('clu-reference-expression.png')
N = A.shape[0]
small = lambda img: np.asarray(Image.fromarray(img.astype(np.uint8)).resize((G, G), Image.BOX)).astype(float)
colA, colB = small(A), small(B)
lumA, lumB = colA.mean(2), colB.mean(2)

# The silhouette: the reference's face without the debris floating around it.
mask = lumA > 9
mask = nd.binary_closing(mask, structure=np.ones((5, 5)), iterations=2)
mask = nd.binary_fill_holes(mask)
lab, n = nd.label(mask); sizes = nd.sum(mask, lab, range(1, n + 1)); mask = lab == (np.argmax(sizes) + 1)
mask = nd.binary_opening(mask, structure=np.ones((5, 5)))
mask = nd.binary_fill_holes(mask) & nd.binary_fill_holes(mask)[:, ::-1]

# Each cell's plate (by its half-face position), then seams and rims.
cx = (np.arange(G) + 0.5) / G * 2 - 1
cy = 1 - (np.arange(G) + 0.5) / G * 2
plate = -np.ones((G, G), int)
for j in range(G):
    for i in range(G):
        if not mask[j, i]: continue
        hx, hy = -abs(cx[i]), cy[j]
        for k, (_, _, poly, *_) in enumerate(PLATES):
            if inside(hx, hy, poly): plate[j, i] = k; break
# Cells of the silhouette outside every plate: the nearest plate.
miss = mask & (plate < 0)
if miss.any():
    idx = nd.distance_transform_edt(plate < 0, return_distances=False, return_indices=True)
    plate[miss] = plate[idx[0][miss], idx[1][miss]]
# Everything is worked out on the left half and mirrored, so the face is exactly symmetric.
HALF = G // 2
key = np.where(plate >= 0, plate, -1)
up = np.roll(key, 1, 0); down = np.roll(key, -1, 0); lft = np.roll(key, 1, 1); rgt = np.roll(key, -1, 1)
rgt[:, HALF - 1] = key[:, HALF - 1]  # the middle: the left and right halves of a central plate are one piece
diff = lambda o: (o != key) & (key >= 0)
seam = (diff(rgt) & (rgt >= 0) & (key > rgt)) | (diff(down) & (down >= 0) & (key > down))  # a one-cell gap, on one side
rim = (diff(up) | diff(down) | diff(lft) | diff(rgt)) & ~seam
left = np.zeros((G, G), bool); left[:, :HALF] = True
# Panel lines: a fine trace inset a few cells inside each larger plate, following its outline (the detail of the armour).
edge_any = (key < 0) | (up != key) | (down != key) | (np.roll(key, 1, 1) != key) | (np.roll(key, -1, 1) != key)
edge_any[:, HALF - 1:HALF + 1] &= (key[:, HALF - 1:HALF + 1] < 0) | (up[:, HALF - 1:HALF + 1] != key[:, HALF - 1:HALF + 1]) | (down[:, HALF - 1:HALF + 1] != key[:, HALF - 1:HALF + 1])
dist = nd.distance_transform_cdt(~edge_any, metric='chessboard')
big = np.zeros(len(PLATES) + 1, int)
for k in range(len(PLATES)): big[k] = dist[key == k].max() if (key == k).any() else 0
inset = (dist == 4) & (key >= 0) & (big[np.clip(key, 0, None)] >= 9)

def dome(x, y):
    u = (x / 0.72) ** 2 + (y / 1.05) ** 2
    return 0.42 * np.sqrt(np.clip(1 - u, 0, 1))

recs = []
def emit(i, j, z, nx, ny, region, lit, r, g_, b):
    zq = int(np.clip((z + 0.2) / 0.9 * 255, 0, 255)); nyq = int(np.clip(ny * 127 + 128, 0, 255))
    recs.append((i, j, zq, int(np.clip(nx * 127 + 128, 0, 255)), nyq, region, lit, int(r), int(g_), int(b)))
    recs.append((G - 1 - i, j, zq, int(np.clip(-nx * 127 + 128, 0, 255)), nyq, region, lit, int(r), int(g_), int(b)))

for k, (name, region, poly, *more) in enumerate(PLATES):
    over = more[0] if more else {}
    cells = np.argwhere((plate == k) & left & mask & ~seam)
    if not len(cells): continue
    px, py = cx[cells[:, 1]], cy[cells[:, 0]]
    mx, my = px.mean(), py.mean()
    e = 1e-3
    gx = (dome(mx + e, my) - dome(mx - e, my)) / (2 * e)
    gy = (dome(mx, my + e) - dome(mx, my - e)) / (2 * e)
    tx, ty = over.get('tilt', TILT[region])
    gx += tx  # an outer plate turns outward (on the left half, its normal leans left)
    gy += -ty  # and up or down
    z0 = dome(mx, my) + over.get('lift', LIFT[region])
    nrm = np.array([-gx, -gy, 1.0]); nrm /= np.linalg.norm(nrm)
    for (j, i), x, y in zip(cells, px, py):
        z = z0 + gx * (x - mx) + gy * (y - my)
        r, g_, b = colA[j, i]
        if region == 'socket' and lumA[j, i] > 70:  # the reference's eye light: the renderer draws the eyes
            r, g_, b = 12, 22, 34
        emit(i, j, z, nrm[0], nrm[1], REGIONS.index(region), 1 if rim[j, i] else 2 if inset[j, i] and region != 'socket' else 0, r, g_, b)

# The grin (CLU's scare): where the second image lights the lower face. Shown only when he grins.
grin = (lumB > 110) & (lumB - lumA > 45) & (cy[:, None] < -0.12) & (cy[:, None] > -0.62) & (np.abs(cx)[None, :] < 0.5) & mask & left
for j, i in np.argwhere(grin):
    r, g_, b = colB[j, i]
    emit(i, j, dome(cx[i], cy[j]) + 0.06, 0.0, 0.0, 20, 0, r, g_, b)

arr = np.array(recs, dtype=np.uint8)
face = int((arr[:, 5] < 20).sum()); grins = int((arr[:, 5] == 20).sum()); rims = int((arr[:, 6] == 1).sum()); lines = int((arr[:, 6] == 2).sum())
b64 = base64.b64encode(arr.tobytes()).decode()
with open(os.path.join(HERE, 'roamies/clu-head-data.js'), 'w') as f:
    f.write("// CLU 2: CLU's face as a structure of particles: generated by tools/clu-head-from-reference.py from Ashtro's references\n"
            "// (CLU-2/art). Armour plates (authored, symmetric) filled with particles, each a facet of the head with its own depth\n"
            "// and normal, thin seams between them and lit rims; colour from the reference. The eye apertures are built by\n"
            f"// clu-avatar.js. 10 bytes a particle: grid x, grid y (of {G}), depth, normal x, normal y, region (0-10 the face, 20 the\n"
            f"// grin), edge (1 a plate edge, 2 a panel line), r, g, b. {len(arr)} particles: {face} face ({rims} on plate edges, {lines} on panel lines), {grins} grin. Regions: {', '.join(REGIONS)}.\n"
            f"(() => {{ window.Roamie = window.Roamie ?? {{}}; window.Roamie.CLU_HEAD = {{ grid: {G}, stride: 10, regions: {REGIONS!r}, data: '{b64}' }}; }})();\n")
print(len(arr), 'face', face, 'rims', rims, 'panel lines', lines, 'grin', grins)
