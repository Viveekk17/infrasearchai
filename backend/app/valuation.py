"""Valuation engine: AI ensemble + sales comparison + cost + income approaches."""
from __future__ import annotations

import numpy as np

from . import ai_engine, forecast, ml
from .zones import (CAP_RATE, DEFAULT_CONSTRUCTION, PTYPE_LABEL, REPLACEMENT_COST, TYPICAL_AREA,
                    ZONE_BY_ID, nearest_zone, time_index)

WEIGHTS = {
    "plot": {"ml": 0.65, "comps": 0.35},
    "shed": {"ml": 0.40, "comps": 0.20, "cost": 0.30, "income": 0.10},
    "flat": {"ml": 0.55, "comps": 0.30, "cost": 0.05, "income": 0.10},
    "building": {"ml": 0.45, "comps": 0.25, "cost": 0.15, "income": 0.15},
}
LAND_RATIO = {"shed": 1.8, "plot": 1.0, "flat": 0.3, "building": 0.65}


def resolve_zone(zone_id: str | None, lat: float | None, lon: float | None) -> tuple[dict, float | None]:
    if zone_id and zone_id in ZONE_BY_ID:
        return ZONE_BY_ID[zone_id], None
    if lat is not None and lon is not None:
        z, d = nearest_zone(lat, lon)
        return z, round(d, 2)
    raise ValueError("Give a zone or a map location")


def comparables(z: dict, ptype: str, f: dict, now: float, k: int = 8) -> tuple[float | None, list[dict]]:
    df = ml.dataset()
    s = df[(df["zone"] == z["id"]) & (df["ptype"] == ptype) & (df["year"] >= now - 4)].copy()
    if s.empty:
        return None, []
    d = (np.abs(np.log(s["area_sqft"] / f["area_sqft"])) * 2
         + np.abs(s["age"] - f["age"]) / 10
         + np.abs(s["condition"] - f["condition"]) / 2
         + (now - s["year"]) / 4
         + (s["source"] != "synthetic-registered") * 0.3)
    s["dist"] = d
    top = s.nsmallest(k, "dist")
    rows, adj_rates, wts = [], [], []
    for _, r in top.iterrows():
        t_adj = time_index(z, now) / time_index(z, r["year"])
        size_adj = (f["area_sqft"] / r["area_sqft"]) ** -0.06
        cond_adj = (0.80 + 0.05 * f["condition"]) / (0.80 + 0.05 * r["condition"]) if ptype != "plot" else 1
        adj = r["rate"] * t_adj * size_adj * cond_adj
        w = 1 / (0.2 + r["dist"])
        adj_rates.append(adj)
        wts.append(w)
        rows.append({"year": round(float(r["year"]), 2), "area_sqft": int(r["area_sqft"]), "age": int(r["age"]),
                     "condition": int(r["condition"]), "rate": round(float(r["rate"])), "adjusted_rate": round(adj),
                     "price": int(r["price"]), "source": r["source"].replace("synthetic-", ""),
                     "similarity": round(float(1 / (1 + r["dist"])), 2)})
    order = np.argsort(adj_rates)
    cum = np.cumsum(np.array(wts)[order])
    wmed = float(np.array(adj_rates)[order][np.searchsorted(cum, cum[-1] / 2)])
    return wmed, rows


def cost_approach(z: dict, ptype: str, f: dict, now: float) -> dict | None:
    if ptype == "plot":
        return None
    land_rate = forecast.rate_at(z["id"], "plot", now) or z["rates"]["plot"]
    if z["midc"]:
        land_rate *= 0.75 + 0.25 * (f["lease_left"] / 95) ** 0.5
    land_area = f["land_area_sqft"]
    rc = REPLACEMENT_COST[f["construction"]]
    unit = float(np.mean(rc["cost"]))
    dep = (1 - rc["salvage"]) * min(f["age"] / rc["life"], 1.0)
    dep = float(np.clip(dep * (1 + (3.5 - f["condition"]) * 0.15), 0, 1 - rc["salvage"]))
    building = unit * f["area_sqft"] * (1 - dep)
    land = land_rate * land_area
    return {"value": land + building, "land_value": round(land), "land_rate": round(land_rate),
            "land_area_sqft": round(land_area), "replacement_rate": round(unit), "depreciation_pct": round(dep * 100, 1),
            "building_value": round(building), "construction": rc["label"], "economic_life": rc["life"]}


def income_approach(z: dict, ptype: str, f: dict, rent: float | None) -> dict | None:
    if ptype == "plot" or ptype not in z["rent"]:
        return None
    psf = rent / f["area_sqft"] if rent else z["rent"][ptype] * (0.85 + 0.05 * f["condition"])
    noi = psf * 12 * f["area_sqft"] * 0.92
    cap = CAP_RATE[ptype]
    return {"value": noi / cap, "rent_psf_month": round(psf, 1), "annual_noi": round(noi), "cap_rate_pct": cap * 100,
            "gross_yield_pct": None}


def local_advisor(v: dict) -> dict:
    zone = v["zone"]["name"]
    pos = [c["label"] for c in v["contributions"] if c["delta_rate"] > 0][:3]
    neg = [c["label"] for c in v["contributions"] if c["delta_rate"] < 0][:3]
    g = v["outlook"]["growth_fore_pct"]
    gap = v["asr_gap_pct"]
    summary = (f"This {PTYPE_LABEL[v['ptype']].lower()} in {zone} is most likely worth {v['value']['p50_fmt']}, "
               f"with an 80% range of {v['value']['p10_fmt']} to {v['value']['p90_fmt']}. "
               f"{zone} is expected to grow about {g:.1f}% a year over the next five years.")
    tip = ("Asking prices above the P90 figure need strong justification such as extra power load, crane bays or a corner plot."
           if v["ptype"] == "shed" else
           "Open negotiation near the P50 value; use the risk flags and comparable sales below as evidence.")
    return {
        "engine": "local", "summary": summary,
        "strengths": [f"{p} adds to value" for p in pos] or ["Priced in line with the zone"],
        "risks": [f"{n} reduces value" for n in neg] + [f["text"] for f in v["risk_flags"] if f["level"] == "high"][:2],
        "negotiation_tip": tip + (f" The estimate is {gap:+.0f}% versus the Ready Reckoner rate." if gap is not None else ""),
        "summary_mr": f"{zone} मधील या मालमत्तेचे अंदाजे मूल्य {v['value']['p50_fmt']} आहे (श्रेणी {v['value']['p10_fmt']} – {v['value']['p90_fmt']}).",
    }


def fmt_inr(v: float) -> str:
    if v >= 1e7:
        return f"₹{v / 1e7:.2f} Cr"
    if v >= 1e5:
        return f"₹{v / 1e5:.1f} L"
    return f"₹{v:,.0f}"


def valuate(req: dict, use_ai_note: bool = True) -> dict:
    z, dist = resolve_zone(req.get("zone"), req.get("lat"), req.get("lon"))
    vision = req.get("vision") or {}
    ptype = req["ptype"]
    if z["rates"].get(ptype) is None:
        raise ValueError(f"{PTYPE_LABEL[ptype]} is not a valued property type in {z['name']} (not zoned for it)")
    now = forecast.now_year()
    area = float(req.get("area_sqft") or TYPICAL_AREA[ptype])
    age = req.get("age")
    if age is None:
        band = vision.get("age_band") or ""
        nums = [int(x) for x in "".join(c if c.isdigit() else " " for c in band).split()][:2]
        age = float(np.mean(nums)) if nums else (0 if ptype == "plot" else 10)
    cond = req.get("condition") or vision.get("condition") or 3.5
    construction = req.get("construction") or vision.get("construction") or DEFAULT_CONSTRUCTION[ptype]
    if ptype == "shed" and construction not in ("peb", "sheet"):
        construction = "peb"
    if ptype == "building" and construction not in ("rcc_com", "loadbearing", "rcc_res"):
        construction = "rcc_com"
    floors = req.get("floors") or (vision.get("floors_est") if vision.get("ptype") == ptype else None) \
        or {"shed": 1, "plot": 0, "flat": 8, "building": 3}[ptype]
    if ptype == "shed":
        floors = 1
    elif ptype == "plot":
        floors = 0
    f = {
        "zone": z["id"], "ptype": ptype, "construction": construction, "year": now,
        "area_sqft": area, "age": float(0 if ptype == "plot" else age), "floors": float(floors),
        "floor_level": float(req.get("floor_level") or 0), "condition": float(3 if ptype == "plot" else cond),
        "road_width_m": float(req.get("road_width_m") or 9), "dist_highway_km": float(req.get("dist_highway_km") or z["dist_highway"]),
        "dist_center_km": float(req.get("dist_center_km") or z["dist_center"]), "amenities": float(req.get("amenities") if req.get("amenities") is not None else 2),
        "flood_risk": float(1 if req.get("flood_risk") else 0), "lease_left": float(req.get("lease_left") or (60 if z["midc"] else 99)),
    }
    f["land_area_sqft"] = float(req.get("land_area_sqft") or area * LAND_RATIO[ptype])

    pred = ml.predict_with_explanation({k: f[k] for k in ml.FEATURES})
    ml_val = pred["p50"] * area
    comp_rate, comps = comparables(z, ptype, f, now)
    cost = cost_approach(z, ptype, f, now)
    income = income_approach(z, ptype, f, req.get("monthly_rent"))

    methods = {"ml": {"value": ml_val, "rate": pred["p50"], "label": "AI ensemble (gradient boosting)"}}
    if comp_rate:
        methods["comps"] = {"value": comp_rate * area, "rate": comp_rate, "label": "Sales comparison", "n": len(comps)}
    if cost:
        methods["cost"] = {**cost, "rate": cost["value"] / area, "label": "Cost approach"}
    if income:
        methods["income"] = {**income, "rate": income["value"] / area, "label": "Income approach"}
    w = dict(WEIGHTS[ptype])
    if z["id"] == "sinnar" and "cost" in w:
        w["cost"] += 0.05
        w["ml"] -= 0.05
    w = {k: v for k, v in w.items() if k in methods}
    tot = sum(w.values())
    final = sum(methods[k]["value"] * v / tot for k, v in w.items())
    for k in methods:
        methods[k]["weight_pct"] = round(w.get(k, 0) / tot * 100)
        methods[k]["value"] = round(methods[k]["value"])
        methods[k]["rate"] = round(methods[k]["rate"])

    # Band: model quantiles, never narrower than +/-6%, widened when the methods disagree
    vals = [m["value"] for m in methods.values()]
    disp = float(np.std(vals) / final) if len(vals) > 1 else 0.0
    half = max(0.06, 0.5 * disp)
    lo_r = min(pred["p10"] / pred["p50"], 1 - half)
    hi_r = max(pred["p90"] / pred["p50"], 1 + half)
    widen = 1.0
    flags = []
    if dist is not None and dist > 4:
        widen += 0.15
        flags.append({"level": "high", "text": f"Location is {dist:.1f} km from the {z['name']} centre: outside phase-1 coverage, estimate is less certain"})
    if vision.get("quality_issues"):
        widen += 0.05
        flags.append({"level": "low", "text": "Photo quality: " + ", ".join(vision["quality_issues"][:3])})
    if vision.get("authenticity_concerns"):
        widen += 0.1
        flags.append({"level": "high", "text": "Photo authenticity: " + "; ".join(vision["authenticity_concerns"][:2])})
    if vision.get("ptype") and vision["ptype"] != ptype:
        flags.append({"level": "medium", "text": f"Photos look like a {PTYPE_LABEL[vision['ptype']].lower()}, not a {PTYPE_LABEL[ptype].lower()}. Check the property type"})
    if z["flood_p"] >= 0.1 or f["flood_risk"]:
        flags.append({"level": "high" if f["flood_risk"] else "medium", "text": "Godavari flood line: confirm the blue/red line position for this survey number"})
    if z["midc"] and ptype in ("shed", "plot"):
        flags.append({"level": "medium", "text": f"MIDC leasehold, about {int(f['lease_left'])} years left: transfer charges and permitted use apply"})
    if z["id"] == "sinnar" and ptype != "flat":
        flags.append({"level": "low", "text": "Expansive black-cotton soil in parts of Sinnar: budget for deeper foundations"})
    if len(comps) < 5:
        widen += 0.1
        flags.append({"level": "medium", "text": "Few recent comparable sales: band widened"})
    if ptype != "plot" and f["condition"] <= 2:
        flags.append({"level": "high", "text": "Poor condition score: a structural inspection is recommended before purchase"})

    p10 = final * (1 - (1 - lo_r) * widen)
    p90 = final * (1 + (hi_r - 1) * widen)
    asr_rate = z["asr"].get(ptype)
    asr_val = asr_rate * area * time_index(z, now) if asr_rate else None
    s = forecast.series(z["id"], ptype)
    outlook = {
        "growth_fore_pct": s["growth_fore_pct"], "cagr_hist_pct": s["cagr_hist_pct"],
        "values": [{"years": t, "base": round(final * forecast.growth_factor(z["id"], ptype, t)),
                    "bear": round(final * forecast.growth_factor(z["id"], ptype, t, "bear")),
                    "bull": round(final * forecast.growth_factor(z["id"], ptype, t, "bull"))} for t in (1, 3, 5)],
    }
    scale = final / ml_val
    contributions = [{**c, "delta_value": round(c["delta_rate"] * area * scale)} for c in pred["contributions"]]

    v = {
        "zone": {k: z[k] for k in ("id", "name", "name_mr", "kind", "character")},
        "distance_km": dist, "ptype": ptype, "ptype_label": PTYPE_LABEL[ptype], "as_of": now,
        "inputs": {k: (round(val, 2) if isinstance(val, float) else val) for k, val in f.items()},
        "value": {"p10": round(p10), "p50": round(final), "p90": round(p90),
                  "p10_fmt": fmt_inr(p10), "p50_fmt": fmt_inr(final), "p90_fmt": fmt_inr(p90)},
        "rate": round(final / area), "baseline_rate": round(pred["baseline_rate"] * scale),
        "methods": methods, "contributions": contributions, "comparables": comps,
        "asr": {"rate": round(asr_rate * time_index(z, now)) if asr_rate else None, "value": round(asr_val) if asr_val else None},
        "asr_gap_pct": round((final / asr_val - 1) * 100, 1) if asr_val else None,
        "risk_flags": flags, "outlook": outlook, "vision": vision or None,
        "engine": {"vision": vision.get("engine", "none") if vision else "none", "valuation": "local-ml",
                   "model_trained": ml.meta().get("trained_at")},
    }
    note = ai_engine.advisor(v) if use_ai_note else None
    v["advisor"] = note or local_advisor(v)
    return v
