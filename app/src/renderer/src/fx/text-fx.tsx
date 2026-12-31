"use client";

import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { onFrameNear } from "./frame";

// Text effects, rebuilt from drone.riotters.com's shipped code (their Motion components re-written without a library):
// - Scramble: the text settles left to right at 20 chars/s while the rest is its own letters reshuffled (ShuffleHover)
// - ScrambleLabel: a mono label that re-scrambles 400 ms after it comes half into view, every time
// - ColorReveal: an 8-character band sweeps the text from pale to ink, scrubbed by the scroll on desktop
// - TypeText (the hero): typed out letter by letter with a blinking cursor
// - Rise: a line slides up out of a mask (y 110% → 0, 0.7 s)
// The motion is off for people who ask for less, and the scrambles are off on narrow screens, like theirs.

const NARROW = "(max-width: 1023.98px)";
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
export const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

const shuffle = (a: string[]) => {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

export type ScrambleHandle = { play: () => void };

// `passive`: only plays when told (a parent that owns the hover, like a button)
export function Scramble({ text, trigger, className = "", passive = false, ref }: { text: string; trigger?: number; className?: string; passive?: boolean; ref?: Ref<ScrambleHandle> }) {
  const live = useRef<HTMLSpanElement>(null);
  const raf = useRef(0);

  const play = () => {
    if (matchMedia(NARROW).matches || still() || !live.current) return;
    cancelAnimationFrame(raf.current);
    const n = text.length, total = (n / 20) * 1000, t0 = performance.now() + 100;
    let last = -1;
    const tick = (now: number) => {
      const p = Math.min(Math.max(0, now - t0) / total, 1), k = Math.floor(p * n);
      if (k !== last && live.current) {
        last = k;
        live.current.textContent = text.slice(0, k) + shuffle(text.slice(k).split("")).join("");
      }
      if (p < 1) raf.current = requestAnimationFrame(tick);
      else if (live.current) live.current.textContent = text;
    };
    raf.current = requestAnimationFrame(tick);
  };

  useImperativeHandle(ref, () => ({ play }));
  useEffect(() => {
    if (trigger) play();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trigger]);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  return (
    <span className={`relative inline-block whitespace-nowrap ${className}`} onPointerEnter={passive ? undefined : play}>
      <span aria-hidden className="invisible">
        {text}
      </span>
      <span ref={live} className="absolute inset-0">
        {text}
      </span>
    </span>
  );
}

// re-runs every time half of it comes into view
function useEntries(amount = 0.5) {
  const ref = useRef<HTMLSpanElement>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let t = 0;
    const io = new IntersectionObserver(
      ([e]) => {
        clearTimeout(t);
        if (e.isIntersecting) t = window.setTimeout(() => setN((x) => x + 1), 400);
      },
      { threshold: amount },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      clearTimeout(t);
    };
  }, [amount]);
  return [ref, n] as const;
}

export function ScrambleLabel({ text, className = "" }: { text: string; className?: string }) {
  const [ref, n] = useEntries();
  return (
    <span ref={ref} className={className}>
      <Scramble text={text} trigger={n} />
    </span>
  );
}

// a label with the small square in front, the way every section starts
export function Label({ text, className = "" }: { text: string; className?: string }) {
  return (
    <p className={`label flex items-center gap-3 text-muted ${className}`}>
      <span aria-hidden className="h-[6px] w-[6px] shrink-0 bg-brand" />
      <ScrambleLabel text={text} />
    </p>
  );
}

// ---------- the colour sweep ----------

type RGBA = [number, number, number, number];
function rgba(css: string): RGBA {
  const c = document.createElement("canvas").getContext("2d")!;
  c.fillStyle = css;
  const v = c.fillStyle as string;
  if (v.startsWith("#")) {
    const h = v.slice(1);
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
  }
  const m = v.match(/[\d.]+/g)!.map(Number);
  return [m[0], m[1], m[2], m[3] ?? 1];
}
const mix = (a: RGBA, b: RGBA, t: number) => a.map((x, i) => x + (b[i] - x) * t) as RGBA;
const css = (c: RGBA) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${c[3]})`;

// Splits into words (never broken) and characters; only the colour of each character changes. The final colour is
// the element's own text colour, so a span with text-brand ends in wheat. It starts from --reveal-from.
export function ColorReveal({ children, as: Tag = "span", className = "" }: { children: React.ReactNode; as?: "span" | "p" | "h1" | "h2" | "h3"; className?: string }) {
  const root = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = root.current!;
    const chars = [...el.querySelectorAll<HTMLElement>("[data-ch]")];
    if (!chars.length || still()) return;
    const L = chars.length, win = 8 / (L + 8);
    const base = rgba(getComputedStyle(el).getPropertyValue("--reveal-from").trim() || "#c9c5bc");
    const light = rgba(getComputedStyle(el).getPropertyValue("--reveal-flash").trim() || "#ffffff");
    const finals = chars.map((c) => rgba(getComputedStyle(c).color));
    let last = -1;
    // what each char was last set to (in 1/64 steps), so only chars whose colour changes are written
    const was = new Int16Array(L).fill(-1);
    const paint = (p: number) => {
      if (Math.abs(p - last) < 0.0005) return;
      last = p;
      for (let i = 0; i < L; i++) {
        const s = i / (L + 8);
        const t = s > p ? 0 : s <= p - win ? 1 : (p - s) / win;
        const q = Math.round(t * 64);
        if (q === was[i]) continue;
        was[i] = q;
        chars[i].style.color = q >= 64 ? "" : css(t < 0.5 ? mix(base, light, t * 2) : mix(light, finals[i], (t - 0.5) * 2));
      }
    };
    if (matchMedia(NARROW).matches) {
      // phones: once, over 0.9 s, when a third of it is in view
      paint(0);
      let raf = 0;
      const io = new IntersectionObserver(
        ([e]) => {
          if (!e.isIntersecting) return;
          io.disconnect();
          const t0 = performance.now();
          const ease = (x: number) => 1 - Math.pow(1 - x, 4);
          const tick = (now: number) => {
            const x = Math.min(1, (now - t0) / 900);
            paint(ease(x));
            if (x < 1) raf = requestAnimationFrame(tick);
          };
          raf = requestAnimationFrame(tick);
        },
        { threshold: 0.35 },
      );
      io.observe(el);
      return () => {
        io.disconnect();
        cancelAnimationFrame(raf);
      };
    }
    // desktop: scrubbed from the top at 90% of the screen to the bottom at 45%
    return onFrameNear(el, () => {
      const r = el.getBoundingClientRect(), vh = innerHeight;
      paint(Math.min(1, Math.max(0, (0.9 * vh - r.top) / (0.45 * vh + r.height))));
    });
  }, []);

  return (
    // @ts-expect-error the tag is one of a few text elements
    <Tag ref={root} className={className}>
      <Split>{children}</Split>
    </Tag>
  );
}

// splits plain strings (also inside spans) into word-locked characters, keeping the spans' classes
function Split({ children }: { children: React.ReactNode }) {
  const walk = (node: React.ReactNode, key: string): React.ReactNode => {
    if (typeof node === "string") {
      return node.split(/(\s+)/).map((w, i) =>
        /^\s+$/.test(w) ? (
          w
        ) : (
          <span key={`${key}-${i}`} className="inline-block whitespace-nowrap">
            {[...w].map((ch, j) => (
              <span key={j} data-ch>
                {ch}
              </span>
            ))}
          </span>
        ),
      );
    }
    if (Array.isArray(node)) return node.map((n, i) => walk(n, `${key}.${i}`));
    if (node && typeof node === "object" && "props" in node) {
      const el = node as React.ReactElement<{ children?: React.ReactNode; className?: string }>;
      return (
        <span key={key} className={el.props.className}>
          {walk(el.props.children, key)}
        </span>
      );
    }
    return node;
  };
  return <>{walk(children, "s")}</>;
}

// ---------- the hero's words: typed out letter by letter with a blinking wheat cursor. Every letter is in the page
// from the start (just hidden), so the line holds its full size and nothing moves while it types ----------

// `parts`: the line as plain pieces of text, each with its own class (plain strings, so the page can hand them over
// from the server and every letter is counted)
export function TypeText({ parts, delay = 0.35, speed = 38 }: { parts: [string, string?][]; delay?: number; speed?: number }) {
  const total = parts.reduce((n, [t]) => n + [...t].length, 0);
  const [k, setK] = useState(0);

  useEffect(() => {
    if (still()) {
      const t = setTimeout(() => setK(total), 0);
      return () => clearTimeout(t);
    }
    let i = 0, id = 0;
    const start = window.setTimeout(() => {
      id = window.setInterval(() => {
        i++;
        setK(i);
        if (i >= total) clearInterval(id);
      }, speed);
    }, delay * 1000);
    return () => {
      clearTimeout(start);
      clearInterval(id);
    };
  }, [total, delay, speed]);

  // each piece split into words and spaces, with the index of its first letter worked out up front
  const sizes = parts.map(([t]) => [...t].length);
  const layout = parts.map(([t, cls], p) => {
    const toks = t.split(/(\s+)/).filter(Boolean);
    const lens = toks.map((w) => [...w].length);
    const base = sizes.slice(0, p).reduce((a, b) => a + b, 0);
    return { cls, toks: toks.map((w, j) => ({ w, space: /^\s+$/.test(w), start: base + lens.slice(0, j).reduce((a, b) => a + b, 0) })) };
  });
  const caret = (
    <span aria-hidden className="relative inline-block w-0 align-baseline">
      <span className="type-caret" />
    </span>
  );
  return (
    <>
      {k === 0 && caret}
      {layout.map(({ cls, toks }, p) => (
        <span key={p} className={cls}>
          {toks.map(({ w, space, start }, j) =>
            space ? (
              <span key={j}>{w}</span>
            ) : (
              <span key={j} className="inline-block whitespace-nowrap">
                {[...w].map((ch, c) => (
                  <span key={c}>
                    <span style={{ visibility: start + c < k ? "visible" : "hidden" }}>{ch}</span>
                    {start + c === k - 1 && caret}
                  </span>
                ))}
              </span>
            ),
          )}
        </span>
      ))}
    </>
  );
}

// ---------- a line sliding up out of a mask, once, when half of it is in view ----------

export function Rise({ children, delay = 0, className = "" }: { children: React.ReactNode; delay?: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const el = ref.current!;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setOn(true);
          io.disconnect();
        }
      },
      { threshold: 0.5 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <span ref={ref} className={`-mx-3 block overflow-hidden px-3 ${className}`}>
      <span className={`rise-line block ${on ? "is-on" : ""}`} style={{ transitionDelay: `${delay}s` }}>
        {children}
      </span>
    </span>
  );
}
