"""Download open Terrarium elevation tiles (AWS Terrain Tiles; SRTM and others) for the Nashik scene."""
import math, subprocess
from pathlib import Path

Z = 12
LON = (73.40, 74.25)
LAT = (19.65, 20.30)
D = Path(__file__).parent / "cache" / "dem"

def tx(lon): return int((lon + 180) / 360 * 2 ** Z)
def ty(lat):
    r = math.radians(lat)
    return int((1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * 2 ** Z)

xs, ys = range(tx(LON[0]), tx(LON[1]) + 1), range(ty(LAT[1]), ty(LAT[0]) + 1)
n = 0
for x in xs:
    for y in ys:
        f = D / f"{Z}_{x}_{y}.png"
        if f.exists():
            continue
        subprocess.run(["curl", "-sS", "--fail", "--max-time", "60", "-o", str(f),
                        f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{x}/{y}.png"], check=True)
        n += 1
print(f"tiles x {xs.start}-{xs.stop-1}, y {ys.start}-{ys.stop-1}: {len(xs)*len(ys)} total, {n} downloaded")
