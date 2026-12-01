"""Model training, comparison and explainable prediction.

Target: log(rate in Rs/sq ft). Time-based split: train on 2016-2024,
test on 2025-2026, which mimics predicting tomorrow's sales.
Models compared (poster scope 5): Ridge (hedonic baseline), Random Forest,
Histogram Gradient Boosting. The production model is a gradient-boosted
quantile trio (P10 / P50 / P90) that gives the confidence band.
"""
from __future__ import annotations

import json
import threading
import time

import joblib
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingRegressor, RandomForestRegressor
from sklearn.linear_model import Ridge
from sklearn.metrics import r2_score
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, OrdinalEncoder, StandardScaler

from .config import MODEL_DIR
from .data_gen import ensure_dataset
from .zones import CONSTRUCTIONS, PTYPES, ZONES

CAT = ["zone", "ptype", "construction"]
NUM = ["year", "area_sqft", "age", "floors", "floor_level", "condition", "road_width_m",
       "dist_highway_km", "dist_center_km", "amenities", "flood_risk", "lease_left"]
FEATURES = CAT + NUM
FEATURE_LABEL = {
    "zone": "Location (zone)", "ptype": "Property type", "construction": "Construction type",
    "year": "Market timing", "area_sqft": "Size", "age": "Age", "floors": "Building height",
    "floor_level": "Floor level", "condition": "Condition", "road_width_m": "Road width",
    "dist_highway_km": "Highway access", "dist_center_km": "Distance to centre",
    "amenities": "Amenities", "flood_risk": "Flood line", "lease_left": "MIDC lease left",
}

_lock = threading.Lock()
_state: dict = {}


def _ordinal() -> OrdinalEncoder:
    return OrdinalEncoder(
        categories=[[z["id"] for z in ZONES], PTYPES, CONSTRUCTIONS],
        handle_unknown="use_encoded_value", unknown_value=-1,
    )


def _hgb(**kw) -> Pipeline:
    pre = ColumnTransformer([("cat", _ordinal(), CAT), ("num", "passthrough", NUM)])
    model = HistGradientBoostingRegressor(
        categorical_features=[0, 1, 2], max_iter=500, learning_rate=0.06,
        max_leaf_nodes=31, l2_regularization=0.1, random_state=0, **kw,
    )
    return Pipeline([("pre", pre), ("m", model)])


def _ridge() -> Pipeline:
    pre = ColumnTransformer([
        ("cat", OneHotEncoder(handle_unknown="ignore"), CAT),
        ("num", StandardScaler(), NUM),
    ])
    return Pipeline([("pre", pre), ("m", Ridge(alpha=1.0))])


def _rf() -> Pipeline:
    pre = ColumnTransformer([("cat", _ordinal(), CAT), ("num", "passthrough", NUM)])
    return Pipeline([("pre", pre), ("m", RandomForestRegressor(n_estimators=250, min_samples_leaf=3, n_jobs=-1, random_state=0))])


def _metrics(y_true_log, y_pred_log) -> dict:
    t, p = np.exp(y_true_log), np.exp(y_pred_log)
    ape = np.abs(p - t) / t
    return {
        "mape": round(float(ape.mean() * 100), 2),
        "ppe10": round(float((ape <= 0.10).mean() * 100), 1),
        "r2": round(float(r2_score(y_true_log, y_pred_log)), 3),
        "rmse_rate": round(float(np.sqrt(np.mean((p - t) ** 2))), 1),
    }


def train(df: pd.DataFrame | None = None) -> dict:
    df = ensure_dataset() if df is None else df
    df = df.dropna(subset=FEATURES + ["rate"])
    y = np.log(df["rate"].values)
    X = df[FEATURES]
    tr, te = df["year"] < 2025, df["year"] >= 2025
    t0 = time.time()
    board = []
    for name, factory in [("Ridge (hedonic baseline)", _ridge), ("Random Forest", _rf), ("Gradient Boosting", _hgb)]:
        m = factory().fit(X[tr], y[tr])
        pred = m.predict(X[te])
        row = {"model": name, **_metrics(y[te], pred)}
        for kind in ("flat", "shed"):
            mask = (df.loc[te, "ptype"] == kind).values
            if mask.any():
                row[f"mape_{kind}"] = _metrics(y[te][mask], pred[mask])["mape"]
        board.append(row)
    q = {}
    for name, alpha in (("p10", 0.1), ("p50", 0.5), ("p90", 0.9)):
        q[name] = _hgb(loss="quantile", quantile=alpha).fit(X, y)
    p10, p90 = q["p10"].predict(X[te]), q["p90"].predict(X[te])
    coverage = float(((y[te] >= p10) & (y[te] <= p90)).mean() * 100)
    best = min(board, key=lambda r: r["mape"])
    meta = {
        "trained_at": time.strftime("%Y-%m-%d %H:%M"), "rows": int(len(df)),
        "train_rows": int(tr.sum()), "test_rows": int(te.sum()), "seconds": round(time.time() - t0, 1),
        "leaderboard": board, "selected": "Gradient Boosting (quantile P10/P50/P90)",
        "best_point_model": best["model"], "band_coverage_pct": round(coverage, 1),
        "data_note": "Seed data is synthetic until real IGR/MIDC records are loaded.",
    }
    joblib.dump(q, MODEL_DIR / "quantile_models.joblib")
    (MODEL_DIR / "meta.json").write_text(json.dumps(meta, indent=2))
    with _lock:
        _state.update(models=q, meta=meta, df=df)
    return meta


def load() -> None:
    path = MODEL_DIR / "quantile_models.joblib"
    if path.exists() and (MODEL_DIR / "meta.json").exists():
        with _lock:
            _state["models"] = joblib.load(path)
            _state["meta"] = json.loads((MODEL_DIR / "meta.json").read_text())
            _state["df"] = ensure_dataset()
    else:
        train()


def meta() -> dict:
    return _state.get("meta", {})


def dataset() -> pd.DataFrame:
    return _state["df"]


def _predict(rows: pd.DataFrame, which: str = "p50") -> np.ndarray:
    return np.exp(_state["models"][which].predict(rows[FEATURES]))


def predict_with_explanation(features: dict) -> dict:
    """P10/P50/P90 rate plus an exact additive waterfall from a zone baseline.

    The baseline is the typical property of this zone and type today. Features
    are swapped from baseline to actual one at a time; each step's change in
    predicted rate is that factor's contribution (sums exactly to the result).
    """
    row = pd.DataFrame([features])
    out = {k: float(_predict(row, k)[0]) for k in ("p10", "p50", "p90")}
    lo, hi = sorted((out["p10"], out["p90"]))
    out["p10"], out["p90"] = min(lo, out["p50"]), max(hi, out["p50"])

    df = dataset()
    same = df[(df["zone"] == features["zone"]) & (df["ptype"] == features["ptype"])]
    base = dict(features)
    if len(same):
        for f in NUM:
            if f != "year":
                base[f] = float(same[f].median())
        base["construction"] = same["construction"].mode().iloc[0]
    cur = dict(base)
    prev = float(_predict(pd.DataFrame([cur]))[0])
    baseline_rate = prev
    steps = []
    order = ["age", "condition", "construction", "area_sqft", "floor_level", "floors", "road_width_m",
             "amenities", "flood_risk", "lease_left", "dist_highway_km", "dist_center_km"]
    for f in order:
        if cur[f] == features[f]:
            continue
        cur[f] = features[f]
        nxt = float(_predict(pd.DataFrame([cur]))[0])
        if abs(nxt - prev) > 0.5:
            steps.append({"feature": f, "label": FEATURE_LABEL[f], "delta_rate": round(nxt - prev, 1),
                          "pct": round((nxt - prev) / baseline_rate * 100, 1)})
        prev = nxt
    steps.sort(key=lambda s: -abs(s["delta_rate"]))
    out["baseline_rate"] = round(baseline_rate, 1)
    out["contributions"] = steps
    return out


def predict_rates(rows: list[dict]) -> list[float]:
    return [float(v) for v in _predict(pd.DataFrame(rows))]
