import { AnimatePresence, LayoutGroup, motion } from "framer-motion";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PType, SeriesOut, Zone } from "../api";
import { api, fmtINR, inr, PTYPES, PTYPE_LABEL } from "../api";
import { useT } from "../i18n";
import Atlas from "../components/Atlas";
import { DigitRoll, Magnetic, Sparkline, Ticker } from "../components/fx";
import { reducedMotion } from "../components/hooks";
import { Icon } from "../components/Viz";

const Y0 = 2016, Y1 = 2031, TODAY = 2026;
const YEARS = Array.from({ length: Y1 - Y0 + 1 }, (_, i) => Y0 + i);

export function TypeSeg({ value, onChange, disabled, id = "typeseg" }: { value: PType; onChange: (p: PType) => void; disabled?: PType[]; id?: string }) {
  const t = useT();
  return (
    <LayoutGroup id={id}>
      <div className="seg" role="group" aria-label="Property type">
        {PTYPES.map((p) => (
          <button key={p} className={p === value ? "on" : ""} aria-pressed={p === value} disabled={disabled?.includes(p)} onClick={() => onChange(p)}>
            {p === value && <motion.span layoutId="segbg" className="seg-bg" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}
            {t(PTYPE_LABEL[p])}
          </button>
        ))}
      </div>
    </LayoutGroup>
  );
}

export function TimeMachine({ year, setYear, playing, setPlaying }: { year: number; setYear: (y: number) => void; playing: boolean; setPlaying: (p: boolean) => void }) {
  const t = useT();
  const pct = ((year - Y0) / (Y1 - Y0)) * 100;
  const todayPct = ((TODAY - Y0) / (Y1 - Y0)) * 100;
  const phase = year < TODAY ? "history" : year === TODAY ? "today" : "forecast";
  return (
    <div className="time-machine glass">
      <button className="play" onClick={() => setPlaying(!playing)} aria-label={playing ? "Pause" : "Play 2016 to 2031"}>
        <Icon name={playing ? "pause" : "play"} size={18} />
      </button>
      <span className={`tm-phase ${phase}`}>{t(phase)}</span>
      <div className="tm-track">
        <div className="tm-rail" />
        <motion.div className="tm-fill" animate={{ width: `${pct}%` }} transition={{ type: "spring", stiffness: 260, damping: 30 }} />
        <div className="tm-today" style={{ left: `${todayPct}%` }} />
        <div className="tm-ticks">
          {YEARS.map((y) => <span key={y} className={y % 5 === 1 || y === TODAY || y === Y1 ? "major" : ""}>{(y % 5 === 1 || y === Y1) && <em>{y}</em>}</span>)}
        </div>
        <motion.div className="tm-thumb" animate={{ left: `${pct}%` }} transition={{ type: "spring", stiffness: 260, damping: 30 }} />
        <input type="range" min={Y0} max={Y1} step={1} value={year} aria-label="Year" onChange={(e) => { setPlaying(false); setYear(+e.target.value); }} />
      </div>
      <div className="tm-year" aria-live="polite"><DigitRoll text={String(year)} /></div>
    </div>
  );
}

export default function Pulse({ zones, go }: { zones: Zone[]; go: (page: string, zone?: string) => void }) {
  const t = useT();
  const [ptype, setPtype] = useState<PType>("flat");
  const [year, setYear] = useState(TODAY);
  const [sel, setSel] = useState<string>("gangapur");
  const [playing, setPlaying] = useState(false);
  const [byYear, setByYear] = useState<Record<string, Record<number, Record<string, number | null>>>>({});
  const [series, setSeries] = useState<SeriesOut | null>(null);
  const yearRef = useRef(year);
  yearRef.current = year;

  const today = useMemo(() => Object.fromEntries(zones.map((z) => [z.id, z.types[ptype]?.rate ?? null])), [zones, ptype]);

  // Prefetch every year for this type once, so scrubbing and playback are instant.
  useEffect(() => {
    if (byYear[ptype]) return;
    let live = true;
    Promise.all(YEARS.map((y) => api.terrain(ptype, y + 0.5).then((r) => [y, Object.fromEntries(r.zones.map((z) => [z.zone, z.rate]))] as const)))
      .then((all) => { if (live) setByYear((b) => ({ ...b, [ptype]: Object.fromEntries(all) })); })
      .catch(() => {});
    return () => { live = false; };
  }, [ptype, byYear]);

  useEffect(() => {
    if (!zones.find((z) => z.id === sel)?.types[ptype]) {
      const first = zones.find((z) => z.types[ptype]);
      if (first) setSel(first.id);
    }
  }, [ptype, sel, zones]);

  useEffect(() => {
    let live = true;
    api.series(sel, ptype).then((s) => live && setSeries(s)).catch(() => live && setSeries(null));
    return () => { live = false; };
  }, [sel, ptype]);

  // Playback: walk the years, restart from 2016 if already at the end.
  useEffect(() => {
    if (!playing) return;
    if (yearRef.current >= Y1) setYear(Y0);
    const id = setInterval(() => {
      if (yearRef.current >= Y1) { setPlaying(false); return; }
      setYear(yearRef.current + 1);
    }, reducedMotion() ? 300 : 700);
    return () => clearInterval(id);
  }, [playing]);

  const table = byYear[ptype];
  const rates = year === TODAY || !table ? today : table[year];
  const max = useMemo(() => {
    if (!table) return undefined;
    return Math.max(1, ...Object.values(table).flatMap((r) => Object.values(r).map((v) => v ?? 0))) * 1.04;
  }, [table]);

  const ranked = useMemo(() => zones.filter((z) => z.types[ptype]).sort((a, b) => (rates[b.id] ?? 0) - (rates[a.id] ?? 0)), [zones, ptype, rates]);
  const maxRate = Math.max(1, ...ranked.map((z) => rates[z.id] ?? 0));
  const z = zones.find((q) => q.id === sel)!;
  const zt = z?.types[ptype];
  const avail = zones.filter((q) => q.types[ptype]);
  const fastest = [...avail].sort((a, b) => b.types[ptype]!.growth_fore_pct - a.types[ptype]!.growth_fore_pct)[0];
  const momentum = [...avail].sort((a, b) => b.types[ptype]!.yoy_pct - a.types[ptype]!.yoy_pct)[0];
  const cheapest = [...avail].sort((a, b) => a.types[ptype]!.rate - b.types[ptype]!.rate)[0];
  const avg = avail.reduce((s, q) => s + q.types[ptype]!.rate, 0) / Math.max(1, avail.length);

  return (
    <div>
      <Ticker zones={zones} />
      <div className="page-head">
        <div>
          <h1>Nashik, <span className="grad-text">in real time.</span></h1>
          <p>A drone flight over the real city: actual terrain, rivers, highways and the Sahyadri hills, with each zone's price rising as a glass tower. Press play to watch prices grow from 2016 to 2031, or drag the time machine.</p>
        </div>
        <TypeSeg value={ptype} onChange={setPtype} />
      </div>

      <div className="atlas-wrap">
        <div className="atlas halo">
          <Atlas zones={zones} rates={rates} today={today} max={max} selected={sel} onSelect={setSel} future={year > TODAY} reserveRight={372} />
          <div className="atlas-hud">
            <div className="hud-tl">
              <span className="legend-chip"><i style={{ background: "linear-gradient(var(--c-teal), var(--teal-d))" }} />price in {year}</span>
              {year !== TODAY && <span className="legend-chip"><i style={{ border: `1.5px solid ${year > TODAY ? "var(--c-hi)" : "var(--c-teal)"}`, background: "transparent" }} />{year > TODAY ? "forecast growth from today" : "growth since, up to today"}</span>}
              <span className="legend-chip"><i style={{ background: "var(--c-teal)", height: 4, width: 14 }} />Godavari</span>
              <span className="legend-chip gesture-hint">Drag to orbit · pinch to zoom · twist to rotate · tap a tower to fly in</span>
            </div>
            <TimeMachine year={year} setYear={setYear} playing={playing} setPlaying={setPlaying} />
          </div>
        </div>

        <AnimatePresence mode="wait">
          {z && (
            <motion.div key={z.id + ptype} className="zone-card glass spot" initial={{ opacity: 0, x: 24, scale: 0.98 }} animate={{ opacity: 1, x: 0, scale: 1 }} exit={{ opacity: 0, x: 16 }}
              transition={{ type: "spring", stiffness: 260, damping: 26 }}>
              <div className="dim" style={{ fontWeight: 700 }}>{z.kind === "industrial" ? "Industrial estate" : z.kind === "mixed" ? "Mixed use" : "Residential"}</div>
              <h2 style={{ marginTop: 4 }}>{z.name}</h2>
              <div className="mr mute">{z.name_mr}</div>
              {zt ? (
                <>
                  <div style={{ margin: "14px 0 2px", font: "800 38px/1 var(--display)", letterSpacing: "-0.03em" }}>
                    <DigitRoll text={`₹${inr(rates[z.id] ?? zt.rate)}`} />
                  </div>
                  <div className="dim">{PTYPE_LABEL[ptype]} · per sq ft · {year}</div>
                  <div className="grid g2" style={{ gap: 10, margin: "14px 0" }}>
                    <div className="kpi"><b className={zt.yoy_pct >= 0 ? "up" : "down"} style={{ fontSize: 20 }}>{zt.yoy_pct > 0 ? "+" : ""}{zt.yoy_pct}%</b><span>last 12 months</span></div>
                    <div className="kpi"><b style={{ color: "var(--saf-ink)", fontSize: 20 }}>{zt.growth_fore_pct}%</b><span>a year to 2031</span></div>
                  </div>
                  {series && <Sparkline s={series} />}
                </>
              ) : <p className="dim" style={{ marginTop: 12 }}>{PTYPE_LABEL[ptype]} is not valued here (not zoned for it).</p>}
              <p className="mute" style={{ margin: "12px 0 14px", fontSize: 14 }}>{z.character}</p>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <Magnetic onClick={() => go("valuate", z.id)}>{t("Start a valuation")} <Icon name="arrow" size={16} /></Magnetic>
                <button className="btn" onClick={() => go("explore", z.id)}>Explore</button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <div className="grid g2" style={{ marginTop: 18 }}>
        <div className="card spot">
          <div className="card-head"><h3>Leaderboard · {PTYPE_LABEL[ptype]} · {year}</h3><span className="dim">₹ / sq ft</span></div>
          <LayoutGroup id="lb">
            {ranked.map((q, i) => (
              <motion.button layout key={q.id} className={`lb-row ${q.id === sel ? "on" : ""}`} onClick={() => setSel(q.id)} transition={{ type: "spring", stiffness: 380, damping: 34 }}>
                <span className="lb-rank">{String(i + 1).padStart(2, "0")}</span>
                <div>
                  <b>{q.name}</b>
                  <motion.div className="lb-bar" animate={{ width: `${((rates[q.id] ?? 0) / maxRate) * 100}%` }} transition={{ type: "spring", stiffness: 200, damping: 28 }} />
                </div>
                <span className={`num ${(q.types[ptype]?.yoy_pct ?? 0) >= 0 ? "up" : "down"}`} style={{ fontSize: 13 }}>
                  {(q.types[ptype]?.yoy_pct ?? 0) >= 0 ? "▲" : "▼"} {Math.abs(q.types[ptype]?.yoy_pct ?? 0)}%
                </span>
                <span className="num" style={{ fontWeight: 800, fontFamily: "var(--display)", fontSize: 15 }}>₹{inr(rates[q.id] ?? 0)}</span>
              </motion.button>
            ))}
          </LayoutGroup>
        </div>
        <div className="grid g2" style={{ alignContent: "start" }}>
          {[
            { lab: "City average today", val: `₹${inr(avg)}`, sub: `${PTYPE_LABEL[ptype]} · per sq ft`, z: null },
            { lab: "Fastest forecast growth", val: `${fastest?.types[ptype]?.growth_fore_pct ?? 0}%`, sub: `${fastest?.name} · a year to 2031`, z: fastest?.id },
            { lab: "Strongest last 12 months", val: `+${momentum?.types[ptype]?.yoy_pct ?? 0}%`, sub: momentum?.name, z: momentum?.id },
            { lab: "Best entry price", val: `₹${inr(cheapest?.types[ptype]?.rate ?? 0)}`, sub: `${cheapest?.name} · per sq ft`, z: cheapest?.id },
          ].map((c, i) => (
            <motion.button key={c.lab} className="card spot stat-card" style={{ textAlign: "left", cursor: c.z ? "pointer" : "default" }} onClick={() => c.z && setSel(c.z)}
              initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 + i * 0.08 }} whileHover={{ y: -3 }}>
              <span className="lab">{c.lab}</span>
              <span className="val"><DigitRoll text={c.val} /></span>
              <span className="dim">{c.sub}</span>
            </motion.button>
          ))}
          <div className="card spot" style={{ gridColumn: "1 / -1" }}>
            <h3>What moves Nashik next</h3>
            <p className="mute" style={{ fontSize: 14, margin: 0 }}>The ring road (₹3,954 cr sanctioned), Simhastha Kumbh 2027 and Samruddhi-linked logistics are built into the forecast. The ghost towers above show how far each zone is expected to rise; the range widens the further out you go.</p>
            <div className="dim" style={{ marginTop: 10 }}>At the city average, 1,000 sq ft ({PTYPE_LABEL[ptype].toLowerCase()}) costs about {fmtINR(avg * 1000)} today.</div>
          </div>
        </div>
      </div>
      <p className="dim" style={{ marginTop: 16 }}>Terrain from real elevation data (AWS Terrain Tiles, SRTM); roads, rivers, reservoirs and land use from OpenStreetMap (© OpenStreetMap contributors). Distances beyond about 9 km from the centre are compressed so the whole valley fits in one view. Buildings, fields and trees are generated from mapped land use, not individual surveyed structures. Rates are the model's constant-quality index for a typical property; seed data is synthetic until real IGR/MIDC records are loaded.</p>
    </div>
  );
}
