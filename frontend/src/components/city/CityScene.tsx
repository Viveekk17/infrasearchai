/**
 * "Living Nashik" – a drone flight over the real city.
 * Terrain: real elevation (AWS Terrain Tiles / SRTM). Roads, rivers, reservoirs, land use:
 * OpenStreetMap (© OpenStreetMap contributors, ODbL). Buildings, fields and trees are
 * procedurally generated from that land use. Price towers float over each zone.
 */
import { CameraControls, CameraControlsImpl, Edges, Sky, Stars } from "@react-three/drei";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Bloom, BrightnessContrast, EffectComposer, HueSaturation, ToneMapping, Vignette } from "@react-three/postprocessing";
import { ToneMappingMode } from "postprocessing";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { Zone } from "../../api";
import { inr } from "../../api";
import { reducedMotion } from "../hooks";
import type { CityData, DetailData, Geo } from "./geo";
import { heightSampler, loadCity, loadDetail, makeGeo } from "./geo";

export interface AtlasProps {
  zones: Zone[];
  rates: Record<string, number | null>;
  today?: Record<string, number | null>;
  max?: number;
  selected?: string | null;
  onSelect?: (id: string) => void;
  future?: boolean;
  pin?: { lat: number; lon: number } | null;
  onPick?: (lat: number, lon: number) => void;
  autoRotate?: boolean;
  focusOnSelect?: boolean;
  home?: readonly [number, number, number, number, number, number];
  theme?: "light" | "dark";
  /** px kept clear on the right for a floating card (edge markers avoid it) */
  reserveRight?: number;
}

const HMAX = 2.6, TW = 0.3;
const LITE = typeof window !== "undefined" && (window.innerWidth < 760 || (navigator.hardwareConcurrency ?? 8) <= 4);

/* ---------------- environment per theme ---------------- */
interface Env {
  day: boolean; bg: string; fog: string; fogD: number; sun: [number, number, number]; sunColor: string; sunI: number;
  hemi: [string, string, number]; water: string; waterSky: string; towers: { base: string; hover: string; sel: string; emis: [number, number, number] };
  cap: [number, number, number]; capSel: [number, number, number]; ghostFut: string; edgeFut: string; ghostHist: string; edgeHist: string;
  bloom: number; bloomThr: number; vignette: number; trees: string[];
}
const ENV: Record<"light" | "dark", Env> = {
  light: {
    day: true, bg: "#cdd9e6", fog: "#d3dbe4", fogD: 0.0068, sun: [0.66, 0.34, 0.4], sunColor: "#ffd8a8", sunI: 2.7,
    hemi: ["#dbe8ff", "#7d6a4f", 0.95], water: "#2f6d73", waterSky: "#b9d3e6",
    towers: { base: "#18b5bd", hover: "#3fd0d4", sel: "#ff8a1f", emis: [0.35, 0.5, 0.6] }, cap: [0.6, 2.2, 2.3], capSel: [2.6, 1.3, 0.3],
    ghostFut: "#ff8a1f", edgeFut: "#ff7a00", ghostHist: "#ffffff", edgeHist: "#e8f6f7",
    bloom: 0.55, bloomThr: 0.9, vignette: 0.35, trees: ["#4f6b3a", "#5d7a40", "#3f5a33", "#6b7f45", "#536f3c"],
  },
  dark: {
    day: false, bg: "#05070f", fog: "#0a0e1c", fogD: 0.0135, sun: [-0.35, 0.55, -0.5], sunColor: "#8fa8ff", sunI: 0.45,
    hemi: ["#25305a", "#05060a", 0.3], water: "#0b1c26", waterSky: "#1c2a4a",
    towers: { base: "#1fb5bb", hover: "#53e0e4", sel: "#ff9a2e", emis: [0.45, 0.6, 0.75] }, cap: [0.7, 2.6, 2.7], capSel: [4, 2.1, 0.6],
    ghostFut: "#ff9a2e", edgeFut: "#ffc070", ghostHist: "#ffffff", edgeHist: "#bfeff0",
    bloom: 1.05, bloomThr: 0.62, vignette: 0.7, trees: ["#1d2a1f", "#223024", "#1a261c", "#26331f", "#1f2b22"],
  },
};

const LANDMARKS: { t: string; lat: number; lon: number; cls?: string }[] = [
  { t: "Gangapur Dam", lat: 20.045, lon: 73.675, cls: "water" },
  { t: "Godavari", lat: 20.004, lon: 73.735, cls: "river" },
  { t: "Panchavati · Ramkund", lat: 20.007, lon: 73.793 },
  { t: "Pandavleni Caves", lat: 19.941, lon: 73.749 },
  { t: "Trimbakeshwar · Brahmagiri", lat: 19.932, lon: 73.531 },
  { t: "Anjaneri", lat: 19.918, lon: 73.578 },
  { t: "Nashik Road Stn", lat: 19.947, lon: 73.842 },
  { t: "Ozar Airport", lat: 20.119, lon: 73.913 },
  { t: "Mumbai–Agra Hwy", lat: 20.045, lon: 73.835 },
  { t: "← Igatpuri · Samruddhi", lat: 19.79, lon: 73.62 },
];

/* ---------------- shared GLSL ---------------- */
const NOISE = /* glsl */ `
float h21(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
float fbm2(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++){ v += a*vnoise(p); p *= 2.07; a *= 0.5; } return v; }`;

/* ---------------- terrain ---------------- */
/* ---------------- shared uniforms: terrain look + streamed detail ---------------- */
type U<T> = { value: T };
interface TerrainU {
  uOuter: U<THREE.Texture>; uCore: U<THREE.Texture>; uOG: U<THREE.Texture>; uCG: U<THREE.Texture>;
  uExt: U<THREE.Vector4>; uCoreR: U<number>; uNight: U<number>; uTime: U<number>; uCloud: U<number>;
}
export interface DetailU {
  uDet: U<THREE.Texture>; uDetGlow: U<THREE.Texture>; uDetRect: U<THREE.Vector4>; uDetOn: U<number>;
  uHole: U<THREE.Vector4>; uHoleOn: U<number>; uNight: U<number>;
}
const BLANK = (() => { const t = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1); t.needsUpdate = true; return t; })();

function terrainGeometry(nx: number, nz: number, x0: number, x1: number, z0: number, z1: number, h: (i: number, j: number) => number) {
  const pos = new Float32Array(nx * nz * 3);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i;
    pos[k * 3] = x0 + (i / (nx - 1)) * (x1 - x0); pos[k * 3 + 1] = h(i, j); pos[k * 3 + 2] = z0 + (j / (nz - 1)) * (z1 - z0);
  }
  const idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
  let o = 0;
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = j * nx + i, b = a + 1, c = a + nx, e = c + 1;
    idx[o++] = a; idx[o++] = c; idx[o++] = b; idx[o++] = b; idx[o++] = c; idx[o++] = e;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  return g;
}

/** Terrain material: valley + core aerial, streamed 2 m/px detail, near-camera grain, cloud shadows, night glow. */
function makeTerrainMat(uni: TerrainU, det: DetailU, patch: boolean) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.96, metalness: 0, polygonOffset: patch, polygonOffsetFactor: patch ? -1 : 0, polygonOffsetUnits: patch ? -1 : 0 });
  m.customProgramCacheKey = () => `nv-terrain-${patch ? "patch" : "base"}`;   // variants must not share a compiled program
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uni, det);
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW;")
      .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvW = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", `#include <common>
      varying vec3 vW; uniform sampler2D uOuter, uCore, uOG, uCG, uDet, uDetGlow; uniform vec4 uExt, uDetRect, uHole;
      uniform float uCoreR, uNight, uTime, uCloud, uDetOn, uHoleOn;
      ${NOISE}`)
      .replace("#include <clipping_planes_fragment>", `#include <clipping_planes_fragment>
        ${patch ? "" : "if (uHoleOn > 0.5 && vW.x > uHole.x && vW.x < uHole.y && vW.z > uHole.z && vW.z < uHole.w) discard;"}`)
      .replace("#include <map_fragment>", `
        vec2 uvO = vec2((vW.x - uExt.x) / (uExt.y - uExt.x), (vW.z - uExt.z) / (uExt.w - uExt.z));
        vec2 uvC = (vW.xz + uCoreR) / (2.0 * uCoreR);
        float inC = smoothstep(0.0, 0.035, min(min(uvC.x, 1.0 - uvC.x), min(uvC.y, 1.0 - uvC.y)));
        vec3 alb = mix(texture2D(uOuter, uvO).rgb, texture2D(uCore, clamp(uvC, 0.0, 1.0)).rgb, inC);
        vec2 uvD = vec2((vW.x - uDetRect.x) / (uDetRect.y - uDetRect.x), (vW.z - uDetRect.z) / (uDetRect.w - uDetRect.z));
        float inD = uDetOn * smoothstep(0.0, 0.07, min(min(uvD.x, 1.0 - uvD.x), min(uvD.y, 1.0 - uvD.y)));
        alb = mix(alb, texture2D(uDet, clamp(uvD, 0.0, 1.0)).rgb, inD);
        float camD = distance(cameraPosition, vW);
        float nearF = 1.0 - smoothstep(0.8, 4.5, camD);
        vec2 gq = (vW.xz - floor(vW.xz / 6.0) * 6.0);
        float grain = vnoise(gq * 1700.0) * 0.55 + vnoise(gq * 380.0) * 0.45;
        alb *= mix(1.0, 0.84 + 0.32 * grain, nearF);
        float cl = fbm2(vW.xz * 0.16 + vec2(uTime * 0.012, uTime * 0.006));
        alb *= mix(1.0, 0.68, smoothstep(0.56, 0.74, cl) * uCloud);
        diffuseColor.rgb *= alb;`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        float glow = mix(texture2D(uOG, uvO).r, texture2D(uCG, clamp(uvC, 0.0, 1.0)).r, inC);
        glow = mix(glow, texture2D(uDetGlow, clamp(uvD, 0.0, 1.0)).r, inD);
        totalEmissiveRadiance += uNight * vec3(1.0, 0.5, 0.18) * pow(glow, 2.1) * 1.05;`)
      .replace("#include <fog_fragment>", `#include <fog_fragment>
        #ifdef USE_FOG
        float edgeD = min(min(vW.x - uExt.x, uExt.y - vW.x), min(vW.z - uExt.z, uExt.w - vW.z));
        gl_FragColor.rgb = mix(fogColor, gl_FragColor.rgb, smoothstep(0.0, 6.0, edgeD));
        #endif`);
  };
  return m;
}

function Terrain({ d, uni, det, onPick }: { d: CityData; uni: TerrainU; det: DetailU; onPick?: (x: number, z: number) => void }) {
  const geom = useMemo(() => {
    const g = d.meta.grid;
    return terrainGeometry(g.nx, g.nz, g.xmin, g.xmax, g.zmin, g.zmax, (i, j) => d.heights[j * g.nx + i]);
  }, [d]);
  const mat = useMemo(() => makeTerrainMat(uni, det, false), [uni, det]);
  const gl = useThree((st) => st.gl);
  useEffect(() => {
    const a = Math.min(16, gl.capabilities.getMaxAnisotropy());
    for (const t of [d.tex.outer, d.tex.core]) { t.anisotropy = a; t.needsUpdate = true; }
  }, [d, gl]);
  useFrame((s) => { if (!reducedMotion()) uni.uTime.value = s.clock.elapsedTime; });
  return (
    <mesh geometry={geom} material={mat}
      onClick={(e: ThreeEvent<MouseEvent>) => { if (!onPick || e.delta > 6) return; e.stopPropagation(); onPick(e.point.x, e.point.z); }} />
  );
}

/* ---------------- ribbons (roads, rivers, rail) ---------------- */
function ribbons(lines: { p: number[]; w: number; lift: number; glow?: number }[], hAt: (x: number, z: number) => number) {
  const pos: number[] = [], idx: number[] = [], glow: number[] = [];
  for (const l of lines) {
    const pts: [number, number][] = [];
    for (let i = 0; i < l.p.length; i += 2) {
      const x = l.p[i], z = l.p[i + 1];
      if (pts.length) {
        const [px, pz] = pts[pts.length - 1];
        const n = Math.ceil(Math.hypot(x - px, z - pz) / 0.06);
        for (let k = 1; k < n; k++) pts.push([px + ((x - px) * k) / n, pz + ((z - pz) * k) / n]);
      }
      pts.push([x, z]);
    }
    if (pts.length < 2) continue;
    const base = pos.length / 3;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      let tx = b[0] - a[0], tz = b[1] - a[1];
      const L = Math.hypot(tx, tz) || 1; tx /= L; tz /= L;
      const nx = -tz * l.w * 0.5, nz = tx * l.w * 0.5, [x, z] = pts[i];
      const y = Math.max(hAt(x, z), hAt(x + nx, z + nz), hAt(x - nx, z - nz)) + l.lift;
      pos.push(x + nx, y, z + nz, x - nx, y, z - nz);
      glow.push(l.glow ?? 0, l.glow ?? 0);
      if (i > 0) { const q = base + (i - 1) * 2; idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aGlow", new THREE.Float32BufferAttribute(glow, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const ROAD_W = { motorway: 0.05, trunk: 0.044, primary: 0.026, secondary: 0.016 } as const;
const ROAD_GLOW = { motorway: 1, trunk: 0.9, primary: 0.65, secondary: 0.35 } as const;

function Roads({ d, hAt, env }: { d: CityData; hAt: (x: number, z: number) => number; env: Env }) {
  const geom = useMemo(() => ribbons(d.features.roads.map((r) => ({ p: r.p, w: ROAD_W[r.c], lift: r.b ? 0.03 : 0.007, glow: ROAD_GLOW[r.c] })), hAt), [d, hAt]);
  const rail = useMemo(() => ribbons(d.features.rail.map((p) => ({ p, w: 0.01, lift: 0.006 })), hAt), [d, hAt]);
  const uni = useMemo(() => ({ uNight: { value: 0 } }), []);
  const mat = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({ color: "#4a4b52", roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, uni);
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute float aGlow; varying float vGlow;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvGlow = aGlow;");
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vGlow; uniform float uNight;")
        .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += uNight * vGlow * vec3(1.0, 0.58, 0.22) * 1.6;");
    };
    return m;
  }, [uni]);
  useEffect(() => { uni.uNight.value = env.day ? 0 : 1; }, [env, uni]);
  return (
    <group>
      <mesh geometry={geom} material={mat} />
      <mesh geometry={rail}><meshStandardMaterial color={env.day ? "#5b4c44" : "#1c1714"} roughness={1} polygonOffset polygonOffsetFactor={-1} /></mesh>
    </group>
  );
}

/* ---------------- water: rivers, reservoirs, ponds ---------------- */
function Water({ d, hAt, env }: { d: CityData; hAt: (x: number, z: number) => number; env: Env }) {
  const rivers = useMemo(() => ribbons(d.features.rivers.map((r) => ({ p: r.p, w: r.c === "river" ? 0.055 : 0.016, lift: 0.01 })), hAt), [d, hAt]);
  const lakes = useMemo(() => {
    const geos: THREE.BufferGeometry[] = [];
    for (const w of d.features.water) {
      const pts: THREE.Vector2[] = [];
      const hs: number[] = [];
      for (let i = 0; i < w.length; i += 2) { pts.push(new THREE.Vector2(w[i], -w[i + 1])); hs.push(hAt(w[i], w[i + 1])); }
      if (pts.length < 3) continue;
      hs.sort((a, b) => a - b);
      const level = hs[Math.floor(hs.length * 0.5)] + 0.012;
      const g = new THREE.ShapeGeometry(new THREE.Shape(pts));
      g.rotateX(-Math.PI / 2);
      g.translate(0, level, 0);
      geos.push(g);
    }
    if (!geos.length) return null;
    let n = 0, ni = 0;
    for (const g of geos) { n += g.attributes.position.count; ni += g.index ? g.index.count : 0; }
    const pos = new Float32Array(n * 3), idx = new Uint32Array(ni);
    let o = 0, oi = 0;
    for (const g of geos) {
      pos.set(g.attributes.position.array as Float32Array, o * 3);
      const gi = g.index!.array;
      for (let k = 0; k < gi.length; k++) idx[oi++] = gi[k] + o;
      o += g.attributes.position.count;
      g.dispose();
    }
    const m = new THREE.BufferGeometry();
    m.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    m.setIndex(new THREE.BufferAttribute(idx, 1));
    m.computeVertexNormals();
    return m;
  }, [d, hAt]);
  const uni = useMemo(() => ({ uTime: { value: 0 }, uSky: { value: new THREE.Color(env.waterSky) } }), []); // eslint-disable-line react-hooks/exhaustive-deps
  const mat = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({ color: env.water, roughness: 0.16, metalness: 0.05, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, uni);
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW2;")
        .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvW2 = (modelMatrix * vec4(transformed, 1.0)).xyz;");
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", `#include <common>\nvarying vec3 vW2; uniform float uTime; uniform vec3 uSky;\n${NOISE}`)
        .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
          vec2 rp = vW2.xz * 38.0;
          float n1 = vnoise(rp + vec2(uTime * 0.9, uTime * 0.4)) - 0.5, n2 = vnoise(rp * 1.7 - vec2(uTime * 0.6, -uTime * 0.7)) - 0.5;
          normal = normalize(normal + vec3(n1, 0.0, n2) * 0.22);`)
        .replace("#include <opaque_fragment>", `#include <opaque_fragment>
          float fres = pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), 3.0);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, uSky, fres * 0.75);`);
    };
    return m;
  }, [uni, env.water]);
  useEffect(() => { mat.color.set(env.water); uni.uSky.value.set(env.waterSky); }, [env, mat, uni]);
  useFrame((s) => { if (!reducedMotion()) uni.uTime.value = s.clock.elapsedTime; });
  return (
    <group>
      <mesh geometry={rivers} material={mat} />
      {lakes && <mesh geometry={lakes} material={mat} />}
    </group>
  );
}

/* ---------------- buildings ---------------- */
const FACADE: Record<number, string[]> = {
  0: ["#efe9de", "#e6dccb", "#f2e1d2", "#dde4e6", "#ecd7cc", "#e7dfc6", "#d6d0c6", "#f4efe6", "#e9d3c5", "#d9e2e0"],
  1: ["#d8d4cc", "#cfd6db", "#e2ddd2", "#c6ccd2", "#e9e4da"],
  2: ["#c3c6c8", "#9fb3c6", "#cfcac0", "#b4b8ba", "#a8bccb"],
  3: ["#e4e8ec", "#c5d1db", "#d8d2ca", "#b9c7d4", "#eceae6"],
};

/** Building material: facade colour, glass windows on walls, lit windows at night, optional detail hole + rise-in. */
function makeBuildingMat(det: DetailU, opts: { hole: boolean; grow?: U<number> }) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0.02 });
  m.customProgramCacheKey = () => `nv-bld-${opts.hole ? 1 : 0}-${opts.grow ? 1 : 0}`;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, det, opts.grow ? { uGrow: opts.grow } : {});
    sh.vertexShader = sh.vertexShader.replace("#include <common>", `#include <common>
      attribute vec3 aSize; attribute float aSeed; attribute float aKind; uniform vec4 uHole; uniform float uHoleOn; ${opts.grow ? "uniform float uGrow;" : ""}
      varying vec3 vUnit; varying vec3 vNL; varying vec3 vSize; varying float vSeed; varying float vKind;`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        vUnit = position; vNL = normal; vSize = aSize; vSeed = aSeed; vKind = aKind;
        ${opts.grow ? "transformed.y *= clamp(uGrow * 1.6 - aSeed * 0.6, 0.0, 1.0);" : ""}`)
      .replace("#include <project_vertex>", `#include <project_vertex>
        ${opts.hole ? `#ifdef USE_INSTANCING
        vec3 ip = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        if (uHoleOn > 0.5 && ip.x > uHole.x && ip.x < uHole.y && ip.z > uHole.z && ip.z < uHole.w) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        #endif` : ""}`);
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", `#include <common>
      varying vec3 vUnit; varying vec3 vNL; varying vec3 vSize; varying float vSeed; varying float vKind; uniform float uNight;
      float bh(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        float wall = 1.0 - step(0.5, abs(vNL.y));
        float sCoord = abs(vNL.x) > 0.5 ? (vUnit.z + 0.5) * vSize.z : (vUnit.x + 0.5) * vSize.x;
        float tCoord = vUnit.y * vSize.y;
        vec2 cell = vec2(sCoord / 3.6, tCoord / 3.2);
        vec2 fc = fract(cell);
        float shed = step(1.5, vKind) * step(vKind, 2.5);
        float win = wall * (1.0 - shed) * step(0.24, fc.x) * step(fc.x, 0.76) * step(0.32, fc.y) * step(fc.y, 0.8)
                  * step(2.8, tCoord) * step(tCoord, vSize.y - 0.6);
        float band = wall * (1.0 - shed) * (1.0 - step(0.08, fract(tCoord / 3.2))) * step(3.0, tCoord);
        float ribs = shed * wall * step(0.5, fract(sCoord / 1.2));
        float roofEdge = (1.0 - wall) * (1.0 - shed) * step(0.44, max(abs(vUnit.x), abs(vUnit.z)));
        diffuseColor.rgb *= mix(1.0, 0.58, win);
        diffuseColor.rgb += win * vec3(0.02, 0.04, 0.07);
        diffuseColor.rgb *= 1.0 - band * 0.18 - ribs * 0.08;
        diffuseColor.rgb *= mix(0.6, 1.0, smoothstep(0.0, 7.0, tCoord));
        float roof = (1.0 - wall);
        float rs = bh(vec2(vSeed * 37.0, vKind + 3.0));
        vec3 terrace = mix(vec3(0.74, 0.72, 0.68), vec3(0.6, 0.58, 0.55), rs);
        terrace = mix(terrace, vec3(0.64, 0.4, 0.31), step(0.86, rs) * step(vSize.y, 12.0));
        vec3 sheet = mix(vec3(0.78, 0.8, 0.82), vec3(0.42, 0.54, 0.68), step(0.55, rs)) * (0.92 + 0.08 * step(0.5, fract((vUnit.x + 0.5) * vSize.x / 1.1)));
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(terrace, sheet, shed), roof * 0.85);
        diffuseColor.rgb *= mix(0.86, 1.0, wall) * (1.0 + roofEdge * 0.12);
        diffuseColor.rgb *= mix(1.0, 0.32, uNight);`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        float lit = step(0.5, bh(floor(cell) + vSeed * 91.7 + abs(vNL.xz) * 13.0));
        vec3 warm = mix(vec3(1.0, 0.7, 0.38), vec3(0.72, 0.84, 1.0), step(0.82, bh(floor(cell) * 1.7 + vSeed)));
        totalEmissiveRadiance += uNight * win * lit * warm * 1.9;
        totalEmissiveRadiance += uNight * shed * wall * step(0.88, bh(floor(cell) + vSeed)) * vec3(1.0, 0.85, 0.6) * 0.9;
        float roofTop = step(0.5, vNL.y) * step(8.5, vKind * 3.0) * step(30.0, vSize.y);
        totalEmissiveRadiance += uNight * roofTop * vec3(1.6, 0.1, 0.05) * step(0.42, length(vUnit.xz));`);
  };
  return m;
}

/** Instanced buildings from a packed buffer: int16 x,z | u8 w/2, d/2, h, rot, kind, var [, tank]. */
function BuildingLayer({ data, stride, every = 1, hAt, bexag, wdScale, det, hole, grow }: {
  data: DataView; stride: number; every?: number; hAt: (x: number, z: number) => number; bexag: number; wdScale: number;
  det: DetailU; hole: boolean; grow?: U<number>;
}) {
  const mesh = useRef<THREE.InstancedMesh>(null!);
  const { count, geom } = useMemo(() => {
    const count = Math.floor(data.byteLength / stride / every);
    const g = new THREE.BoxGeometry(1, 1, 1);
    g.translate(0, 0.5, 0);
    const size = new Float32Array(count * 3), seed = new Float32Array(count), kind = new Float32Array(count);
    for (let n = 0; n < count; n++) {
      const o = n * every * stride;
      size[n * 3] = data.getUint8(o + 4) * 2; size[n * 3 + 1] = data.getUint8(o + 6); size[n * 3 + 2] = data.getUint8(o + 5) * 2;
      seed[n] = data.getUint8(o + 9) / 255; kind[n] = data.getUint8(o + 8);
    }
    g.setAttribute("aSize", new THREE.InstancedBufferAttribute(size, 3));
    g.setAttribute("aSeed", new THREE.InstancedBufferAttribute(seed, 1));
    g.setAttribute("aKind", new THREE.InstancedBufferAttribute(kind, 1));
    return { count, geom: g };
  }, [data, stride, every]);
  const mat = useMemo(() => makeBuildingMat(det, { hole, grow }), [det, hole, grow]);
  useEffect(() => {
    const m = mesh.current;
    const o3 = new THREE.Object3D(), c = new THREE.Color();
    for (let n = 0; n < count; n++) {
      const o = n * every * stride;
      const x = data.getInt16(o, true) / 1000, z = data.getInt16(o + 2, true) / 1000;
      const w = (data.getUint8(o + 4) * 2) / 1000, dd = (data.getUint8(o + 5) * 2) / 1000, h = (data.getUint8(o + 6) * bexag) / 1000;
      const rot = (data.getUint8(o + 7) / 255) * Math.PI, kind = data.getUint8(o + 8), v = data.getUint8(o + 9);
      o3.position.set(x, hAt(x, z) - 0.003, z);
      o3.rotation.set(0, rot, 0);
      o3.scale.set(w * wdScale, Math.max(0.004, h), dd * wdScale);
      o3.updateMatrix();
      m.setMatrixAt(n, o3.matrix);
      const pal = FACADE[kind] ?? FACADE[0];
      m.setColorAt(n, c.set(pal[v % pal.length]));
    }
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.computeBoundingSphere();
  }, [data, stride, every, hAt, bexag, wdScale, count]);
  return <instancedMesh ref={mesh} args={[geom, mat, count]} frustumCulled={false} />;
}

/** Instanced trees (int16 x,z | u8 size m, var); base layer can step aside inside the detail hole. */
function TreeLayer({ data, hAt, env, det, hole, scale = 1.6 }: { data: DataView; hAt: (x: number, z: number) => number; env: Env; det: DetailU; hole: boolean; scale?: number }) {
  const mesh = useRef<THREE.InstancedMesh>(null!);
  const count = data.byteLength / 6;
  const geom = useMemo(() => new THREE.IcosahedronGeometry(1, 0), []);
  const mat = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true });
    m.customProgramCacheKey = () => `nv-tree-${hole ? 1 : 0}`;
    if (hole) m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, det);
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nuniform vec4 uHole; uniform float uHoleOn;")
        .replace("#include <project_vertex>", `#include <project_vertex>
          #ifdef USE_INSTANCING
          vec3 ip = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          if (uHoleOn > 0.5 && ip.x > uHole.x && ip.x < uHole.y && ip.z > uHole.z && ip.z < uHole.w) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          #endif`);
    };
    return m;
  }, [det, hole]);
  useEffect(() => {
    const m = mesh.current;
    if (!m) return;
    const o3 = new THREE.Object3D(), c = new THREE.Color();
    for (let n = 0; n < count; n++) {
      const o = n * 6;
      const x = data.getInt16(o, true) / 1000, z = data.getInt16(o + 2, true) / 1000, s = (data.getUint8(o + 4) / 1000) * scale, v = data.getUint8(o + 5);
      o3.position.set(x, hAt(x, z) + s * 0.55, z);
      o3.rotation.set(0, v, 0);
      o3.scale.set(s, s * 0.85, s);
      o3.updateMatrix();
      m.setMatrixAt(n, o3.matrix);
      m.setColorAt(n, c.set(env.trees[v % env.trees.length]));
    }
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.computeBoundingSphere();
  }, [data, hAt, count, env, scale]);
  if (!count) return null;
  return <instancedMesh ref={mesh} args={[geom, mat, count]} frustumCulled={false} />;
}

/* ---------------- streamed detail layer (one zone at a time) ---------------- */
function DetailLayer({ dd, d, hAt, env, uni, det }: { dd: DetailData; d: CityData; hAt: (x: number, z: number) => number; env: Env; uni: TerrainU; det: DetailU }) {
  const grow = useMemo<U<number>>(() => ({ value: reducedMotion() ? 1 : 0 }), [dd]);
  const [showTanks, setShowTanks] = useState(reducedMotion());
  const x0 = dd.cx - dd.h, x1 = dd.cx + dd.h, z0 = dd.cz - dd.h, z1 = dd.cz + dd.h, n = dd.grid;
  // detail heights, eased into the coarse terrain near the border so there is no seam
  const hD = useMemo(() => {
    const H = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = x0 + (i / (n - 1)) * (x1 - x0), z = z0 + (j / (n - 1)) * (z1 - z0);
      const edge = Math.min(x - x0, x1 - x, z - z0, z1 - z);
      const t = Math.min(1, Math.max(0, edge / 0.35)), e = t * t * (3 - 2 * t);
      H[j * n + i] = hAt(x, z) * (1 - e) + dd.heights[j * n + i] * e;
    }
    return H;
  }, [dd, hAt, n, x0, x1, z0, z1]);
  const hAtD = useMemo(() => (x: number, z: number) => {
    if (x <= x0 || x >= x1 || z <= z0 || z >= z1) return hAt(x, z);
    const fx = ((x - x0) / (x1 - x0)) * (n - 1), fz = ((z - z0) / (z1 - z0)) * (n - 1);
    const i = Math.min(n - 2, Math.floor(fx)), j = Math.min(n - 2, Math.floor(fz)), u = fx - i, v = fz - j, k = j * n + i;
    return hD[k] * (1 - u) * (1 - v) + hD[k + 1] * u * (1 - v) + hD[k + n] * (1 - u) * v + hD[k + n + 1] * u * v;
  }, [hD, hAt, n, x0, x1, z0, z1]);
  const patch = useMemo(() => terrainGeometry(n, n, x0, x1, z0, z1, (i, j) => hD[j * n + i]), [hD, n, x0, x1, z0, z1]);
  const patchMat = useMemo(() => makeTerrainMat(uni, det, true), [uni, det]);

  // rooftop water tanks (black, white and blue plastic tanks on Indian flat roofs)
  const tanks = useMemo(() => {
    const out: number[] = [];
    const B = dd.buildings, N = B.byteLength / 12;
    for (let k = 0; k < N; k++) {
      const o = k * 12;
      if (!B.getUint8(o + 10)) continue;
      const x = B.getInt16(o, true) / 1000, z = B.getInt16(o + 2, true) / 1000;
      const w = (B.getUint8(o + 4) * 2) / 1000, dep = (B.getUint8(o + 5) * 2) / 1000, h = (B.getUint8(o + 6) * d.meta.bexag) / 1000;
      const a = (B.getUint8(o + 7) / 255) * Math.PI, v = B.getUint8(o + 9);
      const lx = (((v % 5) / 4) - 0.5) * w * 0.5, lz = ((((v >> 3) % 5) / 4) - 0.5) * dep * 0.5;
      out.push(x + Math.cos(a) * lx + Math.sin(a) * lz, hAtD(x, z) - 0.003 + h, z - Math.sin(a) * lx + Math.cos(a) * lz, v);
    }
    return out;
  }, [dd, hAtD, d.meta.bexag]);
  const tankRef = useRef<THREE.InstancedMesh>(null!);
  const tankGeo = useMemo(() => { const g = new THREE.CylinderGeometry(0.5, 0.5, 1, 10); g.translate(0, 0.5, 0); return g; }, []);
  useEffect(() => {
    const m = tankRef.current; if (!m) return;
    const o3 = new THREE.Object3D(), c = new THREE.Color(), cols = ["#1d1f23", "#1d1f23", "#26282c", "#e9e7e1", "#2c5591"];
    for (let k = 0; k < tanks.length / 4; k++) {
      o3.position.set(tanks[k * 4], tanks[k * 4 + 1], tanks[k * 4 + 2]);
      o3.scale.set(0.0034, 0.0056, 0.0034);
      o3.updateMatrix();
      m.setMatrixAt(k, o3.matrix);
      m.setColorAt(k, c.set(cols[tanks[k * 4 + 3] % cols.length]));
    }
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.computeBoundingSphere();
  }, [tanks, showTanks]);

  // night street lights along every lane
  const lights = useMemo(() => {
    const L = dd.lights, N = L.byteLength / 4, pos = new Float32Array(N * 3);
    for (let k = 0; k < N; k++) {
      const x = L.getInt16(k * 4, true) / 1000, z = L.getInt16(k * 4 + 2, true) / 1000;
      pos[k * 3] = x; pos[k * 3 + 1] = hAtD(x, z) + 0.009; pos[k * 3 + 2] = z;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    return g;
  }, [dd, hAtD]);
  const lightMat = useMemo(() => new THREE.ShaderMaterial({
    uniforms: { uPR: { value: Math.min(window.devicePixelRatio || 1, 2) } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    vertexShader: "uniform float uPR; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = clamp(uPR * 1.6 / -mv.z, 1.0, 14.0) * 3.0; }",
    fragmentShader: "void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.0, d); gl_FragColor = vec4(vec3(2.6, 1.5, 0.6) * a, a); }",
  }), []);

  const gl = useThree((st) => st.gl);
  useEffect(() => {
    dd.tex.anisotropy = Math.min(16, gl.capabilities.getMaxAnisotropy()); dd.tex.needsUpdate = true;
    det.uDet.value = dd.tex; det.uDetGlow.value = dd.glow;
    det.uDetRect.value.set(x0, x1, z0, z1);
    det.uHole.value.set(x0 + 0.06, x1 - 0.06, z0 + 0.06, z1 - 0.06);
    det.uHoleOn.value = 1;
    det.uDetOn.value = 0;
    return () => { det.uHoleOn.value = 0; det.uDetOn.value = 0; det.uDet.value = BLANK; det.uDetGlow.value = BLANK; };
  }, [dd, det, gl, x0, x1, z0, z1]);
  useFrame((_, dt) => {
    if (det.uDetOn.value < 1) det.uDetOn.value = Math.min(1, det.uDetOn.value + dt * 1.6);
    if (grow.value < 1) {
      grow.value = Math.min(1, grow.value + dt * 0.75);
      if (grow.value >= 1 && !showTanks) setShowTanks(true);
    }
  });
  return (
    <group>
      <mesh geometry={patch} material={patchMat} />
      <BuildingLayer data={dd.buildings} stride={12} every={LITE ? 2 : 1} hAt={hAtD} bexag={d.meta.bexag} wdScale={1} det={det} hole={false} grow={grow} />
      {showTanks && (
        <instancedMesh ref={tankRef} args={[tankGeo, undefined, tanks.length / 4]} frustumCulled={false}>
          <meshStandardMaterial roughness={0.55} />
        </instancedMesh>
      )}
      {!LITE && <TreeLayer data={dd.trees} hAt={hAtD} env={env} det={det} hole={false} scale={1.8} />}
      {!env.day && <points geometry={lights} material={lightMat} />}
    </group>
  );
}

/** Streams the nearest zone's detail in when the drone descends (hysteresis avoids flicker). */
function DetailManager({ meta, ctl, onChange }: { meta: CityData["meta"]; ctl: React.RefObject<CC | null>; onChange: (id: string | null) => void }) {
  const acc = useRef(0), cur = useRef<string | null>(null);
  const tgt = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera }, dt) => {
    acc.current += dt;
    if (acc.current < 0.25 || !ctl.current) return;
    acc.current = 0;
    ctl.current.getTarget(tgt);
    const dist = camera.position.distanceTo(tgt);
    let best: string | null = null, bestD = Infinity;
    for (const [id, r] of Object.entries(meta.details)) {
      const dx = Math.abs(tgt.x - r.cx), dz = Math.abs(tgt.z - r.cz);
      if (dx < r.h * 0.95 && dz < r.h * 0.95 && dx + dz < bestD) { best = id; bestD = dx + dz; }
    }
    const want = best && dist < (cur.current === best ? 9.5 : 7.2) ? best : null;
    if (want !== cur.current) { cur.current = want; onChange(want); }
  });
  return null;
}

/* ---------------- traffic ---------------- */
interface Lane { x: Float32Array; z: Float32Array; y: Float32Array; cum: Float32Array; len: number }

function Traffic({ d, hAt, env }: { d: CityData; hAt: (x: number, z: number) => number; env: Env }) {
  const mesh = useRef<THREE.InstancedMesh>(null!);
  const sim = useMemo(() => {
    const lanes: Lane[] = [];
    for (const r of d.features.roads) {
      if (r.c === "secondary") continue;
      const xs: number[] = [], zs: number[] = [];
      for (let i = 0; i < r.p.length; i += 2) {
        if (xs.length) {
          const px = xs[xs.length - 1], pz = zs[zs.length - 1], n = Math.ceil(Math.hypot(r.p[i] - px, r.p[i + 1] - pz) / 0.05);
          for (let k = 1; k < n; k++) { xs.push(px + ((r.p[i] - px) * k) / n); zs.push(pz + ((r.p[i + 1] - pz) * k) / n); }
        }
        xs.push(r.p[i]); zs.push(r.p[i + 1]);
      }
      if (xs.length < 2) continue;
      const cum = new Float32Array(xs.length), ys = new Float32Array(xs.length);
      for (let i = 0; i < xs.length; i++) {
        cum[i] = i ? cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]) : 0;
        ys[i] = hAt(xs[i], zs[i]) + (r.b ? 0.03 : 0.007) + 0.004;
      }
      if (cum[cum.length - 1] < 0.08) continue;
      lanes.push({ x: Float32Array.from(xs), z: Float32Array.from(zs), y: ys, cum, len: cum[cum.length - 1] });
      (lanes[lanes.length - 1] as Lane & { dens?: number }).dens = r.c === "primary" ? 3.2 : 7;
    }
    const cars: { lane: number; s: number; v: number; dir: number; seg: number; col: number }[] = [];
    const cap = LITE ? 900 : 3200;
    const totalWanted = lanes.reduce((a, l) => a + l.len * ((l as Lane & { dens?: number }).dens ?? 4), 0);
    const scale = Math.min(1, cap / Math.max(1, totalWanted));
    let seed = 11;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    lanes.forEach((l, li) => {
      const n = Math.round(l.len * ((l as Lane & { dens?: number }).dens ?? 4) * scale);
      for (let k = 0; k < n; k++) cars.push({ lane: li, s: rnd() * l.len, v: 0.05 + rnd() * 0.06, dir: rnd() < 0.5 ? 1 : -1, seg: 0, col: Math.floor(rnd() * 8) });
    });
    return { lanes, cars };
  }, [d, hAt]);
  const geom = useMemo(() => { const g = new THREE.BoxGeometry(1, 1, 1); g.translate(0, 0.5, 0); return g; }, []);
  useEffect(() => {
    const m = mesh.current; if (!m) return;
    const day = ["#f2f2f2", "#c9ccd1", "#b5332e", "#2d4f8a", "#f2c230", "#1f1f22", "#e8e8e8", "#7a7f86"];
    const c = new THREE.Color();
    sim.cars.forEach((car, i) => {
      if (env.day) c.set(day[car.col]);
      else if (car.dir > 0) c.setRGB(3.2, 2.7, 1.8);
      else c.setRGB(3.4, 0.35, 0.2);
      m.setColorAt(i, c);
    });
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [env, sim]);
  useFrame((_, dt) => {
    const m = mesh.current; if (!m) return;
    const e = m.instanceMatrix.array as Float32Array;
    const step = reducedMotion() ? 0 : Math.min(dt, 0.05);
    const L = 0.022, W = 0.01, H = 0.008;
    sim.cars.forEach((car, i) => {
      const l = sim.lanes[car.lane];
      car.s += car.v * step * car.dir;
      if (car.s > l.len) { car.s -= l.len; car.seg = 0; } else if (car.s < 0) { car.s += l.len; car.seg = l.cum.length - 2; }
      while (car.seg < l.cum.length - 2 && l.cum[car.seg + 1] < car.s) car.seg++;
      while (car.seg > 0 && l.cum[car.seg] > car.s) car.seg--;
      const k = car.seg, seglen = Math.max(1e-6, l.cum[k + 1] - l.cum[k]), u = (car.s - l.cum[k]) / seglen;
      let dx = l.x[k + 1] - l.x[k], dz = l.z[k + 1] - l.z[k];
      const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
      const off = 0.009 * car.dir;
      const x = l.x[k] + (l.x[k + 1] - l.x[k]) * u - dz * off, z = l.z[k] + (l.z[k + 1] - l.z[k]) * u + dx * off;
      const y = l.y[k] + (l.y[k + 1] - l.y[k]) * u;
      const o = i * 16;
      e[o] = dx * L; e[o + 1] = 0; e[o + 2] = dz * L; e[o + 3] = 0;
      e[o + 4] = 0; e[o + 5] = H; e[o + 6] = 0; e[o + 7] = 0;
      e[o + 8] = -dz * W; e[o + 9] = 0; e[o + 10] = dx * W; e[o + 11] = 0;
      e[o + 12] = x; e[o + 13] = y; e[o + 14] = z; e[o + 15] = 1;
    });
    m.instanceMatrix.needsUpdate = true;
  });
  return (
    <instancedMesh ref={mesh} args={[geom, undefined, sim.cars.length]} frustumCulled={false}>
      <meshBasicMaterial toneMapped={false} />
    </instancedMesh>
  );
}

/* ---------------- DOM label layer ---------------- */
interface Anchor { pos: THREE.Vector3; el: HTMLDivElement | null; price?: HTMLSpanElement | null; hidden?: boolean; edge?: boolean; maxDist?: number }
type Anchors = React.RefObject<Map<string, Anchor>>;
const anchorOf = (m: Map<string, Anchor>, id: string, pos?: THREE.Vector3) => {
  let a = m.get(id);
  if (!a) { a = { pos: pos ?? new THREE.Vector3(), el: null }; m.set(id, a); } else if (pos) a.pos.copy(pos);
  return a;
};

function Projector({ anchors, reserveRight = 0 }: { anchors: Anchors; reserveRight?: number }) {
  const v = useMemo(() => new THREE.Vector3(), []);
  const size = useThree((st) => st.size);
  const edges = useMemo<{ a: Anchor; x: number; y: number; side: number }[]>(() => [], []);
  useFrame(({ camera }) => {
    edges.length = 0;
    const ML = Math.min(160, size.width * 0.2), MR = size.width > 900 && reserveRight ? reserveRight + 95 : Math.min(70, size.width * 0.06), MT = 86, MB = 136;   // keep edge markers clear of the HUD, zoom buttons and time machine
    anchors.current.forEach((a) => {
      if (!a.el) return;
      const far = a.maxDist != null && camera.position.distanceTo(a.pos) > a.maxDist;
      v.copy(a.pos).project(camera);
      const behind = v.z > 1;
      let sx = ((v.x + 1) / 2) * size.width, sy = ((1 - v.y) / 2) * size.height;
      const off = behind || sx < 0 || sx > size.width || sy < 0 || sy > size.height;
      if (a.edge && off && !a.hidden) {
        if (behind) { sx = size.width - sx; sy = size.height - sy; }
        const cx = (ML + size.width - MR) / 2, cy = (MT + size.height - MB) / 2, dx = sx - cx, dy = sy - cy;
        const hx = (size.width - MR - ML) / 2, hy = (size.height - MB - MT) / 2;
        const k = Math.min(hx / Math.max(1e-3, Math.abs(dx)), hy / Math.max(1e-3, Math.abs(dy)));
        sx = cx + dx * k; sy = cy + dy * k;
        a.el.classList.add("edge");
        a.el.style.setProperty("--edge-ang", `${Math.atan2(dy, dx)}rad`);
        a.el.style.opacity = "1";
        const side = Math.abs(Math.abs(dx) * hy - Math.abs(dy) * hx) < 1e-3 ? 0 : Math.abs(dx) * hy > Math.abs(dy) * hx ? (dx > 0 ? 1 : 3) : dy > 0 ? 2 : 0;
        edges.push({ a, x: sx, y: sy, side });
        return;
      }
      a.el.classList.remove("edge");
      a.el.style.transform = `translate3d(${sx}px, ${sy}px, 0)`;
      a.el.style.opacity = !a.hidden && !off && !far ? "1" : "0";
    });
    // keep edge markers from stacking: spread them along their edge
    for (const side of [0, 1, 2, 3]) {
      const row = edges.filter((e) => e.side === side);
      const horiz = side === 0 || side === 2, gap = horiz ? 168 : 36;
      row.sort((p, q) => (horiz ? p.x - q.x : p.y - q.y));
      for (let i = 1; i < row.length; i++) {
        if (horiz && row[i].x - row[i - 1].x < gap) row[i].x = row[i - 1].x + gap;
        if (!horiz && row[i].y - row[i - 1].y < gap) row[i].y = row[i - 1].y + gap;
      }
    }
    for (const e of edges) if (e.a.el) e.a.el.style.transform = `translate3d(${e.x}px, ${e.y}px, 0)`;
  });
  return null;
}

/* ---------------- price tower ---------------- */
const BOX = (() => { const g = new THREE.BoxGeometry(1, 1, 1); g.translate(0, 0.5, 0); return g; })();
const discMat = (color: string) => new THREE.ShaderMaterial({
  uniforms: { uColor: { value: new THREE.Color(color) } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
  fragmentShader: "uniform vec3 uColor; varying vec2 vUv; void main(){ float d = length(vUv - 0.5)*2.0; float a = smoothstep(1.0, 0.0, d); float ring = smoothstep(0.06, 0.0, abs(d - 0.8)); gl_FragColor = vec4(uColor, a*a*0.45 + ring*0.5); }",
});

function Tower({ z, pos, idx, rate, today, max, sel, future, hovered, onHover, onSelect, env, anchors, scaleRef }: {
  z: Zone; pos: THREE.Vector3; idx: number; rate: number | null; today: number | null; max: number; sel: boolean; future: boolean;
  hovered: boolean; onHover: (id: string | null) => void; onSelect?: (id: string) => void; env: Env; anchors: Anchors; scaleRef: React.RefObject<number>;
}) {
  const solid = useRef<THREE.Mesh>(null!), ghost = useRef<THREE.Mesh>(null!), cap = useRef<THREE.Mesh>(null!);
  const grp = useRef<THREE.Group>(null!), solidMat = useRef<THREE.MeshStandardMaterial>(null!);
  const cur = useRef({ s: 0, g: 0, t: 0, v: 0, shown: -1 });
  const reduced = reducedMotion();
  const r = rate ?? 0, t = today ?? r;
  const sT = (Math.min(r, t) / max) * HMAX, gT = (Math.max(r, t) / max) * HMAX;
  const disc = useMemo(() => discMat(sel ? env.towers.sel : env.towers.base), [sel, env]);
  const color = sel ? env.towers.sel : hovered ? env.towers.hover : env.towers.base;
  useFrame((_, dt) => {
    const c = cur.current, a = anchorOf(anchors.current, `t-${z.id}`), f = scaleRef.current ?? 1;
    a.edge = true;
    if (grp.current) grp.current.scale.setScalar(f);
    if (solidMat.current) solidMat.current.opacity = 0.86 - (1 - f) * (sel ? 0.42 : 0.2);
    if (rate == null || !solid.current) { a.pos.set(pos.x, pos.y + 0.4 * f, pos.z); a.hidden = false; return; }
    c.t += dt;
    if (c.t < 1.6 + idx * 0.12 && !reduced) { a.pos.set(pos.x, pos.y + 0.2, pos.z); a.hidden = true; return; }
    a.hidden = false;
    const k = reduced ? 1 : 1 - Math.exp(-dt * 4);
    c.s += (sT - c.s) * k; c.g += (gT - c.g) * k; c.v += (r - c.v) * k;
    const rounded = Math.round(c.v);
    if (a.price && rounded !== c.shown) { c.shown = rounded; a.price.textContent = `₹${inr(rounded)}`; }
    const hs = Math.max(0.02, c.s);
    solid.current.scale.set(TW, hs, TW);
    cap.current.position.y = hs + 0.003;
    const gh = c.g - c.s;
    ghost.current.visible = gh > 0.03;
    ghost.current.position.y = hs;
    ghost.current.scale.set(TW * 1.04, Math.max(0.001, gh), TW * 1.04);
    a.pos.set(pos.x, pos.y + Math.max(hs, c.g) * f + 0.05 + 0.17 * f, pos.z);
  });
  return (
    <group position={pos} ref={grp}>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.03, 0]} material={disc}><planeGeometry args={[sel ? 2.2 : 1.4, sel ? 2.2 : 1.4]} /></mesh>
      {rate != null && (
        <>
          <mesh ref={solid} geometry={BOX} scale={[TW, 0.02, TW]}
            onPointerOver={(e) => { e.stopPropagation(); onHover(z.id); document.body.style.cursor = "pointer"; }}
            onPointerOut={() => { onHover(null); document.body.style.cursor = ""; }}
            onClick={(e) => { e.stopPropagation(); if (e.delta > 6) return; onSelect?.(z.id); }}>
            <meshStandardMaterial ref={solidMat} color={color} emissive={color} emissiveIntensity={sel ? env.towers.emis[2] : hovered ? env.towers.emis[1] : env.towers.emis[0]}
              roughness={0.25} metalness={0.3} transparent opacity={0.86} />
          </mesh>
          <mesh ref={cap} rotation-x={-Math.PI / 2}>
            <planeGeometry args={[TW, TW]} />
            <meshBasicMaterial color={new THREE.Color(...(sel ? env.capSel : env.cap))} toneMapped={false} />
          </mesh>
          <mesh ref={ghost} geometry={BOX} visible={false}>
            <meshBasicMaterial color={future ? env.ghostFut : env.ghostHist} transparent opacity={future ? 0.18 : 0.08} depthWrite={false} />
            <Edges color={future ? env.edgeFut : env.edgeHist} threshold={15} />
          </mesh>
        </>
      )}
    </group>
  );
}

/** Towers scale down together as the drone descends, so the city stays visible and price comparisons stay fair. */
function TowerScale({ ctl, scaleRef }: { ctl: React.RefObject<CC | null>; scaleRef: React.RefObject<number> }) {
  const tgt = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera }, dt) => {
    if (!ctl.current) return;
    ctl.current.getTarget(tgt);
    const want = Math.min(1, Math.max(0.16, camera.position.distanceTo(tgt) / 11));
    scaleRef.current += (want - scaleRef.current) * (1 - Math.exp(-dt * 5));
  });
  return null;
}

/* ---------------- pin ---------------- */
function Pin({ p }: { p: THREE.Vector3 }) {
  const g = useRef<THREE.Group>(null!), ring = useRef<THREE.Mesh>(null!), t0 = useRef(0);
  useEffect(() => { t0.current = 0; }, [p.x, p.z]);
  useFrame((_, dt) => {
    t0.current += dt;
    const t = t0.current, red = reducedMotion();
    const drop = red ? 0 : Math.max(0, 1 - t * 2.2);
    g.current.position.y = 0.45 + drop * drop * 3 + (red ? 0 : Math.sin(t * 2.4) * 0.04);
    const k = (t % 1.6) / 1.6;
    ring.current.scale.setScalar(0.2 + k * 1.6);
    (ring.current.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - k);
  });
  return (
    <group position={p}>
      <group ref={g}>
        <mesh rotation-x={Math.PI}><coneGeometry args={[0.11, 0.36, 24]} /><meshBasicMaterial color={new THREE.Color(3, 1.5, 0.3)} toneMapped={false} /></mesh>
        <mesh position={[0, 0.22, 0]}><sphereGeometry args={[0.12, 24, 24]} /><meshBasicMaterial color={new THREE.Color(3, 1.5, 0.3)} toneMapped={false} /></mesh>
      </group>
      <mesh ref={ring} rotation-x={-Math.PI / 2} position={[0, 0.04, 0]}>
        <ringGeometry args={[0.24, 0.29, 48]} />
        <meshBasicMaterial color="#ffb24d" transparent opacity={0.8} depthWrite={false} />
      </mesh>
    </group>
  );
}

/* ---------------- drone camera: rig, sway, telemetry ---------------- */
type CC = React.ComponentRef<typeof CameraControls>;
type Home = readonly [number, number, number, number, number, number];
export const CITY_HOME: Home = [11.9, 5.7, 5.9, -1.2, 0.15, 0.8];
const PORTRAIT: Home = [15, 9, 8.5, -0.8, 0.1, 0.8];

function Rig({ ctl, focus, autoRotate, home: wide, homeRef }: { ctl: React.RefObject<CC | null>; focus: THREE.Vector3 | null; autoRotate: boolean; home: Home; homeRef: React.RefObject<Home> }) {
  const idle = useRef(0);
  const size = useThree((st) => st.size);
  const home = size.width / Math.max(1, size.height) < 1.1 ? PORTRAIT : wide;
  homeRef.current = home;
  const initial = useRef(focus ? `${focus.x},${focus.z}` : "");
  const moved = useRef(false);
  const reduced = reducedMotion();
  const gl = useThree((st) => st.gl);
  // gestures: 1 finger orbit · 2 finger pinch-zoom + pan · 2 finger twist rotates · trackpad pinch (ctrl+wheel) zooms · Safari trackpad rotate
  useEffect(() => {
    const c = ctl.current; if (!c) return;
    const A = CameraControlsImpl.ACTION;
    c.touches.one = A.TOUCH_ROTATE; c.touches.two = A.TOUCH_DOLLY_TRUCK; c.touches.three = A.TOUCH_TRUCK;
    c.dollyToCursor = true;
    const el = gl.domElement;
    let last: number | null = null;
    const ang = (e: TouchEvent) => Math.atan2(e.touches[1].clientY - e.touches[0].clientY, e.touches[1].clientX - e.touches[0].clientX);
    const ts = (e: TouchEvent) => { last = e.touches.length === 2 ? ang(e) : null; };
    const tm = (e: TouchEvent) => {
      if (e.touches.length !== 2 || last == null) return;
      const a = ang(e); let da = a - last;
      if (da > Math.PI) da -= 2 * Math.PI; else if (da < -Math.PI) da += 2 * Math.PI;
      last = a; c.rotate(da, 0, false); idle.current = -6;
    };
    const te = (e: TouchEvent) => { if (e.touches.length < 2) last = null; };
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;                     // plain scroll keeps scrolling the page
      e.preventDefault();
      c.dolly(-e.deltaY * 0.012 * c.distance, false); idle.current = -6;
    };
    type GE = Event & { scale: number; rotation: number };
    let gs = 1, gr = 0;
    const gstart = (e: Event) => { e.preventDefault(); gs = (e as GE).scale; gr = (e as GE).rotation; };
    const gchange = (e: Event) => {
      e.preventDefault();
      const g = e as GE, ds = g.scale / gs; gs = g.scale;
      c.dolly(c.distance * (1 - 1 / ds), false);
      c.rotate(((g.rotation - gr) * Math.PI) / 180, 0, false); gr = g.rotation; idle.current = -6;
    };
    const touchDevice = "ontouchstart" in window;
    el.addEventListener("touchstart", ts, { passive: true });
    el.addEventListener("touchmove", tm, { passive: true });
    el.addEventListener("touchend", te, { passive: true });
    el.addEventListener("wheel", wheel, { passive: false });
    if (!touchDevice) { el.addEventListener("gesturestart", gstart, { passive: false }); el.addEventListener("gesturechange", gchange, { passive: false }); }
    return () => {
      el.removeEventListener("touchstart", ts); el.removeEventListener("touchmove", tm); el.removeEventListener("touchend", te);
      el.removeEventListener("wheel", wheel); el.removeEventListener("gesturestart", gstart); el.removeEventListener("gesturechange", gchange);
    };
  }, [ctl, gl]);
  useEffect(() => {
    const c = ctl.current; if (!c) return;
    c.mouseButtons.wheel = 0;
    // cinematic fly-in: start high over the Western Ghats, glide down to the city
    c.setLookAt(-26, 24, 34, 0, 0, 0, false);
    c.smoothTime = reduced ? 0 : 1.6;
    c.setLookAt(...home, !reduced);
    const t = setTimeout(() => { if (ctl.current) ctl.current.smoothTime = 0.75; }, 3200);
    const on = () => { idle.current = -6; };
    c.addEventListener("controlstart", on);
    return () => { clearTimeout(t); c.removeEventListener("controlstart", on); };
  }, [ctl, reduced, home.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const c = ctl.current; if (!c || !focus) return;
    if (!moved.current && `${focus.x},${focus.z}` === initial.current) return;
    moved.current = true;
    // descend close over the zone: low, oblique drone angle, tower just off-centre
    c.setLookAt(focus.x + 1.05, focus.y + 1.15, focus.z + 1.6, focus.x + 0.2, focus.y + 0.02, focus.z - 0.1, !reduced);
    idle.current = -6;
  }, [ctl, focus?.x, focus?.z, reduced]); // eslint-disable-line react-hooks/exhaustive-deps
  useFrame((_, dt) => {
    idle.current += dt;
    if (autoRotate && !reduced && idle.current > 0) ctl.current?.rotate(dt * 0.022, 0, false);
  });
  return <CameraControls ref={ctl} minDistance={0.5} maxDistance={42} minPolarAngle={0.25} maxPolarAngle={1.38} smoothTime={0.75} />;
}

/** Hover sway: tiny drift and roll so the view feels hand-flown, removed before controls update. */
function DroneSway() {
  const last = useRef(new THREE.Vector3());
  const lastRoll = useRef(0);
  const reduced = reducedMotion();
  useFrame(({ camera }) => { camera.position.sub(last.current); camera.rotateZ(-lastRoll.current); }, -2);
  useFrame(({ camera, clock }) => {
    if (reduced) return;
    const t = clock.elapsedTime, d = camera.position.length() * 0.0016;
    last.current.set(Math.sin(t * 0.7) * d + Math.sin(t * 1.9) * d * 0.3, Math.sin(t * 0.9 + 1) * d * 0.8, Math.cos(t * 0.6) * d);
    camera.position.add(last.current);
    lastRoll.current = Math.sin(t * 0.5) * 0.006;
    camera.rotateZ(lastRoll.current);
  });
  return null;
}

export interface TelemetryRefs { alt: HTMLSpanElement | null; hdg: HTMLSpanElement | null; gps: HTMLSpanElement | null; tape: HTMLDivElement | null; rec: HTMLSpanElement | null }

function Telemetry({ refs, geo, meta, ctl }: { refs: React.RefObject<TelemetryRefs>; geo: Geo; meta: CityData["meta"]; ctl: React.RefObject<CC | null> }) {
  const acc = useRef(0), t0 = useRef(performance.now());
  const tgt = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera }, dt) => {
    acc.current += dt;
    if (acc.current < 0.1) return;
    acc.current = 0;
    const r = refs.current, c = ctl.current;
    if (!r || !c) return;
    c.getTarget(tgt);
    const altM = (camera.position.y / meta.exag) * 1000 + meta.base;
    const hdg = ((Math.atan2(tgt.x - camera.position.x, -(tgt.z - camera.position.z)) * 180) / Math.PI + 360) % 360;
    const [lat, lon] = geo.toGeo(tgt.x, tgt.z);
    const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
    if (r.alt) r.alt.textContent = `${Math.round(altM).toLocaleString("en-IN")} m`;
    if (r.hdg) r.hdg.textContent = `${Math.round(hdg).toString().padStart(3, "0")}° ${dirs[Math.round(hdg / 45) % 8]}`;
    if (r.gps) r.gps.textContent = `${lat.toFixed(4)}°N  ${lon.toFixed(4)}°E`;
    if (r.tape) r.tape.style.transform = `translateX(${-(hdg / 15) * 26}px)`;
    if (r.rec) {
      const s = Math.floor((performance.now() - t0.current) / 1000);
      r.rec.textContent = `${String(Math.floor(s / 3600)).padStart(2, "0")}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
    }
  });
  return null;
}

/* ---------------- sky ---------------- */
function Atmosphere({ env }: { env: Env }) {
  const { scene } = useThree();
  useEffect(() => {
    scene.fog = new THREE.FogExp2(env.fog, env.fogD);
    scene.background = new THREE.Color(env.bg);
    return () => { scene.fog = null; };
  }, [env, scene]);
  const sunPos = useMemo(() => new THREE.Vector3(...env.sun).normalize().multiplyScalar(60), [env]);
  return (
    <>
      {env.day
        ? <Sky distance={900} sunPosition={sunPos} turbidity={7} rayleigh={1.4} mieCoefficient={0.006} mieDirectionalG={0.84} />
        : <Stars radius={260} depth={60} count={5000} factor={5} saturation={0} fade speed={0.4} />}
      <hemisphereLight args={env.hemi} />
      <directionalLight position={sunPos} intensity={env.sunI} color={env.sunColor} />
      <ambientLight intensity={env.day ? 0.15 : 0.08} />
    </>
  );
}

/* ---------------- the scene ---------------- */
export default function CityScene({ zones, rates, today, max, selected, onSelect, future = false, pin, onPick, autoRotate = true, focusOnSelect = true, home = CITY_HOME, theme = "light", reserveRight = 0 }: AtlasProps) {
  const env = ENV[theme];
  const [d, setD] = useState<CityData | null>(null);
  const [prog, setProg] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { loadCity(setProg).then(setD).catch((e) => setErr(String(e))); }, []);
  const geo = useMemo(() => (d ? makeGeo(d.meta) : null), [d]);
  const hAt = useMemo(() => (d ? heightSampler(d) : () => 0), [d]);
  const ctl = useRef<CC | null>(null);
  const homeRef = useRef<Home>(home);
  const anchors = useRef<Map<string, Anchor>>(new Map());
  const tele = useRef<TelemetryRefs>({ alt: null, hdg: null, gps: null, tape: null, rec: null });
  const [hover, setHover] = useState<string | null>(null);
  const towerScale = useRef(1);
  const uni = useMemo<TerrainU | null>(() => {
    if (!d) return null;
    const g = d.meta.grid;
    return {
      uOuter: { value: d.tex.outer }, uCore: { value: d.tex.core }, uOG: { value: d.tex.outerGlow }, uCG: { value: d.tex.coreGlow },
      uExt: { value: new THREE.Vector4(g.xmin, g.xmax, g.zmin, g.zmax) }, uCoreR: { value: d.meta.core },
      uNight: { value: 0 }, uTime: { value: 0 }, uCloud: { value: 1 },
    };
  }, [d]);
  const det = useMemo<DetailU>(() => ({
    uDet: { value: BLANK }, uDetGlow: { value: BLANK }, uDetRect: { value: new THREE.Vector4(0, 0, 0, 0) }, uDetOn: { value: 0 },
    uHole: { value: new THREE.Vector4(0, 0, 0, 0) }, uHoleOn: { value: 0 }, uNight: { value: 0 },
  }), []);
  useEffect(() => {
    const night = env.day ? 0 : 1;
    det.uNight.value = night;
    if (uni) { uni.uNight.value = night; uni.uCloud.value = env.day ? 1 : 0; }
  }, [env, uni, det]);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [dd, setDd] = useState<DetailData | null>(null);
  useEffect(() => {
    if (!d || !detailId) { setDd(null); return; }
    let live = true;
    loadDetail(d.meta, detailId).then((x) => { if (live) setDd(x); }).catch(() => {});
    return () => { live = false; };
  }, [d, detailId]);

  const zpos = useMemo(() => {
    const m: Record<string, THREE.Vector3> = {};
    if (!geo) return m;
    zones.forEach((z) => { const [x, zz] = geo.toWorld(z.lat, z.lon); m[z.id] = new THREE.Vector3(x, hAt(x, zz), zz); });
    return m;
  }, [zones, geo, hAt]);
  if (geo) {
    zones.forEach((z) => {
      const p = zpos[z.id];
      if (!p) return;
      const a = anchorOf(anchors.current, `n-${z.id}`, new THREE.Vector3(p.x, p.y, p.z + 0.32));
      a.maxDist = z.id === selected || z.id === hover ? undefined : 12;   // names fade in as the drone descends
    });
    LANDMARKS.forEach((l) => { const [x, zz] = geo.toWorld(l.lat, l.lon); anchorOf(anchors.current, `l-${l.t}`, new THREE.Vector3(x, hAt(x, zz) + 0.05, zz)).maxDist = 40; });
  }
  const scaleMax = max ?? Math.max(1, ...zones.map((z) => Math.max(rates[z.id] ?? 0, today?.[z.id] ?? 0))) * 1.05;
  const focus = focusOnSelect && selected && zpos[selected] ? zpos[selected] : null;
  const pinPos = useMemo(() => {
    if (!pin || !geo) return null;
    const [x, zz] = geo.toWorld(pin.lat, pin.lon);
    return new THREE.Vector3(x, hAt(x, zz), zz);
  }, [pin, geo, hAt]);
  const reg = (id: string) => (el: HTMLDivElement | null) => { anchorOf(anchors.current, id).el = el; };
  const regPrice = (id: string) => (el: HTMLSpanElement | null) => { anchorOf(anchors.current, `t-${id}`).price = el; };

  if (err) return <div className="atlas-loading">Could not load the city model ({err}).</div>;
  if (!d || !geo || !uni) {
    return (
      <div className="atlas-loading city-loading">
        <div className="ring" />
        <div className="mono" style={{ marginTop: 14, fontSize: 12, letterSpacing: "0.08em" }}>DRONE CALIBRATING · TERRAIN {Math.round(prog * 100)}%</div>
      </div>
    );
  }
  return (
    <>
      <Canvas dpr={LITE ? [1, 1.5] : [1, 2]} camera={{ fov: 42, position: [-26, 24, 34], near: 0.05, far: 1400 }} gl={{ antialias: true, powerPreference: "high-performance" }}>
        <Atmosphere env={env} />
        <Terrain d={d} uni={uni} det={det} onPick={onPick ? (x, z) => { const [la, lo] = geo.toGeo(x, z); onPick(la, lo); } : undefined} />
        <Water d={d} hAt={hAt} env={env} />
        <Roads d={d} hAt={hAt} env={env} />
        <BuildingLayer data={d.buildings} stride={10} every={LITE ? 2 : 1} hAt={hAt} bexag={d.meta.bexag} wdScale={1.15} det={det} hole />
        {!LITE && <TreeLayer data={d.trees} hAt={hAt} env={env} det={det} hole />}
        {dd && <DetailLayer key={dd.id} dd={dd} d={d} hAt={hAt} env={env} uni={uni} det={det} />}
        <DetailManager meta={d.meta} ctl={ctl} onChange={setDetailId} />
        <TowerScale ctl={ctl} scaleRef={towerScale} />
        <Traffic d={d} hAt={hAt} env={env} />
        {zones.map((z, i) => zpos[z.id] && (
          <Tower key={z.id} z={z} pos={zpos[z.id]} idx={i} rate={rates[z.id] ?? null} today={today?.[z.id] ?? null} max={scaleMax}
            sel={z.id === selected} future={future} hovered={hover === z.id} onHover={setHover} onSelect={onSelect} env={env} anchors={anchors} scaleRef={towerScale} />
        ))}
        {pinPos && <Pin p={pinPos} />}
        <Projector anchors={anchors} reserveRight={reserveRight} />
        <Rig ctl={ctl} focus={focus} autoRotate={autoRotate} home={home} homeRef={homeRef} />
        <DroneSway />
        <Telemetry refs={tele} geo={geo} meta={d.meta} ctl={ctl} />
        <EffectComposer multisampling={LITE ? 0 : 4}>
          <Bloom mipmapBlur intensity={env.bloom} luminanceThreshold={env.bloomThr} luminanceSmoothing={0.25} />
          <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
          <HueSaturation saturation={env.day ? 0.16 : 0.08} />
          <BrightnessContrast brightness={env.day ? 0.01 : 0} contrast={env.day ? 0.12 : 0.06} />
          <Vignette eskil={false} offset={0.25} darkness={env.vignette} />
        </EffectComposer>
      </Canvas>

      <div className="atlas-labels" aria-hidden="true">
        {LANDMARKS.map((l) => <div key={l.t} ref={reg(`l-${l.t}`)} className="tl-anchor"><div className={`lm ${l.cls ?? ""}`}>{l.t}</div></div>)}
        {zones.map((z) => <div key={`n-${z.id}`} ref={reg(`n-${z.id}`)} className="tl-anchor"><div className={`zlabel ${z.id === selected ? "sel" : ""}`}>{z.name}</div></div>)}
        {zones.map((z) => {
          const na = rates[z.id] == null;
          return (
            <div key={`t-${z.id}`} ref={reg(`t-${z.id}`)} className="tl-anchor tower-anchor" style={{ zIndex: z.id === selected ? 3 : 2 }}>
              <div className={`tlabel ${z.id === selected ? "sel" : ""} ${na ? "na" : ""}`}>
                <span className="edge-arrow" aria-hidden="true">➤</span>
                <span className="p" ref={regPrice(z.id)} style={na ? { display: "none" } : undefined} />
                {na && <span className="p">n/a</span>}
                <span className="edge-name">{z.name}</span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="drone-hud" aria-hidden="true">
        <div className="dh-corners"><i /><i /><i /><i /></div>
        <div className="dh-top">
          <div className="dh-compass"><div className="dh-tape" ref={(el) => { tele.current.tape = el; }}>
            {Array.from({ length: 73 }, (_, i) => i * 15 - 360).map((a) => {
              const n = ((a % 360) + 360) % 360;
              const lab = ({ 0: "N", 45: "NE", 90: "E", 135: "SE", 180: "S", 225: "SW", 270: "W", 315: "NW" } as Record<number, string>)[n];
              return <span key={a} className={lab ? "maj" : ""}>{lab ?? "·"}</span>;
            })}
          </div><b className="dh-caret" /></div>
          <div className="dh-read mono">
            <span className="dh-rec"><i />REC <span ref={(el) => { tele.current.rec = el; }}>00:00:00</span></span>
            <span>ALT <b ref={(el) => { tele.current.alt = el; }}>—</b></span>
            <span>HDG <b ref={(el) => { tele.current.hdg = el; }}>—</b></span>
            <span className="dh-gps" ref={(el) => { tele.current.gps = el; }}>—</span>
          </div>
        </div>
        <div className="dh-attr">{d.meta.attribution}</div>
      </div>

      <div className="atlas-ctrl" style={{ position: "absolute", left: 18, bottom: 100, display: "grid", gap: 6, zIndex: 60 }}>
        <button className="btn round" aria-label="Zoom in" onClick={() => ctl.current?.dolly(3, true)}>+</button>
        <button className="btn round" aria-label="Zoom out" onClick={() => ctl.current?.dolly(-3, true)}>−</button>
        <button className="btn round" aria-label="Reset view" title="Overview" onClick={() => ctl.current?.setLookAt(...homeRef.current, true)}>⌂</button>
      </div>
    </>
  );
}
