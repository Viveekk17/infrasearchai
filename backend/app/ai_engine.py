"""Optional Claude engine, used only when an API key is configured.

Two jobs:
  1. vision(): reads the property photos like a senior valuer and returns the
     same schema as the local engine (plus detections, age band, defects).
  2. advisor(): writes a short, plain-language valuation note.
Any failure (no key, network, refusal, bad JSON) returns None and the
caller falls back to the local engine, so the app never breaks.
"""
from __future__ import annotations

import base64
import io
import json
import logging

from PIL import Image, ImageOps

from . import config

log = logging.getLogger("nashikval.ai")

VISION_SCHEMA = {
    "type": "object",
    "properties": {
        "ptype": {"type": "string", "enum": ["shed", "plot", "flat", "building"]},
        "ptype_confidence": {"type": "number"},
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
                "additionalProperties": False,
            },
        },
        "quality_issues": {"type": "array", "items": {"type": "string"}},
        "authenticity_concerns": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["ptype", "ptype_confidence", "construction", "condition", "floors_est", "age_band",
                 "roof_type", "facade", "defects", "observations", "detections", "quality_issues",
                 "authenticity_concerns"],
    "additionalProperties": False,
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
    "additionalProperties": False,
}

VISION_PROMPT = """You are a senior civil engineer and registered property valuer in Nashik, Maharashtra.
Inspect these photos of one property{loc}. The owner says it is a: {declared}.
Classify it (shed = industrial shed/factory/warehouse; plot = open land; flat = apartment unit or residential tower; building = independent residential or commercial building).
Identify construction type: rcc_res (RCC framed residential), rcc_com (RCC framed commercial/industrial), peb (pre-engineered steel shed), loadbearing (load-bearing masonry), sheet (AC/GI sheet shed on brick).
Score condition 1-5 (5 excellent, 3 seepage/surface rust, 1 exposed rebar/structural cracks). Estimate visible floors and an age band.
List concrete defects (cracks, spalling, seepage, corrosion, sagging), and for each important element return a detection box as percent [x, y, width, height] of that image.
Flag photo-quality problems and anything suggesting a stock, edited or mismatched photo. Be factual and conservative."""


def _client():
    key = config.get_api_key()
    if not key:
        return None
    import anthropic
    return anthropic.Anthropic(api_key=key, timeout=90.0, max_retries=1)


def _create(client, **kw):
    """Messages call with server-side refusal fallback; plain call if the beta is unavailable."""
    import anthropic
    try:
        return client.beta.messages.create(betas=["server-side-fallback-2026-07-01"], fallbacks="default", **kw)
    except (TypeError, anthropic.BadRequestError) as e:
        log.info("fallbacks unavailable (%s); retrying without", type(e).__name__)
        return client.messages.create(**kw)


def _json(resp) -> dict | None:
    if getattr(resp, "stop_reason", None) == "refusal":
        return None
    text = next((b.text for b in resp.content if getattr(b, "type", "") == "text"), None)
    return json.loads(text) if text else None


def _encode(data: bytes) -> tuple[str, str]:
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
    img.thumbnail((1568, 1568))
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=85)
    return "image/jpeg", base64.standard_b64encode(buf.getvalue()).decode()


def vision(images: list[bytes], declared: str | None, zone_name: str | None) -> dict | None:
    client = _client()
    if not client or not images:
        return None
    try:
        content = []
        for i, data in enumerate(images[:8]):
            mt, b64 = _encode(data)
            content.append({"type": "text", "text": f"Image {i}:"})
            content.append({"type": "image", "source": {"type": "base64", "media_type": mt, "data": b64}})
        loc = f" in {zone_name}, Nashik" if zone_name else " in Nashik"
        content.append({"type": "text", "text": VISION_PROMPT.format(loc=loc, declared=declared or "not stated")})
        resp = _create(
            client, model=config.CLAUDE_MODEL, max_tokens=16000,
            output_config={"effort": "medium", "format": {"type": "json_schema", "schema": VISION_SCHEMA}},
            messages=[{"role": "user", "content": content}],
        )
        out = _json(resp)
        if not out:
            return None
        out["engine"] = "claude"
        out["model"] = config.CLAUDE_MODEL
        out["condition"] = max(1.0, min(5.0, float(out["condition"])))
        return out
    except Exception as e:  # network, auth, parsing: fall back silently
        log.warning("Claude vision failed, using local engine: %s", e)
        return None


def advisor(valuation: dict) -> dict | None:
    client = _client()
    if not client:
        return None
    try:
        brief = {k: valuation[k] for k in ("zone", "ptype", "value", "rate", "methods", "contributions",
                                           "risk_flags", "asr_gap_pct", "outlook") if k in valuation}
        resp = _create(
            client, model=config.CLAUDE_MODEL, max_tokens=4000,
            output_config={"effort": "low", "format": {"type": "json_schema", "schema": ADVISOR_SCHEMA}},
            messages=[{"role": "user", "content":
                       "You are a senior Nashik property valuer. Write a short advisor note for a non-expert "
                       "owner from this valuation JSON. Use Indian number formatting (lakh/crore). Keep "
                       "summary under 70 words, max 3 strengths and 3 risks. Do not invent facts.\n\n"
                       + json.dumps(brief, default=str)}],
        )
        out = _json(resp)
        if out:
            out["engine"] = "claude"
        return out
    except Exception as e:
        log.warning("Claude advisor failed, using local note: %s", e)
        return None


def test_key(key: str) -> tuple[bool, str]:
    import anthropic
    try:
        anthropic.Anthropic(api_key=key, timeout=15.0, max_retries=0).models.retrieve(config.CLAUDE_MODEL)
        return True, "Key verified"
    except anthropic.AuthenticationError:
        return False, "Key was rejected (authentication failed)"
    except anthropic.NotFoundError:
        return True, f"Key works, but model {config.CLAUDE_MODEL} was not found for this account"
    except anthropic.APIConnectionError:
        return False, "Could not reach the Anthropic API (check internet)"
    except anthropic.APIStatusError as e:
        return False, f"API error {e.status_code}"
