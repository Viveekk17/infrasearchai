import { motion } from "framer-motion";
import type { SeriesOut, Valuation } from "../api";
import { CONSTRUCTION_LABEL, fmtINR, inr } from "../api";

/** Printable valuation report (browser print to PDF). */
export default function Report({ v, series, photo, onClose }: { v: Valuation; series: SeriesOut | null; photo?: string; onClose: () => void }) {
  const ref = `NV-${v.zone.id.toUpperCase().slice(0, 3)}-${Math.abs(hash(JSON.stringify(v.value) + v.as_of)).toString(36).toUpperCase().slice(0, 6)}`;
  const today = new Date().toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
  return (
    <div className="report-overlay" role="dialog" aria-modal="true" aria-label="Valuation report">
      <div className="report-actions">
        <button className="btn primary" onClick={() => window.print()}>Print / Save as PDF</button>
        <button className="btn" onClick={onClose}>Close</button>
      </div>
      <motion.div className="report" initial={{ opacity: 0, y: 40, rotateX: 8 }} animate={{ opacity: 1, y: 0, rotateX: 0 }} transition={{ duration: 0.5, ease: [0.2, 0.8, 0.2, 1] }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 16, flexWrap: "wrap", borderBottom: "3px solid #3b1647", paddingBottom: 14 }}>
          <div>
            <h1>Property valuation report</h1>
            <div style={{ color: "#5d5466" }}>NashikVal AI · {today} · Ref {ref}</div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div style={{ fontWeight: 700 }}>{v.ptype_label}</div>
            <div>{v.zone.name}, Nashik <span className="mr">({v.zone.name_mr})</span></div>
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: photo ? "minmax(0,1fr) 220px" : "1fr", gap: 20, marginTop: 20, alignItems: "start" }}>
          <div>
            <div style={{ color: "#5d5466" }}>Most likely market value</div>
            <div className="big">{v.value.p50_fmt}</div>
            <div>80% range {v.value.p10_fmt} to {v.value.p90_fmt} · ₹{inr(v.rate)} per sq ft</div>
            <p style={{ marginTop: 12 }}>{v.advisor.summary}</p>
            <p className="mr" style={{ color: "#5d5466" }}>{v.advisor.summary_mr}</p>
          </div>
          {photo && <img src={photo} alt="Subject property" style={{ width: "100%", borderRadius: 8 }} />}
        </div>

        <h3>Property details</h3>
        <table><tbody>
          {[
            ["Area", `${inr(Number(v.inputs.area_sqft))} sq ft`], ["Land area", `${inr(Number(v.inputs.land_area_sqft))} sq ft`],
            ["Age", `${v.inputs.age} years`], ["Construction", CONSTRUCTION_LABEL[String(v.inputs.construction)] ?? v.inputs.construction],
            ["Condition score", `${v.inputs.condition} / 5`], ["Road width", `${v.inputs.road_width_m} m`],
            ["Photo analysis", v.vision ? `${v.vision.engine === "gemini" ? "Gemini vision" : "Local vision engine"}` : "No photos"],
          ].map(([k, val]) => <tr key={k}><td style={{ width: "40%", color: "#5d5466" }}>{k}</td><td>{val}</td></tr>)}
        </tbody></table>

        <h3>Valuation methods</h3>
        <table>
          <thead><tr><th>Method</th><th style={{ textAlign: "right" }}>Value</th><th style={{ textAlign: "right" }}>₹/sq ft</th><th style={{ textAlign: "right" }}>Weight</th></tr></thead>
          <tbody>
            {Object.values(v.methods).map((m) => <tr key={m.label}><td>{m.label}</td><td className="n">{fmtINR(m.value)}</td><td className="n">₹{inr(m.rate)}</td><td className="n">{m.weight_pct}%</td></tr>)}
            <tr><td><b>Reconciled value</b></td><td className="n"><b>{v.value.p50_fmt}</b></td><td className="n"><b>₹{inr(v.rate)}</b></td><td className="n">100%</td></tr>
          </tbody>
        </table>

        <h3>Main value factors</h3>
        <table><tbody>
          {v.contributions.slice(0, 6).map((c) => <tr key={c.feature}><td>{c.label}</td><td className="n" style={{ color: c.delta_value >= 0 ? "#0f7d84" : "#a24f00" }}>{c.delta_value >= 0 ? "+" : "−"}{fmtINR(Math.abs(c.delta_value))}</td></tr>)}
        </tbody></table>

        <h3>Risk flags</h3>
        <ul>{v.risk_flags.map((f) => <li key={f.text}><b style={{ textTransform: "capitalize" }}>{f.level}:</b> {f.text}</li>)}{!v.risk_flags.length && <li>None flagged</li>}</ul>

        <h3>Outlook</h3>
        <table>
          <thead><tr><th>Horizon</th><th style={{ textAlign: "right" }}>Bear</th><th style={{ textAlign: "right" }}>Base</th><th style={{ textAlign: "right" }}>Bull</th></tr></thead>
          <tbody>{v.outlook.values.map((o) => <tr key={o.years}><td>{o.years} year{o.years > 1 ? "s" : ""}</td><td className="n">{fmtINR(o.bear)}</td><td className="n">{fmtINR(o.base)}</td><td className="n">{fmtINR(o.bull)}</td></tr>)}</tbody>
        </table>
        {series && series.catalysts.length > 0 && <p style={{ color: "#5d5466" }}>Catalysts considered: {series.catalysts.map((c) => c.name).join("; ")}.</p>}

        <div style={{ marginTop: 28, paddingTop: 12, borderTop: "1px solid #e6e0ea", fontSize: 12, color: "#5d5466", display: "flex", gap: 16, justifyContent: "space-between", flexWrap: "wrap" }}>
          <span>This is an indicative AI-assisted estimate. It is not a statutory valuation. Bank, legal and tax use needs sign-off by a registered valuer. Model trained {v.engine.model_trained}.</span>
          <span style={{ fontWeight: 700 }}>Valuer signature: ____________</span>
        </div>
      </motion.div>
    </div>
  );
}

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}
