"use client";

import { useEffect, useRef } from "react";

// The page-wide dot field that reacts to the cursor,
// ported as is: a dot every 28 px on a fixed canvas behind everything, scrolling with the page. Near the cursor
// (170 px) the dots are pushed away (up to 10 px), grow and turn blue (Deadbolt: blue), easing in and out.
// Light sections and cards have their own backgrounds, so the dots show on the dark page only.
export function DotField() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cvs = ref.current!;
    const ctx = cvs.getContext("2d")!;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const GAP = 28, RADIUS = 170, PUSH = 10;
    let w = 0, h = 0, dpr = 1;
    let mx = -9999, my = -9999; // where the cursor is
    let ex = -9999, ey = -9999; // eased position, so the effect trails smoothly
    let strength = 0, target = 0, running = false, raf = 0;

    // The canvas is one row taller than the screen and slides up by the scroll's remainder (a cheap transform), so
    // scrolling never redraws the dots; only the cursor effect does.
    let shift = 0;
    const place = () => {
      const s = scrollY % GAP;
      if (s === shift) return;
      shift = s;
      cvs.style.transform = `translate3d(0,${-s}px,0)`;
    };

    function draw() {
      ctx.clearRect(0, 0, w, h + GAP);
      // the cursor in canvas coordinates (the canvas sits `shift` px above the screen)
      const cy = ey + shift;
      for (let y = 0; y < h + GAP; y += GAP) {
        for (let x = GAP / 2; x < w; x += GAP) {
          let px = x, py = y, k = 0;
          if (strength > 0.01) {
            const dx = x - ex, dy = y - cy, d = Math.hypot(dx, dy);
            if (d < RADIUS) {
              k = (1 - d / RADIUS) ** 2 * strength;
              px += (dx / (d || 1)) * PUSH * k;
              py += (dy / (d || 1)) * PUSH * k;
            }
          }
          // base dots are faint white; near the cursor they grow and shift toward Deadbolt blue (#648aff, tone 60)
          const r = 0.9 + 1.5 * k;
          const a = 0.08 + 0.55 * k;
          ctx.fillStyle = k > 0 ? `rgba(${Math.round(255 - 155 * k)},${Math.round(255 - 117 * k)},255,${a})` : "rgba(255,255,255,.08)";
          ctx.beginPath();
          ctx.arc(px, py, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    function resize() {
      dpr = Math.min(devicePixelRatio || 1, 2);
      w = innerWidth;
      h = innerHeight;
      cvs.width = w * dpr;
      cvs.height = (h + GAP) * dpr;
      cvs.style.height = `${h + GAP}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      shift = -1;
      place();
      draw();
    }

    function tick() {
      ex += (mx - ex) * 0.18;
      ey += (my - ey) * 0.18;
      strength += (target - strength) * 0.12;
      draw();
      const settled = Math.abs(mx - ex) < 0.5 && Math.abs(my - ey) < 0.5 && Math.abs(target - strength) < 0.01;
      if (settled) running = false;
      else raf = requestAnimationFrame(tick);
    }
    const kick = () => {
      if (!running) {
        running = true;
        raf = requestAnimationFrame(tick);
      }
    };

    const onMove = (e: PointerEvent) => {
      if (ex < -999) {
        ex = e.clientX;
        ey = e.clientY;
      }
      mx = e.clientX;
      my = e.clientY;
      target = 1;
      kick();
    };
    const onLeave = () => {
      target = 0;
      kick();
    };
    const onScroll = () => {
      place();
      // only the cursor's glow moves with the page; plain dots just slide
      if (strength > 0.01 && !running) draw();
    };
    const fine = !reduce && matchMedia("(pointer: fine)").matches;
    if (fine) {
      addEventListener("pointermove", onMove, { passive: true });
      document.addEventListener("pointerleave", onLeave);
    }
    addEventListener("scroll", onScroll, { passive: true });
    addEventListener("resize", resize);
    resize();
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerleave", onLeave);
      removeEventListener("scroll", onScroll);
      removeEventListener("resize", resize);
    };
  }, []);

  return <canvas ref={ref} aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-0 w-full will-change-transform" />;
}
