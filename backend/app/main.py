"""NashikVal AI - FastAPI application."""
from __future__ import annotations

import json
import logging
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from . import ai_engine, config, forecast, ml, valuation, vision_local
from .zones import CATALYSTS, PTYPE_LABEL, PTYPES, REPLACEMENT_COST, ZONE_BY_ID, ZONES

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
MAX_PHOTO_BYTES = 15 * 1024 * 1024


@asynccontextmanager
async def lifespan(_: FastAPI):
    ml.load()
    forecast.warm()
    yield


app = FastAPI(title="NashikVal AI", version="1.0.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
                   allow_methods=["*"], allow_headers=["*"])

PType = Literal["shed", "plot", "flat", "building"]


def _status() -> dict:
    key = config.get_api_key()
    return {"mode": "ai" if key else "local", "model": config.CLAUDE_MODEL if key else None,
            "key_masked": config.mask(key), "key_source": config.key_source()}


@app.get("/api/health")
def health():
    return {"ok": True, **_status(), "model_meta": {k: ml.meta().get(k) for k in ("trained_at", "rows", "selected")}}


@app.get("/api/zones")
def zones():
    now = forecast.now_year()
    out = []
    for z in ZONES:
        types = {}
        for p in PTYPES:
            s = forecast.series(z["id"], p)
            if not s:
                continue
            types[p] = {"rate": round(forecast.rate_at(z["id"], p, now)), "yoy_pct": s["yoy_pct"],
                        "growth_fore_pct": s["growth_fore_pct"], "cagr_hist_pct": s["cagr_hist_pct"],
                        "rent_psf": z["rent"].get(p), "asr_rate": z["asr"].get(p)}
        out.append({k: z[k] for k in ("id", "name", "name_mr", "kind", "lat", "lon", "map", "character",
                                      "drivers", "flags", "midc", "flood_p")} | {"types": types})
    return {"as_of": now, "zones": out, "ptypes": PTYPE_LABEL}


@app.get("/api/terrain")
def terrain(ptype: PType = "flat", year: float = 2026.5):
    return {"ptype": ptype, "year": year, "zones": forecast.terrain(ptype, year)}


@app.get("/api/zones/{zone_id}/series")
def zone_series(zone_id: str, ptype: PType = "flat"):
    if zone_id not in ZONE_BY_ID:
        raise HTTPException(404, "Unknown zone")
    s = forecast.series(zone_id, ptype)
    if not s:
        raise HTTPException(404, f"{PTYPE_LABEL[ptype]} is not valued in this zone")
    return s


@app.get("/api/catalysts")
def catalysts():
    return {"catalysts": CATALYSTS}


@app.get("/api/models")
def models():
    return ml.meta()


@app.get("/api/reference")
def reference():
    return {"replacement_cost": REPLACEMENT_COST}


@app.post("/api/analyze")
async def analyze(photos: list[UploadFile] = File(...), declared_type: str | None = Form(None),
                  zone: str | None = Form(None), engine: str = Form("auto")):
    if not photos:
        raise HTTPException(400, "Add at least one photo")
    blobs = []
    for p in photos[:12]:
        data = await p.read()
        if len(data) > MAX_PHOTO_BYTES:
            raise HTTPException(413, f"{p.filename} is larger than 15 MB")
        blobs.append(data)
    per = []
    for i, data in enumerate(blobs):
        try:
            r = await run_in_threadpool(vision_local.analyze_one, data)
            r["index"] = i
            per.append(r)
        except Exception:
            per.append({"index": i, "error": "Not a readable image"})
    good = [r for r in per if "error" not in r]
    if not good:
        raise HTTPException(400, "None of the files could be read as images")
    agg = vision_local.aggregate(good, declared_type if declared_type in PTYPES else None)
    ai = None
    if engine != "local" and config.get_api_key():
        zname = ZONE_BY_ID[zone]["name"] if zone in ZONE_BY_ID else None
        ai = await run_in_threadpool(ai_engine.vision, [blobs[r["index"]] for r in good], declared_type, zname)
    if ai:
        result = {**ai, "gps": agg.get("gps"), "confidence": round(float(ai.get("ptype_confidence", 0.8)), 2),
                  "local_check": {"ptype": agg["ptype"], "condition": agg["condition"]}}
        for r in per:
            if "error" not in r:
                r["detections"] = [d for d in ai["detections"] if d["image_index"] == r["index"]] or r["detections"]
    else:
        result = agg
        if engine != "local" and config.get_api_key():
            result["fallback_reason"] = "Claude was unavailable; the local engine was used"
    return {"result": result, "images": per, **_status()}


class ValuationIn(BaseModel):
    zone: str | None = None
    lat: float | None = None
    lon: float | None = None
    ptype: PType
    area_sqft: float = Field(gt=50, lt=2_000_000)
    land_area_sqft: float | None = None
    age: float | None = Field(None, ge=0, le=120)
    floors: int | None = None
    floor_level: int | None = None
    construction: str | None = None
    condition: float | None = Field(None, ge=1, le=5)
    road_width_m: float | None = None
    amenities: int | None = Field(None, ge=0, le=4)
    flood_risk: bool | None = None
    lease_left: float | None = None
    monthly_rent: float | None = None
    vision: dict | None = None
    ai_note: bool = True


@app.post("/api/valuate")
async def valuate(body: ValuationIn):
    try:
        req = body.model_dump()
        return await run_in_threadpool(valuation.valuate, req, body.ai_note)
    except ValueError as e:
        raise HTTPException(400, str(e))


class CompareIn(BaseModel):
    items: list[ValuationIn] = Field(min_length=2, max_length=4)


@app.post("/api/compare")
async def compare(body: CompareIn):
    out = []
    for it in body.items:
        try:
            out.append(await run_in_threadpool(valuation.valuate, it.model_dump(), False))
        except ValueError as e:
            out.append({"error": str(e)})
    return {"items": out}


class KeyIn(BaseModel):
    api_key: str = Field(min_length=10)


@app.get("/api/settings")
def settings():
    return _status()


@app.post("/api/settings/api-key")
async def set_key(body: KeyIn):
    ok, msg = await run_in_threadpool(ai_engine.test_key, body.api_key.strip())
    if not ok:
        raise HTTPException(400, msg)
    config.save_api_key(body.api_key)
    return {**_status(), "message": msg}


@app.delete("/api/settings/api-key")
def delete_key():
    config.save_api_key(None)
    return {**_status(), "message": "Key removed. The local engine is now in use." +
            (" (A key is still set in the environment.)" if config.key_source() == "environment" else "")}


@app.post("/api/admin/retrain")
async def retrain():
    meta = await run_in_threadpool(ml.train)
    forecast.clear_cache()
    await run_in_threadpool(forecast.warm)
    return meta


if config.FRONTEND_DIST.exists():
    app.mount("/assets", StaticFiles(directory=config.FRONTEND_DIST / "assets"), name="assets")

    @app.get("/{path:path}")
    def spa(path: str):
        f = config.FRONTEND_DIST / path
        if path and f.is_file() and config.FRONTEND_DIST in f.resolve().parents:
            return FileResponse(f)
        return FileResponse(config.FRONTEND_DIST / "index.html")
