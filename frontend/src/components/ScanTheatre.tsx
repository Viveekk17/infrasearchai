import { AnimatePresence, motion } from "framer-motion";
import type { Detection } from "../api";

/** The AI looking at a photo: sweep + grid while scanning, then brackets lock on and detections pop. */
export default function ScanTheatre({ src, scanning, detections, measurements }:
  { src: string; scanning: boolean; detections: Detection[]; measurements?: Record<string, number> }) {
  const lock = detections[0]?.box;
  const target = !scanning && lock
    ? { left: `${lock[0]}%`, top: `${lock[1]}%`, width: `${lock[2]}%`, height: `${lock[3]}%` }
    : { left: "4%", top: "4%", width: "92%", height: "92%" };
  const read = measurements ? [
    ["EDGE", measurements.edge_density], ["SHARP", measurements.sharpness], ["SKY", measurements.sky],
    ["METAL", measurements.grey_metal], ["RUST", measurements.rust], ["DAMP", measurements.damp_stain],
  ].filter(([, v]) => v != null) as [string, number][] : [];
  return (
    <div className="theatre">
      <motion.img key={src} src={src} alt="Property photo under analysis" initial={{ opacity: 0, scale: 1.04 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.5 }} />
      <div className="frame">
        <AnimatePresence>
          {scanning && (
            <motion.div key="fx" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.3 }}>
              <div className="grid-fx" />
              <motion.div className="sweep" initial={{ top: "-30%" }} animate={{ top: ["-30%", "100%"] }}
                transition={{ duration: 1.7, ease: [0.6, 0, 0.3, 1], repeat: Infinity, repeatDelay: 0.1 }} />
            </motion.div>
          )}
        </AnimatePresence>
        <motion.div className="bracket" initial={false} animate={{ ...target, opacity: scanning ? [0.5, 1, 0.5] : 1 }}
          transition={{ type: "spring", stiffness: 140, damping: 18, opacity: { duration: 1.2, repeat: scanning ? Infinity : 0 } }}>
          <i /><i /><i /><i />
        </motion.div>
        {!scanning && detections.map((d, i) => (
          <motion.div key={`${d.label}-${i}`} className="det"
            style={{ left: `${d.box[0]}%`, top: `${d.box[1]}%`, width: `${d.box[2]}%`, height: `${d.box[3]}%` }}
            initial={{ opacity: 0, scale: 0.85 }} animate={{ opacity: 1, scale: 1 }}
            transition={{ delay: 0.45 + i * 0.3, type: "spring", stiffness: 380, damping: 20 }}>
            <em>{d.label} · {Math.round(d.conf * 100)}%</em>
          </motion.div>
        ))}
        {!scanning && read.length > 0 && (
          <motion.div className="readout" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }}>
            {read.map(([k, v], i) => (
              <motion.div key={k} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.4 + i * 0.08 }}>
                {k.padEnd(6, " ")} {v.toFixed(3)}
              </motion.div>
            ))}
          </motion.div>
        )}
      </div>
    </div>
  );
}
