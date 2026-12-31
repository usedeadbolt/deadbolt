import { useEffect, useRef, useState } from "react";
import { Mark } from "../ui/Brand";

// The loading screen: covers the window while the fonts load, the mark draws in and the bar fills.
// Never traps the window: it leaves after at most a few seconds, and a CSS fallback hides it even without JS.
const MIN_MS = 650;
const MAX_MS = 3500;

export function Loader({ ready = true }: { ready?: boolean }) {
  const [state, setState] = useState<"on" | "leaving" | "gone">("on");
  const bar = useRef<HTMLSpanElement>(null);
  const t0 = useRef(performance.now());

  useEffect(() => {
    let done = false;
    let fonts = false;
    const finish = () => {
      if (done) return;
      done = true;
      setState("leaving");
      setTimeout(() => setState("gone"), 500);
    };
    const check = () => {
      const have = (fonts ? 1 : 0) + (ready ? 1 : 0);
      if (bar.current) bar.current.style.transform = `scaleX(${Math.max(0.08, have / 2)})`;
      if (have === 2) setTimeout(finish, Math.max(0, MIN_MS - (performance.now() - t0.current)));
    };
    document.fonts.ready.then(() => {
      fonts = true;
      check();
    });
    check();
    const cap = setTimeout(finish, MAX_MS);
    return () => clearTimeout(cap);
  }, [ready]);

  if (state === "gone") return null;
  return (
    <div aria-hidden className={`loader ${state === "leaving" ? "loader-leaving" : ""}`}>
      <div className="flex flex-col items-center gap-14">
        <Mark size={56} draw />
        <span className="block h-[2px] w-[160px] overflow-hidden bg-line">
          <span ref={bar} className="loader-bar block h-full w-full origin-left bg-blue" />
        </span>
      </div>
    </div>
  );
}
