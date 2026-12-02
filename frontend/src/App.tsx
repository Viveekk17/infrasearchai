import { AnimatePresence, motion, MotionConfig } from "framer-motion";
import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Status, Zone } from "./api";
import { api } from "./api";
import type { Lang } from "./i18n";
import { LangCtx, useT } from "./i18n";
import type { Theme } from "./theme";
import { readTheme, ThemeCtx, useTheme } from "./theme";
import type { Cmd } from "./components/fx";
import { BootIntro, CommandPalette, useSpotlight } from "./components/fx";
import { reducedMotion } from "./components/hooks";
import { Icon } from "./components/Viz";
import Compare from "./pages/Compare";
import Explore from "./pages/Explore";
import Lab from "./pages/Lab";
import Pulse from "./pages/Pulse";
import Settings from "./pages/Settings";
import Valuate from "./pages/Valuate";

const PAGES = [
  { id: "pulse", label: "Pulse of Nashik", short: "Atlas", icon: "pulse" },
  { id: "valuate", label: "Valuate", short: "Valuate", icon: "valuate" },
  { id: "explore", label: "Explore zones", short: "Zones", icon: "explore" },
  { id: "compare", label: "Compare", short: "Compare", icon: "compare" },
  { id: "lab", label: "Model lab", short: "Lab", icon: "lab" },
  { id: "settings", label: "Settings", short: "Settings", icon: "settings" },
];

const fromHash = () => {
  const h = window.location.hash.replace("#", "");
  return PAGES.some((p) => p.id === h) ? h : "pulse";
};

function Logo({ size = 40 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <defs><linearGradient id="lg" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stopColor="#3b1a4f" /><stop offset="1" stopColor="#1a0b24" /></linearGradient></defs>
      <rect width="32" height="32" rx="10" fill="url(#lg)" stroke="rgba(255,255,255,.12)" />
      <path d="M8 22l6-3v-8l-6 3z" fill="#d96a0c" /><path d="M14 19l6 3V14l-6-3z" fill="#ff9a2e" />
      <path d="M20 22l4-2v-5l-4 2z" fill="#3fd0d4" /><path d="M3 26c6-3 10 1 26-3" stroke="#3fd0d4" strokeWidth="1.6" fill="none" />
    </svg>
  );
}

function Shell() {
  const t = useT();
  const { lang, setLang } = useContext(LangCtx);
  const { theme, setTheme } = useTheme();
  const [page, setPage] = useState(fromHash);
  const [zoneArg, setZoneArg] = useState<string | undefined>();
  const [zones, setZones] = useState<Zone[] | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [rows, setRows] = useState(10220);
  const [err, setErr] = useState<string | null>(null);
  const [cmdk, setCmdk] = useState(false);
  const [boot, setBoot] = useState(() => {
    try { return !sessionStorage.getItem("nv-boot") && !reducedMotion(); } catch { return false; }
  });
  useSpotlight();

  useEffect(() => {
    api.zones().then((r) => setZones(r.zones)).catch(() => setErr("Cannot reach the NashikVal backend. Start it with ./start.sh"));
    api.status().then(setStatus).catch(() => {});
    api.models().then((m) => setRows(m.rows)).catch(() => {});
    const onHash = () => setPage(fromHash());
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setCmdk((o) => !o); } };
    window.addEventListener("hashchange", onHash);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("hashchange", onHash); window.removeEventListener("keydown", onKey); };
  }, []);

  const endBoot = useCallback(() => { setBoot(false); try { sessionStorage.setItem("nv-boot", "1"); } catch { /* ignore */ } }, []);
  const go = useCallback((p: string, z?: string) => {
    setZoneArg(z);
    if (window.location.hash !== `#${p}`) window.location.hash = p;
    setPage(p);
    window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
  }, []);

  const commands = useMemo<Cmd[]>(() => [
    ...PAGES.map((p) => ({ id: `p-${p.id}`, label: p.label, group: "Go to", icon: p.icon, run: () => go(p.id) })),
    ...(zones ?? []).map((z) => ({ id: `e-${z.id}`, label: `Explore ${z.name}`, group: "Zone", icon: "zone", keywords: z.name_mr, run: () => go("explore", z.id) })),
    ...(zones ?? []).map((z) => ({ id: `v-${z.id}`, label: `Value a property in ${z.name}`, group: "Valuate", icon: "valuate", keywords: z.name_mr, run: () => go("valuate", z.id) })),
    { id: "lang", label: lang === "en" ? "Switch to मराठी" : "Switch to English", group: "Language", icon: "spark", keywords: "marathi language", run: () => setLang(lang === "en" ? "mr" : "en") },
    { id: "theme", label: theme === "light" ? "Switch to dark theme" : "Switch to light theme", group: "Appearance", icon: theme === "light" ? "moon" : "sun", keywords: "theme dark light mode", run: () => setTheme(theme === "light" ? "dark" : "light") },
    { id: "key", label: "Add or change API key", group: "Settings", icon: "key", keywords: "gemini google ai key", run: () => go("settings") },
  ], [zones, go, lang, setLang, theme, setTheme]);

  const modeChip = (
    <button className={`chip ${status?.mode === "ai" ? "ai" : "local"}`} onClick={() => go("settings")} title="AI engine settings">
      <span className="dot" />{status?.mode === "ai" ? t("Gemini AI") : t("Local engine")}
    </button>
  );

  return (
    <>
      <div className="aurora" aria-hidden="true"><i className="a1" /><i className="a2" /><i className="a3" /></div>
      <div className="grain" aria-hidden="true" />
      <AnimatePresence>{boot && <BootIntro key="boot" onDone={endBoot} rows={rows} />}</AnimatePresence>
      <div className="shell">
        <nav className="dock" aria-label="Main">
          <button className="dock-logo" onClick={() => go("pulse")} style={{ border: 0, background: "none", cursor: "pointer" }} aria-label="Home"><Logo /></button>
          {PAGES.map((p) => (
            <button key={p.id} className={`dock-btn ${page === p.id ? "on" : ""}`} onClick={() => go(p.id)} aria-current={page === p.id ? "page" : undefined} aria-label={t(p.label)}>
              {page === p.id && <motion.span layoutId="dockpill" className="pill" transition={{ type: "spring", stiffness: 480, damping: 36 }} />}
              <Icon name={p.icon} size={22} />
              <span className="tip">{t(p.label)}</span>
            </button>
          ))}
          <div className="dock-foot">
            <button className="dock-btn" onClick={() => setLang(lang === "en" ? "mr" : "en")} aria-label="Switch language">
              <span style={{ font: lang === "en" ? "700 15px var(--mr)" : "700 13px var(--text)" }}>{lang === "en" ? "अ" : "En"}</span>
              <span className="tip">{lang === "en" ? "मराठी" : "English"}</span>
            </button>
          </div>
        </nav>

        <main className="main">
          <div className="topbar">
            <div className="brandline">NashikVal AI <small>नाशिक मालमत्ता बुद्धिमत्ता</small></div>
            <div className="top-actions">
              <button className="search-pill" onClick={() => setCmdk(true)} aria-label="Search (Ctrl K)">
                <Icon name="search" size={17} /><span className="label">Search zones, pages…</span><span className="kbd">⌘K</span>
              </button>
              <motion.button className="chip" onClick={() => setTheme(theme === "light" ? "dark" : "light")} aria-label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
                title={theme === "light" ? "Dark theme" : "Light theme"} whileTap={{ scale: 0.9 }} style={{ width: 40, padding: 0, justifyContent: "center" }}>
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span key={theme} initial={{ rotate: -90, opacity: 0, scale: 0.6 }} animate={{ rotate: 0, opacity: 1, scale: 1 }} exit={{ rotate: 90, opacity: 0, scale: 0.6 }} transition={{ duration: 0.25 }} style={{ display: "grid" }}>
                    <Icon name={theme === "light" ? "moon" : "sun"} size={18} />
                  </motion.span>
                </AnimatePresence>
              </motion.button>
              {modeChip}
            </div>
          </div>
          {err && <div className="err" style={{ marginBottom: 16 }}>{err}</div>}
          {!zones && !err && <div className="loading"><div className="atlas-loading" style={{ position: "static" }}><div className="ring" /></div></div>}
          {zones && (
            <AnimatePresence mode="wait">
              <motion.div key={page} initial={{ opacity: 0, y: 14, filter: "blur(8px)" }} animate={{ opacity: 1, y: 0, filter: "blur(0px)", transitionEnd: { filter: "none" } }}
                exit={{ opacity: 0, y: -10, filter: "blur(6px)" }} transition={{ duration: 0.35, ease: [0.2, 0.8, 0.2, 1] }}>
                {page === "pulse" && <Pulse zones={zones} go={go} />}
                {page === "valuate" && <Valuate zones={zones} status={status} initialZone={zoneArg} />}
                {page === "explore" && <Explore zones={zones} initialZone={zoneArg} go={go} />}
                {page === "compare" && <Compare zones={zones} />}
                {page === "lab" && <Lab />}
                {page === "settings" && <Settings status={status} onChange={setStatus} />}
              </motion.div>
            </AnimatePresence>
          )}
        </main>

        <nav className="mobile-dock" aria-label="Main">
          {PAGES.map((p) => (
            <button key={p.id} className={page === p.id ? "on" : ""} onClick={() => go(p.id)}>
              {page === p.id && <motion.span layoutId="mobpill" className="pill" transition={{ type: "spring", stiffness: 480, damping: 36 }} />}
              <Icon name={p.icon} size={21} />{p.short}
            </button>
          ))}
        </nav>
      </div>
      <CommandPalette open={cmdk} onClose={() => setCmdk(false)} commands={commands} />
    </>
  );
}

export default function App() {
  const [lang, setLang] = useState<Lang>(() => { try { return (localStorage.getItem("nv-lang") as Lang) || "en"; } catch { return "en"; } });
  const [theme, setTheme] = useState<Theme>(readTheme);
  useEffect(() => { try { localStorage.setItem("nv-lang", lang); } catch { /* ignore */ } }, [lang]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "light" ? "#f6f2fa" : "#07050b");
    try { localStorage.setItem("nv-theme", theme); } catch { /* ignore */ }
  }, [theme]);
  return (
    <LangCtx.Provider value={{ lang, setLang }}>
      <ThemeCtx.Provider value={{ theme, setTheme }}>
        <MotionConfig reducedMotion="user">
          <Shell />
        </MotionConfig>
      </ThemeCtx.Provider>
    </LangCtx.Provider>
  );
}
