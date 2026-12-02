import { motion } from "framer-motion";
import { useState } from "react";
import { Magnetic } from "../components/fx";
import type { Status } from "../api";
import { api } from "../api";
import { useT } from "../i18n";
import { Icon } from "../components/Viz";

export default function Settings({ status, onChange }: { status: Status | null; onChange: (s: Status) => void }) {
  const t = useT();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try { const s = await api.setKey(key); onChange(s); setKey(""); setMsg({ ok: true, text: s.message ?? "Saved" }); }
    catch (err) { setMsg({ ok: false, text: (err as Error).message }); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true); setMsg(null);
    try { const s = await api.deleteKey(); onChange(s); setMsg({ ok: true, text: s.message ?? "Removed" }); }
    catch (err) { setMsg({ ok: false, text: (err as Error).message }); }
    finally { setBusy(false); }
  };
  const ai = status?.mode === "ai";

  return (
    <div className="grid" style={{ gap: 16, maxWidth: 1080 }}>
      <div className="page-head" style={{ marginBottom: 0 }}><div><h1>Two engines, <span className="grad-text">zero downtime.</span></h1><p>NashikVal runs fully on its built-in engine. Add a Google Gemini API key to upgrade image analysis and advisor notes to Gemini. If Gemini is ever unavailable, the local engine takes over automatically.</p></div></div>
      <div className="grid g2">
        <motion.div className={`card spot ${!ai ? "halo" : ""}`} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
          <span className="chip local"><span className="dot" />{t("Local engine")}{!ai && " · active"}</span>
          <h3 style={{ marginTop: 12 }}>Built-in, always available</h3>
          <ul style={{ margin: 0, paddingLeft: 18 }} className="mute">
            <li>Classical computer vision: type, condition, floors, rust and damp detection, EXIF GPS</li>
            <li>Gradient-boosted quantile models with P10/P50/P90 band</li>
            <li>Comparables, cost and income approaches</li>
            <li>Rule-based advisor note in English and Marathi</li>
            <li>Works offline. No data leaves this machine</li>
          </ul>
        </motion.div>
        <motion.div className={`card spot ${ai ? "halo" : ""}`} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.08 }}>
          <span className="chip ai"><span className="dot" />{t("Gemini AI")}{ai && " · active"}</span>
          <h3 style={{ marginTop: 12 }}>With an API key</h3>
          <ul style={{ margin: 0, paddingLeft: 18 }} className="mute">
            <li>Gemini vision reads photos like a senior valuer: construction, defects, roof, facade, age band</li>
            <li>Detection boxes for defects; stock or edited photo checks</li>
            <li>Plain-language advisor note in English and Marathi</li>
            <li>Same ML valuation underneath; automatic fallback to the local engine on any error</li>
          </ul>
        </motion.div>
      </div>

      <form className="card spot grid" style={{ gap: 12 }} onSubmit={save}>
        <div className="card-head" style={{ marginBottom: 0 }}>
          <h3 style={{ margin: 0, display: "flex", gap: 8, alignItems: "center" }}><Icon name="key" />Google Gemini API key</h3>
          {status?.key_masked && <span className="num mute">Current: {status.key_masked} ({status.key_source})</span>}
        </div>
        <label className="field" htmlFor="apikey">Paste a Gemini key (create one at aistudio.google.com/apikey) to enable Gemini. It is checked, then stored only on this server (backend/data/settings.json).</label>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <input id="apikey" className="input" type="password" autoComplete="off" placeholder="AIza…" value={key} onChange={(e) => setKey(e.target.value)} style={{ flex: "1 1 320px" }} />
          <Magnetic type="submit" disabled={busy || key.trim().length < 10}>{busy ? "Checking…" : "Verify and save"}</Magnetic>
          {status?.key_source === "settings" && <button type="button" className="btn" disabled={busy} onClick={remove}>Remove key</button>}
        </div>
        {msg && <div className={msg.ok ? "ok-msg" : "err"} role="status">{msg.text}</div>}
        <p className="dim" style={{ margin: 0 }}>You can also set GEMINI_API_KEY in backend/.env. Model: {status?.model ?? "gemini-3.8-flash (set NASHIKVAL_GEMINI_MODEL to change)"}. Photos are sent to Google only while a key is active.</p>
      </form>
    </div>
  );
}
