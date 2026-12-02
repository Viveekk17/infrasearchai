"""Runtime configuration and the API-key slot.

The key is resolved in this order:
  1. a key saved from the Settings screen (data/settings.json, chmod 600)
  2. GEMINI_API_KEY (or GOOGLE_API_KEY) in the environment or backend/.env
If neither exists, every feature runs on the local engine.
"""
from __future__ import annotations

import json
import os
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
MODEL_DIR = ROOT / "models"
SETTINGS_FILE = DATA_DIR / "settings.json"
FRONTEND_DIST = ROOT.parent / "frontend" / "dist"

DATA_DIR.mkdir(exist_ok=True)
MODEL_DIR.mkdir(exist_ok=True)

_lock = threading.Lock()


def _load_dotenv() -> None:
    env = ROOT / ".env"
    if not env.exists():
        return
    for line in env.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


_load_dotenv()

GEMINI_MODEL = os.environ.get("NASHIKVAL_GEMINI_MODEL", "").strip() or "gemini-3.8-flash"
ENV_KEYS = ("GEMINI_API_KEY", "GOOGLE_API_KEY")
SETTINGS_KEY = "gemini_api_key"


def _env_key() -> str:
    return next((os.environ[k].strip() for k in ENV_KEYS if os.environ.get(k, "").strip()), "")


def _read_settings() -> dict:
    try:
        return json.loads(SETTINGS_FILE.read_text())
    except Exception:
        return {}


def get_api_key() -> str | None:
    with _lock:
        key = _read_settings().get(SETTINGS_KEY) or _env_key()
    key = (key or "").strip()
    return key or None


def key_source() -> str | None:
    if _read_settings().get(SETTINGS_KEY):
        return "settings"
    if _env_key():
        return "environment"
    return None


def save_api_key(key: str | None) -> None:
    with _lock:
        s = _read_settings()
        if key:
            s[SETTINGS_KEY] = key.strip()
        else:
            s.pop(SETTINGS_KEY, None)
        s.pop("anthropic_api_key", None)  # legacy key slot from an earlier build
        SETTINGS_FILE.write_text(json.dumps(s, indent=2))
        try:
            os.chmod(SETTINGS_FILE, 0o600)
        except OSError:
            pass


def mask(key: str | None) -> str | None:
    if not key:
        return None
    return key[:7] + "…" + key[-4:] if len(key) > 12 else "…"
