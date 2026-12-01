import { motion } from "framer-motion";
import type { SeriesOut, Valuation } from "../api";
import { fmtINR, inr } from "../api";
import { useState } from "react";
import { useCountUp, useSize } from "./hooks";

/** Rolling value reveal. */
export function Odometer({ value, className = "hero-val" }: { value: number; className?: string }) {
  const v = useCountUp(value, 1100);
  return <div className={className} aria-live="polite">{fmtINR(v)}</div>;
}

/** Confidence band that unfurls from the centre. */
export function Band({ p10, p50, p90 }: { p10: number; p50: number; p90: number }) {
  const lo = p50 * 0.6, hi = p50 * 1.4;
  const pos = (v: number) => Math.min(100, Math.max(0, ((v - lo) / (hi - lo)) * 100));
  return (
    <>
      <div className="band">
        <motion.div className="fill" initial={{ left: "50%", right: "50%" }}
          animate={{ left: `${pos(p10)}%`, right: `${100 - pos(p90)}%` }} transition={{ delay: 0.9, duration: 0.7, ease: [0.2, 0.8, 0.2, 1] }} />
        <div className="pt" style={{ left: `${pos(p50)}%` }} />
      </div>
      <div className="band-lab"><span className="num">{fmtINR(p10)}</span><span>80% confidence range</span><span className="num">{fmtINR(p90)}</span></div>
    </>
  );
}

/** Factor waterfall: from zone baseline to this property's rate. */
export function Waterfall({ v }: { v: Valuation }) {
  const steps = v.contributions.slice(0, 7);
  const scale = v.rate / Math.max(1, v.baseline_rate + steps.reduce((s, c) => s + c.delta_rate, 0));
  const rows: { label: string; from: number; to: number; kind: "base" | "up" | "down" | "total" }[] = [];
  let run = v.baseline_rate;
  rows.push({ label: `Typical in ${v.zone.name.replace(" MIDC", "")}`, from: 0, to: run, kind: "base" });
  steps.forEach((c) => {
    const d = c.delta_rate * scale;
    rows.push({ label: c.label, from: run, to: run + d, kind: d >= 0 ? "up" : "down" });
    run += d;
  });
  rows.push({ label: "This property", from: 0, to: v.rate, kind: "total" });
  const all = rows.flatMap((r) => [r.from, r.to]);
  const min = Math.min(...all.filter((x) => x > 0)) * 0.9, max = Math.max(...all) * 1.02;
  const X = (x: number) => ((Math.max(x, min) - min) / (max - min)) * 100;
  const color = { base: "var(--wf-base)", up: "var(--wf-up)", down: "var(--wf-down)", total: "var(--wf-total)" };
  return (
    <div className="wf">
      {rows.map((r, i) => {
        const a = X(Math.min(r.from, r.to)), b = X(Math.max(r.from, r.to));
        const isDelta = r.kind === "up" || r.kind === "down";
        return (
          <div className="wf-row" key={r.label + i}>
            <span>{r.label}</span>
            <div className="wf-track">
              <motion.div className="wf-bar" style={{ background: color[r.kind] }}
                initial={{ left: `${a}%`, width: 0 }} animate={{ left: `${a}%`, width: `${Math.max(0.8, b - a)}%` }}
                transition={{ delay: 0.25 + i * 0.09, duration: 0.55, ease: [0.2, 0.8, 0.2, 1] }} />
            </div>
            <span className={`v ${r.kind === "up" ? "up" : r.kind === "down" ? "down" : ""}`}>
              {isDelta ? `${r.to - r.from >= 0 ? "+" : "−"}₹${inr(Math.abs(r.to - r.from))}` : `₹${inr(r.to)}`}
            </span>
          </div>
        );
      })}
      <div className="dim">₹ per sq ft. Each bar is the change in the model's price when that factor moves from the zone's typical value to this property's value.</div>
    </div>
  );
}

/** History (solid, teal) + forecast (hatched band, saffron) chart with a hover crosshair. */
export function TimeChart({ s, scenarios = true, height = 300 }: { s: SeriesOut; scenarios?: boolean; height?: number }) {
  const [ref, { w: W }] = useSize<HTMLDivElement>();
  const [hov, setHov] = useState<number | null>(null);
  const H = height;
  const m = { l: 58, r: 66, t: 18, b: 30 };
  const hist = s.history, fc = s.forecast;
  const allY = [...hist.map((h) => h.index_rate), ...hist.map((h) => h.observed_median ?? h.index_rate), ...fc.map((f) => f.high), ...fc.map((f) => f.bull)];
  const y0 = Math.min(...allY) * 0.92, y1 = Math.max(...allY) * 1.04;
  const x0 = hist[0].year, x1 = fc[fc.length - 1].year;
  const X = (x: number) => m.l + ((x - x0) / (x1 - x0)) * (W - m.l - m.r);
  const Y = (y: number) => m.t + (1 - (y - y0) / (y1 - y0)) * (H - m.t - m.b);
  const line = (pts: [number, number][]) => pts.map((p, i) => `${i ? "L" : "M"}${X(p[0]).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join(" ");
  const last = hist[hist.length - 1];
  const histPath = line(hist.map((h) => [h.year, h.index_rate]));
  const fcPts: [number, number][] = [[last.year, last.index_rate], ...fc.map((f) => [f.year, f.base] as [number, number])];
  const bandPath = W ? `${line([[last.year, last.index_rate], ...fc.map((f) => [f.year, f.high] as [number, number])])} ${fc.slice().reverse().map((f) => `L${X(f.year)} ${Y(f.low)}`).join(" ")} L${X(last.year)} ${Y(last.index_rate)} Z` : "";
  const area = W ? `${histPath} L${X(last.year)} ${H - m.b} L${X(hist[0].year)} ${H - m.b} Z` : "";
  const ticks = 4, step = (y1 - y0) / ticks;
  const years = W < 520 ? [2016, 2019, 2022, 2025, 2028, 2031] : Array.from({ length: x1 - x0 + 1 }, (_, i) => x0 + i).filter((y) => y % (W < 800 ? 2 : 1) === 0);
  const endF = fc[fc.length - 1];
  const hy = hov == null ? null : hov;
  const hPoint = hy == null ? null : hy <= last.year ? hist.find((h) => h.year === hy) : null;
  const fPoint = hy == null ? null : fc.find((f) => f.year === hy);
  const hVal = hPoint ? hPoint.index_rate : fPoint ? fPoint.base : null;
  return (
    <div className="chart" ref={ref} style={{ height: H }}>
      {W > 0 && (
        <svg key={`${s.zone}-${s.ptype}`} role="img" aria-label="Price history and forecast"
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const yr = Math.round(x0 + ((e.clientX - r.left - m.l) / (W - m.l - m.r)) * (x1 - x0));
            setHov(yr >= x0 && yr <= x1 ? yr : null);
          }}
          onPointerLeave={() => setHov(null)}>
          <defs>
            <linearGradient id="histFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" style={{ stopColor: "var(--c-teal)", stopOpacity: 0.38 }} /><stop offset="1" style={{ stopColor: "var(--c-teal)", stopOpacity: 0 }} /></linearGradient>
            <pattern id="fcHatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" fill="rgba(255,154,46,.10)" /><rect width="2" height="7" fill="rgba(255,154,46,.3)" /></pattern>
            <filter id="lglow"><feGaussianBlur stdDeviation="4" /></filter>
          </defs>
          {Array.from({ length: ticks + 1 }, (_, i) => y0 + i * step).map((t) => (
            <g key={t}>
              <line x1={m.l} x2={W - m.r} y1={Y(t)} y2={Y(t)} style={{ stroke: "var(--c-grid)" }} />
              <text x={m.l - 8} y={Y(t) + 4} textAnchor="end" style={{ fill: "var(--dim)" }} fontSize="12">₹{inr(Math.round(t / 50) * 50)}</text>
            </g>
          ))}
          {years.map((y) => <text key={y} x={X(y)} y={H - 8} textAnchor="middle" style={{ fill: y === hy ? "var(--c-hi)" : "var(--dim)" }} fontSize="12" fontWeight={y === hy ? 700 : 400}>{y}</text>)}
          <line x1={X(last.year)} x2={X(last.year)} y1={m.t} y2={H - m.b} style={{ stroke: "var(--c-grid2)" }} strokeDasharray="3 4" />
          <text x={X(last.year) + 6} y={m.t + 12} style={{ fill: "var(--mute)" }} fontSize="12">today</text>
          <path d={area} fill="url(#histFill)" className="fade-in" />
          <path d={bandPath} fill="url(#fcHatch)" className="fade-in" style={{ animationDelay: "0.9s" }} />
          {hist.map((h) => h.observed_median && <circle key={h.year} cx={X(h.year)} cy={Y(h.observed_median)} r="3" style={{ fill: "var(--c-dot)" }} />)}
          <path d={histPath} pathLength={1} className="draw" fill="none" style={{ stroke: "var(--c-teal)" }} strokeWidth="6" opacity=".4" filter="url(#lglow)" />
          <path d={histPath} pathLength={1} className="draw" fill="none" style={{ stroke: "var(--c-teal)" }} strokeWidth="3" strokeLinejoin="round" />
          {scenarios && <>
            <path d={line([[last.year, last.index_rate], ...fc.map((f) => [f.year, f.bull] as [number, number])])} fill="none" strokeWidth="1.5" strokeDasharray="4 4" className="fade-in" style={{ animationDelay: "1.1s", stroke: "var(--good)" }} />
            <path d={line([[last.year, last.index_rate], ...fc.map((f) => [f.year, f.bear] as [number, number])])} fill="none" strokeWidth="1.5" strokeDasharray="4 4" className="fade-in" style={{ animationDelay: "1.1s", stroke: "var(--bad)" }} />
            <text x={X(endF.year) + 6} y={Y(endF.bull) + 4} style={{ fill: "var(--good)" }} fontSize="12">bull</text>
            <text x={X(endF.year) + 6} y={Y(endF.bear) + 4} style={{ fill: "var(--bad)" }} fontSize="12">bear</text>
          </>}
          <path d={line(fcPts)} className="fade-in" style={{ animationDelay: "1s", stroke: "var(--c-saf)" }} fill="none" strokeWidth="3" strokeDasharray="7 5" />
          <circle cx={X(endF.year)} cy={Y(endF.base)} r="5" style={{ fill: "var(--c-saf)" }} />
          <text x={X(endF.year) + 8} y={Y(endF.base) - 8} fontSize="13" fontWeight="700" style={{ paintOrder: "stroke", fill: "var(--ink)", stroke: "var(--c-halo)", strokeWidth: 4 }}>₹{inr(endF.base)}</text>
          <circle cx={X(last.year)} cy={Y(last.index_rate)} r="5" style={{ fill: "var(--c-teal)", stroke: "var(--c-halo)" }} strokeWidth="2" />
          {hy != null && hVal != null && (
            <g pointerEvents="none">
              <line x1={X(hy)} x2={X(hy)} y1={m.t} y2={H - m.b} style={{ stroke: "var(--c-hi)" }} strokeWidth="1.5" />
              <circle cx={X(hy)} cy={Y(hVal)} r="7" fill="none" style={{ stroke: "var(--c-hi)" }} strokeWidth="2" />
              <circle cx={X(hy)} cy={Y(hVal)} r="3.5" style={{ fill: "var(--ink)" }} />
            </g>
          )}
          <rect x={m.l} y={m.t} width={Math.max(0, W - m.l - m.r)} height={H - m.t - m.b} fill="transparent" />
        </svg>
      )}
      {hy != null && hVal != null && W > 0 && (
        <div className="tip" style={{ left: Math.min(W - 170, Math.max(0, X(hy) + 12)) }}>
          <span className="dim">{hy} · {hPoint ? (hy === last.year ? "today" : "history") : "forecast"}</span>
          <b className="num">₹{inr(hVal)}<span className="dim" style={{ fontFamily: "var(--text)", fontWeight: 500 }}> /sq ft</span></b>
          {hPoint && hPoint.n > 0 && <span className="dim">{hPoint.n} sales recorded</span>}
          {fPoint && <span className="dim">range ₹{inr(fPoint.low)} – ₹{inr(fPoint.high)}</span>}
        </div>
      )}
    </div>
  );
}

/** Small icon set (stroke icons, currentColor). */
export function Icon({ name, size = 20 }: { name: string; size?: number }) {
  const p: Record<string, React.ReactNode> = {
    pulse: <path d="M3 12h4l2-6 4 12 2-6h6" />,
    valuate: <><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 7h8M8 11h3M13 11h3M8 15h3M13 15h3" /></>,
    explore: <><path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2z" /><path d="M9 4v14M15 6v14" /></>,
    compare: <path d="M6 20V10M12 20V4M18 20v-7" />,
    lab: <><path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="M19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7 7 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 21h4l.5-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z" /></>,
    camera: <><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="4" /></>,
    key: <><circle cx="8" cy="15" r="4" /><path d="m11 12 9-9M17 6l3 3" /></>,
    print: <><path d="M6 9V3h12v6M6 18H4v-7h16v7h-2" /><rect x="6" y="14" width="12" height="7" /></>,
    search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
    play: <path d="M7 4.5v15l13-7.5z" fill="currentColor" stroke="none" />,
    pause: <><rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none" /><rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none" /></>,
    spark: <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6" />,
    arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
    sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
    moon: <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />,
    pin: <><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></>,
    zone: <><path d="M4 20V10l8-6 8 6v10" /><path d="M9 20v-6h6v6" /></>,
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {p[name]}
    </svg>
  );
}

/** Illustrated property-type glyphs for the type picker. */
export function TypeArt({ t }: { t: string }) {
  const ground = <rect x="0" y="78" width="160" height="14" style={{ fill: "var(--c-ground)" }} />;
  if (t === "shed") return <svg viewBox="0 0 160 92">{ground}<polygon points="18,46 80,26 142,46 142,78 18,78" fill="#5c6d79" /><polygon points="12,48 80,22 148,48 148,53 80,28 12,53" fill="#8ea2b0" /><rect x="70" y="56" width="22" height="22" fill="#2c3840" /><rect x="98" y="56" width="22" height="22" fill="#2c3840" /></svg>;
  if (t === "plot") return <svg viewBox="0 0 160 92"><polygon points="10,84 150,84 130,50 30,50" fill="#8a6a3e" /><polygon points="10,84 150,84 130,50 30,50" fill="none" stroke="#ffb866" strokeDasharray="4 3" strokeWidth="1.5" /><circle cx="26" cy="40" r="11" fill="#3f7d3a" /><circle cx="138" cy="38" r="13" fill="#3f7d3a" /><rect x="0" y="84" width="160" height="8" style={{ fill: "var(--c-ground)" }} /></svg>;
  if (t === "flat") return <svg viewBox="0 0 160 92">{ground}<rect x="56" y="6" width="48" height="72" fill="#e9dccb" /><rect x="96" y="6" width="8" height="72" fill="#c9b79f" />{Array.from({ length: 6 }, (_, i) => <g key={i} fill="#6e8796"><rect x="62" y={12 + i * 11} width="9" height="6" /><rect x="76" y={12 + i * 11} width="9" height="6" /></g>)}<circle cx="30" cy="66" r="12" fill="#3f7d3a" /></svg>;
  return <svg viewBox="0 0 160 92">{ground}<rect x="30" y="30" width="100" height="48" fill="#d8d2cb" /><rect x="36" y="36" width="88" height="16" fill="#6e93a8" /><rect x="36" y="56" width="88" height="8" fill="#6e93a8" /><rect x="70" y="64" width="20" height="14" fill="#4a5a64" /><rect x="30" y="26" width="100" height="5" fill="#a89f96" /></svg>;
}
