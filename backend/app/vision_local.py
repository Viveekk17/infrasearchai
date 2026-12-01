"""Built-in image engine (no API key needed).

Classical computer vision with Pillow + NumPy:
- quality gate: exposure, contrast, blur (variance of Laplacian)
- EXIF GPS extraction and timestamp
- scene composition: sky, vegetation, bare soil, grey/metal, rust and damp-stain ratios
- structure box from non-sky, non-ground mask
- edge orientation profile: horizontal edge bands -> floor estimate, window rhythm
- property-type scoring, construction guess and condition score (1-5)
It is deliberately transparent: every output carries the measurements behind it.
"""
from __future__ import annotations

import io
from datetime import datetime

import numpy as np
from PIL import ExifTags, Image, ImageOps

ENGINE = "local"


def _gps(img: Image.Image) -> dict | None:
    try:
        exif = img.getexif()
        gps = exif.get_ifd(0x8825)
        if not gps:
            return None
        tag = {ExifTags.GPSTAGS.get(k, k): v for k, v in gps.items()}

        def conv(v, ref):
            d, m, s = (float(x) for x in v)
            out = d + m / 60 + s / 3600
            return -out if ref in ("S", "W") else out

        return {"lat": round(conv(tag["GPSLatitude"], tag.get("GPSLatitudeRef", "N")), 6),
                "lon": round(conv(tag["GPSLongitude"], tag.get("GPSLongitudeRef", "E")), 6)}
    except Exception:
        return None


def _taken(img: Image.Image) -> str | None:
    try:
        v = img.getexif().get(0x0132)
        return datetime.strptime(v, "%Y:%m:%d %H:%M:%S").date().isoformat() if v else None
    except Exception:
        return None


def _laplacian_var(g: np.ndarray) -> float:
    lap = -4 * g[1:-1, 1:-1] + g[:-2, 1:-1] + g[2:, 1:-1] + g[1:-1, :-2] + g[1:-1, 2:]
    return float(lap.var())


def _box(mask: np.ndarray) -> list[float] | None:
    ys, xs = np.where(mask)
    if len(xs) < mask.size * 0.01:
        return None
    h, w = mask.shape
    x0, x1 = np.percentile(xs, [3, 97])
    y0, y1 = np.percentile(ys, [3, 97])
    return [round(x0 / w * 100, 1), round(y0 / h * 100, 1), round((x1 - x0) / w * 100, 1), round((y1 - y0) / h * 100, 1)]


def analyze_one(data: bytes) -> dict:
    img = Image.open(io.BytesIO(data))
    gps, taken = _gps(img), _taken(img)
    img = ImageOps.exif_transpose(img).convert("RGB")
    w0, h0 = img.size
    img.thumbnail((480, 480))
    a = np.asarray(img).astype(np.float32) / 255.0
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    mx, mn = a.max(-1), a.min(-1)
    sat = (mx - mn) / (mx + 1e-6)
    gray = 0.299 * r + 0.587 * g + 0.114 * b
    H, W = gray.shape

    brightness = float(gray.mean())
    contrast = float(gray.std())
    sharp = _laplacian_var(gray) * 1e4

    sky = (b > r + 0.04) & (b > g - 0.02) & (gray > 0.45)
    sky[int(H * 0.7):] = False
    veg = (g > r + 0.03) & (g > b + 0.02) & (sat > 0.18)
    soil = (r > g) & (g > b) & (sat > 0.15) & (sat < 0.6) & (gray > 0.25) & (gray < 0.75)
    metal = (sat < 0.12) & (gray > 0.35) & (gray < 0.85)
    rust = (r > g + 0.12) & (g > b) & (sat > 0.35) & (gray < 0.6)
    damp = (gray < 0.28) & (sat < 0.25)

    lower = slice(int(H * 0.55), H)
    ratios = {
        "sky": float(sky.mean()), "vegetation": float(veg.mean()), "soil": float(soil[lower].mean()),
        "grey_metal": float(metal.mean()), "rust": float(rust.mean()), "damp_stain": float(damp.mean()),
    }

    gy = np.abs(np.diff(gray, axis=0))[:, :-1]
    gx = np.abs(np.diff(gray, axis=1))[:-1, :]
    horiz_energy, vert_energy = float(gy.mean()), float(gx.mean())
    edge_density = float(((gx + gy) > 0.12).mean())

    structure = ~sky & ~veg
    structure[int(H * 0.92):] = False
    box = _box(structure)

    # floors: dominant vertical period of horizontal edges inside the structure box (autocorrelation)
    row_profile = (gy > 0.10).mean(1)
    if box:
        y0, y1 = int(box[1] / 100 * H), int((box[1] + box[3]) / 100 * H)
        prof = row_profile[y0:max(y0 + 2, y1)]
    else:
        prof = row_profile
    peaks = 0
    if len(prof) > 24:
        x = prof - prof.mean()
        ac = np.correlate(x, x, "full")[len(x) - 1:]
        ac = ac / (ac[0] + 1e-9)
        lo, hi = max(6, H // 60), len(x) // 2
        if hi > lo:
            lag = lo + int(np.argmax(ac[lo:hi]))
            if ac[lag] > 0.25:
                peaks = int(round(len(x) / lag))
    tall = (box[3] / max(box[2], 1)) if box else 0.0
    mid = structure[int(H * 0.3):int(H * 0.7)]
    struct_mid = float(mid.mean()) if mid.size else 0.0
    struct_px = max(1, int(structure.sum()))
    rust_rel = float((rust & structure).sum()) / struct_px
    damp_rel = float((damp & structure).sum()) / struct_px

    # property-type scores
    s = {
        "plot": (1.2 * ratios["soil"] + 1.0 * ratios["vegetation"]) * (1 - struct_mid) - 1.2 * edge_density + (0.25 if struct_mid < 0.35 else 0),
        "shed": 1.6 * ratios["grey_metal"] + (0.35 if 0.0 < tall < 0.6 else 0) + 0.4 * struct_mid - 0.04 * peaks,
        "flat": 0.06 * min(peaks, 14) + (0.45 if tall > 1.0 else 0) + 0.6 * edge_density + 0.2 * struct_mid,
        "building": 0.04 * min(peaks, 8) + (0.3 if 0.6 <= tall <= 1.1 else 0) + 0.5 * edge_density + 0.3 * struct_mid,
    }
    ex = np.exp(np.array(list(s.values())) * 3)
    probs = dict(zip(s, (ex / ex.sum()).round(3).tolist()))
    ptype = max(probs, key=probs.get)

    defect = 10 * rust_rel + 3 * damp_rel + (0.1 if edge_density > 0.35 else 0)
    condition = float(np.clip(4.6 - defect * 5, 1.5, 5.0))

    if ptype == "shed":
        construction = "sheet" if ratios["rust"] > 0.02 or ratios["grey_metal"] < 0.15 else "peb"
    elif ptype == "building":
        construction = "loadbearing" if peaks <= 2 and edge_density < 0.12 else "rcc_com"
    else:
        construction = "rcc_res"

    floors_est = int(np.clip(peaks, 1, 30)) if ptype in ("flat", "building") else (1 if ptype == "shed" else 0)

    quality = []
    if min(w0, h0) < 480:
        quality.append("Low resolution")
    if sharp < 6:
        quality.append("Looks blurred")
    if brightness < 0.18:
        quality.append("Too dark")
    if brightness > 0.88:
        quality.append("Over-exposed")
    if contrast < 0.07:
        quality.append("Very low contrast")

    detections = []
    if box:
        detections.append({"label": {"shed": "Industrial structure", "plot": "Open land", "flat": "Residential tower",
                                     "building": "Building mass"}[ptype], "conf": probs[ptype], "box": box})
    if ratios["rust"] > 0.008:
        rb = _box(rust)
        if rb:
            detections.append({"label": "Rust / corrosion", "conf": round(min(0.95, 0.5 + ratios["rust"] * 10), 2), "box": rb})
    if ratios["damp_stain"] > 0.03:
        db = _box(damp & structure)
        if db:
            detections.append({"label": "Damp / dark staining", "conf": round(min(0.9, 0.45 + ratios["damp_stain"] * 3), 2), "box": db})
    if ratios["vegetation"] > 0.08:
        vb = _box(veg)
        if vb:
            detections.append({"label": "Vegetation", "conf": round(min(0.95, 0.5 + ratios["vegetation"]), 2), "box": vb})

    return {
        "engine": ENGINE, "ptype": ptype, "ptype_probs": probs, "construction": construction,
        "condition": round(condition, 1), "floors_est": floors_est, "age_band": None,
        "quality_issues": quality, "gps": gps, "taken_on": taken, "size": [w0, h0],
        "detections": detections,
        "measurements": {k: round(v, 3) for k, v in {**ratios, "edge_density": edge_density,
                         "sharpness": sharp, "brightness": brightness, "horizontal_bands": peaks}.items()},
        "observations": _observations(ptype, ratios, condition, peaks),
    }


def _observations(ptype, ratios, condition, peaks) -> list[str]:
    obs = []
    if ratios["rust"] > 0.01:
        obs.append("Visible corrosion on metal surfaces")
    if ratios["damp_stain"] > 0.05:
        obs.append("Dark staining that may indicate seepage")
    if ratios["vegetation"] > 0.25:
        obs.append("Heavy vegetation around the site")
    if ptype in ("flat", "building") and peaks:
        obs.append(f"About {peaks} storeys visible from facade rhythm")
    if condition >= 4.2:
        obs.append("Surfaces look well maintained")
    return obs or ["No significant defects detected"]


def aggregate(results: list[dict], declared: str | None) -> dict:
    """Combine per-photo results; the user's declared type is a strong prior."""
    if not results:
        return {}
    probs = {k: float(np.mean([r["ptype_probs"].get(k, 0) for r in results])) for k in results[0]["ptype_probs"]}
    if declared in probs:  # the owner knows their property: strong prior, photos can still overrule
        probs[declared] *= 2.5
    tot = sum(probs.values())
    probs = {k: round(v / tot, 3) for k, v in probs.items()}
    ptype = max(probs, key=probs.get)
    # attributes come from the photos that actually show this property type
    same = [r for r in results if r["ptype"] == ptype] or results
    odd = len(results) - len([r for r in results if r["ptype"] == ptype])
    cons = [r["construction"] for r in same]
    gps = next((r["gps"] for r in results if r.get("gps")), None)
    issues = {q for r in results for q in r["quality_issues"]}
    if odd and len(results) > 1:
        issues.add(f"{odd} of {len(results)} photos look like a different kind of property")
    return {
        "engine": ENGINE, "ptype": ptype, "ptype_probs": probs,
        "declared_type_match": (declared == ptype) if declared else None,
        "construction": max(set(cons), key=cons.count),
        "condition": round(float(np.mean([r["condition"] for r in same])), 1),
        "floors_est": {"shed": 1, "plot": 0}.get(ptype, int(max(r["floors_est"] for r in same))),
        "age_band": None,
        "gps": gps,
        "quality_issues": sorted(issues),
        "observations": list(dict.fromkeys(o for r in same for o in r["observations"]))[:6],
        "confidence": round(max(probs.values()), 2),
    }
