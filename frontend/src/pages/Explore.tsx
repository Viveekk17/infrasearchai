import { motion } from "framer-motion";
import { useEffect, useState } from "react";
import type { PType, SeriesOut, Zone } from "../api";
import { api, inr, PTYPE_LABEL } from "../api";
import { useT } from "../i18n";
import { Icon, TimeChart } from "../components/Viz";
import { DigitRoll, Magnetic } from "../components/fx";
import { TypeSeg } from "./Pulse";

export default function Explore({ zones, initialZone, go }: { zones: Zone[]; initialZone?: string; go: (p: string, z?: string) => void }) {
  const t = useT();
  const [zone, setZone] = useState(initialZone ?? "indiranagar");
  const [ptype, setPtype] = useState<PType>("flat");
  const [s, setS] = useState<SeriesOut | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const z = zones.find((q) => q.id === zone)!;
  const supported = (Object.keys(z.types) as PType[]);
  const pt = supported.includes(ptype) ? ptype : supported[0];

  useEffect(() => {
    setErr(null);
    api.series(zone, pt).then(setS).catch((e) => { setS(null); setErr(e.message); });
  }, [zone, pt]);

  return (
    <div className="grid" style={{ gap: 16 }}>
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div><h1>Every zone, <span className="grad-text">past and future.</span></h1><p>Price history since 2016, the outlook to 2031 and what drives each locality. Hover the chart to read any year.</p></div>
        <TypeSeg id="explore-seg" value={pt} onChange={setPtype} disabled={(["shed", "plot", "flat", "building"] as PType[]).filter((p) => !supported.includes(p))} />
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {zones.map((q) => (
          <motion.button key={q.id} className={`chip ${q.id === zone ? "on" : ""}`} onClick={() => setZone(q.id)} whileTap={{ scale: 0.95 }}>{q.name}</motion.button>
        ))}
      </div>

      <motion.div key={zone} className="grid" style={{ gap: 16 }} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
        <div className="card halo">
          <div className="card-head">
            <div><h2 style={{ fontSize: "clamp(26px, 3vw, 38px)" }}>{z.name} <span className="mr mute" style={{ fontSize: 20, fontWeight: 500, fontFamily: "var(--mr)" }}>{z.name_mr}</span></h2><p className="mute" style={{ margin: "6px 0 0" }}>{z.character}</p></div>
            <Magnetic onClick={() => go("valuate", z.id)}>{t("Start a valuation")} <Icon name="arrow" size={16} /></Magnetic>
          </div>
          {s && (
            <div className="grid g4" style={{ marginBottom: 14 }}>
              <div className="kpi"><b className="num"><DigitRoll text={`₹${inr(s.history[s.history.length - 1].index_rate)}`} /></b><span>{PTYPE_LABEL[pt]} · ₹/sq ft today</span></div>
              <div className="kpi"><b className={s.yoy_pct >= 0 ? "up" : "down"}>{s.yoy_pct > 0 ? "+" : ""}{s.yoy_pct}%</b><span>last 12 months</span></div>
              <div className="kpi"><b>{s.cagr_hist_pct}%</b><span>a year, 2016 to 2026</span></div>
              <div className="kpi"><b style={{ color: "var(--saf-ink)" }}>{s.growth_fore_pct}%</b><span>a year forecast to 2031</span></div>
            </div>
          )}
          {err && <div className="err">{err}</div>}
          {s && <TimeChart s={s} height={320} />}
          <div className="legend" style={{ marginTop: 8 }}>
            <span><i style={{ background: "var(--c-teal)" }} />constant-quality index</span><span><i style={{ background: "var(--c-dot)", height: 8, width: 8, borderRadius: 4 }} />observed median of sales</span>
            <span><i style={{ background: "var(--c-saf)" }} />base forecast with 80% band</span>
          </div>
        </div>

        <div className="grid g3">
          <motion.div className="card spot" initial={{ opacity: 0, y: 20 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }}><h3>Value drivers</h3><ul style={{ margin: 0, paddingLeft: 18 }}>{z.drivers.map((d) => <li key={d}>{d}</li>)}</ul></motion.div>
          <motion.div className="card spot" initial={{ opacity: 0, y: 20 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: 0.08 }}><h3>Engineering and legal flags</h3><ul style={{ margin: 0, paddingLeft: 18 }}>{z.flags.map((d) => <li key={d}>{d}</li>)}</ul></motion.div>
          <motion.div className="card spot" initial={{ opacity: 0, y: 20 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: 0.16 }}>
            <h3>Catalysts in the forecast</h3>
            {s?.catalysts.length ? s.catalysts.map((c) => (
              <div key={c.name} className="tagline" style={{ display: "grid", gap: 2 }}><b style={{ textAlign: "left" }}>{c.name} · +{Math.round(c.uplift * 100)}%</b><span className="dim">{c.status}</span></div>
            )) : <p className="mute">No zone-specific catalyst; trend-based forecast.</p>}
          </motion.div>
        </div>

        <div className="card spot">
          <h3>All property types in {z.name}</h3>
          <div className="scroll"><table>
            <thead><tr><th>Type</th><th style={{ textAlign: "right" }}>₹/sq ft</th><th style={{ textAlign: "right" }}>12-month change</th><th style={{ textAlign: "right" }}>Forecast a year</th><th style={{ textAlign: "right" }}>Rent ₹/sq ft/mo</th><th style={{ textAlign: "right" }}>Ready Reckoner*</th></tr></thead>
            <tbody>{supported.map((p) => { const x = z.types[p]!; return (
              <tr key={p}><td>{PTYPE_LABEL[p]}</td><td className="n">₹{inr(x.rate)}</td><td className={`n ${x.yoy_pct >= 0 ? "up" : "down"}`}>{x.yoy_pct}%</td><td className="n">{x.growth_fore_pct}%</td><td className="n">{x.rent_psf ?? "—"}</td><td className="n">{x.asr_rate ? `₹${inr(x.asr_rate)}` : "—"}</td></tr>
            ); })}</tbody>
          </table></div>
          <p className="dim" style={{ marginTop: 8 }}>*Illustrative placeholders; load the official IGR Ready Reckoner before go-live.</p>
        </div>
      </motion.div>
    </div>
  );
}
