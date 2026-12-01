/**
 * Geography for the drone scene: the same focus-lens projection the bake used,
 * terrain height lookup, and a cached loader for the baked assets in /geo.
 * World units are kilometres (true scale within r0 of the centre, compressed beyond).
 */
import * as THREE from "three";

export interface CityMeta {
  lon0: number; lat0: number; kx: number; kz: number; r0: number; sq: number; sk: number;
  base: number; exag: number; bexag: number;
  grid: { xmin: number; xmax: number; zmin: number; zmax: number; nx: number; nz: number };
  core: number; buildings: number; trees: number; attribution: string;
  details: Record<string, { cx: number; cz: number; h: number; grid: number }>;
}
export interface DetailData {
  id: string; cx: number; cz: number; h: number; grid: number;
  heights: Float32Array; buildings: DataView; trees: DataView; lights: DataView;
  tex: THREE.Texture; glow: THREE.Texture;
}
export interface Road { c: "motorway" | "trunk" | "primary" | "secondary"; b: 0 | 1; p: number[] }
export interface Features { roads: Road[]; rail: number[][]; rivers: { c: string; n: string; p: number[] }[]; water: number[][] }
export interface CityData {
  meta: CityMeta; heights: Float32Array; features: Features;
  buildings: DataView; trees: DataView;
  tex: { outer: THREE.Texture; core: THREE.Texture; outerGlow: THREE.Texture; coreGlow: THREE.Texture };
}

const sp = (x: number, k: number) => Math.log1p(Math.exp(k * x)) / k;

export function makeGeo(m: CityMeta) {
  const lens = (r: number) => r - (1 - m.sq) * (sp(r - m.r0, m.sk) - sp(-m.r0, m.sk));
  const lensInv = (rp: number) => {
    let r = rp;
    for (let i = 0; i < 12; i++) {
      const sig = 1 / (1 + Math.exp(-m.sk * (r - m.r0)));
      r -= (lens(r) - rp) / (1 - (1 - m.sq) * sig);
    }
    return r;
  };
  const toWorld = (lat: number, lon: number): [number, number] => {
    const dx = (lon - m.lon0) * m.kx, dz = (m.lat0 - lat) * m.kz, r = Math.hypot(dx, dz);
    const s = r > 1e-9 ? lens(r) / r : 1;
    return [dx * s, dz * s];
  };
  const toGeo = (x: number, z: number): [number, number] => {
    const rp = Math.hypot(x, z), r = lensInv(rp), s = rp > 1e-9 ? r / rp : 1;
    return [m.lat0 - (z * s) / m.kz, m.lon0 + (x * s) / m.kx];
  };
  /** local scale (world units per real km) at a point, used to keep markers sized sensibly */
  const scaleAt = (x: number, z: number) => {
    const rp = Math.hypot(x, z);
    if (rp < 1e-6) return 1;
    return rp / lensInv(rp);
  };
  return { toWorld, toGeo, scaleAt };
}
export type Geo = ReturnType<typeof makeGeo>;

export function heightSampler(d: { meta: CityMeta; heights: Float32Array }) {
  const { xmin, xmax, zmin, zmax, nx, nz } = d.meta.grid;
  const h = d.heights;
  return (x: number, z: number) => {
    const fx = Math.min(nx - 1.0001, Math.max(0, ((x - xmin) / (xmax - xmin)) * (nx - 1)));
    const fz = Math.min(nz - 1.0001, Math.max(0, ((z - zmin) / (zmax - zmin)) * (nz - 1)));
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
    const k = j * nx + i;
    return h[k] * (1 - u) * (1 - v) + h[k + 1] * u * (1 - v) + h[k + nx] * (1 - u) * v + h[k + nx + 1] * u * v;
  };
}

let cache: Promise<CityData> | null = null;

export function loadCity(onProgress?: (p: number) => void): Promise<CityData> {
  if (cache) return cache;
  let done = 0;
  const total = 7;
  const tick = <T,>(p: Promise<T>) => p.then((v) => { done++; onProgress?.(done / total); return v; });
  const bin = (u: string) => tick(fetch(u).then((r) => { if (!r.ok) throw new Error(u); return r.arrayBuffer(); }));
  const loader = new THREE.TextureLoader();
  const tex = (u: string) => tick(loader.loadAsync(u).then((t) => {
    t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true;
    return t;
  }));
  cache = (async () => {
    const meta: CityMeta = await tick(fetch("/geo/meta.json").then((r) => r.json()));
    const [terrain, features, buildings, trees, outer, core, outerGlow, coreGlow] = await Promise.all([
      bin("/geo/terrain.bin"), tick(fetch("/geo/features.json").then((r) => r.json())), bin("/geo/buildings.bin"), bin("/geo/trees.bin"),
      tex("/geo/outer.jpg"), tex("/geo/core.jpg"), loader.loadAsync("/geo/outer_glow.jpg"), loader.loadAsync("/geo/core_glow.jpg"),
    ]);
    for (const g of [outerGlow, coreGlow]) { g.flipY = false; g.colorSpace = THREE.NoColorSpace; g.needsUpdate = true; }
    const el = new Uint16Array(terrain);
    const heights = new Float32Array(el.length);
    for (let i = 0; i < el.length; i++) heights[i] = ((el[i] - meta.base) / 1000) * meta.exag;
    return { meta, heights, features, buildings: new DataView(buildings), trees: new DataView(trees), tex: { outer, core, outerGlow, coreGlow } };
  })();
  cache.catch(() => { cache = null; });
  return cache;
}

const detailCache = new Map<string, Promise<DetailData>>();

/** High-detail layer for one zone: 2 m/px aerial, ~27 m terrain, street-aligned buildings, trees, street lights. */
export function loadDetail(meta: CityMeta, id: string): Promise<DetailData> {
  const hit = detailCache.get(id);
  if (hit) return hit;
  const info = meta.details[id];
  const loader = new THREE.TextureLoader();
  const bin = (u: string) => fetch(u).then((r) => { if (!r.ok) throw new Error(u); return r.arrayBuffer(); });
  const p = (async () => {
    const [h, b, t, l, tex, glow] = await Promise.all([
      bin(`/geo/detail_${id}_h.bin`), bin(`/geo/detail_${id}_b.bin`), bin(`/geo/detail_${id}_t.bin`), bin(`/geo/detail_${id}_l.bin`),
      loader.loadAsync(`/geo/detail_${id}.jpg`), loader.loadAsync(`/geo/detail_${id}_glow.jpg`),
    ]);
    tex.flipY = false; tex.colorSpace = THREE.SRGBColorSpace; tex.needsUpdate = true;
    glow.flipY = false; glow.colorSpace = THREE.NoColorSpace; glow.needsUpdate = true;
    const el = new Uint16Array(h);
    const heights = new Float32Array(el.length);
    for (let i = 0; i < el.length; i++) heights[i] = ((el[i] - meta.base) / 1000) * meta.exag;
    return { id, ...info, heights, buildings: new DataView(b), trees: new DataView(t), lights: new DataView(l), tex, glow };
  })();
  detailCache.set(id, p);
  p.catch(() => detailCache.delete(id));
  return p;
}
