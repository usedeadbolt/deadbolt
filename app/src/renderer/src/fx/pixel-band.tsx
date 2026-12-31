"use client";

import { useEffect, useRef } from "react";

// The pixel band: a 9px grid of square cells (drawn 8px, so a 1px seam
// shows) coloured by craft's slow cloud field (base), kept to blobs (region), banded into colours by value, with a
// faint shimmer. Away from its solid edge the field breaks off on a ragged line: smooth column waves plus blocky
// random patches. When it first comes into view the cells pop in at random over 1.6 s. Craft's navy/blue/yellow/red
// bands and neon are swapped for Deadbolt's Material blue tones (night, 40, 50, 60) and a pale blue (90) highlight.

// craft BANDS: [threshold, colour], plus its neon highlight for values 0.86..1.02
const BANDS: [number, string][] = [
  [0.3, "#0c1530"],
  [0.46, "#0051e0"],
  [0.62, "#306bff"],
  [0.78, "#648aff"],
];
const NEON = "#dbe1ff";
const CELL = 9;

export function PixelBand({ height = 220, edge = "bottom", className = "" }: { height?: number; edge?: "top" | "bottom"; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = ref.current!, ctx = cv.getContext("2d")!;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const SEED = Math.random() * 1000;
    const hsh = (c: number, r: number) => { const n = Math.sin(c * 127.1 + r * 311.7 + SEED * 0.13) * 43758.5453; return n - Math.floor(n); };
    const base = (nx: number, ny: number, tt: number) => {
      const s = SEED;
      nx += Math.sin(ny * 5 + tt * 0.5 + s) * 0.05;
      ny += Math.cos(nx * 5 - tt * 0.4) * 0.05;
      const v = Math.sin(nx * 5.6 + s * 1.3 + tt * 0.3) * Math.cos(ny * 4.7 - s * 0.7 + tt * 0.22) + Math.sin((nx * 1.4 + ny * 1.7) * 4.1 - s + tt * 0.16) + Math.sin(ny * 9 + s * 2.1 + nx * 3) * 0.5 + Math.sin(nx * 13 - s * 1.7) * 0.28;
      return 0.5 + 0.5 * (v / 2.55);
    };
    const region = (nx: number, ny: number, tt: number) => 0.5 + 0.5 * Math.sin(nx * 2.1 + tt * 0.12 + SEED * 0.7) * Math.cos(ny * 1.8 - tt * 0.09 + SEED * 0.3);

    let W = 0, H = 0, cols = 0, rows = 0, raf = 0, on = false, t = 0, introT = still ? 9 : 0, last = performance.now();
    const size = () => {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      W = cv.clientWidth; H = cv.clientHeight;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cols = Math.ceil(W / CELL) + 1; rows = Math.ceil(H / CELL) + 1;
    };
    size();
    const draw = (now: number) => {
      if (!on) return;
      raf = requestAnimationFrame(draw);
      const d = Math.min(100, now - last); last = now;
      if (!still) t += d;
      introT += d / 1000;
      const tt = t * 0.001, intro = introT / 1.6, s = CELL - 1;
      // the ragged break-off: full for the first 35% from the solid edge, gone by the far edge
      const hAmp = H * 0.5, end = H * 0.45, fadeSpan = Math.max(1, H * 0.45);
      ctx.clearRect(0, 0, W, H);
      for (let r = 0; r < rows; r++) {
        const y = r * CELL, dd = edge === "bottom" ? y : H - y - CELL, ny = y / innerHeight;
        for (let c = 0; c < cols; c++) {
          const nx = (c * CELL) / innerWidth;
          const co = Math.max(0, (Math.sin(c * 0.5 + SEED) + Math.sin(c * 0.21 - SEED * 1.3)) * 0.16 + hsh(Math.floor(c / 2) + 3.3, Math.floor(r / 4)) * 0.6 + 0.15);
          const depthN = dd + co * hAmp;
          const regThr = depthN <= end ? 0 : Math.min(1, (depthN - end) / fadeSpan);
          if (!(region(nx, ny, tt) > regThr && hsh(c * 1.7 + 11.3, r * 1.3 + 5.1) < intro)) continue;
          const v = base(nx, ny, tt) + (hsh(c, r) - 0.5) * 0.12 + Math.sin(c * 0.6 + r * 0.8 + tt * 1.7) * 0.045;
          const neon = v >= 0.86 && v < 1.02;
          if (v < 0.3 && !neon) continue;
          let col = BANDS[0][1];
          for (const [k, cc] of BANDS) if (v >= k) col = cc;
          if (neon) col = NEON;
          ctx.fillStyle = col;
          ctx.fillRect(c * CELL, y, s, s);
        }
      }
    };
    const io = new IntersectionObserver(([e]) => {
      on = e.isIntersecting;
      if (on) { cancelAnimationFrame(raf); last = performance.now(); raf = requestAnimationFrame(draw); }
    });
    io.observe(cv);
    addEventListener("resize", size);
    return () => { io.disconnect(); cancelAnimationFrame(raf); removeEventListener("resize", size); };
  }, [edge]);

  return <canvas ref={ref} aria-hidden className={`block w-full ${className}`} style={{ height }} />;
}
