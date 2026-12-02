export type PType = "shed" | "plot" | "flat" | "building";
export const PTYPES: PType[] = ["shed", "plot", "flat", "building"];

export interface ZoneType {
  rate: number; yoy_pct: number; growth_fore_pct: number; cagr_hist_pct: number;
  rent_psf: number | null; asr_rate: number | null;
}
export interface Zone {
  id: string; name: string; name_mr: string; kind: string; lat: number; lon: number;
  map: [number, number]; character: string; drivers: string[]; flags: string[];
  midc: boolean; flood_p: number; types: Partial<Record<PType, ZoneType>>;
}
export interface Status { mode: "ai" | "local"; model: string | null; key_masked: string | null; key_source: string | null; message?: string }
export interface Detection { label: string; conf: number; box: number[]; image_index?: number }
export interface VisionResult {
  engine: "local" | "gemini"; ptype: PType; ptype_probs?: Record<string, number>; ptype_confidence?: number;
  construction: string; condition: number; floors_est: number; age_band: string | null;
  roof_type?: string; facade?: string; defects?: string[]; observations: string[];
  quality_issues: string[]; authenticity_concerns?: string[]; gps: { lat: number; lon: number } | null;
  confidence: number; declared_type_match?: boolean | null; fallback_reason?: string; model?: string;
}
export interface AnalyzeOut { result: VisionResult; images: { index: number; detections?: Detection[]; error?: string; measurements?: Record<string, number> }[]; mode: string }
export interface SeriesOut {
  zone: string; ptype: PType;
  history: { year: number; index_rate: number; observed_median: number | null; n: number }[];
  forecast: { year: number; base: number; bear: number; bull: number; low: number; high: number }[];
  cagr_hist_pct: number; growth_fore_pct: number; yoy_pct: number;
  catalysts: { name: string; year: number; uplift: number; status: string }[];
}
export interface Method { value: number; rate: number; label: string; weight_pct: number; [k: string]: unknown }
export interface Valuation {
  zone: { id: string; name: string; name_mr: string; kind: string; character: string };
  distance_km: number | null; ptype: PType; ptype_label: string; as_of: number;
  inputs: Record<string, number | string>;
  value: { p10: number; p50: number; p90: number; p10_fmt: string; p50_fmt: string; p90_fmt: string };
  rate: number; baseline_rate: number; methods: Record<string, Method>;
  contributions: { feature: string; label: string; delta_rate: number; pct: number; delta_value: number }[];
  comparables: { year: number; area_sqft: number; age: number; condition: number; rate: number; adjusted_rate: number; price: number; source: string; similarity: number }[];
  asr: { rate: number | null; value: number | null }; asr_gap_pct: number | null;
  risk_flags: { level: "high" | "medium" | "low"; text: string }[];
  outlook: { growth_fore_pct: number; cagr_hist_pct: number; values: { years: number; base: number; bear: number; bull: number }[] };
  vision: VisionResult | null;
  advisor: { engine: string; summary: string; strengths: string[]; risks: string[]; negotiation_tip: string; summary_mr: string };
  engine: { vision: string; valuation: string; model_trained: string };
}
export interface ModelsMeta {
  trained_at: string; rows: number; train_rows: number; test_rows: number; selected: string;
  best_point_model: string; band_coverage_pct: number; data_note: string;
  leaderboard: { model: string; mape: number; ppe10: number; r2: number; rmse_rate: number; mape_flat?: number; mape_shed?: number }[];
}

async function j<T>(r: Response): Promise<T> {
  if (!r.ok) {
    let msg = `Request failed (${r.status})`;
    try { const b = await r.json(); msg = typeof b.detail === "string" ? b.detail : msg; } catch { /* keep */ }
    throw new Error(msg);
  }
  return r.json();
}

export const api = {
  status: () => fetch("/api/settings").then(j<Status>),
  zones: () => fetch("/api/zones").then(j<{ as_of: number; zones: Zone[]; ptypes: Record<PType, string> }>),
  terrain: (ptype: PType, year: number) =>
    fetch(`/api/terrain?ptype=${ptype}&year=${year}`).then(j<{ zones: { zone: string; rate: number | null }[] }>),
  series: (zone: string, ptype: PType) => fetch(`/api/zones/${zone}/series?ptype=${ptype}`).then(j<SeriesOut>),
  models: () => fetch("/api/models").then(j<ModelsMeta>),
  analyze: (files: File[], declared: PType | null, zone: string | null) => {
    const fd = new FormData();
    files.forEach((f) => fd.append("photos", f));
    if (declared) fd.append("declared_type", declared);
    if (zone) fd.append("zone", zone);
    return fetch("/api/analyze", { method: "POST", body: fd }).then(j<AnalyzeOut>);
  },
  valuate: (body: Record<string, unknown>) =>
    fetch("/api/valuate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(j<Valuation>),
  setKey: (api_key: string) =>
    fetch("/api/settings/api-key", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ api_key }) }).then(j<Status>),
  deleteKey: () => fetch("/api/settings/api-key", { method: "DELETE" }).then(j<Status>),
  retrain: () => fetch("/api/admin/retrain", { method: "POST" }).then(j<ModelsMeta>),
};

export const inr = (v: number) => Math.round(v).toLocaleString("en-IN");
export const fmtINR = (v: number) =>
  v >= 1e7 ? `₹${(v / 1e7).toFixed(2)} Cr` : v >= 1e5 ? `₹${(v / 1e5).toFixed(1)} L` : `₹${inr(v)}`;
export const PTYPE_LABEL: Record<PType, string> = { shed: "Industrial shed", plot: "Plot", flat: "Flat", building: "Building" };
export const CONSTRUCTION_LABEL: Record<string, string> = {
  rcc_res: "RCC framed residential", rcc_com: "RCC framed commercial", peb: "PEB steel shed",
  loadbearing: "Load-bearing masonry", sheet: "AC/GI sheet shed",
};
