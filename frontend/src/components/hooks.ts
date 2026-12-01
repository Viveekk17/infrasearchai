import { useEffect, useRef, useState } from "react";

export const reducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Element size via ResizeObserver. */
export function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

/** Tween an array of numbers toward targets (spring-ish ease), used for terrain columns. */
export function useTweenArray(target: number[], speed = 0.14) {
  const [cur, setCur] = useState<number[]>(() => target.map(() => 0));
  const curRef = useRef(cur);
  const key = target.join(",");
  useEffect(() => {
    if (reducedMotion()) { curRef.current = target; setCur(target); return; }
    let raf = 0;
    const step = () => {
      let moving = false;
      const next = target.map((t, i) => {
        const c = curRef.current[i] ?? 0;
        const n = c + (t - c) * speed;
        if (Math.abs(t - n) > Math.max(0.5, Math.abs(t) * 0.001)) { moving = true; return n; }
        return t;
      });
      curRef.current = next;
      setCur(next);
      if (moving) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return cur;
}

/** Count a single number from its previous value to `to` with ease-out cubic. */
export function useCountUp(to: number, ms = 900) {
  const [v, setV] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    if (reducedMotion()) { setV(to); from.current = to; return; }
    const start = performance.now(), f0 = from.current;
    let raf = 0;
    const tick = (now: number) => {
      const k = Math.min(1, (now - start) / ms), e = 1 - Math.pow(1 - k, 3);
      const x = f0 + (to - f0) * e;
      setV(x);
      from.current = x;
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, ms]);
  return v;
}
