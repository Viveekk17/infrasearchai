"""Bake the "Living Nashik" drone scene from open data.

Inputs (cached by fetch_dem.py / fetch_osm.py):
  - Terrarium elevation tiles (AWS Terrain Tiles: SRTM, etc.)
  - OpenStreetMap layers (© OpenStreetMap contributors, ODbL)
Outputs -> frontend/public/geo/
  meta.json        projection + lens + grid metadata, attribution
  terrain.bin      Uint16 elevation (m) on the mesh grid
  outer.jpg        synthetic aerial albedo, whole valley
  core.jpg         synthetic aerial albedo, city core (high-res)
  outer_glow.jpg / core_glow.jpg   night-light intensity
  buildings.bin    instanced buildings  (int16 x,z | u8 w,d,h,rot,type,var)
  trees.bin        instanced trees      (int16 x,z | u8 size,var)
  features.json    highways, rail, rivers, water polygons (world coords)

World units are kilometres inside a focus lens: true scale within R0 km of the city
centre, smoothly compressed beyond it so the hills and Sinnar fit in one frame.
"""
from __future__ import annotations

import json
import math
import struct
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).parent
CACHE = ROOT / "cache"
OUT = ROOT.parent.parent / "frontend" / "public" / "geo"
OUT.mkdir(parents=True, exist_ok=True)

# ---------------- projection + focus lens ----------------
LON0, LAT0 = 73.79, 19.995
KX = 111.32 * math.cos(math.radians(LAT0))
KZ = 110.57
R0, SQ, SK = 9.0, 0.5, 0.9
BASE_M, EXAG = 560.0, 2.6            # terrain: metres above BASE -> world units * EXAG / 1000
BEXAG = 3.0                           # building height exaggeration

def _sp(x):  # softplus with sharpness SK
    return np.log1p(np.exp(SK * x)) / SK

def lens(r):
    return r - (1 - SQ) * (_sp(r - R0) - _sp(-R0))

def lens_inv(rp):
    r = np.array(rp, dtype=np.float64)
    for _ in range(12):
        sig = 1 / (1 + np.exp(-SK * (r - R0)))
        r = r - (lens(r) - rp) / (1 - (1 - SQ) * sig)
    return r

def fwd(lon, lat):
    dx = (np.asarray(lon) - LON0) * KX
    dz = (LAT0 - np.asarray(lat)) * KZ
    r = np.hypot(dx, dz)
    s = np.where(r > 1e-9, lens(r) / np.maximum(r, 1e-9), 1.0)
    return dx * s, dz * s

def inv(x, z):
    rp = np.hypot(x, z)
    r = lens_inv(rp)
    s = np.where(rp > 1e-9, r / np.maximum(rp, 1e-9), 1.0)
    return LON0 + x * s / KX, LAT0 - z * s / KZ

# ---------------- elevation mosaic ----------------
Z = 12
tiles = sorted((CACHE / "dem").glob(f"{Z}_*_*.png"))
txs = sorted({int(p.stem.split("_")[1]) for p in tiles}); tys = sorted({int(p.stem.split("_")[2]) for p in tiles})
X0, Y0 = txs[0], tys[0]
mosaic = np.zeros((len(tys) * 256, len(txs) * 256), dtype=np.float32)
for p in tiles:
    _, x, y = p.stem.split("_")
    a = np.asarray(Image.open(p).convert("RGB")).astype(np.float32)
    e = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    mosaic[(int(y) - Y0) * 256:(int(y) - Y0 + 1) * 256, (int(x) - X0) * 256:(int(x) - X0 + 1) * 256] = e
mosaic = np.maximum(mosaic, 300)

def elev(lon, lat):
    n = 2 ** Z
    px = ((np.asarray(lon) + 180) / 360 * n - X0) * 256 - 0.5
    lr = np.radians(np.asarray(lat))
    py = ((1 - np.log(np.tan(lr) + 1 / np.cos(lr)) / np.pi) / 2 * n - Y0) * 256 - 0.5
    px = np.clip(px, 0, mosaic.shape[1] - 1.001); py = np.clip(py, 0, mosaic.shape[0] - 1.001)
    x0 = np.floor(px).astype(int); y0 = np.floor(py).astype(int); fx = px - x0; fy = py - y0
    m = mosaic
    return (m[y0, x0] * (1 - fx) * (1 - fy) + m[y0, x0 + 1] * fx * (1 - fy)
            + m[y0 + 1, x0] * (1 - fx) * fy + m[y0 + 1, x0 + 1] * fx * fy)

# ---------------- extents ----------------
XMIN, XMAX, ZMIN, ZMAX = -24.0, 26.0, -21.0, 23.0
CORE = 11.0                                  # core texture covers [-CORE, CORE]^2
NX, NZ = 361, 317

# ---------------- world-consistent value noise ----------------
def hash2(i, j, seed):
    return np.modf(np.sin(i * 127.1 + j * 311.7 + seed * 74.7) * 43758.5453)[0] % 1.0

def vnoise(x, z, freq, seed=0):
    u, v = x * freq, z * freq
    i, j = np.floor(u), np.floor(v); fu, fv = u - i, v - j
    fu = fu * fu * (3 - 2 * fu); fv = fv * fv * (3 - 2 * fv)
    a, b = hash2(i, j, seed), hash2(i + 1, j, seed)
    c, d = hash2(i, j + 1, seed), hash2(i + 1, j + 1, seed)
    return (a * (1 - fu) + b * fu) * (1 - fv) + (c * (1 - fu) + d * fu) * fv

def fbm(x, z, freq, oct=4, seed=0):
    s, amp, tot = 0.0, 0.5, 0.0
    for k in range(oct):
        s = s + amp * vnoise(x, z, freq * 2 ** k, seed + k * 13)
        tot += amp; amp *= 0.5
    return s / tot

# ---------------- OSM parsing ----------------
def load(name):
    return json.load(open(CACHE / name))["elements"]

def join_rings(ways):
    """Assemble multipolygon member ways into closed rings."""
    segs = [list(w) for w in ways if len(w) >= 2]
    rings = []
    while segs:
        ring = segs.pop(0)
        changed = True
        while changed and ring[0] != ring[-1]:
            changed = False
            for k, s in enumerate(segs):
                if s[0] == ring[-1]: ring += s[1:]
                elif s[-1] == ring[-1]: ring += s[::-1][1:]
                elif s[-1] == ring[0]: ring = s[:-1] + ring
                elif s[0] == ring[0]: ring = s[::-1][:-1] + ring
                else: continue
                segs.pop(k); changed = True; break
        if len(ring) >= 4:
            rings.append(ring)
    return rings

polys = {k: [] for k in ("water", "urban", "industrial", "forest", "scrub", "park", "farm", "vine", "quarry", "rock", "airport")}
lines = {k: [] for k in ("motorway", "trunk", "primary", "secondary", "minor", "rail", "river", "canal", "runway")}
named = {}

def geom(e):
    return [(p["lon"], p["lat"]) for p in e.get("geometry", []) if p]

for e in load("osm_main.json") + load("osm_core.json"):
    t = e.get("tags", {})
    if e["type"] == "relation":
        outers = [[(p["lon"], p["lat"]) for p in m.get("geometry", []) if p] for m in e.get("members", []) if m.get("role") == "outer"]
        rings = join_rings([[tuple(q) for q in w] for w in outers])
        if t.get("natural") == "water" or t.get("landuse") == "reservoir":
            polys["water"] += rings
            if t.get("name"): named[t["name"]] = rings
        elif t.get("landuse") in ("residential", "commercial"): polys["urban"] += rings
        elif t.get("landuse") == "industrial": polys["industrial"] += rings
        elif t.get("landuse") == "forest": polys["forest"] += rings
        continue
    g = geom(e)
    if len(g) < 2:
        continue
    closed = g[0] == g[-1] and len(g) >= 4
    hw, lu, nat = t.get("highway"), t.get("landuse"), t.get("natural")
    if hw in ("motorway", "motorway_link"): lines["motorway"].append((g, t))
    elif hw in ("trunk", "trunk_link"): lines["trunk"].append((g, t))
    elif hw in ("primary", "primary_link"): lines["primary"].append((g, t))
    elif hw == "secondary": lines["secondary"].append((g, t))
    elif hw: lines["minor"].append((g, t))
    elif t.get("railway") == "rail": lines["rail"].append((g, t))
    elif t.get("waterway") == "river": lines["river"].append((g, t))
    elif t.get("waterway") == "canal": lines["canal"].append((g, t))
    elif t.get("aeroway") == "runway": lines["runway"].append((g, t))
    elif closed:
        if nat == "water" or lu == "reservoir": polys["water"].append(g)
        elif lu in ("residential", "commercial", "retail"): polys["urban"].append(g)
        elif lu in ("industrial", "military", "railway"): polys["industrial"].append(g)
        elif lu == "forest" or nat == "wood": polys["forest"].append(g)
        elif nat == "scrub": polys["scrub"].append(g)
        elif nat == "bare_rock": polys["rock"].append(g)
        elif lu == "quarry": polys["quarry"].append(g)
        elif lu in ("farmland", "meadow", "orchard"): polys["farm"].append(g)
        elif lu == "vineyard": polys["vine"].append(g)
        elif t.get("leisure") or lu in ("grass", "recreation_ground"): polys["park"].append(g)
        elif t.get("aeroway") == "aerodrome": polys["airport"].append(g)

print({k: len(v) for k, v in polys.items()}, {k: len(v) for k, v in lines.items()})

# ---------------- rasterization helpers ----------------
class Canvas:
    def __init__(self, x0, x1, z0, z1, w, h):
        self.x0, self.x1, self.z0, self.z1, self.w, self.h = x0, x1, z0, z1, w, h
        self.ppu = w / (x1 - x0)  # pixels per world unit

    def px(self, pts):
        lon = np.array([p[0] for p in pts]); lat = np.array([p[1] for p in pts])
        x, z = fwd(lon, lat)
        return list(zip(((x - self.x0) / (self.x1 - self.x0) * self.w).tolist(),
                        ((z - self.z0) / (self.z1 - self.z0) * self.h).tolist()))

    def mask(self):
        return Image.new("L", (self.w, self.h), 0)

    def fill(self, img, rings, val=255):
        d = ImageDraw.Draw(img)
        for r in rings:
            p = self.px(r)
            if len(p) >= 3:
                d.polygon(p, fill=val)
        return img

    def stroke(self, img, items, width_units, val=255):
        d = ImageDraw.Draw(img)
        wpx = max(1, int(round(width_units * self.ppu)))
        for g, _t in items:
            d.line(self.px(g), fill=val, width=wpx, joint="curve")
        return img

    def grid(self):
        xs = self.x0 + (np.arange(self.w) + 0.5) / self.w * (self.x1 - self.x0)
        zs = self.z0 + (np.arange(self.h) + 0.5) / self.h * (self.z1 - self.z0)
        return np.meshgrid(xs, zs)

def arr(img, blur=0):
    if blur:
        img = img.filter(ImageFilter.GaussianBlur(blur))
    return np.asarray(img).astype(np.float32) / 255.0

def rgb(*c):
    return np.array(c, dtype=np.float32) / 255.0

# ---------------- albedo synthesis ----------------
SUN = np.array([0.55, 0.62, 0.56]); SUN /= np.linalg.norm(SUN)   # from the east-south-east, morning

def synth(cv: Canvas, label: str, save: bool = True):
    X, Zc = cv.grid()
    lon, lat = inv(X, Zc)
    el = elev(lon, lat)
    y = (el - BASE_M) / 1000 * EXAG
    du = (cv.x1 - cv.x0) / cv.w
    gz, gx = np.gradient(y, du, du)
    nrm = np.stack([-gx, np.ones_like(y), -gz], -1)
    nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True)
    shade = np.clip((nrm * SUN).sum(-1), 0, 1)
    slope = np.sqrt(gx ** 2 + gz ** 2)

    m = {k: cv.fill(cv.mask(), v) for k, v in polys.items()}
    roads_major = cv.stroke(cv.mask(), lines["motorway"] + lines["trunk"], 0.045)
    roads_major = cv.stroke(roads_major, lines["primary"], 0.032)
    roads_major = cv.stroke(roads_major, lines["secondary"], 0.024)
    roads_minor = cv.stroke(cv.mask(), lines["minor"], 0.011)
    rail = cv.stroke(cv.mask(), lines["rail"], 0.012)
    river = cv.stroke(cv.mask(), lines["river"], 0.07)
    river = cv.stroke(river, lines["canal"], 0.02)
    runway = cv.stroke(cv.mask(), lines["runway"], 0.05)
    water = np.maximum(arr(m["water"]), arr(river))

    # urban fabric: mapped residential land + dense street network
    street_density = arr(roads_minor, blur=max(2, int(0.18 * cv.ppu)))
    urban = np.clip(np.maximum(arr(m["urban"], blur=2) * 0.85, street_density * 3.2), 0, 1)
    industrial = arr(m["industrial"], blur=1)
    forest = np.maximum(arr(m["forest"], blur=2), arr(m["park"], blur=1) * 0.8)
    scrub = arr(m["scrub"], blur=2)
    farm_explicit = arr(m["farm"], blur=1)
    vine = arr(m["vine"], blur=1)

    # ---- base land: dry post-monsoon plateau, greener near water, rock on slopes ----
    n1 = fbm(X, Zc, 0.35, 4, 1); n2 = fbm(X, Zc, 2.5, 3, 7)
    near_water = arr(Image.fromarray((water * 255).astype(np.uint8)), blur=max(3, int(0.35 * cv.ppu)))
    moist = np.clip(n1 * 0.8 + near_water * 1.6 - 0.25, 0, 1)
    col = (rgb(176, 156, 116) * (1 - moist)[..., None] + rgb(122, 134, 84) * moist[..., None])
    col *= (0.88 + 0.24 * n2)[..., None]

    # ---- farmland patchwork + vineyards (rural, flat) ----
    # parcels: irregular ~0.9 km blocks, each with its own constant field orientation (no shear far from origin)
    P = 0.9
    wx = X + (fbm(X, Zc, 0.8, 2, 3) - 0.5) * 0.45
    wz = Zc + (fbm(X, Zc, 0.8, 2, 4) - 0.5) * 0.45
    pi_, pj_ = np.floor(wx / P), np.floor(wz / P)
    ang = (hash2(pi_, pj_, 3) - 0.5) * 1.4
    ca, sa = np.cos(ang), np.sin(ang)
    lx, lz = X - (pi_ + 0.5) * P, Zc - (pj_ + 0.5) * P
    u = lx * ca - lz * sa; v = lx * sa + lz * ca
    cw = 0.09 + 0.07 * hash2(pi_, pj_, 6); ch = 0.06 + 0.04 * hash2(pi_, pj_, 8)
    iu, iv = np.floor(u / cw) + pi_ * 101, np.floor(v / ch) + pj_ * 131
    h = hash2(iu, iv, 5)
    pal = np.stack([rgb(118, 142, 78), rgb(150, 162, 96), rgb(172, 152, 104), rgb(104, 122, 70),
                    rgb(190, 172, 122), rgb(84, 112, 66), rgb(138, 150, 88), rgb(160, 136, 96)])
    fc = pal[(h * len(pal)).astype(int) % len(pal)]
    fc = fc * (0.9 + 0.2 * hash2(iu, iv, 9))[..., None]
    fu, fvv = (u / cw) % 1, (v / ch) % 1
    edge = np.minimum(np.minimum(fu, 1 - fu) * cw, np.minimum(fvv, 1 - fvv) * ch)
    px_u = (cv.x1 - cv.x0) / cv.w                                   # world units per pixel
    fc = fc * np.where(edge < max(0.0045, px_u * 0.6), 0.8, 1.0)[..., None]   # hedges ~1px, never sub-pixel
    is_vine = (hash2(iu, iv, 21) > 0.82) | (vine > 0.5)
    vc = rgb(70, 98, 58) * (0.9 + 0.2 * n2)[..., None]
    if px_u < 0.015:                                                 # rows only where the texture can resolve them
        rows = hash2(np.floor(v / (px_u * 3.2)), iu, 23) > 0.45
        vc = np.where(rows[..., None], vc, vc * 0.78)
    fc = np.where(is_vine[..., None], vc, fc)
    rural = (1 - urban) * (1 - industrial) * (1 - forest) * np.clip(1 - (slope - 0.10) * 9, 0, 1)
    rural *= np.clip(1 - (y - 0.38) * 5, 0, 1)                    # not on hilltops
    fieldness = np.clip(rural * (0.55 + 0.6 * fbm(X, Zc, 0.6, 2, 11)) + farm_explicit, 0, 1)
    col = col * (1 - fieldness[..., None]) + fc * fieldness[..., None]

    # ---- hills: basalt rock + dry grass + scrub ----
    hill = np.clip((slope - 0.08) * 6 + (y - 0.3) * 1.5, 0, 1)
    rock = np.clip((slope - 0.35) * 3, 0, 1)
    hc = rgb(132, 120, 94) * (0.85 + 0.3 * n2)[..., None]
    hc = hc * (1 - rock[..., None]) + rgb(84, 78, 70) * rock[..., None]
    hc = np.where((fbm(X, Zc, 1.4, 3, 17) > 0.55)[..., None], rgb(96, 110, 70), hc)
    col = col * (1 - hill[..., None]) + hc * hill[..., None]
    col = col * (1 - scrub[..., None] * 0.7) + rgb(112, 118, 78) * scrub[..., None] * 0.7
    tex = (fbm(X, Zc, 9, 2, 31) > 0.5)
    fcol = np.where(tex[..., None], rgb(58, 82, 52), rgb(78, 102, 62))
    col = col * (1 - forest[..., None]) + fcol * forest[..., None]

    # ---- urban roof mosaic ----
    bu, bv = np.floor(X / 0.028), np.floor(Zc / 0.028)
    hb = hash2(bu, bv, 41)
    roof = np.stack([rgb(196, 190, 180), rgb(176, 168, 156), rgb(214, 206, 190), rgb(158, 118, 98),
                     rgb(150, 150, 152), rgb(186, 176, 160), rgb(120, 140, 168), rgb(204, 196, 184)])
    rc = roof[(hb * len(roof)).astype(int) % len(roof)] * (0.88 + 0.18 * hash2(bu, bv, 43))[..., None]
    gap = (((X / 0.028) % 1) < 0.14) | (((Zc / 0.028) % 1) < 0.14)
    rc = np.where(gap[..., None], rgb(120, 114, 106), rc)
    fine = (cv.x1 - cv.x0) / cv.w < 0.006
    if fine:   # ground between houses at 2 m/px: dusty concrete, courtyards, worn patches
        g1 = fbm(X, Zc, 40, 3, 47); g2 = fbm(X, Zc, 150, 2, 49)
        rc = rgb(178, 170, 156) * (0.86 + 0.2 * g1)[..., None] * (0.94 + 0.1 * g2)[..., None]
        rc = np.where((g1 > 0.68)[..., None], rgb(150, 142, 128), rc)
    col = col * (1 - urban[..., None]) + rc * urban[..., None]
    ic = np.where((hash2(np.floor(X / 0.06), np.floor(Zc / 0.04), 51) > 0.85)[..., None], rgb(108, 128, 150), rgb(164, 164, 160))
    ic = ic * (0.88 + 0.2 * hash2(np.floor(X / 0.06), np.floor(Zc / 0.04), 53))[..., None]
    ic = np.where(((((X / 0.06) % 1) < 0.1) | (((Zc / 0.04) % 1) < 0.12))[..., None], rgb(112, 110, 106), ic)
    col = col * (1 - industrial[..., None] * 0.9) + ic * industrial[..., None] * 0.9
    for k, c in (("quarry", (196, 186, 166)), ("rock", (110, 104, 96)), ("airport", (150, 152, 120))):
        mk = arr(m[k], blur=1)[..., None]
        col = col * (1 - mk) + rgb(*c) * mk

    # ---- linework ----
    if fine:
        mn = arr(roads_minor)[..., None]
        col = col * (1 - mn * 0.92) + rgb(86, 85, 86) * mn * 0.92
    else:
        mn = arr(roads_minor)[..., None] * urban[..., None]
        col = col * (1 - mn * 0.85) + rgb(104, 100, 96) * mn * 0.85
    rl = arr(rail)[..., None]
    col = col * (1 - rl) + rgb(96, 84, 76) * rl
    rw = arr(runway)[..., None]
    col = col * (1 - rw) + rgb(84, 86, 90) * rw
    mj = arr(roads_major)[..., None]
    col = col * (1 - mj) + rgb(78, 78, 82) * mj
    wt = water[..., None]
    col = col * (1 - wt) + rgb(52, 92, 96) * wt

    if label == "core" and __import__("os").environ.get("BAKE_DEBUG"):
        Image.fromarray((shade * 255).astype(np.uint8)).resize((1024, 1024)).save(CACHE / "dbg_shade.png")
        Image.fromarray((np.clip(fc, 0, 1) * 255).astype(np.uint8)).resize((1024, 1024)).save(CACHE / "dbg_fields.png")
        Image.fromarray((np.clip((y - y.min()) / (np.ptp(y) + 1e-9), 0, 1) * 255).astype(np.uint8)).resize((1024, 1024)).save(CACHE / "dbg_height.png")
    # ---- lighting: hillshade + subtle ambient occlusion in valleys ----
    col *= (0.52 + 0.62 * shade)[..., None]
    col = np.clip(col, 0, 1)
    if save:
        Image.fromarray((col * 255).astype(np.uint8)).save(OUT / f"{label}.jpg", quality=86, optimize=True)

    # ---- night glow: sodium streets + city blocks + industrial floodlights ----
    glow = np.clip(urban * (0.45 + 0.55 * hb) * 0.75 + arr(roads_minor) * urban * 0.6
                   + arr(roads_major) * 0.95 + industrial * 0.55 * (hash2(bu, bv, 61) > 0.4), 0, 1)
    glow *= (1 - water)
    gimg = Image.fromarray((glow * 255).astype(np.uint8))
    if label != "core":
        gimg = gimg.resize((cv.w // 2, cv.h // 2), Image.BILINEAR)
    gimg.save(OUT / f"{label}_glow.jpg", quality=84, optimize=True)

    return {"urban": urban, "industrial": industrial, "forest": forest, "scrub": scrub, "water": water,
            "major": arr(roads_major), "minor": arr(roads_minor),
            "roads": np.clip(arr(roads_major) + arr(roads_minor) + arr(rail), 0, 1), "slope": slope, "y": y,
            "fieldness": fieldness, "canvas": cv, "col": col, "label": label}

SHADOW = np.array([-0.85, -0.52]); SHADOW /= np.linalg.norm(SHADOW)   # away from the morning sun (east-south-east)
SHADOW_LEN = 1.7                                                         # horizontal length per unit of height

def hull(points):
    pts = sorted(set(points))
    if len(pts) < 3:
        return pts
    def cross(o, a, b): return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    lo, hi = [], []
    for p_ in pts:
        while len(lo) >= 2 and cross(lo[-2], lo[-1], p_) <= 0: lo.pop()
        lo.append(p_)
    for p_ in reversed(pts):
        while len(hi) >= 2 and cross(hi[-2], hi[-1], p_) <= 0: hi.pop()
        hi.append(p_)
    return lo[:-1] + hi[:-1]

def bake_shadows(src, X, Zc, w, d, hw, ang):
    """Sun shadows of the 3D buildings painted onto the ground texture, then save it."""
    cv = src["canvas"]
    mask = Image.new("L", (cv.w, cv.h), 0); dr = ImageDraw.Draw(mask)
    s2p = cv.w / (cv.x1 - cv.x0)
    for i in range(len(X)):
        ca, sa = math.cos(ang[i]), math.sin(ang[i])
        ex, ez = (ca * w[i] / 2, -sa * w[i] / 2), (sa * d[i] / 2, ca * d[i] / 2)
        cs = [(X[i] + sx * ex[0] + sz * ez[0], Zc[i] + sx * ex[1] + sz * ez[1]) for sx, sz in ((1, 1), (1, -1), (-1, -1), (-1, 1))]
        L = hw[i] * SHADOW_LEN
        cs += [(x_ + SHADOW[0] * L, z_ + SHADOW[1] * L) for x_, z_ in cs]
        poly = [((x_ - cv.x0) * s2p, (z_ - cv.z0) * s2p) for x_, z_ in hull(cs)]
        if len(poly) >= 3:
            dr.polygon(poly, fill=255)
    m = np.asarray(mask.filter(ImageFilter.GaussianBlur(1.2))).astype(np.float32)[..., None] / 255
    col = src["col"] * (1 - 0.42 * m) + rgb(60, 66, 84) * 0.42 * m * 0.35
    Image.fromarray((np.clip(col, 0, 1) * 255).astype(np.uint8)).save(OUT / f"{src['label']}.jpg", quality=86, optimize=True)

outer = synth(Canvas(XMIN, XMAX, ZMIN, ZMAX, 2048, 1802), "outer")
core = synth(Canvas(-CORE, CORE, -CORE, CORE, 2048, 2048), "core", save=False)
print("textures done")

# ---------------- terrain grid ----------------
gx = np.linspace(XMIN, XMAX, NX); gz = np.linspace(ZMIN, ZMAX, NZ)
GX, GZ = np.meshgrid(gx, gz)
glon, glat = inv(GX, GZ)
gel = elev(glon, glat)
(OUT / "terrain.bin").write_bytes(np.clip(gel, 0, 65535).astype("<u2").tobytes())

# ---------------- instances ----------------
rng = np.random.default_rng(42)
TOWN = [  # (lat, lon, max floors) - taller stock on the premium corridors
    (20.006, 73.765, 15), (20.000, 73.780, 12), (19.973, 73.790, 11), (19.966, 73.781, 10),
    (19.953, 73.836, 9), (20.003, 73.795, 6), (19.958, 73.748, 8), (20.006, 73.740, 6),
]
tw = [(*fwd(lo, la), f) for la, lo, f in TOWN]

def sample(layer, cv, x, z):
    px = ((x - cv.x0) / (cv.x1 - cv.x0) * cv.w).astype(int).clip(0, cv.w - 1)
    pz = ((z - cv.z0) / (cv.z1 - cv.z0) * cv.h).astype(int).clip(0, cv.h - 1)
    return layer[pz, px]

def place(src, x0, x1, z0, z1, step, skip_core):
    cv = src["canvas"]
    xs = np.arange(x0, x1, step); zs = np.arange(z0, z1, step)
    X, Zc = np.meshgrid(xs, zs); X = X.ravel(); Zc = Zc.ravel()
    X = X + (rng.random(X.size) - 0.5) * step * 0.8
    Zc = Zc + (rng.random(Zc.size) - 0.5) * step * 0.8
    if skip_core:
        keep = (np.abs(X) > CORE - 0.2) | (np.abs(Zc) > CORE - 0.2); X, Zc = X[keep], Zc[keep]
    u = sample(src["urban"], cv, X, Zc); ind = sample(src["industrial"], cv, X, Zc)
    road = sample(src["roads"], cv, X, Zc); wat = sample(src["water"], cv, X, Zc)
    slope = sample(src["slope"], cv, X, Zc)
    p = np.maximum(u ** 1.3 * 0.95, ind * 0.75)
    ok = (rng.random(X.size) < p) & (road < 0.3) & (wat < 0.2) & (slope < 0.45)
    X, Zc, u, ind = X[ok], Zc[ok], u[ok], ind[ok]
    is_ind = ind > np.maximum(u, 0.35)
    maxf = np.full(X.size, 4.0)
    for tx_, tz_, f in tw:
        d = np.hypot(X - tx_, Zc - tz_)
        maxf = np.maximum(maxf, f * np.exp(-(d / 1.6) ** 2))
    floors = 1 + np.floor(rng.random(X.size) ** 2.2 * maxf * (0.4 + 0.6 * u))
    tall = rng.random(X.size) < 0.03 * (maxf > 9)
    floors = np.where(tall, maxf + rng.integers(2, 9, X.size), floors)
    h_m = np.where(is_ind, 7 + rng.random(X.size) * 7, floors * 3.2)
    w = np.where(is_ind, 40 + rng.random(X.size) * 70, 16 + rng.random(X.size) * 26 + (floors > 6) * 10)
    d = np.where(is_ind, 30 + rng.random(X.size) * 45, 14 + rng.random(X.size) * 22 + (floors > 6) * 8)
    rot = fbm(X, Zc, 0.9, 2, 77) * 255
    typ = np.where(is_ind, 2, np.where(floors >= 8, 3, np.where(u > 0.75, 1, 0)))
    var = rng.integers(0, 256, X.size)
    return X, Zc, w, d, h_m, rot, typ, var

parts = [place(core, -CORE, CORE, -CORE, CORE, 0.052, False), place(outer, XMIN, XMAX, ZMIN, ZMAX, 0.085, True)]
cp = parts[0]
bake_shadows(core, cp[0], cp[1], cp[2] / 1000 * 1.15, cp[3] / 1000 * 1.15, cp[4] * BEXAG / 1000, (np.floor(cp[5]) / 255) * np.pi)
B = [np.concatenate([p[i] for p in parts]) for i in range(8)]
nb = B[0].size
buf = bytearray()
for i in range(nb):
    buf += struct.pack("<hhBBBBBB", int(B[0][i] * 1000), int(B[1][i] * 1000), int(min(255, B[2][i] / 2)), int(min(255, B[3][i] / 2)),
                       int(min(255, B[4][i])), int(B[5][i]) % 256, int(B[6][i]), int(B[7][i]))
(OUT / "buildings.bin").write_bytes(bytes(buf))
print("buildings", nb)

def trees(src, x0, x1, z0, z1, step, skip_core):
    cv = src["canvas"]
    xs = np.arange(x0, x1, step); zs = np.arange(z0, z1, step)
    X, Zc = np.meshgrid(xs, zs); X = X.ravel() + (rng.random(xs.size * zs.size) - 0.5) * step
    Zc = Zc.ravel() + (rng.random(X.size) - 0.5) * step
    if skip_core:
        keep = (np.abs(X) > CORE) | (np.abs(Zc) > CORE); X, Zc = X[keep], Zc[keep]
    f = sample(src["forest"], cv, X, Zc); s = sample(src["scrub"], cv, X, Zc)
    u = sample(src["urban"], cv, X, Zc); fl = sample(src["fieldness"], cv, X, Zc)
    road = sample(src["roads"], cv, X, Zc); wat = sample(src["water"], cv, X, Zc)
    slope = sample(src["slope"], cv, X, Zc)
    grove = fbm(X, Zc, 1.1, 3, 91)
    p = f * 0.9 + s * 0.35 + u * 0.06 + fl * 0.035 + (grove > 0.62) * 0.25 * (1 - u) + np.clip(slope - 0.15, 0, 0.3) * 0.5 * (grove > 0.5)
    ok = (rng.random(X.size) < p) & (road < 0.2) & (wat < 0.15)
    X, Zc = X[ok], Zc[ok]
    size = 8 + rng.random(X.size) * 12
    return X, Zc, size, rng.integers(0, 256, X.size)

T = [trees(core, -CORE, CORE, -CORE, CORE, 0.045, False), trees(outer, XMIN, XMAX, ZMIN, ZMAX, 0.11, True)]
T = [np.concatenate([t[i] for t in T]) for i in range(4)]
if T[0].size > 26000:
    idx = rng.choice(T[0].size, 26000, replace=False); T = [a[idx] for a in T]
tb = bytearray()
for i in range(T[0].size):
    tb += struct.pack("<hhBB", int(T[0][i] * 1000), int(T[1][i] * 1000), int(T[2][i]), int(T[3][i]))
(OUT / "trees.bin").write_bytes(bytes(tb))
print("trees", T[0].size)

# ---------------- vector features ----------------
def rdp(pts, eps):
    if len(pts) < 3:
        return pts
    a, b = np.array(pts[0]), np.array(pts[-1]); P = np.array(pts)
    ab = b - a; L = np.hypot(*ab)
    d = np.abs(ab[0] * (P[:, 1] - a[1]) - ab[1] * (P[:, 0] - a[0])) / L if L > 1e-9 else np.hypot(*(P - a).T)
    k = int(np.argmax(d))
    if d[k] > eps:
        return rdp(pts[:k + 1], eps)[:-1] + rdp(pts[k:], eps)
    return [pts[0], pts[-1]]

def to_world(g, eps):
    x, z = fwd(np.array([p[0] for p in g]), np.array([p[1] for p in g]))
    pts = [(round(float(a), 4), round(float(b), 4)) for a, b in zip(x, z)]
    pts = rdp(pts, eps)
    return [c for p in pts for c in p]

def inside(xs, zs, pad=0.5):
    return (min(xs) < XMAX + pad and max(xs) > XMIN - pad and min(zs) < ZMAX + pad and max(zs) > ZMIN - pad)

feats = {"roads": [], "rail": [], "rivers": [], "water": []}
for cls in ("motorway", "trunk", "primary", "secondary"):
    for g, t in lines[cls]:
        w = to_world(g, 0.006)
        if inside(w[0::2], w[1::2]):
            feats["roads"].append({"c": cls, "b": 1 if t.get("bridge") == "yes" or t.get("layer", "0") not in ("0", "-1") else 0, "p": w})
for g, _t in lines["rail"]:
    feats["rail"].append(to_world(g, 0.008))
for cls in ("river", "canal"):
    for g, t in lines[cls]:
        feats["rivers"].append({"c": cls, "n": t.get("name", ""), "p": to_world(g, 0.008)})

def area(w):
    xs, zs = w[0::2], w[1::2]
    return 0.5 * abs(sum(xs[i] * zs[i - 1] - xs[i - 1] * zs[i] for i in range(len(xs))))

water = []
for r in polys["water"]:
    w = to_world(r, 0.004)
    if len(w) >= 8 and inside(w[0::2], w[1::2], 0) and area(w) > 0.0012:
        water.append(w)
water.sort(key=area, reverse=True)
feats["water"] = water[:600]
(OUT / "features.json").write_text(json.dumps(feats, separators=(",", ":")))
print("features", {k: len(v) for k, v in feats.items()})

# =====================================================================
# Per-zone high-detail layers (streamed in when the drone gets close)
# =====================================================================
import sys
sys.path.insert(0, str(ROOT.parent))
from app.zones import ZONES  # noqa: E402  (single source of truth for zone coordinates)

DH, DTEX, DGRID = 2.2, 2048, 161

def box_blur(a, r):
    if r < 1:
        return a
    for _ in range(3):
        for ax in (0, 1):
            c = np.cumsum(np.pad(a, [(r + 1, r) if k == ax else (0, 0) for k in (0, 1)], mode="edge"), axis=ax)
            if ax == 0:
                a = (c[2 * r + 1:] - c[:-2 * r - 1]) / (2 * r + 1)
            else:
                a = (c[:, 2 * r + 1:] - c[:, :-2 * r - 1]) / (2 * r + 1)
    return a

def street_angle(src):
    """Dominant street orientation from the structure tensor of the road raster (buildings face the street)."""
    R = box_blur(np.clip(src["minor"] + src["major"], 0, 1).astype(np.float64), 3)
    gz, gx = np.gradient(R)
    jxx, jzz, jxz = box_blur(gx * gx, 12), box_blur(gz * gz, 12), box_blur(gx * gz, 12)
    return 0.5 * np.arctan2(2 * jxz, jxx - jzz)

def detail(zone):
    zid = zone["id"]
    cx, cz = (float(v) for v in fwd(zone["lon"], zone["lat"]))
    cv = Canvas(cx - DH, cx + DH, cz - DH, cz + DH, DTEX, DTEX)
    src = synth(cv, f"detail_{zid}", save=False)
    ang = street_angle(src)
    near_road = box_blur(np.clip(src["minor"] + src["major"], 0, 1).astype(np.float64), 2)
    major_near = box_blur(src["major"].astype(np.float64), 10)
    near_water = box_blur(src["water"].astype(np.float64), 14)

    def grid(step):
        xs = np.arange(cx - DH + step / 2, cx + DH, step); zs = np.arange(cz - DH + step / 2, cz + DH, step)
        X, Zc = np.meshgrid(xs, zs); X = X.ravel(); Zc = Zc.ravel()
        return X + (rng.random(X.size) - 0.5) * step * 0.35, Zc + (rng.random(Zc.size) - 0.5) * step * 0.35

    rows = []
    # dense residential / commercial fabric, ~19 m plots
    X, Zc = grid(0.019)
    u, ind = sample(src["urban"], cv, X, Zc), sample(src["industrial"], cv, X, Zc)
    nr, wat, sl = sample(near_road, cv, X, Zc), sample(src["water"], cv, X, Zc), sample(src["slope"], cv, X, Zc)
    ok = (rng.random(X.size) < u ** 0.9 * 0.95) & (ind < 0.4) & (nr < 0.22) & (wat < 0.1) & (sl < 0.5)
    X, Zc, u = X[ok], Zc[ok], u[ok]
    mj = sample(major_near, cv, X, Zc)
    maxf = np.full(X.size, 4.0)
    for tx_, tz_, f in tw:
        maxf = np.maximum(maxf, f * np.exp(-(np.hypot(X - tx_, Zc - tz_) / 1.6) ** 2))
    floors = 1 + np.floor(rng.random(X.size) ** 2.0 * maxf * (0.45 + 0.55 * u))
    com = (mj > 0.08) & (rng.random(X.size) < 0.6)
    floors = np.where(com, np.maximum(floors, 3 + rng.integers(0, 6, X.size)), floors)
    tall = rng.random(X.size) < 0.025 * (maxf > 9)
    floors = np.where(tall, maxf + rng.integers(2, 8, X.size), floors)
    w = np.where(com, 18 + rng.random(X.size) * 16, 9 + rng.random(X.size) * 9)
    d = np.where(com, 14 + rng.random(X.size) * 12, 9 + rng.random(X.size) * 8)
    kind = np.where(floors >= 8, 3, np.where(com, 1, 0))
    tank = (rng.random(X.size) < np.where(floors <= 6, 0.62, 0.3)).astype(int)
    a = -sample(ang, cv, X, Zc) + (rng.random(X.size) < 0.08) * (np.pi / 2)
    rows.append((X, Zc, w, d, floors * 3.2, a, kind, tank))
    # industrial sheds, ~60 m plots
    X, Zc = grid(0.06)
    ind = sample(src["industrial"], cv, X, Zc)
    nr, wat = sample(near_road, cv, X, Zc), sample(src["water"], cv, X, Zc)
    ok = (rng.random(X.size) < ind * 0.9) & (ind >= 0.4) & (nr < 0.25) & (wat < 0.1)
    X, Zc = X[ok], Zc[ok]
    a = -sample(ang, cv, X, Zc)
    rows.append((X, Zc, 26 + rng.random(X.size) * 30, 20 + rng.random(X.size) * 24, 7 + rng.random(X.size) * 6, a,
                 np.full(X.size, 2), np.zeros(X.size, int)))
    B_ = [np.concatenate([r[i] for r in rows]) for i in range(8)]
    bake_shadows(src, B_[0], B_[1], B_[2] / 1000, B_[3] / 1000, B_[4] * BEXAG / 1000, B_[5] % np.pi)
    buf = bytearray()
    for i in range(B_[0].size):
        buf += struct.pack("<hhBBBBBBBx", int(B_[0][i] * 1000), int(B_[1][i] * 1000), int(min(255, B_[2][i] / 2)), int(min(255, B_[3][i] / 2)),
                           int(min(255, B_[4][i])), int(((B_[5][i] % np.pi) / np.pi) * 255) % 256, int(B_[6][i]), int(rng.integers(0, 256)), int(B_[7][i]))
    (OUT / f"detail_{zid}_b.bin").write_bytes(bytes(buf))

    # trees: parks, groves, river banks, gaps between houses
    X, Zc = grid(0.011)
    f, sc, uu = sample(src["forest"], cv, X, Zc), sample(src["scrub"], cv, X, Zc), sample(src["urban"], cv, X, Zc)
    fl, nw = sample(src["fieldness"], cv, X, Zc), sample(near_water, cv, X, Zc)
    nr, wat = sample(near_road, cv, X, Zc), sample(src["water"], cv, X, Zc)
    grove = fbm(X, Zc, 3.0, 3, 93)
    p = f * 0.85 + sc * 0.35 + uu * 0.05 + fl * 0.02 + np.clip(nw - 0.05, 0, 0.4) * 0.6 + (grove > 0.66) * 0.18 * (1 - uu)
    ok = (rng.random(X.size) < p) & (nr < 0.15) & (wat < 0.08)
    X, Zc = X[ok], Zc[ok]
    if X.size > 16000:
        k = rng.choice(X.size, 16000, replace=False); X, Zc = X[k], Zc[k]
    tb = bytearray()
    for i in range(X.size):
        tb += struct.pack("<hhBB", int(X[i] * 1000), int(Zc[i] * 1000), int(4 + rng.random() * 7), int(rng.integers(0, 256)))
    (OUT / f"detail_{zid}_t.bin").write_bytes(bytes(tb))

    # street lights along every road in the rect (~32 m spacing, alternating sides)
    pts = []
    for cls in ("minor", "secondary", "primary", "trunk", "motorway"):
        for g, _t in lines[cls]:
            lon = np.array([q[0] for q in g]); lat = np.array([q[1] for q in g])
            x, z = fwd(lon, lat)
            if x.max() < cx - DH or x.min() > cx + DH or z.max() < cz - DH or z.min() > cz + DH:
                continue
            for i in range(len(x) - 1):
                L = float(np.hypot(x[i + 1] - x[i], z[i + 1] - z[i]))
                if L < 1e-6:
                    continue
                nxv, nzv = -(z[i + 1] - z[i]) / L, (x[i + 1] - x[i]) / L
                n = int(L / 0.032)
                for k in range(n + 1):
                    t = k / max(1, n); side = 1 if (k + i) % 2 else -1
                    px = x[i] + (x[i + 1] - x[i]) * t + nxv * 0.006 * side
                    pz = z[i] + (z[i + 1] - z[i]) * t + nzv * 0.006 * side
                    if abs(px - cx) < DH and abs(pz - cz) < DH:
                        pts.append((px, pz))
    if len(pts) > 12000:
        pts = [pts[i] for i in rng.choice(len(pts), 12000, replace=False)]
    (OUT / f"detail_{zid}_l.bin").write_bytes(b"".join(struct.pack("<hh", int(a_ * 1000), int(b_ * 1000)) for a_, b_ in pts))

    # finer terrain patch (~27 m spacing)
    gx_ = np.linspace(cx - DH, cx + DH, DGRID); gz_ = np.linspace(cz - DH, cz + DH, DGRID)
    GX_, GZ_ = np.meshgrid(gx_, gz_)
    lo_, la_ = inv(GX_, GZ_)
    (OUT / f"detail_{zid}_h.bin").write_bytes(np.clip(elev(lo_, la_), 0, 65535).astype("<u2").tobytes())
    print("detail", zid, "buildings", B_[0].size, "trees", X.size, "lights", len(pts))
    return {"cx": round(cx, 4), "cz": round(cz, 4), "h": DH, "grid": DGRID}

details = {z["id"]: detail(z) for z in ZONES}

meta = {
    "details": details,
    "lon0": LON0, "lat0": LAT0, "kx": KX, "kz": KZ, "r0": R0, "sq": SQ, "sk": SK,
    "base": BASE_M, "exag": EXAG, "bexag": BEXAG,
    "grid": {"xmin": XMIN, "xmax": XMAX, "zmin": ZMIN, "zmax": ZMAX, "nx": NX, "nz": NZ},
    "core": CORE, "buildings": int(nb), "trees": int(T[0].size),
    "attribution": "Elevation: AWS Terrain Tiles (SRTM, Mapzen). Map data © OpenStreetMap contributors (ODbL).",
}
(OUT / "meta.json").write_text(json.dumps(meta, indent=1))
print("elevation range in grid:", float(gel.min()), float(gel.max()))
