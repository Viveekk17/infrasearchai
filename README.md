# NashikVal AI

AI property valuation and prediction for Nashik. One photo set and one pin give a defensible price for any **industrial shed, plot, flat or building**. Each price comes with its history since 2016, a forecast to 2031 and the reasons behind it.

**Phase-1 zones:** Satpur MIDC · Ambad MIDC · Sinnar MIDC · Gangapur Road · Nashik Road · Indira Nagar · Rane Nagar

## Run it

```bash
./start.sh            # installs, builds the UI, serves everything on http://127.0.0.1:8000
```

The first start trains the models in about 20 seconds.

For development with hot reload, use two terminals:

```bash
cd backend && RELOAD=1 .venv/bin/python run.py      # API on :8000
cd frontend && npm run dev                           # UI on :5173 (proxies /api)
```

Requirements: Python 3.10–3.13 (or `uv`, which fetches 3.12) and Node 20+.

## The interface: "Living Atlas"

Built from Nashik's own colours: grape (the wine capital), Godavari teal for history and flow, and Kumbh saffron for focus. There are two themes, with every animation identical in both:

- **Light, "Nashik morning"** (default): lavender-white paper, pastel aurora, white glass cards with soft shadows, and a pale contour-map city.
- **Dark, "Nashik by night"**: grape-black ink, glowing towers, fireflies and bloom.

Switch with the sun/moon button in the top bar or ⌘K → "Switch to dark theme". The choice is remembered per browser.

| Moment | What it does |
|---|---|
| **Living Nashik drone flight** (Three.js) | A drone's-eye view of the real city. Terrain uses real elevation (the Sahyadri and Trimbak ranges, Pandavleni, Ramshej). Rivers, Gangapur Dam, ponds, highways (including the Mumbai–Agra elevated corridor), railways and land use come from OpenStreetMap. About 23k buildings with procedural windows, MIDC sheds, about 26k trees and live highway traffic. Golden-hour day in the light theme; sodium-lit night city in the dark theme. Hover sway, a cinematic fly-in, telemetry (altitude, heading, GPS, REC), camera flights to zones and edge markers for off-screen zones. Falls back to a 2D map without WebGL. |
| **Level of detail** | Tapping a zone flies the drone down to about 1 km. When the drone is close, a high-detail layer streams in: a 2 m/px aerial texture with baked sun shadows, finer terrain, up to 15k buildings that face the real OSM streets and rise from the ground, rooftop water tanks, dense trees and night streetlights on every lane. Price towers shrink together as the camera descends so the city stays visible, and the focused tower turns see-through. |
| **Gestures** | One finger orbits. Two-finger pinch zooms and pans. Two-finger twist rotates. Trackpad pinch zooms (with twist rotation in Safari). Plain mouse-wheel scrolling still scrolls the page. |
| **Time machine** | ▶ plays 2016 → 2031. Solid towers show the price in that year; wireframe ghosts show growth to today (history) or the forecast (future). |
| **Boot intro** | The logo draws in, the title rises letter by letter and the stats count up, then a curtain wipe. Shown once per session; click or any key skips it. |
| **Scan HUD** | Laser sweep and grid, then corner brackets lock onto the structure. Detection boxes spring in, alongside a live readout of the engine's measurements and a pipeline checklist. |
| **Live estimate** | The value updates as you type in the details step. |
| **Value reveal** | Slot-machine digit roll, a gauge whose arc shows the 80% range with a Ready Reckoner marker, and a factor waterfall. |
| **Everywhere** | ⌘K / Ctrl+K command palette, cursor-spotlight cards, rotating comet borders, magnetic buttons, 3D tilt cards, a market ticker, a re-ranking leaderboard, chart crosshair tooltips and blur page transitions. |

All motion is transform/opacity only and switches off under the OS "reduce motion" setting. The 3D scene is code-split, so it loads only where it is used.

## The city model (re-bakeable)

The drone scene is baked from open data into `frontend/public/geo/` (about 5.4 MB for the city view, plus about 1.2 MB per zone streamed only when you zoom in):

```bash
cd backend/tools
../.venv/bin/python fetch_dem.py     # elevation tiles (AWS Terrain Tiles, SRTM) -> cache/dem
../.venv/bin/python fetch_osm.py     # OSM layers via a public Overpass mirror (2 requests) -> cache/
../.venv/bin/python bake_city.py     # -> terrain.bin, aerial textures, night glow, buildings, trees, features,
                                     #    + detail_<zone>_* (2 m/px texture, terrain, buildings, trees, lights) per zone
```

- **Projection:** a focus lens keeps true scale within about 9 km of the centre and compresses beyond, so the Ghats and Sinnar fit in one frame. Real lat/lon maps to world coordinates, so dropping a pin returns exact coordinates to the valuation.
- **Licences and credits:** credits stay visible in the scene. Elevation: AWS Terrain Tiles (SRTM, Mapzen). Map data © OpenStreetMap contributors (ODbL).
- **Real vs generated:** buildings, fields and trees are generated from mapped land use. They are not surveyed footprints.

## Two engines: works with or without an API key

| | Local engine (default, no key) | Google Gemini (when a key is set) |
|---|---|---|
| Photo analysis | Classical computer vision: type, construction, condition 1–5, floors from facade rhythm, rust and damp detection, EXIF GPS, quality checks, mixed-photo check | Gemini vision: the same fields plus defects, roof and facade, age band, detection boxes, stock or edited photo checks |
| Valuation | Gradient-boosted quantile models (P10/P50/P90), comparables, cost and income approaches | Same, always local |
| Advisor note | Rule-based, English + Marathi | Written by Gemini, English + Marathi |

There are two ways to add a key:

1. Paste it in **Settings** in the app. It is verified, then saved to `backend/data/settings.json` with mode 600.
2. Or put `GEMINI_API_KEY=` in `backend/.env` (`GOOGLE_API_KEY` also works). Keys come from [Google AI Studio](https://aistudio.google.com/apikey).

If the key is missing, invalid, out of quota or the network is down, or Gemini blocks a request, the app silently uses the local engine, so nothing breaks. The model is set with `NASHIKVAL_GEMINI_MODEL` (default `gemini-3.8-flash`).

## What is inside

```
backend/app/
  zones.py         7 Nashik zones: rates, rents, Ready Reckoner placeholders, flags, catalysts
  data_gen.py      seed dataset (synthetic, ~10k records 2016-2026) - replace with real data
  ml.py            Ridge vs Random Forest vs Gradient Boosting comparison + quantile models + factor waterfall
  vision_local.py  built-in image engine (Pillow + NumPy)
  ai_engine.py     optional Google Gemini vision + advisor, with automatic fallback
  valuation.py     AI ensemble + sales comparison + cost + income, risk flags, outlook
  forecast.py      constant-quality price index and 5-year bear/base/bull forecasts
  main.py          FastAPI routes; serves the built UI
frontend/src/
  pages/           Pulse (3D price terrain + time machine), Valuate (wizard), Explore,
                   Compare, Model lab, Settings, Report (print to PDF)
  components/      city/CityScene + city/geo (drone scene, real terrain), Atlas (fallback wrapper), fx (digit roll, gauge,
                   magnetic, tilt, ticker, boot intro, command palette), ScanTheatre,
                   TimeChart, Waterfall, TerrainMap (2D fallback)
```

### Main API

`GET /api/zones` · `GET /api/terrain?ptype=&year=` · `GET /api/zones/{id}/series?ptype=` · `POST /api/analyze` (multipart photos) · `POST /api/valuate` · `POST /api/compare` · `GET /api/models` · `POST /api/admin/retrain` · `GET|POST|DELETE /api/settings/api-key`

## Before production: replace the seed data

All prices are **illustrative**. The seed transactions are synthetic. Zone base rates are anchored to public 2025–26 asking prices (for example Gangapur Road ≈ ₹5,550/sq ft and Satpur MIDC ≈ ₹6,070/sq m). The Ready Reckoner figures are placeholders.

1. Put real records in `backend/data/transactions.csv` with the same columns. Sources: IGR registrations, MIDC records, field survey and valuer reports.
2. Update the base rates, rents and official Ready Reckoner rates in `zones.py`.
3. Retrain using **Model lab → Retrain**, or `POST /api/admin/retrain`.
4. Calibrate the construction replacement costs in `zones.py` against CPWD plinth-area rates.

Outputs are indicative AI-assisted estimates, not statutory valuations.
