import type { Zone } from "../api";
import { inr } from "../api";
import { useSize, useTweenArray } from "./hooks";

interface Props {
  zones: Zone[];
  rates: Record<string, number | null>;
  selected?: string | null;
  onSelect?: (id: string) => void;
  future?: boolean;
  momentum?: number; // city-wide growth %, drives river flow speed
  pin?: { x: number; y: number } | null;
  onPick?: (x: number, y: number) => void;
  compact?: boolean;
}

// River and landmarks in the same 0..1 schematic space as zone.map
const RIVER: [number, number][] = [[-0.05, 0.27], [0.12, 0.26], [0.26, 0.33], [0.42, 0.3], [0.55, 0.27], [0.64, 0.36], [0.78, 0.3], [0.92, 0.24], [1.05, 0.26]];
const LANDMARKS = [
  { t: "Panchavati · Ramkund", x: 0.53, y: 0.21 },
  { t: "CBS", x: 0.5, y: 0.38 },
  { t: "← Trimbakeshwar", x: 0.04, y: 0.13 },
  { t: "Ozar airport ↗", x: 0.83, y: 0.07 },
  { t: "← Igatpuri · Samruddhi", x: 0.05, y: 0.95 },
  { t: "Pune highway →", x: 0.97, y: 0.6 },
];

export default function TerrainMap({ zones, rates, selected, onSelect, future, momentum = 6, pin, onPick, compact }: Props) {
  const [ref, { w: W, h: H }] = useSize<HTMLDivElement>();
  const target = zones.map((z) => rates[z.id] ?? 0);
  const cur = useTweenArray(target);
  const max = Math.max(1, ...target) * 1.08;
  // zones live in the lower band; the sky above is headroom for the columns
  const pad = { l: 34, r: 34, t: H * (compact ? 0.36 : 0.4), b: 44 };
  const P = (x: number, y: number): [number, number] => [pad.l + x * (W - pad.l - pad.r), pad.t + y * (H - pad.t - pad.b)];
  const cw = Math.max(14, Math.min(30, W / 28));
  const hmax = pad.t + (H - pad.t - pad.b) * 0.05 - 34;

  let river = "";
  if (W) {
    const pts = RIVER.map(([x, y]) => P(x, y));
    river = `M${pts[0][0]} ${pts[0][1]}`;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], mx = (a[0] + b[0]) / 2;
      river += ` C${mx} ${a[1]},${mx} ${b[1]},${b[0]} ${b[1]}`;
    }
  }
  const [cx, cy] = W ? P(0.45, 0.47) : [0, 0];
  const order = zones.map((_, i) => i).sort((a, b) => zones[a].map[1] - zones[b].map[1]);
  const flow = `${Math.max(0.8, 4.2 - momentum * 0.35).toFixed(2)}s`;

  const handleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!onPick || !W) return;
    const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
    const x = (e.clientX - r.left - pad.l) / (W - pad.l - pad.r);
    const y = (e.clientY - r.top - pad.t) / (H - pad.t - pad.b);
    onPick(Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y)));
  };

  return (
    <div className="terrain" ref={ref} style={compact ? { aspectRatio: "16 / 9", minHeight: 280 } : undefined}>
      {W > 0 && (
        <svg role="img" aria-label="Schematic price terrain of Nashik zones" onClick={handleClick} style={{ cursor: onPick ? "crosshair" : "default" }}>
          <defs>
            <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" fill="#ff8f1f" /><rect width="3" height="6" fill="#c8640a" />
            </pattern>
            <pattern id="hatchT" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" fill="#8fd7db" /><rect width="3" height="6" fill="#4fb8be" />
            </pattern>
            <radialGradient id="glow"><stop offset="0" stopColor="#ff8f1f" stopOpacity=".45" /><stop offset="1" stopColor="#ff8f1f" stopOpacity="0" /></radialGradient>
            <pattern id="dots" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="rgba(255,255,255,.07)" /></pattern>
          </defs>
          <rect width={W} height={H} fill="url(#dots)" />
          <ellipse cx={cx} cy={cy} rx={W * 0.36} ry={(H - pad.t - pad.b) * 0.56} fill="none" stroke="rgba(255,255,255,.18)" strokeWidth="2" strokeDasharray="3 8" />
          <text x={cx} y={cy + (H - pad.t - pad.b) * 0.56 + 16} fill="#b9a6c3" fontSize="12" textAnchor="middle">Ring road (sanctioned)</text>
          <path d={river} fill="none" stroke="rgba(15,125,132,.45)" strokeWidth="14" strokeLinecap="round" />
          <path d={river} className="river-flow" style={{ ["--flow" as string]: flow }} fill="none" stroke="#38b6bd" strokeWidth="3.5" strokeLinecap="round" />
          <text x={P(0.03, 0.27)[0]} y={P(0.03, 0.27)[1] - 14} fill="#7fd3d8" fontSize="13" fontStyle="italic">Godavari</text>
          {LANDMARKS.map((l) => {
            const [x, y] = P(l.x, l.y);
            return <text key={l.t} x={x} y={y} fill="#8d7a97" fontSize="11.5" textAnchor={l.x > 0.7 ? "end" : "start"}>{l.t}</text>;
          })}
          {order.map((i) => {
            const z = zones[i];
            const [x, y] = P(z.map[0], z.map[1]);
            const v = cur[i];
            const h = Math.max(3, (v / max) * hmax);
            const sel = z.id === selected;
            const dx = cw / 2, dy = cw / 4;
            const none = !rates[z.id];
            const top = none ? "#3a2a42" : sel ? (future ? "url(#hatch)" : "#ff8f1f") : future ? "url(#hatchT)" : "#38b6bd";
            const left = none ? "#2a1d31" : sel ? "#c8640a" : "#1f8a91";
            const right = none ? "#33243b" : sel ? "#e07810" : "#2ba3aa";
            return (
              <g key={z.id} style={{ cursor: "pointer" }} onClick={(e) => { e.stopPropagation(); onSelect?.(z.id); }}>
                {sel && <ellipse cx={x} cy={y + dy} rx={cw * 1.8} ry={cw * 0.7} fill="url(#glow)" />}
                <ellipse cx={x} cy={y + dy} rx={cw * 0.95} ry={cw / 3.2} fill="rgba(0,0,0,.35)" />
                <polygon points={`${x - dx},${y} ${x},${y + dy} ${x},${y + dy - h} ${x - dx},${y - h}`} fill={left} />
                <polygon points={`${x},${y + dy} ${x + dx},${y} ${x + dx},${y - h} ${x},${y + dy - h}`} fill={right} />
                <polygon points={`${x - dx},${y - h} ${x},${y - dy - h} ${x + dx},${y - h} ${x},${y + dy - h}`} fill={top} />
              </g>
            );
          })}
          {order.map((i) => {
            const z = zones[i];
            const [x, y] = P(z.map[0], z.map[1]);
            const h = Math.max(3, (cur[i] / max) * hmax);
            const sel = z.id === selected, dy = cw / 4;
            const none = !rates[z.id];
            return (
              <g key={z.id + "-lab"} style={{ pointerEvents: "none" }}>
                <text x={x} y={y - h - dy - 8} textAnchor="middle" fill={sel ? "#ffd19a" : "#fff"} fontSize={sel ? 14 : 12.5} fontWeight="700"
                  style={{ paintOrder: "stroke", stroke: "#150919", strokeWidth: 4 }}>{none ? "n/a" : `₹${inr(cur[i])}`}</text>
                <text x={x} y={y + dy + 18} textAnchor="middle" fill={sel ? "#ffb866" : "#d9c8e0"} fontSize="12.5" fontWeight={sel ? 700 : 500}
                  style={{ paintOrder: "stroke", stroke: "#150919", strokeWidth: 4 }}>{W < 520 ? z.name.replace(" MIDC", "").replace(" Road", " Rd").replace(" Nagar", " Ngr") : z.name}</text>
              </g>
            );
          })}
          {pin && (() => {
            const [x, y] = P(pin.x, pin.y);
            return (
              <g key={`${pin.x}-${pin.y}`} className="pin">
                <circle cx={x} cy={y} r="6" fill="none" stroke="#ff8f1f" strokeWidth="2">
                  <animate attributeName="r" from="6" to="60" dur="1.4s" repeatCount="2" />
                  <animate attributeName="opacity" from="1" to="0" dur="1.4s" repeatCount="2" />
                </circle>
                <path d={`M${x} ${y} l-9 -16 a10 10 0 1 1 18 0 z`} fill="#ff8f1f" stroke="#2a0d00" strokeWidth="1.5">
                  <animateTransform attributeName="transform" type="translate" values="0 -30;0 0;0 -6;0 0" dur=".6s" />
                </path>
                <circle cx={x} cy={y - 21} r="3.5" fill="#2a0d00" />
              </g>
            );
          })()}
        </svg>
      )}
    </div>
  );
}
