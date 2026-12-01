import { AnimatePresence, motion, useMotionValue, useSpring, useTransform } from "framer-motion";
import type { ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PType, SeriesOut, Zone } from "../api";
import { fmtINR, inr, PTYPE_LABEL } from "../api";
import { reducedMotion } from "./hooks";
import { Icon } from "./Viz";

/* ------------------------------------------------------------------ */
/* Slot-machine digit roll: each digit is a 0-9 reel that springs.     */
/* ------------------------------------------------------------------ */
export function DigitRoll({ text, className = "" }: { text: string; className?: string }) {
  const chars = text.split("");
  const n = chars.length;
  return (
    <span className={`roll ${className}`} aria-label={text} role="text">
      {chars.map((c, i) =>
        /\d/.test(c) ? <Digit key={`d${n - i}`} d={+c} /> : <span key={`s${n - i}-${c}`} className="roll-static" aria-hidden="true">{c === " " ? "\u00a0" : c}</span>,
      )}
    </span>
  );
}
function Digit({ d }: { d: number }) {
  return (
    <span className="roll-win" aria-hidden="true">
      <motion.span className="roll-col" initial={{ y: "0%" }} animate={{ y: `${-d * 10}%` }}
        transition={{ type: "spring", stiffness: 120, damping: 18, mass: 0.9 }}>
        {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) => <span key={k}>{k}</span>)}
      </motion.span>
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Confidence gauge: 270-degree dial, P10-P90 arc, needle at P50.      */
/* ------------------------------------------------------------------ */
export function Gauge({ p10, p50, p90, label, marker }: { p10: number; p50: number; p90: number; label: string; marker?: { value: number; label: string } | null }) {
  const lo = p50 * 0.6, hi = p50 * 1.4, A0 = 135, SW = 270;
  const ang = (v: number) => A0 + SW * Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
  const pt = (a: number, r: number) => [150 + r * Math.cos((a * Math.PI) / 180), 150 + r * Math.sin((a * Math.PI) / 180)];
  const arc = (a0: number, a1: number, r: number) => {
    const [x0, y0] = pt(a0, r), [x1, y1] = pt(a1, r);
    return `M${x0} ${y0} A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1} ${y1}`;
  };
  const ticks = Array.from({ length: 28 }, (_, i) => A0 + (SW / 27) * i);
  const needleTo = ang(p50) - 270; // needle drawn pointing up (270deg)
  return (
    <div className="gauge">
      <svg viewBox="0 0 300 300" role="img" aria-label={`Range ${fmtINR(p10)} to ${fmtINR(p90)}`}>
        <defs>
          <linearGradient id="gband" x1="0" x2="1"><stop offset="0" style={{ stopColor: "var(--c-teal)" }} /><stop offset="1" style={{ stopColor: "var(--c-saf)" }} /></linearGradient>
          <filter id="gglow"><feGaussianBlur stdDeviation="5" /></filter>
        </defs>
        {ticks.map((a, i) => {
          const [x0, y0] = pt(a, 138), [x1, y1] = pt(a, i % 3 === 0 ? 128 : 132);
          return <line key={a} x1={x0} y1={y0} x2={x1} y2={y1} style={{ stroke: "var(--tick)" }} strokeWidth={i % 3 === 0 ? 2 : 1} />;
        })}
        <path d={arc(A0, A0 + SW, 112)} fill="none" style={{ stroke: "var(--track)" }} strokeWidth="16" strokeLinecap="round" />
        <path d={arc(ang(p10), ang(p90), 112)} pathLength={1} className="g-band" fill="none" stroke="url(#gband)" strokeWidth="16" strokeLinecap="round" filter="url(#gglow)" opacity=".6" />
        <path d={arc(ang(p10), ang(p90), 112)} pathLength={1} className="g-band" fill="none" stroke="url(#gband)" strokeWidth="16" strokeLinecap="round" />
        <g className="g-needle" style={{ ["--from" as string]: `${A0 - 270}deg`, ["--to" as string]: `${needleTo}deg` }}>
          <path d="M150 52 L156 150 L144 150 Z" style={{ fill: "var(--needle)" }} />
          <circle cx="150" cy="150" r="10" style={{ fill: "var(--bg2)", stroke: "var(--needle)" }} strokeWidth="3" />
        </g>
        {marker && marker.value > lo && marker.value < hi && (() => {
          const a = ang(marker.value), [x0, y0] = pt(a, 96), [x1, y1] = pt(a, 128), [tx, ty] = pt(a, 82);
          return (
            <g className="fade-in" style={{ animationDelay: "1.6s" }}>
              <line x1={x0} y1={y0} x2={x1} y2={y1} style={{ stroke: "var(--vio)" }} strokeWidth="3" strokeLinecap="round" />
              <text x={tx} y={ty + 4} style={{ fill: "var(--vio-ink)" }} fontSize="11" fontWeight="700" textAnchor="middle">{marker.label}</text>
            </g>
          );
        })()}
        <text x={pt(A0, 112)[0]} y={pt(A0, 112)[1] + 28} style={{ fill: "var(--dim)" }} fontSize="12" textAnchor="middle">−40%</text>
        <text x={pt(A0 + SW, 112)[0]} y={pt(A0 + SW, 112)[1] + 28} style={{ fill: "var(--dim)" }} fontSize="12" textAnchor="middle">+40%</text>
      </svg>
      <div className="center" style={{ paddingTop: 110 }}>
        <span className="dim">{label}</span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Magnetic button: drifts toward the cursor, springs back.            */
/* ------------------------------------------------------------------ */
export function Magnetic({ children, className = "btn primary", strength = 0.3, ...props }:
  { children: ReactNode; className?: string; strength?: number } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const x = useMotionValue(0), y = useMotionValue(0);
  const sx = useSpring(x, { stiffness: 260, damping: 18 }), sy = useSpring(y, { stiffness: 260, damping: 18 });
  const { onClick, disabled, type, title, style } = props;
  return (
    <motion.button className={className} style={{ x: sx, y: sy, ...style }} onClick={onClick} disabled={disabled} type={type} title={title}
      onPointerMove={(e) => {
        if (reducedMotion()) return;
        const r = e.currentTarget.getBoundingClientRect();
        x.set((e.clientX - (r.left + r.width / 2)) * strength);
        y.set((e.clientY - (r.top + r.height / 2)) * strength);
      }}
      onPointerLeave={() => { x.set(0); y.set(0); }}
      whileTap={{ scale: 0.96 }}>
      {children}
    </motion.button>
  );
}

/* ------------------------------------------------------------------ */
/* Tilt: 3D card that follows the pointer.                              */
/* ------------------------------------------------------------------ */
export function Tilt({ children, className, onClick, disabled, max = 10 }:
  { children: ReactNode; className?: string; onClick?: () => void; disabled?: boolean; max?: number }) {
  const px = useMotionValue(0.5), py = useMotionValue(0.5);
  const rx = useSpring(useTransform(py, [0, 1], [max, -max]), { stiffness: 200, damping: 20 });
  const ry = useSpring(useTransform(px, [0, 1], [-max, max]), { stiffness: 200, damping: 20 });
  return (
    <motion.button className={className} disabled={disabled} onClick={onClick}
      style={{ rotateX: rx, rotateY: ry, transformPerspective: 900 }}
      onPointerMove={(e) => {
        if (disabled || reducedMotion()) return;
        const r = e.currentTarget.getBoundingClientRect();
        px.set((e.clientX - r.left) / r.width); py.set((e.clientY - r.top) / r.height);
      }}
      onPointerLeave={() => { px.set(0.5); py.set(0.5); }}
      whileTap={disabled ? undefined : { scale: 0.97 }}>
      {children}
    </motion.button>
  );
}

/* ------------------------------------------------------------------ */
/* Cursor spotlight: one listener lights whichever .spot is hovered.   */
/* ------------------------------------------------------------------ */
export function useSpotlight() {
  useEffect(() => {
    const h = (e: PointerEvent) => {
      const el = (e.target as HTMLElement | null)?.closest?.(".spot") as HTMLElement | null;
      if (!el) return;
      const r = el.getBoundingClientRect();
      el.style.setProperty("--mx", `${e.clientX - r.left}px`);
      el.style.setProperty("--my", `${e.clientY - r.top}px`);
    };
    window.addEventListener("pointermove", h, { passive: true });
    return () => window.removeEventListener("pointermove", h);
  }, []);
}

/* ------------------------------------------------------------------ */
/* Market ticker: every zone x type, scrolling like a trading floor.   */
/* ------------------------------------------------------------------ */
export function Ticker({ zones }: { zones: Zone[] }) {
  const items = useMemo(() => zones.flatMap((z) =>
    (Object.keys(z.types) as PType[]).map((p) => ({ k: `${z.id}-${p}`, z: z.name, p: PTYPE_LABEL[p], r: z.types[p]!.rate, y: z.types[p]!.yoy_pct }))), [zones]);
  const row = (dup: boolean) => items.map((it) => (
    <span className="tick" key={(dup ? "b" : "a") + it.k} aria-hidden={dup}>
      <b>{it.z}</b><span className="t">{it.p}</span>
      <span className="num">₹{inr(it.r)}</span>
      <span className={`num ${it.y >= 0 ? "up" : "down"}`}>{it.y >= 0 ? "▲" : "▼"} {Math.abs(it.y).toFixed(2)}%</span>
    </span>
  ));
  return <div className="ticker" aria-label="Live zone prices"><div className="ticker-track">{row(false)}{row(true)}</div></div>;
}

/* ------------------------------------------------------------------ */
/* Sparkline: history (teal) and forecast (saffron dashed).            */
/* ------------------------------------------------------------------ */
export function Sparkline({ s, w = 300, h = 70 }: { s: SeriesOut; w?: number; h?: number }) {
  const pts = [...s.history.map((p) => [p.year, p.index_rate]), ...s.forecast.map((f) => [f.year, f.base])] as [number, number][];
  const ys = pts.map((p) => p[1]), y0 = Math.min(...ys) * 0.96, y1 = Math.max(...ys) * 1.02;
  const X = (x: number) => ((x - pts[0][0]) / (pts[pts.length - 1][0] - pts[0][0])) * (w - 8) + 4;
  const Y = (y: number) => h - 6 - ((y - y0) / (y1 - y0)) * (h - 14);
  const split = s.history.length - 1;
  const d = (arr: [number, number][]) => arr.map((p, i) => `${i ? "L" : "M"}${X(p[0]).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join(" ");
  const hist = pts.slice(0, split + 1), fc = pts.slice(split);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width="100%" height={h} preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="spk" x1="0" x2="0" y1="0" y2="1"><stop offset="0" style={{ stopColor: "var(--c-teal)", stopOpacity: 0.35 }} /><stop offset="1" style={{ stopColor: "var(--c-teal)", stopOpacity: 0 }} /></linearGradient></defs>
      <path key={`a${s.zone}${s.ptype}`} d={`${d(hist)} L${X(hist[hist.length - 1][0])} ${h} L${X(hist[0][0])} ${h} Z`} fill="url(#spk)" className="fade-in" />
      <path key={`h${s.zone}${s.ptype}`} d={d(hist)} pathLength={1} className="draw" fill="none" style={{ stroke: "var(--c-teal)" }} strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
      <path key={`f${s.zone}${s.ptype}`} d={d(fc)} fill="none" strokeWidth="2.5" strokeDasharray="5 4" vectorEffect="non-scaling-stroke" className="fade-in" style={{ animationDelay: "0.9s", stroke: "var(--c-saf)" }} />
      <circle cx={X(fc[fc.length - 1][0])} cy={Y(fc[fc.length - 1][1])} r="3.5" style={{ fill: "var(--c-saf)" }} />
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/* Boot intro: logo draws, title rises letter by letter, stats count.  */
/* ------------------------------------------------------------------ */
function Count({ to, ms = 1400, delay = 600 }: { to: number; ms?: number; delay?: number }) {
  const [v, setV] = useState(0);
  useEffect(() => {
    let raf = 0;
    const t0 = performance.now() + delay;
    const tick = (now: number) => {
      const k = Math.min(1, Math.max(0, (now - t0) / ms));
      setV(Math.round(to * (1 - Math.pow(1 - k, 3))));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, ms, delay]);
  return <>{v.toLocaleString("en-IN")}</>;
}

export function BootIntro({ onDone, rows }: { onDone: () => void; rows: number }) {
  useEffect(() => {
    const t = setTimeout(onDone, 3300);
    const k = () => onDone();
    window.addEventListener("keydown", k);
    return () => { clearTimeout(t); window.removeEventListener("keydown", k); };
  }, [onDone]);
  const title = "NashikVal";
  return (
    <motion.div className="boot" onClick={onDone} initial={{ opacity: 1 }}
      exit={{ clipPath: "inset(0 0 100% 0)", transition: { duration: 0.9, ease: [0.76, 0, 0.24, 1] } }}>
      <svg className="boot-river" viewBox="0 0 1200 140" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 80 C200 30 320 120 520 70 S860 40 1000 90 S1150 70 1200 60" pathLength={1} className="draw" fill="none" stroke="#3fd0d4" strokeWidth="3" style={{ animationDuration: "2.4s" }} />
        <path d="M0 80 C200 30 320 120 520 70 S860 40 1000 90 S1150 70 1200 60" fill="none" stroke="rgba(63,208,212,.25)" strokeWidth="18" />
      </svg>
      <div className="boot-inner">
        <svg className="boot-logo" width="84" height="84" viewBox="0 0 32 32" aria-hidden="true">
          <path d="M8 22l6-3v-8l-6 3z" pathLength={1} fill="none" stroke="#ff9a2e" strokeWidth="1.2" />
          <path d="M14 19l6 3V14l-6-3z" pathLength={1} fill="none" stroke="#ffc070" strokeWidth="1.2" style={{ animationDelay: ".2s" }} />
          <path d="M20 22l4-2v-5l-4 2z" pathLength={1} fill="none" stroke="#3fd0d4" strokeWidth="1.2" style={{ animationDelay: ".4s" }} />
          <path d="M3 26c6-3 10 1 26-3" pathLength={1} fill="none" stroke="#3fd0d4" strokeWidth="1.4" style={{ animationDelay: ".6s" }} />
        </svg>
        <div className="boot-title">
          {title.split("").map((c, i) => (
            <motion.span key={i} initial={{ y: "110%" }} animate={{ y: 0 }} transition={{ delay: 0.25 + i * 0.05, duration: 0.7, ease: [0.2, 0.8, 0.2, 1] }}
              style={i >= 6 ? { color: "var(--saf)" } : undefined}>{c}</motion.span>
          ))}
          <motion.span initial={{ y: "110%" }} animate={{ y: 0 }} transition={{ delay: 0.8, duration: 0.7 }} style={{ color: "var(--saf)", marginLeft: "0.2em" }}>AI</motion.span>
        </div>
        <motion.div className="boot-sub" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.9 }}>
          नाशिक मालमत्ता बुद्धिमत्ता · Property intelligence for Nashik
        </motion.div>
        <motion.div className="boot-stats" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.0 }}>
          <div><b><Count to={7} ms={700} delay={1000} /></b><span>zones</span></div>
          <div><b><Count to={rows} delay={1000} /></b><span>records learned</span></div>
          <div><b><Count to={4} ms={700} delay={1000} /></b><span>property types</span></div>
          <div><b>2016<span style={{ color: "var(--saf)" }}>→</span>2031</b><span>time machine</span></div>
        </motion.div>
        <div className="boot-bar"><i /></div>
      </div>
      <div className="boot-skip">Click or press any key to skip</div>
    </motion.div>
  );
}

/* ------------------------------------------------------------------ */
/* Command palette (Cmd/Ctrl + K).                                      */
/* ------------------------------------------------------------------ */
export interface Cmd { id: string; label: string; group: string; icon: string; run: () => void; keywords?: string }

export function CommandPalette({ open, onClose, commands }: { open: boolean; onClose: () => void; commands: Cmd[] }) {
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? commands.filter((c) => (c.label + " " + (c.keywords ?? "") + " " + c.group).toLowerCase().includes(s)) : commands;
  }, [q, commands]);
  useEffect(() => { if (open) { setQ(""); setI(0); setTimeout(() => inputRef.current?.focus(), 30); } }, [open]);
  useEffect(() => setI(0), [q]);
  const run = (c?: Cmd) => { if (!c) return; onClose(); c.run(); };
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="cmdk-wrap" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
          <motion.div className="cmdk" role="dialog" aria-modal="true" aria-label="Command palette" onClick={(e) => e.stopPropagation()}
            initial={{ y: -16, scale: 0.97, opacity: 0 }} animate={{ y: 0, scale: 1, opacity: 1 }} exit={{ y: -10, scale: 0.98, opacity: 0 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}>
            <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search zones, pages, actions…" aria-label="Search"
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") { e.preventDefault(); setI((x) => Math.min(list.length - 1, x + 1)); }
                else if (e.key === "ArrowUp") { e.preventDefault(); setI((x) => Math.max(0, x - 1)); }
                else if (e.key === "Enter") { e.preventDefault(); run(list[i]); }
                else if (e.key === "Escape") onClose();
              }} />
            <ul role="listbox">
              {list.length === 0 && <li className="dim">Nothing matches “{q}”.</li>}
              {list.map((c, k) => (
                <li key={c.id} role="option" aria-selected={k === i} className={k === i ? "on" : ""} onMouseEnter={() => setI(k)} onClick={() => run(c)}>
                  {k === i && <motion.span layoutId="cmdk-hl" className="hl" transition={{ type: "spring", stiffness: 600, damping: 40 }} />}
                  <Icon name={c.icon} size={18} />{c.label}<span className="grp">{c.group}</span>
                </li>
              ))}
            </ul>
            <div className="cmdk-foot"><span><span className="kbd">↑↓</span> move</span><span><span className="kbd">↵</span> open</span><span><span className="kbd">esc</span> close</span></div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
