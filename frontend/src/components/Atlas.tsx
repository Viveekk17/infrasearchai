import { Component, lazy, Suspense, useState, type ReactNode } from "react";
import type { AtlasProps } from "./city/CityScene";
import TerrainMap from "./TerrainMap";
import { useTheme } from "../theme";

const CityScene = lazy(() => import("./city/CityScene"));

function webglOK() {
  try {
    const c = document.createElement("canvas");
    return !!c.getContext("webgl2");
  } catch {
    return false;
  }
}

class Boundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

/** Real-terrain drone scene when WebGL2 is available; the 2D schematic otherwise or on any GPU error. */
export default function Atlas(props: AtlasProps) {
  const [ok] = useState(webglOK);
  const { theme } = useTheme();
  const nearest = (lat: number, lon: number) =>
    props.zones.reduce((b, z) => (Math.hypot(z.lat - lat, z.lon - lon) < Math.hypot(b.lat - lat, b.lon - lon) ? z : b));
  const pinZone = props.pin ? nearest(props.pin.lat, props.pin.lon) : null;
  const flat = (
    <div className="atlas-fallback">
      <TerrainMap zones={props.zones} rates={props.rates} selected={props.selected} onSelect={props.onSelect}
        future={props.future} pin={pinZone ? { x: pinZone.map[0], y: pinZone.map[1] } : null}
        onPick={props.onPick ? (x, y) => {
          const z = props.zones.reduce((b, q) => (Math.hypot(q.map[0] - x, q.map[1] - y) < Math.hypot(b.map[0] - x, b.map[1] - y) ? q : b));
          props.onPick!(z.lat, z.lon);
        } : undefined} />
    </div>
  );
  if (!ok) return flat;
  return (
    <Boundary fallback={flat}>
      <Suspense fallback={<div className="atlas-loading"><div className="ring" /></div>}>
        <CityScene {...props} theme={theme} />
      </Suspense>
    </Boundary>
  );
}
