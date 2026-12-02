"""Optional Google Gemini engine, used only when an API key is configured.

Two jobs:
  1. vision(): reads the property photos like a senior valuer and returns the
     same schema as the local engine (plus detections, age band, defects).
  2. advisor(): writes a short, plain-language valuation note.
Any failure (no key, network, safety block, bad JSON) returns None and the
caller falls back to the local engine, so the app never breaks.
"""
from __future__ import annotations

import io
import json
import logging

from PIL import Image, ImageOps

from . import config

log = logging.getLogger("nashikval.ai")
ENGINE = "gemini"
TIMEOUT_MS = 90_000

VISION_SCHEMA = {
    "type": "object",
    "properties": {
        "ptype": {"type": "string", "enum": ["shed", "plot", "flat", "building"]},
        "ptype_confidence": {"type": "number", "description": "0 to 1"},
        "construction": {"type": "string", "enum": ["rcc_res", "rcc_com", "peb", "loadbearing", "sheet"]},
        "condition": {"type": "number", "description": "1 (distressed) to 5 (excellent)"},
        "floors_est": {"type": "integer"},
        "age_band": {"type": "string", "description": "e.g. '0-5 yrs', '10-15 yrs'"},
        "roof_type": {"type": "string"},
        "facade": {"type": "string"},
        "defects": {"type": "array", "items": {"type": "string"}},
        "observations": {"type": "array", "items": {"type": "string"}},
        "detections": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "image_index": {"type": "integer"},
                    "label": {"type": "string"},
                    "conf": {"type": "number"},
                    "box": {"type": "array", "items": {"type": "number"},
                            "description": "[x, y, width, height] as percent of the image"},
                },
                "required": ["image_index", "label", "conf", "box"],
            },
        },
        "quality_issues": {"type": "array", "items": {"type": "string"}},
        "authenticity_concerns": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["ptype", "ptype_confidence", "construction", "condition", "floors_est", "age_band",
                 "roof_type", "facade", "defects", "observations", "detections", "quality_issues",
                 "authenticity_concerns"],
}

ADVISOR_SCHEMA = {
    "type": "object",
    "properties": {
        "summary": {"type": "string"},
        "strengths": {"type": "array", "items": {"type": "string"}},
        "risks": {"type": "array", "items": {"type": "string"}},
        "negotiation_tip": {"type": "string"},
        "summary_mr": {"type": "string", "description": "Same summary in Marathi"},
    },
    "required": ["summary", "strengths", "risks", "negotiation_tip", "summary_mr"],
}

VISION_PROMPT = """You are a senior civil engineer and registered property valuer in Nashik, Maharashtra.
Inspect these photos of one property{loc}. The owner says it is a: {declared}.
Classify it (shed = industrial shed/factory/warehouse; plot = open land; flat = apartment unit or residential tower; building = independent residential or commercial building).
Identify construction type: rcc_res (RCC framed residential), rcc_com (RCC framed commercial/industrial), peb (pre-engineered steel shed), loadbearing (load-bearing masonry), sheet (AC/GI sheet shed on brick).
Score condition 1-5 (5 excellent, 3 seepage/surface rust, 1 exposed rebar/structural cracks). Estimate visible floors and an age band.
List concrete defects (cracks, spalling, seepage, corrosion, sagging), and for each important element return a detection box as percent [x, y, width, height] of that image (image_index is the number given before each image, starting at 0).
Flag photo-quality problems and anything suggesting a stock, edited or mismatched photo. Be factual and conservative."""

ADVISOR_PROMPT = ("You are a senior Nashik property valuer. Write a short advisor note for a non-expert "
                  "owner from this valuation JSON. Use Indian number formatting (lakh/crore). Keep the "
                  "summary under 70 words, with at most 3 strengths and 3 risks. Do not invent facts. "
                  "summary_mr is the same summary written in Marathi.\n\n")


def _client(key: str | None = None, timeout_ms: int = TIMEOUT_MS):
    key = key or config.get_api_key()
    if not key:
        return None
    from google import genai
    from google.genai import types
    return genai.Client(api_key=key, http_options=types.HttpOptions(timeout=timeout_ms))


def _generate(client, contents, schema: dict) -> dict | None:
    """One JSON-schema call. Returns None if blocked, empty or not valid JSON."""
    from google.genai import types
    resp = client.models.generate_content(
        model=config.GEMINI_MODEL,
        contents=contents,
        config=types.GenerateContentConfig(response_mime_type="application/json",
                                           response_json_schema=schema, temperature=0.2),
    )
    fb = getattr(resp, "prompt_feedback", None)
    if fb is not None and getattr(fb, "block_reason", None):
        log.info("Gemini blocked the prompt: %s", fb.block_reason)
        return None
    cand = (resp.candidates or [None])[0]
    reason = str(getattr(cand, "finish_reason", "") or "")
    if cand is None or any(r in reason for r in ("SAFETY", "PROHIBITED", "BLOCKLIST", "RECITATION")):
        log.info("Gemini returned no usable candidate (%s)", reason or "none")
        return None
    text = resp.text
    if not text:
        return None
    out = json.loads(text)
    return out if isinstance(out, dict) else None


def _jpeg(data: bytes) -> bytes:
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
    img.thumbnail((1568, 1568))
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=85)
    return buf.getvalue()


def vision(images: list[bytes], declared: str | None, zone_name: str | None) -> dict | None:
    client = _client()
    if not client or not images:
        return None
    try:
        from google.genai import types
        contents: list = []
        for i, data in enumerate(images[:8]):
            contents.append(f"Image {i}:")
            contents.append(types.Part.from_bytes(data=_jpeg(data), mime_type="image/jpeg"))
        loc = f" in {zone_name}, Nashik" if zone_name else " in Nashik"
        contents.append(VISION_PROMPT.format(loc=loc, declared=declared or "not stated"))
        out = _generate(client, contents, VISION_SCHEMA)
        if not out or out.get("ptype") not in ("shed", "plot", "flat", "building"):
            return None
        out["engine"] = ENGINE
        out["model"] = config.GEMINI_MODEL
        out["condition"] = max(1.0, min(5.0, float(out.get("condition", 3))))
        out["ptype_confidence"] = max(0.0, min(1.0, float(out.get("ptype_confidence", 0.8))))
        out["detections"] = [d for d in out.get("detections") or []
                             if isinstance(d.get("box"), list) and len(d["box"]) == 4]
        for k in ("defects", "observations", "quality_issues", "authenticity_concerns"):
            out[k] = list(out.get(k) or [])
        return out
    except Exception as e:  # network, auth, quota, parsing: fall back silently
        log.warning("Gemini vision failed, using local engine: %s", e)
        return None


def advisor(valuation: dict) -> dict | None:
    client = _client()
    if not client:
        return None
    try:
        brief = {k: valuation[k] for k in ("zone", "ptype", "value", "rate", "methods", "contributions",
                                           "risk_flags", "asr_gap_pct", "outlook") if k in valuation}
        out = _generate(client, ADVISOR_PROMPT + json.dumps(brief, default=str), ADVISOR_SCHEMA)
        if not out or not out.get("summary"):
            return None
        out["engine"] = ENGINE
        out["strengths"] = list(out.get("strengths") or [])[:3]
        out["risks"] = list(out.get("risks") or [])[:3]
        return out
    except Exception as e:
        log.warning("Gemini advisor failed, using local note: %s", e)
        return None


def test_key(key: str) -> tuple[bool, str]:
    """Cheap check: look up the configured model with this key."""
    from google.genai import errors
    try:
        client = _client(key, timeout_ms=15_000)  # keep a reference: the SDK closes its HTTP client when collected
        client.models.get(model=config.GEMINI_MODEL)
        return True, "Key verified"
    except errors.APIError as e:
        if e.code == 404:
            return True, f"Key works, but model {config.GEMINI_MODEL} was not found for this key"
        if e.code in (400, 401, 403):
            return False, "Key was rejected by Google (check that it is a valid Gemini API key)"
        if e.code == 429:
            return True, "Key works, but its quota is currently used up"
        return False, f"Gemini API error {e.code}"
    except Exception:
        return False, "Could not reach the Gemini API (check internet)"
