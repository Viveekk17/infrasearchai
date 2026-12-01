"""Nashik phase-1 zone catalogue.

Base rates are indicative 2026 figures in Rs per sq ft (built-up for flats,
buildings and sheds; land area for plots). They are anchored to public
2025-26 portal asking prices and MIDC notices and MUST be recalibrated on
IGR registered-sale data before production use.
Coordinates are approximate zone centroids.
"""
from __future__ import annotations

import math

PTYPES = ["shed", "plot", "flat", "building"]
PTYPE_LABEL = {"shed": "Industrial shed", "plot": "Plot", "flat": "Flat", "building": "Building"}
TYPICAL_AREA = {"shed": 10000, "plot": 3000, "flat": 950, "building": 5000}

ZONES: list[dict] = [
    {
        "id": "satpur", "name": "Satpur MIDC", "name_mr": "सातपूर एमआयडीसी",
        "kind": "industrial", "lat": 20.0065, "lon": 73.7395,
        "map": [0.17, 0.36],
        "rates": {"shed": 3600, "plot": 565, "flat": 4300, "building": 4800},
        "g_hist": 0.050, "g_fore": 0.055, "dist_center": 6.0, "dist_highway": 3.5,
        "flood_p": 0.04, "midc": True,
        "rent": {"shed": 24, "flat": 14, "building": 30},
        "asr": {"shed": 3000, "plot": 480, "flat": 3700, "building": 4000},
        "character": "Mature engineering estate close to the city",
        "drivers": ["Road width and frontage", "Sanctioned power load (kVA)", "Remaining MIDC lease", "Access to Trimbak Road"],
        "flags": ["95-year MIDC leasehold, transfer charges apply", "Older PEB and AC-sheet stock"],
    },
    {
        "id": "ambad", "name": "Ambad MIDC", "name_mr": "अंबड एमआयडीसी",
        "kind": "industrial", "lat": 19.9615, "lon": 73.7465,
        "map": [0.27, 0.78],
        "rates": {"shed": 3400, "plot": 600, "flat": 3900, "building": 4400},
        "g_hist": 0.060, "g_fore": 0.065, "dist_center": 7.0, "dist_highway": 1.5,
        "flood_p": 0.02, "midc": True,
        "rent": {"shed": 22, "flat": 13, "building": 27},
        "asr": {"shed": 2800, "plot": 500, "flat": 3300, "building": 3700},
        "character": "Largest auto-ancillary cluster in Nashik",
        "drivers": ["Crane bays and floor load", "Labour catchment (CIDCO)", "Mumbai-Agra highway access", "Ring-road link"],
        "flags": ["MIDC leasehold: confirm permitted use", "Residential spill-over around CIDCO"],
    },
    {
        "id": "sinnar", "name": "Sinnar MIDC", "name_mr": "सिन्नर एमआयडीसी",
        "kind": "industrial", "lat": 19.8705, "lon": 74.0190,
        "map": [0.90, 0.80],
        "rates": {"shed": 2600, "plot": 420, "flat": 2900, "building": 3200},
        "g_hist": 0.075, "g_fore": 0.090, "dist_center": 30.0, "dist_highway": 1.0,
        "flood_p": 0.01, "midc": True,
        "rent": {"shed": 18, "flat": 10, "building": 20},
        "asr": {"shed": 2100, "plot": 350, "flat": 2400, "building": 2600},
        "character": "Growth estate on the Nashik-Pune highway",
        "drivers": ["Samruddhi and logistics access", "Plot size", "Water supply", "New MIDC land nearby"],
        "flags": ["Black-cotton soil pockets: deeper foundations", "Thin trade data, cost approach weighted higher"],
    },
    {
        "id": "gangapur", "name": "Gangapur Road", "name_mr": "गंगापूर रोड",
        "kind": "residential", "lat": 20.0135, "lon": 73.7690,
        "map": [0.36, 0.18],
        "rates": {"shed": None, "plot": 2400, "flat": 5550, "building": 6400},
        "g_hist": 0.060, "g_fore": 0.070, "dist_center": 3.5, "dist_highway": 6.0,
        "flood_p": 0.18, "midc": False,
        "rent": {"flat": 17, "building": 38},
        "asr": {"plot": 1900, "flat": 4600, "building": 5200},
        "character": "Premium residential corridor",
        "drivers": ["Floor level and amenities", "Schools and hospitals", "River and green views", "FSI/TDR headroom"],
        "flags": ["Godavari flood line in low-lying pockets", "UDCPR FSI and TDR rules"],
    },
    {
        "id": "nroad", "name": "Nashik Road", "name_mr": "नाशिक रोड",
        "kind": "mixed", "lat": 19.9530, "lon": 73.8360,
        "map": [0.70, 0.40],
        "rates": {"shed": 2900, "plot": 1900, "flat": 4000, "building": 4600},
        "g_hist": 0.055, "g_fore": 0.065, "dist_center": 8.0, "dist_highway": 2.5,
        "flood_p": 0.08, "midc": False,
        "rent": {"shed": 19, "flat": 12, "building": 28},
        "asr": {"shed": 2300, "plot": 1500, "flat": 3300, "building": 3800},
        "character": "Railway hub with mid-market housing",
        "drivers": ["Distance to the station", "Ring-road corridor", "Kumbh traffic plans", "Bus and rail access"],
        "flags": ["Railway and defence buffer zones", "Older load-bearing stock"],
    },
    {
        "id": "indiranagar", "name": "Indira Nagar", "name_mr": "इंदिरा नगर",
        "kind": "residential", "lat": 19.9740, "lon": 73.7900,
        "map": [0.56, 0.52],
        "rates": {"shed": None, "plot": 2200, "flat": 4200, "building": 4900},
        "g_hist": 0.050, "g_fore": 0.060, "dist_center": 4.0, "dist_highway": 0.8,
        "flood_p": 0.03, "midc": False,
        "rent": {"flat": 13, "building": 30},
        "asr": {"plot": 1750, "flat": 3500, "building": 4000},
        "character": "Established mid-to-upper residential area beside the highway",
        "drivers": ["Mumbai-Agra highway frontage", "Society age and redevelopment", "Schools and markets", "Parking"],
        "flags": ["Many 25+ year societies: redevelopment upside", "Highway noise on frontage plots"],
    },
    {
        "id": "ranenagar", "name": "Rane Nagar", "name_mr": "राणे नगर",
        "kind": "residential", "lat": 19.9660, "lon": 73.7810,
        "map": [0.40, 0.62],
        "rates": {"shed": None, "plot": 2000, "flat": 4000, "building": 4700},
        "g_hist": 0.055, "g_fore": 0.065, "dist_center": 5.0, "dist_highway": 0.6,
        "flood_p": 0.02, "midc": False,
        "rent": {"flat": 12, "building": 28},
        "asr": {"plot": 1600, "flat": 3300, "building": 3800},
        "character": "Growing residential pocket between Indira Nagar and Ambad",
        "drivers": ["Highway and ring-road access", "Proximity to Ambad jobs", "New mid-rise projects", "Internal road width"],
        "flags": ["Mixed approvals: verify OC/CC and RERA", "Internal roads narrow in parts"],
    },
]

ZONE_BY_ID = {z["id"]: z for z in ZONES}

# Forecast catalysts: (name, start_year, uplift applied fully by start+2, zones)
CATALYSTS = [
    {"name": "Simhastha Kumbh 2027", "year": 2027, "uplift": 0.02, "status": "Opens 31 Oct 2026; main bathing Aug-Sep 2027",
     "zones": ["nroad", "indiranagar", "gangapur"]},
    {"name": "Nashik ring road (~66-69 km)", "year": 2028, "uplift": 0.06, "status": "Rs 3,954 cr civil works sanctioned Mar 2026",
     "zones": ["nroad", "ambad", "ranenagar", "indiranagar"]},
    {"name": "Samruddhi Mahamarg logistics", "year": 2026, "uplift": 0.05, "status": "Operational; track logistics demand",
     "zones": ["sinnar"]},
    {"name": "New MIDC land near Nashik (~611 ha)", "year": 2028, "uplift": 0.04, "status": "Verify notification and allotment",
     "zones": ["sinnar"]},
    {"name": "Surat-Chennai greenfield expressway", "year": 2029, "uplift": 0.03, "status": "Verify alignment and stage",
     "zones": ["sinnar"]},
]

REPLACEMENT_COST = {  # Rs/sq ft 2026, (low, high), economic life, salvage
    "rcc_res": {"label": "RCC framed residential", "cost": (2000, 2700), "life": 60, "salvage": 0.10},
    "rcc_com": {"label": "RCC framed commercial / industrial", "cost": (2200, 3000), "life": 60, "salvage": 0.10},
    "peb": {"label": "PEB steel shed, Galvalume roof", "cost": (1300, 1900), "life": 40, "salvage": 0.10},
    "loadbearing": {"label": "Load-bearing masonry", "cost": (1400, 1800), "life": 40, "salvage": 0.05},
    "sheet": {"label": "AC/GI sheet shed on brick", "cost": (800, 1200), "life": 25, "salvage": 0.05},
}
CONSTRUCTIONS = list(REPLACEMENT_COST)
DEFAULT_CONSTRUCTION = {"shed": "peb", "plot": "rcc_res", "flat": "rcc_res", "building": "rcc_com"}
CAP_RATE = {"shed": 0.085, "flat": 0.032, "building": 0.07}


def haversine_km(lat1, lon1, lat2, lon2) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def nearest_zone(lat: float, lon: float) -> tuple[dict, float]:
    best = min(ZONES, key=lambda z: haversine_km(lat, lon, z["lat"], z["lon"]))
    return best, haversine_km(lat, lon, best["lat"], best["lon"])


def time_index(zone: dict, year: float) -> float:
    """Price index relative to 2026 (=1.0). History uses g_hist with a COVID dip."""
    d = year - 2026
    if d <= 0:
        v = (1 + zone["g_hist"]) ** d
        if 2020 <= year < 2021:
            v *= 0.95
        elif 2021 <= year < 2022:
            v *= 0.97
        return v
    return (1 + zone["g_fore"]) ** d


def catalyst_uplift(zone_id: str, year: float) -> float:
    up = 1.0
    for c in CATALYSTS:
        if zone_id in c["zones"] and year > c["year"] - 1:
            ramp = min(1.0, max(0.0, (year - (c["year"] - 1)) / 2))
            up *= 1 + c["uplift"] * ramp
    return up
