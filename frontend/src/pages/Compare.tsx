import { motion } from "framer-motion";
import { useState } from "react";
import type { PType, Zone } from "../api";
import { inr, PTYPE_LABEL } from "../api";
import { TypeSeg } from "./Pulse";

const METRICS = [
  { k: "rate", label: "Price today", unit: "₹/sq ft", fmt: (v: number) => `₹${inr(v)}`, better: "low" },
  { k: "growth_fore_pct", label: "Forecast growth", unit: "% a year", fmt: (v: number) => `${v}%`, better: "high" },
  { k: "yoy_pct", label: "Last 12 months", unit: "%", fmt: (v: number) => `${v}%`, better: "high" },
  { k: "yield", label: "Gross rental yield", unit: "% a year", fmt: (v: number) => `${v.toFixed(1)}%`, better: "high" },
  { k: "value5", label: "₹1 crore in 5 years", unit: "base case", fmt: (v: number) => `₹${(v / 1e7).toFixed(2)} Cr`, better: "high" },
] as const;

export default function Compare({ zones }: { zones: Zone[] }) {
  const [ptype, setPtype] = useState<PType>("flat");
  const avail = zones.filter((z) => z.types[ptype]);
  const [picked, setPicked] = useState<string[]>(["gangapur", "indiranagar", "ranenagar", "nroad"]);
  const sel = avail.filter((z) => picked.includes(z.id)).slice(0, 4);

  const data = sel.map((z) => {
    const x = z.types[ptype]!;
    return { z, rate: x.rate, growth_fore_pct: x.growth_fore_pct, yoy_pct: x.yoy_pct,
      yield: x.rent_psf ? (x.rent_psf * 12 / x.rate) * 100 : 0, value5: 1e7 * Math.pow(1 + x.growth_fore_pct / 100, 5) };
  });
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((q) => q !== id) : p.length >= 4 ? [...p.slice(1), id] : [...p, id]));
  const colors = ["var(--c-saf)", "var(--c-teal)", "var(--vio)", "var(--good)"];
  const tint = (c: string, pct: number) => `color-mix(in srgb, ${c} ${pct}%, transparent)`;

  return (
    <div className="grid" style={{ gap: 16 }}>
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div><h1>Head to head, <span className="grad-text">zone by zone.</span></h1><p>Up to four zones side by side for one property type. Each metric re-ranks itself; ★ marks the leader.</p></div>
        <TypeSeg id="compare-seg" value={ptype} onChange={setPtype} />
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {avail.map((z) => {
          const i = sel.findIndex((q) => q.id === z.id);
          return <motion.button key={z.id} className="chip" onClick={() => toggle(z.id)} whileTap={{ scale: 0.95 }} style={i >= 0 ? { borderColor: colors[i], boxShadow: `inset 0 0 0 1px ${colors[i]}, 0 0 18px -6px ${colors[i]}` } : undefined}>
            {i >= 0 && <span className="dot" style={{ background: colors[i], boxShadow: `0 0 8px ${colors[i]}` }} />}{z.name}</motion.button>;
        })}
      </div>
      {data.length < 2 ? <div className="card mute">Pick at least two zones that have {PTYPE_LABEL[ptype].toLowerCase()} data.</div> : (
        <div className="grid g2">
          {METRICS.map((m) => {
            const vals = data.map((d) => d[m.k as keyof typeof d] as number);
            const max = Math.max(...vals.map(Math.abs), 1e-9);
            const best = m.better === "high" ? Math.max(...vals) : Math.min(...vals);
            return (
              <motion.div className="card spot" key={m.k} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: METRICS.findIndex((x) => x.k === m.k) * 0.06 }}>
                <div className="card-head"><h3 style={{ margin: 0 }}>{m.label}</h3><span className="dim">{m.unit}{m.better === "low" ? " · lower is cheaper" : ""}</span></div>
                <div className="grid" style={{ gap: 10 }}>
                  {data.map((d, i) => ({ d, i })).sort((a, b) => (m.better === "high" ? vals[b.i] - vals[a.i] : vals[a.i] - vals[b.i])).map(({ d, i }) => (
                    <motion.div layout transition={{ type: "spring", stiffness: 380, damping: 34 }} key={d.z.id} style={{ display: "grid", gridTemplateColumns: "8.5em minmax(0,1fr) 6.5em", gap: 10, alignItems: "center" }}>
                      <span style={{ fontWeight: 600 }}>{d.z.name.replace(" MIDC", "")}</span>
                      <div style={{ height: 22, background: "var(--track)", borderRadius: 6, overflow: "hidden" }}>
                        <motion.div initial={{ width: 0 }} animate={{ width: `${(Math.abs(vals[i]) / max) * 100}%` }} transition={{ duration: 0.6, delay: i * 0.08 }}
                          style={{ height: "100%", background: `linear-gradient(90deg, ${tint(colors[i], 40)}, ${colors[i]})`, borderRadius: 6, opacity: vals[i] === best ? 1 : 0.6, boxShadow: vals[i] === best ? `0 0 16px ${tint(colors[i], 55)}` : "none" }} />
                      </div>
                      <span className="num" style={{ textAlign: "right", fontWeight: vals[i] === best ? 800 : 500, color: vals[i] === best ? "var(--saf-ink)" : undefined }}>{m.fmt(vals[i])}{vals[i] === best ? " ★" : ""}</span>
                    </motion.div>
                  ))}
                </div>
              </motion.div>
            );
          })}
          <div className="card spot">
            <h3>Reading this</h3>
            <p className="mute">★ marks the leader on each metric. Cheaper zones with high forecast growth suit investors. Higher-priced zones with steady growth suit end users who want resale liquidity. Yields use typical asking rents and ignore vacancy and maintenance.</p>
          </div>
        </div>
      )}
    </div>
  );
}
