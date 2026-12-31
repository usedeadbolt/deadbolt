// One animation loop for the whole page. Each frame Lenis moves the (smoothed) scroll first, then every
// scroll-driven piece draws from that same position, so pinned sections glide exactly with the page instead of
// lagging a frame or reading the raw wheel position.
import type Lenis from "lenis";

type Draw = (time: number) => void;

const draws = new Set<Draw>();
let lenis: Lenis | null = null;
let running = false;

function loop(time: number) {
  lenis?.raf(time);
  draws.forEach((d) => d(time));
  requestAnimationFrame(loop);
}

export function setLenis(l: Lenis | null) {
  lenis = l;
  start();
}

export function onFrame(d: Draw) {
  draws.add(d);
  start();
  return () => {
    draws.delete(d);
  };
}

function start() {
  if (running || typeof window === "undefined") return;
  running = true;
  requestAnimationFrame(loop);
}

// onFrame, but only while `el` is on or near the screen (within `margin` of it). Off-screen pieces then cost nothing:
// no layout reads, no style writes, so the ones on screen aren't forced to re-layout the page for them every frame.
export function onFrameNear(el: Element, d: Draw, margin = "50% 0px") {
  let off: (() => void) | null = null;
  const io = new IntersectionObserver(
    ([e]) => {
      if (e.isIntersecting && !off) off = onFrame(d);
      else if (!e.isIntersecting && off) {
        off();
        off = null;
      }
    },
    { rootMargin: margin },
  );
  io.observe(el);
  return () => {
    io.disconnect();
    off?.();
  };
}

// how far through a pinned section we are (0 at its top, 1 when its end reaches the bottom of the screen)
export function pinProgress(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  const travel = el.offsetHeight - innerHeight;
  return { r, p: travel > 0 ? Math.min(1, Math.max(0, -r.top / travel)) : 0, visible: r.bottom > 0 && r.top < innerHeight };
}

export const lenisInstance = () => lenis;
