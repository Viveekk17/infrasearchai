import { AnimatePresence, motion } from "framer-motion";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AnalyzeOut, PType, SeriesOut, Status, Valuation, Zone } from "../api";
import { api, CONSTRUCTION_LABEL, fmtINR, inr, PTYPES, PTYPE_LABEL } from "../api";
import { useT } from "../i18n";
import Atlas from "../components/Atlas";
import { DigitRoll, Gauge, Magnetic, Tilt } from "../components/fx";
import ScanTheatre from "../components/ScanTheatre";
import { Band, Icon, TimeChart, TypeArt, Waterfall } from "../components/Viz";
import Report from "./Report";

const STEPS = ["Where", "What", "Show us", "Details", "Result"];
const DEFAULT_AREA: Record<PType, number> = { shed: 10000, plot: 3000, flat: 950, building: 5000 };
const WHERE_HOME = [0.6, 12.5, 15.5, 0.4, 0, 0.6] as const;
const km = (a: number, b: number, c: number, d: number) => Math.hypot((a - c) * 110.6, (b - d) * 104.6);
const PIPE = ["Quality gate", "Authenticity and GPS", "Classify structure", "Detect elements", "Condition score", "Fuse features"];

interface Form {
  area_sqft: string; land_area_sqft: string; age: string; floors: string; floor_level: string;
  construction: string; condition: number; road_width_m: string; amenities: number;
  flood_risk: boolean; lease_left: string; monthly_rent: string;
}

const reveal = { initial: { opacity: 0, y: 24 }, whileInView: { opacity: 1, y: 0 }, viewport: { once: true, margin: "-60px" }, transition: { duration: 0.6, ease: [0.2, 0.8, 0.2, 1] as const } };

export default function Valuate({ zones, status, initialZone }: { zones: Zone[]; status: Status | null; initialZone?: string }) {
  const t = useT();
  const [step, setStep] = useState(0);
  const [zone, setZone] = useState<string>(initialZone ?? "satpur");
  const [pin, setPin] = useState<{ lat: number; lon: number } | null>(null);
  const [coords, setCoords] = useState({ lat: "", lon: "" });
  const [ptype, setPtype] = useState<PType | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [urls, setUrls] = useState<string[]>([]);
  const [active, setActive] = useState(0);
  const [scan, setScan] = useState<AnalyzeOut | null>(null);
  const [scanning, setScanning] = useState(false);
  const [pipe, setPipe] = useState(-1);
  const [form, setForm] = useState<Form>({ area_sqft: "", land_area_sqft: "", age: "", floors: "", floor_level: "", construction: "", condition: 3.5,
    road_width_m: "12", amenities: 2, flood_risk: false, lease_left: "60", monthly_rent: "" });
  const [live, setLive] = useState<Valuation | null>(null);
  const [val, setVal] = useState<Valuation | null>(null);
  const [series, setSeries] = useState<SeriesOut | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [report, setReport] = useState(false);
  const [over, setOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const z = zones.find((q) => q.id === zone)!;
  const rates = Object.fromEntries(zones.map((q) => [q.id, q.types[ptype ?? "flat"]?.rate ?? null]));
  useEffect(() => { if (initialZone) { setZone(initialZone); const q = zones.find((x) => x.id === initialZone); if (q) setPin({ lat: q.lat, lon: q.lon }); } }, [initialZone, zones]);
  useEffect(() => { if (!pin) { const q = zones.find((x) => x.id === zone); if (q) setPin({ lat: q.lat, lon: q.lon }); } }, [pin, zone, zones]);

  const useCoords = coords.lat !== "" && coords.lon !== "" && !isNaN(+coords.lat) && !isNaN(+coords.lon);

  /** a pin dropped on the real terrain carries exact coordinates into the valuation */
  function pick(lat: number, lon: number) {
    setPin({ lat, lon });
    setCoords({ lat: lat.toFixed(5), lon: lon.toFixed(5) });
    const near = zones.reduce((b, q) => (km(q.lat, q.lon, lat, lon) < km(b.lat, b.lon, lat, lon) ? q : b));
    setZone(near.id);
  }
  function chooseZone(id: string) { setZone(id); const q = zones.find((x) => x.id === id)!; setPin({ lat: q.lat, lon: q.lon }); setCoords({ lat: "", lon: "" }); }
  function addFiles(list: FileList | null) {
    if (!list) return;
    const imgs = Array.from(list).filter((f) => f.type.startsWith("image/")).slice(0, 12 - files.length);
    setFiles((f) => [...f, ...imgs]);
    setUrls((u) => [...u, ...imgs.map((f) => URL.createObjectURL(f))]);
    setScan(null); setPipe(-1);
  }
  function removeFile(i: number) {
    URL.revokeObjectURL(urls[i]);
    setFiles((f) => f.filter((_, k) => k !== i));
    setUrls((u) => u.filter((_, k) => k !== i));
    setActive(0); setScan(null); setPipe(-1);
  }
  async function analyze() {
    setErr(null); setScanning(true); setScan(null); setPipe(0);
    const started = performance.now();
    const tick = setInterval(() => setPipe((p) => Math.min(PIPE.length - 1, p + 1)), 340);
    try {
      const r = await api.analyze(files, ptype, zone);
      const wait = Math.max(0, 2100 - (performance.now() - started));
      await new Promise((res) => setTimeout(res, wait));
      setScan(r);
      setPipe(PIPE.length);
      const v = r.result;
      setForm((f) => ({
        ...f,
        condition: v.condition ?? f.condition,
        construction: v.construction ?? f.construction,
        floors: f.floors || (v.floors_est ? String(v.floors_est) : ""),
        age: f.age || (v.age_band ? String(Math.round(((v.age_band.match(/\d+/g) || []).map(Number).reduce((a, b, _, arr) => a + b / arr.length, 0)))) : ""),
      }));
    } catch (e) { setErr((e as Error).message); setPipe(-1); }
    finally { clearInterval(tick); setScanning(false); }
  }

  const body = useCallback((): Record<string, unknown> | null => {
    if (!ptype) return null;
    const num = (s: string) => (s.trim() === "" || isNaN(Number(s)) ? null : Number(s));
    const b: Record<string, unknown> = {
      ptype, area_sqft: num(form.area_sqft) ?? DEFAULT_AREA[ptype],
      land_area_sqft: num(form.land_area_sqft), age: ptype === "plot" ? 0 : num(form.age), floors: num(form.floors),
      floor_level: num(form.floor_level), construction: form.construction || null, condition: ptype === "plot" ? null : form.condition,
      road_width_m: num(form.road_width_m), amenities: form.amenities, flood_risk: form.flood_risk,
      lease_left: z.midc ? num(form.lease_left) : null, monthly_rent: num(form.monthly_rent), vision: scan?.result ?? null,
    };
    if (useCoords) { b.lat = +coords.lat; b.lon = +coords.lon; } else b.zone = zone;
    return b;
  }, [ptype, form, z, scan, useCoords, coords, zone]);

  // Live estimate while the details are edited (local model only, no AI call).
  useEffect(() => {
    if (step !== 3) return;
    const b = body();
    if (!b || (b.area_sqft as number) <= 50) return;
    let alive = true;
    const id = setTimeout(() => { api.valuate({ ...b, ai_note: false }).then((v) => alive && setLive(v)).catch(() => {}); }, 350);
    return () => { alive = false; clearTimeout(id); };
  }, [step, body]);

  async function run() {
    const b = body();
    if (!b) return;
    setErr(null); setBusy(true);
    try {
      const v = await api.valuate(b);
      setVal(v);
      setStep(4);
      api.series(v.zone.id, v.ptype).then(setSeries).catch(() => setSeries(null));
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  }
  function reset() {
    setStep(0); setVal(null); setLive(null); setScan(null); setPipe(-1); setFiles([]); urls.forEach((u) => URL.revokeObjectURL(u)); setUrls([]); setPtype(null); setSeries(null);
  }

  const canNext = [true, !!ptype, true, !!ptype && (form.area_sqft === "" || +form.area_sqft > 50), false][step];
  const f = (k: keyof Form) => ({ value: form[k] as string, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.value }) });

  return (
    <div>
      <div className="page-head">
        <div><h1>{step === 4 ? <>The <span className="grad-text">answer.</span></> : <>Value any property <span className="grad-text">in 90 seconds.</span></>}</h1>
          <p>A pin, a type and a few photos are enough. Every detail you add sharpens the estimate, live.</p></div>
      </div>

      <div className="stepper" role="tablist">
        <div className="rail"><i style={{ width: `${(step / 4) * 100}%` }} /></div>
        {STEPS.map((s, i) => (
          <button key={s} className={`stp ${i === step ? "on" : ""} ${i < step ? "done" : ""}`} disabled={i > step || (i === 4 && !val)} onClick={() => i <= step && setStep(i)} role="tab" aria-selected={i === step}>
            <b>{i < step ? "✓" : i + 1}</b><span>{t(s)}</span>
          </button>
        ))}
      </div>
      {err && <div className="err" role="alert" style={{ marginBottom: 14 }}>{err}</div>}

      <AnimatePresence mode="wait">
        <motion.div key={step} initial={{ opacity: 0, x: 30, filter: "blur(6px)" }} animate={{ opacity: 1, x: 0, filter: "blur(0px)", transitionEnd: { filter: "none" } }}
          exit={{ opacity: 0, x: -30, filter: "blur(6px)" }} transition={{ duration: 0.32, ease: [0.2, 0.8, 0.2, 1] }}>
          {step === 0 && (
            <div className="split">
              <div className="atlas compact">
                <Atlas zones={zones} rates={rates} selected={zone} onSelect={chooseZone} pin={pin} onPick={pick} autoRotate={false} focusOnSelect={false} home={WHERE_HOME} />
                <div className="atlas-hud"><div className="hud-tl" style={{ maxWidth: "calc(100% - 36px)" }}><span className="legend-chip"><Icon name="pin" size={14} />{useCoords ? `Pin ${(+coords.lat).toFixed(4)}°N ${(+coords.lon).toFixed(4)}°E · ${km(z.lat, z.lon, +coords.lat, +coords.lon).toFixed(1)} km from ${z.name}` : "Tap the ground to drop a pin · drag to orbit"}</span></div></div>
              </div>
              <div className="card spot grid" style={{ gap: 16 }}>
                <div><h3>Where is the property?</h3><p className="mute" style={{ margin: 0 }}>We snap the pin to the nearest phase-1 zone and use it to find comparable sales and risk layers.</p></div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {zones.map((q) => <button key={q.id} className={`chip ${q.id === zone ? "on" : ""}`} onClick={() => chooseZone(q.id)}>{q.name}</button>)}
                </div>
                <AnimatePresence mode="wait">
                  <motion.div key={z.id} className="advisor" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "baseline" }}>
                      <b style={{ font: "700 20px var(--display)" }}>{z.name}</b><span className="mr mute">{z.name_mr}</span>
                    </div>
                    <p className="mute" style={{ margin: "6px 0 10px" }}>{z.character}</p>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>{z.flags.map((fl) => <span key={fl} className="legend-chip">{fl}</span>)}</div>
                  </motion.div>
                </AnimatePresence>
                <details>
                  <summary className="mute" style={{ cursor: "pointer", fontWeight: 600 }}>I know the exact coordinates</summary>
                  <div className="grid g2" style={{ marginTop: 12 }}>
                    <label className="field">Latitude<input className="input" inputMode="decimal" placeholder="19.9975" value={coords.lat} onChange={(e) => setCoords({ ...coords, lat: e.target.value })} /></label>
                    <label className="field">Longitude<input className="input" inputMode="decimal" placeholder="73.7898" value={coords.lon} onChange={(e) => setCoords({ ...coords, lon: e.target.value })} /></label>
                  </div>
                  <p className="dim" style={{ marginTop: 8 }}>When filled, the nearest zone is picked from these coordinates and the distance is checked against coverage.</p>
                </details>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="grid g4" style={{ perspective: 1200 }}>
              {PTYPES.map((p, i) => {
                const ok = !!z.types[p];
                return (
                  <motion.div key={p} initial={{ opacity: 0, y: 30, rotateX: -12 }} animate={{ opacity: 1, y: 0, rotateX: 0 }} transition={{ delay: i * 0.07, type: "spring", stiffness: 220, damping: 22 }}>
                    <Tilt className={`type-card glass spot ${ptype === p ? "on" : ""}`} disabled={!ok} onClick={() => setPtype(p)}>
                      <TypeArt t={p} />
                      <span className="tc-name">{t(PTYPE_LABEL[p])}</span>
                      <span className="mute" style={{ fontSize: 13 }}>{ok ? <>about <b style={{ color: "var(--ink)" }}>₹{inr(z.types[p]!.rate)}</b>/sq ft in {z.name}</> : `Not zoned in ${z.name}`}</span>
                    </Tilt>
                  </motion.div>
                );
              })}
            </div>
          )}

          {step === 2 && (
            <div className="split">
              <div className="card">
                {files.length === 0 ? (
                  <div className={`drop ${over ? "over" : ""}`} onClick={() => fileRef.current?.click()} role="button" tabIndex={0}
                    onKeyDown={(e) => e.key === "Enter" && fileRef.current?.click()}
                    onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
                    onDrop={(e) => { e.preventDefault(); setOver(false); addFiles(e.dataTransfer.files); }}>
                    <motion.div className="aperture" animate={{ scale: over ? 1.15 : [1, 1.06, 1] }} transition={{ duration: over ? 0.2 : 2.4, repeat: over ? 0 : Infinity }}><Icon name="camera" size={38} /></motion.div>
                    <h3 style={{ margin: "0 0 6px", fontSize: 18 }}>Drop 4 or more photos</h3>
                    <p className="mute" style={{ margin: 0 }}>Front, side, interior and roof work best. GPS inside the photos is read automatically.</p>
                  </div>
                ) : (
                  <ScanTheatre src={urls[active]} scanning={scanning} detections={scan?.images.find((im) => im.index === active)?.detections ?? []}
                    measurements={scan?.images.find((im) => im.index === active)?.measurements} />
                )}
                <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
                {files.length > 0 && (
                  <div className="thumbs">
                    {urls.map((u, i) => (
                      <motion.div key={u} layout initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} className={`thumb ${i === active ? "on" : ""}`} onClick={() => setActive(i)} role="button" tabIndex={0}>
                        <img src={u} alt={`Photo ${i + 1}`} />
                        <button className="x" aria-label="Remove photo" onClick={(e) => { e.stopPropagation(); removeFile(i); }}>×</button>
                      </motion.div>
                    ))}
                    {files.length < 12 && <button className="thumb glass" style={{ color: "var(--mute)", fontSize: 28 }} onClick={() => fileRef.current?.click()} aria-label="Add photos">+</button>}
                  </div>
                )}
                <div style={{ display: "flex", gap: 12, marginTop: 16, flexWrap: "wrap", alignItems: "center" }}>
                  <Magnetic disabled={!files.length || scanning} onClick={analyze}><Icon name="spark" size={18} />{scanning ? "Scanning…" : scan ? "Re-scan photos" : "Analyse photos"}</Magnetic>
                  <span className="dim">Engine: {status?.mode === "ai" ? `Gemini (${status.model}), local engine as fallback` : "built-in local vision"}</span>
                </div>
              </div>
              <div className="card spot">
                <h3>What the AI sees</h3>
                <div className="pipeline" style={{ marginBottom: 14 }}>
                  {PIPE.map((p, i) => (
                    <div key={p} className={`pl-step ${pipe === i && scanning ? "active" : pipe > i || (pipe >= PIPE.length) ? "done" : ""}`}>
                      <span className="pl-dot">{pipe > i ? "✓" : ""}</span><span>{p}</span>
                      <span className="dim mono">{pipe > i ? "done" : pipe === i && scanning ? "…" : ""}</span>
                    </div>
                  ))}
                </div>
                {!scan && !scanning && <p className="mute" style={{ margin: 0 }}>Results appear here after the scan: property type, construction, condition score, floors and defects. You can skip photos, but the estimate will be less precise.</p>}
                {scan && (
                  <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                    <div style={{ marginBottom: 6 }}>
                      <span className={`chip ${scan.result.engine === "gemini" ? "ai" : "local"}`}><span className="dot" />{scan.result.engine === "gemini" ? "Gemini vision" : "Local vision engine"} · {Math.round(scan.result.confidence * 100)}% confident</span>
                    </div>
                    {[
                      ["Detected type", PTYPE_LABEL[scan.result.ptype]],
                      ["Construction", CONSTRUCTION_LABEL[scan.result.construction] ?? scan.result.construction],
                      ["Condition", `${scan.result.condition.toFixed(1)} / 5`],
                      ["Floors visible", scan.result.floors_est ? String(scan.result.floors_est) : "n/a"],
                      ...(scan.result.age_band ? [["Apparent age", scan.result.age_band]] : []),
                      ...(scan.result.roof_type ? [["Roof", scan.result.roof_type]] : []),
                      ...(scan.result.gps ? [["Photo GPS", `${scan.result.gps.lat}, ${scan.result.gps.lon}`]] : []),
                    ].map(([k, v], i) => (
                      <motion.div key={k} className="tagline" initial={{ opacity: 0, x: 14 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.2 + i * 0.1 }}><span>{k}</span><b>{v}</b></motion.div>
                    ))}
                    {ptype && scan.result.ptype !== ptype && <div className="flag medium" style={{ marginTop: 12 }}>Photos look like a {PTYPE_LABEL[scan.result.ptype].toLowerCase()}. You chose {PTYPE_LABEL[ptype].toLowerCase()}; go back to change it if needed.</div>}
                    {scan.result.gps && <button className="btn" style={{ marginTop: 12 }} onClick={() => setCoords({ lat: String(scan.result.gps!.lat), lon: String(scan.result.gps!.lon) })}><Icon name="pin" size={16} />Use photo location</button>}
                    <h3 style={{ margin: "16px 0 6px" }}>Observations</h3>
                    <ul style={{ margin: 0, paddingLeft: 18 }}>{[...(scan.result.defects ?? []), ...scan.result.observations].slice(0, 6).map((o) => <li key={o}>{o}</li>)}</ul>
                    {scan.result.quality_issues.length > 0 && <p className="dim" style={{ marginTop: 10 }}>Photo checks: {scan.result.quality_issues.join(", ")}</p>}
                    {scan.result.fallback_reason && <p className="dim">{scan.result.fallback_reason}</p>}
                  </motion.div>
                )}
              </div>
            </div>
          )}

          {step === 3 && ptype && (
            <div className="split">
              <div className="card spot grid" style={{ gap: 16 }}>
                <h3 style={{ margin: 0 }}>{t(PTYPE_LABEL[ptype])} in {z.name}</h3>
                <div className="grid g2">
                  <label className="field">{ptype === "plot" ? "Plot area" : ptype === "flat" ? "Carpet / built-up area" : "Built-up area"}
                    <div className="input-unit"><input className="input" inputMode="numeric" placeholder={String(DEFAULT_AREA[ptype])} {...f("area_sqft")} /><span>sq ft</span></div></label>
                  {(ptype === "shed" || ptype === "building") && <label className="field">Land area (optional)<div className="input-unit"><input className="input" inputMode="numeric" placeholder="auto" {...f("land_area_sqft")} /><span>sq ft</span></div></label>}
                  {ptype !== "plot" && <label className="field">Age<div className="input-unit"><input className="input" inputMode="numeric" placeholder={scan?.result.age_band ?? "10"} {...f("age")} /><span>years</span></div></label>}
                  {ptype !== "plot" && ptype !== "shed" && <label className="field">Floors in building<input className="input" inputMode="numeric" placeholder={ptype === "flat" ? "8" : "3"} {...f("floors")} /></label>}
                  {ptype === "flat" && <label className="field">Your floor (0 = ground)<input className="input" inputMode="numeric" placeholder="3" {...f("floor_level")} /></label>}
                  {ptype !== "plot" && <label className="field">Construction<select className="input" {...f("construction")}>
                    <option value="">Auto (from photos)</option>
                    {(ptype === "shed" ? ["peb", "sheet"] : ptype === "building" ? ["rcc_com", "loadbearing"] : ["rcc_res"]).map((c) => <option key={c} value={c}>{CONSTRUCTION_LABEL[c]}</option>)}
                  </select></label>}
                  <label className="field">Road width in front<div className="input-unit"><input className="input" inputMode="decimal" {...f("road_width_m")} /><span>m</span></div></label>
                  {z.midc && (ptype === "shed" || ptype === "plot") && <label className="field">MIDC lease years left<div className="input-unit"><input className="input" inputMode="numeric" {...f("lease_left")} /><span>yrs</span></div></label>}
                  {ptype !== "plot" && <label className="field">Monthly rent if leased (optional)<div className="input-unit"><input className="input" inputMode="numeric" placeholder="—" {...f("monthly_rent")} /><span>₹</span></div></label>}
                </div>
                {ptype !== "plot" && (
                  <label className="field"><span>Condition · <b style={{ color: "var(--ink)" }}>{form.condition.toFixed(1)} / 5</b>{scan && " (from photos, adjust if needed)"}</span>
                    <input type="range" min={1} max={5} step={0.1} value={form.condition} onChange={(e) => setForm({ ...form, condition: +e.target.value })} />
                  </label>
                )}
                <label className="field"><span>Amenities and access · <b style={{ color: "var(--ink)" }}>{["Basic", "Fair", "Good", "Very good", "Excellent"][form.amenities]}</b></span>
                  <input type="range" min={0} max={4} step={1} value={form.amenities} onChange={(e) => setForm({ ...form, amenities: +e.target.value })} />
                </label>
                <label className="check">
                  <input type="checkbox" checked={form.flood_risk} onChange={(e) => setForm({ ...form, flood_risk: e.target.checked })} />
                  Inside the Godavari blue/red flood line (if known)
                </label>
              </div>
              <div className="card halo" style={{ position: "sticky", top: 18 }}>
                <span className="dim" style={{ fontWeight: 700 }}>Live estimate</span>
                <div className="live-est" style={{ margin: "8px 0 4px" }}>
                  <b>{live ? <DigitRoll text={live.value.p50_fmt} /> : "—"}</b>
                  {live && <span className="dim num">₹{inr(live.rate)}/sq ft</span>}
                </div>
                {live && <Band p10={live.value.p10} p50={live.value.p50} p90={live.value.p90} />}
                <p className="dim" style={{ margin: "10px 0 14px" }}>Updates as you type. The final valuation adds the advisor note{status?.mode === "ai" ? " from Gemini" : ""}.</p>
                <div className="tagline"><span>Zone</span><b>{useCoords ? `nearest to ${coords.lat}, ${coords.lon}` : z.name}</b></div>
                <div className="tagline"><span>Photos analysed</span><b>{scan ? `${files.length} · ${scan.result.engine}` : "none"}</b></div>
                <div className="tagline"><span>Methods</span><b>{ptype === "plot" ? "AI + comparables" : "AI + comparables + cost + income"}</b></div>
                <Magnetic style={{ width: "100%", marginTop: 18 }} disabled={busy || !canNext} onClick={run}>{busy ? "Valuing…" : <>Get valuation <Icon name="arrow" size={16} /></>}</Magnetic>
                <p className="dim" style={{ marginTop: 10, marginBottom: 0 }}>Indicative AI-assisted estimate, not a statutory valuation report.</p>
              </div>
            </div>
          )}

          {step === 4 && val && <Result v={val} series={series} onReport={() => setReport(true)} onNew={reset} />}
        </motion.div>
      </AnimatePresence>

      {step < 3 && (
        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 16 }}>
          {step > 0 && <button className="btn" onClick={() => setStep(step - 1)}>{t("Back")}</button>}
          <Magnetic disabled={!canNext || scanning} onClick={() => setStep(step + 1)}>{step === 2 && !scan ? "Skip photos" : t("Next")} <Icon name="arrow" size={16} /></Magnetic>
        </div>
      )}
      {step === 3 && <div style={{ marginTop: 16 }}><button className="btn" onClick={() => setStep(2)}>{t("Back")}</button></div>}
      {report && val && <Report v={val} series={series} photo={urls[0]} onClose={() => setReport(false)} />}
    </div>
  );
}

function Result({ v, series, onReport, onNew }: { v: Valuation; series: SeriesOut | null; onReport: () => void; onNew: () => void }) {
  const t = useT();
  const methods = Object.entries(v.methods);
  const maxM = Math.max(...methods.map(([, m]) => m.value));
  return (
    <div className="grid" style={{ gap: 16 }}>
      <motion.div className="card halo" initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.6 }}>
        <div className="reveal">
          <Gauge p10={v.value.p10} p50={v.value.p50} p90={v.value.p90} label="80% confidence" marker={v.asr.value ? { value: v.asr.value, label: "RR" } : null} />
          <div>
            <div className="card-head" style={{ marginBottom: 6 }}>
              <span className="mute" style={{ fontWeight: 700 }}>{t("Most likely value")} · {v.ptype_label} · {v.zone.name}</span>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="btn" onClick={onReport}><Icon name="print" size={18} />{t("Report")}</button>
                <button className="btn ghost" onClick={onNew}>New</button>
              </div>
            </div>
            <div className="hero-val"><DigitRoll text={v.value.p50_fmt} /></div>
            <div className="mute num" style={{ marginTop: 8 }}>₹{inr(v.rate)} per sq ft · {inr(Number(v.inputs.area_sqft))} sq ft{v.distance_km != null ? ` · ${v.distance_km} km from zone centre` : ""}</div>
            <Band p10={v.value.p10} p50={v.value.p50} p90={v.value.p90} />
            <motion.div className="advisor" style={{ marginTop: 18 }} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 1.3 }}>
              <div className="card-head" style={{ marginBottom: 6 }}><b>Advisor note</b><span className={`chip ${v.advisor.engine === "gemini" ? "ai" : "local"}`}><span className="dot" />{v.advisor.engine === "gemini" ? "Written by Gemini" : "Local engine"}</span></div>
              <p style={{ margin: "0 0 8px" }}>{v.advisor.summary}</p>
              <p className="mr mute" style={{ margin: "0 0 10px" }}>{v.advisor.summary_mr}</p>
              <div className="grid g2" style={{ gap: 10 }}>
                <div><b className="up">Strengths</b><ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>{v.advisor.strengths.map((s) => <li key={s}>{s}</li>)}</ul></div>
                <div><b style={{ color: "var(--saf-ink)" }}>Watch</b><ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>{v.advisor.risks.map((s) => <li key={s}>{s}</li>)}</ul></div>
              </div>
              <p style={{ margin: "10px 0 0" }}><b>Tip:</b> {v.advisor.negotiation_tip}</p>
            </motion.div>
          </div>
        </div>
      </motion.div>

      <div className="grid g2">
        <motion.div className="card spot" {...reveal}>
          <h3>{t("Risk flags")}</h3>
          {v.risk_flags.length === 0 && <p className="mute">No material risks flagged.</p>}
          {v.risk_flags.map((fl, i) => (
            <motion.div key={fl.text} className={`flag ${fl.level}`} initial={{ opacity: 0, x: 14 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }} transition={{ delay: 0.1 + i * 0.08 }}>
              <span className="lv">{fl.level}</span><span>{fl.text}</span>
            </motion.div>
          ))}
        </motion.div>
        <motion.div className="card spot" {...reveal}>
          <h3>Against the Ready Reckoner</h3>
          {v.asr.value ? (
            <>
              <div className="tagline"><span>Ready Reckoner (illustrative)</span><b className="num">{fmtINR(v.asr.value)}</b></div>
              <div className="tagline"><span>Our estimate</span><b className="num">{v.value.p50_fmt}</b></div>
              <div className="tagline"><span>Gap</span><b className={`num ${(v.asr_gap_pct ?? 0) >= 0 ? "up" : "down"}`}>{(v.asr_gap_pct ?? 0) > 0 ? "+" : ""}{v.asr_gap_pct}%</b></div>
              <p className="dim" style={{ marginTop: 10, marginBottom: 0 }}>Stamp duty is charged on the higher of the two. Replace these placeholders with official IGR rates before go-live.</p>
            </>
          ) : <p className="mute">No reference rate for this type.</p>}
        </motion.div>
      </div>

      <div className="grid g2">
        <motion.div className="card spot" {...reveal}><h3>{t("Why this price")}</h3><Waterfall v={v} /></motion.div>
        <motion.div className="card spot" {...reveal}>
          <h3>Four methods, one answer</h3>
          {methods.map(([k, m], i) => (
            <div className="method" key={k}>
              <span><b>{m.label}</b> <span className="dim">· weight {m.weight_pct}%</span></span>
              <span className="num" style={{ fontWeight: 800, fontFamily: "var(--display)" }}>{fmtINR(m.value)}</span>
              <div className="mbar"><motion.i initial={{ width: 0 }} whileInView={{ width: `${(m.value / maxM) * 100}%` }} viewport={{ once: true }} transition={{ delay: 0.2 + i * 0.12, duration: 0.7, ease: [0.2, 0.8, 0.2, 1] }}
                style={{ background: k === "ml" ? "linear-gradient(90deg,#d96a0c,#ffc070)" : "linear-gradient(90deg,#12898f,#3fd0d4)" }} /></div>
              {k === "cost" && <span className="dim" style={{ gridColumn: "1/-1" }}>Land {fmtINR(m.land_value as number)} + building {fmtINR(m.building_value as number)} after {String(m.depreciation_pct)}% depreciation ({String(m.construction)}, {String(m.economic_life)}-yr life)</span>}
              {k === "income" && <span className="dim" style={{ gridColumn: "1/-1" }}>₹{String(m.rent_psf_month)}/sq ft/month rent, capitalised at {String(m.cap_rate_pct)}%</span>}
              {k === "comps" && <span className="dim" style={{ gridColumn: "1/-1" }}>Weighted median of {String(m.n)} similar sales, adjusted for time, size and condition</span>}
            </div>
          ))}
        </motion.div>
      </div>

      <motion.div className="card spot" {...reveal}>
        <div className="card-head">
          <h3>{t("Five-year outlook")} · {v.zone.name}</h3>
          <div className="legend"><span><i style={{ background: "var(--c-teal)" }} />history</span><span><i style={{ background: "var(--c-saf)" }} />base</span><span><i style={{ background: "var(--good)" }} />bull</span><span><i style={{ background: "var(--bad)" }} />bear</span></div>
        </div>
        <div className="grid g4" style={{ marginBottom: 14 }}>
          <div className="kpi"><b>{v.outlook.cagr_hist_pct}%</b><span>a year since 2016</span></div>
          {v.outlook.values.map((o) => <div className="kpi" key={o.years}><b className="num">{fmtINR(o.base)}</b><span>in {o.years} yr · {fmtINR(o.bear)} to {fmtINR(o.bull)}</span></div>)}
        </div>
        {series ? <TimeChart s={series} /> : <div className="loading">Loading history…</div>}
      </motion.div>

      <motion.div className="card spot" {...reveal}>
        <h3>{t("Comparable sales")}</h3>
        <div className="scroll">
          <table>
            <thead><tr><th>When</th><th>Area</th><th>Age</th><th>Cond.</th><th style={{ textAlign: "right" }}>Sold at</th><th style={{ textAlign: "right" }}>Adjusted to today</th><th style={{ textAlign: "right" }}>Price</th><th>Source</th></tr></thead>
            <tbody>
              {v.comparables.map((c, i) => (
                <motion.tr key={i} initial={{ opacity: 0 }} whileInView={{ opacity: 1 }} viewport={{ once: true }} transition={{ delay: i * 0.05 }}>
                  <td className="num">{monthYear(c.year)}</td><td className="num">{inr(c.area_sqft)} sq ft</td><td className="num">{c.age} y</td><td className="num">{c.condition}/5</td>
                  <td className="n">₹{inr(c.rate)}</td><td className="n" style={{ color: "var(--saf-ink)" }}>₹{inr(c.adjusted_rate)}</td><td className="n">{fmtINR(c.price)}</td><td className="dim">{c.source}</td>
                </motion.tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="dim" style={{ marginTop: 8, marginBottom: 0 }}>Seed comparables are synthetic until real registered sales are loaded.</p>
      </motion.div>
    </div>
  );
}

function monthYear(y: number) {
  const m = Math.min(11, Math.floor((y % 1) * 12));
  return `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m]} ${Math.floor(y)}`;
}
