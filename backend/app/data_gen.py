"""Seed dataset generator.

Produces a SYNTHETIC but realistic transaction table for the seven phase-1
zones (2016-2026) so the platform runs end-to-end on day one. Replace
data/transactions.csv with real IGR / MIDC / field-survey records that use
the same columns, then retrain (POST /api/admin/retrain or delete models/).
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from .config import DATA_DIR
from .zones import PTYPES, TYPICAL_AREA, ZONES, time_index

COLUMNS = [
    "zone", "ptype", "year", "area_sqft", "land_area_sqft", "age", "floors", "floor_level",
    "construction", "condition", "road_width_m", "dist_highway_km", "dist_center_km",
    "amenities", "flood_risk", "lease_left", "rate", "price", "source",
]

CONSTRUCTION_FACTOR = {"rcc_res": 1.0, "rcc_com": 1.02, "peb": 1.0, "loadbearing": 0.88, "sheet": 0.80}


def hedonic_rate(base: float, z: dict, ptype: str, r: dict) -> float:
    """Ground-truth pricing function used for the synthetic data."""
    rate = base * time_index(z, r["year"])
    if ptype != "plot":
        lifeloss = 0.007 if ptype == "flat" else 0.009
        rate *= max(0.55, 1 - lifeloss * r["age"])
        rate *= 0.80 + 0.05 * r["condition"]
        rate *= CONSTRUCTION_FACTOR[r["construction"]]
    rate *= (r["area_sqft"] / TYPICAL_AREA[ptype]) ** -0.06
    rate *= float(np.clip(1 + 0.012 * (r["road_width_m"] - 9), 0.9, 1.15))
    if ptype == "flat":
        fl = r["floor_level"]
        rate *= 1 + 0.006 * min(fl, 12) - (0.02 if fl == 0 else 0)
    rate *= 0.94 + 0.03 * r["amenities"]
    rate *= 0.90 if r["flood_risk"] else 1.0
    rate *= 1 - 0.012 * max(0.0, r["dist_highway_km"] - 2)
    if z["midc"] and ptype in ("shed", "plot"):
        rate *= 0.75 + 0.25 * (r["lease_left"] / 95) ** 0.5
    return rate


def generate(n_per_combo: int = 420, seed: int = 7) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    rows = []
    for z in ZONES:
        for ptype in PTYPES:
            base = z["rates"][ptype]
            if base is None:
                continue
            n = n_per_combo if (ptype != "shed" or z["midc"]) else n_per_combo // 3
            for _ in range(n):
                year = float(rng.uniform(2016, 2026.9))
                area = float(np.clip(rng.lognormal(np.log(TYPICAL_AREA[ptype]), 0.45), TYPICAL_AREA[ptype] * 0.25, TYPICAL_AREA[ptype] * 5))
                r = {
                    "zone": z["id"], "ptype": ptype, "year": round(year, 2),
                    "area_sqft": round(area),
                    "age": 0 if ptype == "plot" else int(np.clip(rng.gamma(2.2, 6), 0, 55)),
                    "floors": {"shed": 1, "plot": 0, "flat": int(rng.integers(4, 15)), "building": int(rng.integers(2, 6))}[ptype],
                    "condition": 3 if ptype == "plot" else int(np.clip(round(rng.normal(3.5, 0.9)), 1, 5)),
                    "road_width_m": float(np.clip(rng.normal(12 if z["midc"] else 9, 3), 4, 30)),
                    "dist_highway_km": float(max(0.1, rng.normal(z["dist_highway"], 0.8))),
                    "dist_center_km": float(max(0.5, rng.normal(z["dist_center"], 1.2))),
                    "amenities": int(rng.integers(0, 5)),
                    "flood_risk": int(rng.random() < z["flood_p"]),
                    "lease_left": int(rng.integers(20, 96)) if z["midc"] else 99,
                }
                r["floor_level"] = int(rng.integers(0, r["floors"])) if ptype == "flat" else 0
                if ptype == "shed":
                    r["construction"] = "peb" if rng.random() < 0.65 else "sheet"
                elif ptype == "building":
                    r["construction"] = "rcc_com" if rng.random() < 0.8 else "loadbearing"
                elif ptype == "flat":
                    r["construction"] = "rcc_res"
                else:
                    r["construction"] = "rcc_res"
                r["land_area_sqft"] = round(area * {"shed": 1.8, "plot": 1.0, "flat": 0.3, "building": 0.65}[ptype])
                rate = hedonic_rate(base, z, ptype, r) * float(rng.lognormal(0, 0.075))
                r["rate"] = round(rate, 1)
                r["price"] = round(rate * r["area_sqft"])
                r["source"] = "synthetic-registered" if rng.random() < 0.7 else "synthetic-listing"
                rows.append(r)
    df = pd.DataFrame(rows)[COLUMNS]
    return df


def ensure_dataset() -> pd.DataFrame:
    path = DATA_DIR / "transactions.csv"
    if not path.exists():
        generate().to_csv(path, index=False)
    return pd.read_csv(path)
