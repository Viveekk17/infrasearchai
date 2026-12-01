"""Price history (constant-quality index) and 5-year outlook per zone and type."""
from __future__ import annotations

from datetime import date
from functools import lru_cache

import numpy as np

from . import ml
from .zones import CATALYSTS, PTYPES, ZONE_BY_ID, ZONES, catalyst_uplift

FIRST, LAST_HIST, LAST_FORE = 2016, 2026, 2031


def now_year() -> float:
    d = date.today()
    return round(d.year + (d.timetuple().tm_yday - 1) / 365, 2)


def typical_row(zone_id: str, ptype: str, year: float) -> dict:
    df = ml.dataset()
    same = df[(df["zone"] == zone_id) & (df["ptype"] == ptype)]
    row = {f: float(same[f].median()) for f in ml.NUM if f != "year"}
    row.update(zone=zone_id, ptype=ptype, construction=same["construction"].mode().iloc[0], year=year)
    return row


@lru_cache(maxsize=256)
def series(zone_id: str, ptype: str) -> dict | None:
    z = ZONE_BY_ID[zone_id]
    if z["rates"].get(ptype) is None:
        return None
    df = ml.dataset()
    same = df[(df["zone"] == zone_id) & (df["ptype"] == ptype)]
    years = list(range(FIRST, LAST_HIST + 1))
    rows = [typical_row(zone_id, ptype, y + 0.5) for y in years]
    index = ml.predict_rates(rows)
    observed, counts = [], []
    for y in years:
        s = same[(same["year"] >= y) & (same["year"] < y + 1)]["rate"]
        observed.append(round(float(s.median()), 0) if len(s) else None)
        counts.append(int(len(s)))

    recent = np.array(index[-8:])
    slope = np.polyfit(np.arange(len(recent)), np.log(recent), 1)[0]
    g_fit = float(np.exp(slope) - 1)
    g = 0.5 * g_fit + 0.5 * z["g_fore"]
    last = index[-1]
    fyears = list(range(LAST_HIST + 1, LAST_FORE + 1))
    base, bear, bull, lo, hi = [], [], [], [], []
    for y in fyears:
        t = y - LAST_HIST
        up = catalyst_uplift(zone_id, y) / catalyst_uplift(zone_id, LAST_HIST)
        b = last * (1 + g) ** t * up
        base.append(round(b))
        bear.append(round(last * (1 + max(g - 0.03, -0.02)) ** t))
        bull.append(round(last * (1 + g + 0.025) ** t * up ** 1.3))
        w = 0.05 + 0.045 * np.sqrt(t)
        lo.append(round(b * (1 - w)))
        hi.append(round(b * (1 + w)))
    cagr_hist = (index[-1] / index[0]) ** (1 / (len(index) - 1)) - 1
    return {
        "zone": zone_id, "ptype": ptype,
        "history": [{"year": y, "index_rate": round(v), "observed_median": o, "n": n}
                    for y, v, o, n in zip(years, index, observed, counts)],
        "forecast": [{"year": y, "base": b, "bear": br, "bull": bl, "low": l, "high": h}
                     for y, b, br, bl, l, h in zip(fyears, base, bear, bull, lo, hi)],
        "cagr_hist_pct": round(cagr_hist * 100, 2),
        "growth_fore_pct": round(g * 100, 2),
        "yoy_pct": round((index[-1] / index[-2] - 1) * 100, 2),
        "catalysts": [c for c in CATALYSTS if zone_id in c["zones"]],
    }


def rate_at(zone_id: str, ptype: str, year: float) -> float | None:
    s = series(zone_id, ptype)
    if not s:
        return None
    pts = [(h["year"] + 0.5, h["index_rate"]) for h in s["history"]] + \
          [(f["year"] + 0.5, f["base"]) for f in s["forecast"]]
    xs, ys = zip(*pts)
    return float(np.exp(np.interp(year, xs, np.log(ys))))


def growth_factor(zone_id: str, ptype: str, years_ahead: float, scenario: str = "base") -> float:
    s = series(zone_id, ptype)
    if not s:
        return 1.0
    last = s["history"][-1]["index_rate"]
    pts = [(0.0, last)] + [(f["year"] - LAST_HIST, f[scenario]) for f in s["forecast"]]
    xs, ys = zip(*pts)
    return float(np.interp(years_ahead, xs, ys) / last)


def terrain(ptype: str, year: float) -> list[dict]:
    out = []
    for z in ZONES:
        r = rate_at(z["id"], ptype, year)
        out.append({"zone": z["id"], "rate": round(r) if r else None})
    return out


def clear_cache() -> None:
    series.cache_clear()


def warm() -> None:
    for z in ZONES:
        for p in PTYPES:
            series(z["id"], p)
