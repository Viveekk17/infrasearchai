import { motion } from "framer-motion";
import { useEffect, useState } from "react";
import type { ModelsMeta } from "../api";
import { api } from "../api";
import { DigitRoll } from "../components/fx";

export default function Lab() {
  const [m, setM] = useState<ModelsMeta | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api.models().then(setM).catch((e) => setErr(e.message)); }, []);
  const retrain = async () => {
    setBusy(true); setErr(null);
    try { setM(await api.retrain()); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  if (!m) return <div className="loading">{err ?? "Loading model metrics…"}</div>;
  const maxMape = Math.max(...m.leaderboard.map((r) => r.mape));
  return (
    <div className="grid" style={{ gap: 16 }}>
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div><h1>The <span className="grad-text">model lab.</span></h1><p>Three model families compete on sales they never saw (the 2025–26 hold-out). The winner powers every valuation.</p></div>
        <button className="btn" onClick={retrain} disabled={busy}>{busy ? "Retraining… (about 20 s)" : "Retrain on current data"}</button>
      </div>
      {err && <div className="err">{err}</div>}
      <div className="grid g4">
        <div className="card spot kpi"><b><DigitRoll text={m.rows.toLocaleString("en-IN")} /></b><span>records ({m.train_rows.toLocaleString("en-IN")} train / {m.test_rows.toLocaleString("en-IN")} test)</span></div>
        <div className="card spot kpi"><b style={{ color: "var(--saf-ink)" }}><DigitRoll text={`${Math.min(...m.leaderboard.map((r) => r.mape))}%`} /></b><span>best mean absolute % error</span></div>
        <div className="card spot kpi"><b><DigitRoll text={`${m.band_coverage_pct}%`} /></b><span>of test sales inside the P10–P90 band (target 80%)</span></div>
        <div className="card spot kpi"><b style={{ fontSize: 18 }}>{m.trained_at}</b><span>last trained</span></div>
      </div>
      <div className="card halo">
        <h3>Error by model (lower is better)</h3>
        <div className="grid" style={{ gap: 12 }}>
          {m.leaderboard.map((r, i) => (
            <div key={r.model} style={{ display: "grid", gridTemplateColumns: "13em minmax(0,1fr) 5em", gap: 12, alignItems: "center" }}>
              <span style={{ fontWeight: 600 }}>{r.model}</span>
              <div style={{ height: 26, background: "var(--track)", borderRadius: 6, overflow: "hidden" }}>
                <motion.div initial={{ width: 0 }} animate={{ width: `${(r.mape / maxMape) * 100}%` }} transition={{ delay: i * 0.12, duration: 0.7 }}
                  style={{ height: "100%", background: r.model === m.best_point_model ? "linear-gradient(90deg,#d96a0c,#ffc070)" : "linear-gradient(90deg,#12898f,#3fd0d4)", borderRadius: 6, boxShadow: r.model === m.best_point_model ? "0 0 20px rgba(255,154,46,.5)" : "none" }} />
              </div>
              <span className="num" style={{ textAlign: "right", fontWeight: 700 }}>{r.mape}%</span>
            </div>
          ))}
        </div>
      </div>
      <div className="card spot">
        <h3>Full metrics</h3>
        <div className="scroll"><table>
          <thead><tr><th>Model</th><th style={{ textAlign: "right" }}>MAPE</th><th style={{ textAlign: "right" }}>Within ±10%</th><th style={{ textAlign: "right" }}>R² (log)</th><th style={{ textAlign: "right" }}>RMSE ₹/sq ft</th><th style={{ textAlign: "right" }}>MAPE flats</th><th style={{ textAlign: "right" }}>MAPE sheds</th></tr></thead>
          <tbody>{m.leaderboard.map((r) => (
            <tr key={r.model}><td>{r.model}{r.model === m.best_point_model ? " ★" : ""}</td><td className="n">{r.mape}%</td><td className="n">{r.ppe10}%</td><td className="n">{r.r2}</td><td className="n">{r.rmse_rate}</td><td className="n">{r.mape_flat ?? "—"}%</td><td className="n">{r.mape_shed ?? "—"}%</td></tr>
          ))}</tbody>
        </table></div>
        <p className="dim" style={{ marginTop: 10 }}>In production: {m.selected}. {m.data_note} Acceptance targets: MAPE ≤ 12% residential, ≤ 18% industrial; at least 55% of sales within ±10%.</p>
      </div>
    </div>
  );
}
