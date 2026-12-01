"""One-time fetch of OpenStreetMap layers for the Nashik scene (cached; re-run only to refresh).
Data © OpenStreetMap contributors, ODbL. Uses a public Overpass mirror sparingly (2 requests)."""
import json, subprocess, time
from pathlib import Path

CACHE = Path(__file__).parent / "cache"
MIRROR = "https://maps.mail.ru/osm/tools/overpass/api/interpreter"
UA = "city-bake/1.0 (one-time offline bake)"
BIG = "19.65,73.40,20.30,74.25"
CORE = "19.90,73.68,20.08,73.90"
SINNAR = "19.84,73.97,19.91,74.07"

Q1 = f"""[out:json][timeout:180];
(
  way["highway"~"^(motorway|trunk|primary|secondary|motorway_link|trunk_link|primary_link)$"]({BIG});
  way["railway"="rail"]({BIG});
  way["waterway"~"^(river|canal)$"]({BIG});
  way["natural"="water"]({BIG});
  relation["natural"="water"]({BIG});
  way["landuse"~"^(residential|industrial|commercial|retail|forest|reservoir|quarry|military|railway)$"]({BIG});
  relation["landuse"~"^(residential|industrial|commercial|forest|reservoir)$"]({BIG});
  way["natural"~"^(wood|scrub|bare_rock)$"]({BIG});
  way["aeroway"~"^(runway|aerodrome)$"]({BIG});
);
out geom qt;"""
Q2 = f"""[out:json][timeout:180];
(
  way["highway"~"^(tertiary|tertiary_link|unclassified|residential|living_street)$"]({CORE});
  way["highway"~"^(tertiary|unclassified|residential|service)$"]({SINNAR});
  way["leisure"~"^(park|garden|stadium|pitch)$"]({CORE});
  way["landuse"~"^(farmland|orchard|vineyard|meadow|grass|recreation_ground)$"]({CORE});
);
out geom qt;"""

for name, q in (("osm_main.json", Q1), ("osm_core.json", Q2)):
    out = CACHE / name
    if out.exists():
        print("cached", name, out.stat().st_size // 1024, "KB"); continue
    t = time.time()
    # curl uses the system trust store (python's bundle rejects this network's TLS chain)
    subprocess.run(["curl", "-sS", "--fail", "--max-time", "300", "-A", UA, "--data-urlencode", f"data={q}", "-o", str(out), MIRROR], check=True)
    data = out.read_bytes()
    j = json.loads(data)
    print(name, len(data) // 1024, "KB", len(j.get("elements", [])), "elements", f"{time.time()-t:.0f}s")
    time.sleep(3)
