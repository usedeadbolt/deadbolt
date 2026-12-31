import Lenis from "lenis";
import { useEffect, useRef, type ReactNode } from "react";
import { setLenis } from "./frame";

// Lenis smooth-scroll settings, run inside one scrolling panel instead of the
// page: the app window never scrolls, its main panel does. Driven by the shared frame loop (frame.ts). Off with
// "reduce motion".
export function SmoothPanel({ children, className = "", resetKey }: { children: ReactNode; className?: string; resetKey?: string }) {
  const wrap = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const lenis = useRef<Lenis | null>(null);

  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const l = new Lenis({
      wrapper: wrap.current!,
      content: inner.current!,
      duration: 1.35,
      lerp: 0.065,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true,
      wheelMultiplier: 0.85,
      allowNestedScroll: true,
    });
    lenis.current = l;
    setLenis(l);
    return () => {
      setLenis(null);
      l.destroy();
    };
  }, []);

  // a new screen starts at the top
  useEffect(() => {
    lenis.current?.scrollTo(0, { immediate: true });
    if (!lenis.current && wrap.current) wrap.current.scrollTop = 0;
  }, [resetKey]);

  return (
    <div ref={wrap} className={`scroll ${className}`}>
      <div ref={inner}>{children}</div>
    </div>
  );
}
