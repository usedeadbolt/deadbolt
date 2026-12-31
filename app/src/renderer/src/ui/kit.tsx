import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Label as FxLabel } from "../fx/text-fx";
import { ICheck, IChevron, IClose, ICopy, IInfo, IWarn } from "./icons";

// The shared pieces every screen is built from. Spacing classes stay on Carbon's scale (1 unit = 2px, see SPEC.md).

export const Label = FxLabel;

export function PageHead({ title, sub, action, label }: { title: string; sub?: string; action?: ReactNode; label?: string }) {
  return (
    <header className="flex items-end justify-between gap-12 pb-16">
      <div className="min-w-0">
        {label && <Label text={label} className="mb-6" />}
        <h1 className="text-title2 text-ink">{title}</h1>
        {sub && <p className="mt-4 max-w-[60ch] text-body1 text-soft">{sub}</p>}
      </div>
      {action && <div className="flex shrink-0 items-center gap-6">{action}</div>}
    </header>
  );
}

export function Card({ children, className = "", pad = true, as: Tag = "section" }: { children: ReactNode; className?: string; pad?: boolean; as?: "section" | "div" | "article" }) {
  return <Tag className={`bg-raised shadow-[inset_0_0_0_1px_var(--color-border)] ${pad ? "p-12" : ""} ${className}`}>{children}</Tag>;
}

export function CardHead({ title, action, sub }: { title: string; action?: ReactNode; sub?: string }) {
  return (
    <div className="mb-8 flex items-start justify-between gap-8">
      <div>
        <h2 className="text-body2 font-medium text-ink">{title}</h2>
        {sub && <p className="mt-2 text-caption1 text-muted">{sub}</p>}
      </div>
      {action}
    </div>
  );
}

// ---------- form ----------

export function Field({
  label,
  help,
  error,
  children,
  htmlFor,
  aside,
}: {
  label: string;
  help?: string;
  error?: string;
  children: ReactNode;
  htmlFor?: string;
  aside?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-baseline justify-between gap-8">
        <label htmlFor={htmlFor} className="text-caption1 font-medium text-soft">
          {label}
        </label>
        {aside}
      </div>
      {children}
      {error ? (
        <p role="alert" className="flex items-center gap-4 text-caption1 text-bad">
          <IWarn size={12} /> {error}
        </p>
      ) : (
        help && <p className="text-caption1 text-muted">{help}</p>
      )}
    </div>
  );
}

export function Input({
  id,
  value,
  onChange,
  placeholder,
  type = "text",
  mono = false,
  bad = false,
  large = false,
  prefix,
  suffix,
  autoFocus,
  inputMode,
}: {
  id?: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  mono?: boolean;
  bad?: boolean;
  large?: boolean;
  prefix?: ReactNode;
  suffix?: ReactNode;
  autoFocus?: boolean;
  inputMode?: "decimal" | "text";
}) {
  return (
    <div className={`field ${large ? "field-lg" : ""} ${bad ? "is-bad" : ""}`}>
      {prefix}
      <input
        id={id}
        type={type}
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus}
        inputMode={inputMode}
        spellCheck={false}
        autoComplete="off"
        aria-invalid={bad || undefined}
        onChange={(e) => onChange(e.target.value)}
        className={`selectable ${mono ? "mono" : ""} ${large ? "text-subtitle1" : ""}`}
      />
      {suffix}
    </div>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className="toggle" onClick={() => onChange(!checked)} />;
}

// A listbox select with keyboard support (arrows, Enter, Esc, type-ahead by first letter).
export type Option<T extends string> = { value: T; label: string; hint?: string; icon?: ReactNode };
export function Select<T extends string>({
  value,
  options,
  onChange,
  label,
  wide = false,
}: {
  value: T;
  options: Option<T>[];
  onChange: (v: T) => void;
  label: string;
  wide?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const id = useId();
  const cur = options.find((o) => o.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    addEventListener("pointerdown", close);
    return () => removeEventListener("pointerdown", close);
  }, [open]);

  const pick = (i: number) => {
    onChange(options[i].value);
    setOpen(false);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setHi(options.indexOf(cur));
        return;
      }
      setHi((h) => (h + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (open) pick(hi);
      else {
        setOpen(true);
        setHi(options.indexOf(cur));
      }
    } else if (e.key === "Escape") setOpen(false);
    else if (e.key.length === 1) {
      const i = options.findIndex((o) => o.label.toLowerCase().startsWith(e.key.toLowerCase()));
      if (i >= 0) setHi(i);
    }
  };

  return (
    <div ref={root} className={`relative ${wide ? "w-full" : ""}`}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}: ${cur.label}`}
        aria-controls={id}
        onClick={() => {
          setOpen((o) => !o);
          setHi(options.indexOf(cur));
        }}
        onKeyDown={onKey}
        className={`field ${wide ? "w-full" : ""} cursor-pointer text-left`}
      >
        {cur.icon}
        <span className="flex-1 truncate">{cur.label}</span>
        <IChevron size={14} className={`text-muted transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <ul
          id={id}
          role="listbox"
          aria-label={label}
          className="panel-in scroll absolute left-0 z-50 mt-2 max-h-[320px] min-w-full bg-overlay py-2 shadow-[inset_0_0_0_1px_var(--color-border-bold)]"
        >
          {options.map((o, i) => (
            <li
              key={o.value}
              role="option"
              aria-selected={o.value === value}
              onPointerEnter={() => setHi(i)}
              onClick={() => pick(i)}
              className={`flex h-[var(--size-md)] cursor-pointer items-center gap-6 px-8 whitespace-nowrap ${i === hi ? "bg-selected" : ""}`}
            >
              {o.icon}
              <span className="flex-1">{o.label}</span>
              {o.hint && <span className="text-caption1 text-muted">{o.hint}</span>}
              {o.value === value && <ICheck size={14} className="text-brand-text" />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Segmented control (tabs). Arrow keys move, like a tablist.
export function Segmented<T extends string>({ value, options, onChange, label, size = "md", full = false }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string; size?: "sm" | "md"; full?: boolean }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const idx = options.findIndex((o) => o.value === value);
  return (
    <div role="tablist" aria-label={label} className={`relative bg-sunken p-1 shadow-[inset_0_0_0_1px_var(--color-border)] ${full ? "grid auto-cols-fr grid-flow-col" : "inline-flex"}`}>
      {options.map((o, i) => (
        <button
          key={o.value}
          ref={(el) => {
            refs.current[i] = el;
          }}
          role="tab"
          type="button"
          aria-selected={i === idx}
          tabIndex={i === idx ? 0 : -1}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => {
            if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
            const n = (idx + (e.key === "ArrowRight" ? 1 : -1) + options.length) % options.length;
            onChange(options[n].value);
            refs.current[n]?.focus();
          }}
          className={`relative z-10 px-8 font-medium transition-colors duration-200 ${size === "sm" ? "h-[28px] text-caption1" : "h-[36px] text-body1"} ${
            i === idx ? "bg-overlay text-ink shadow-[inset_0_0_0_1px_var(--color-border-bold)]" : "text-muted hover:text-ink"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------- small things ----------

export function Tag({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "brand" | "good" | "bad" | "warn" }) {
  const t = {
    neutral: "bg-overlay text-soft",
    brand: "bg-brand-subtle text-brand-text",
    good: "bg-good-bg text-good",
    bad: "bg-bad-bg text-bad",
    warn: "bg-warn-bg text-warn",
  }[tone];
  return <span className={`inline-flex h-[20px] items-center gap-2 px-4 text-caption1 font-medium whitespace-nowrap ${t}`}>{children}</span>;
}

export function Dot({ tone = "neutral" }: { tone?: "neutral" | "good" | "bad" | "warn" | "brand" }) {
  const c = { neutral: "bg-muted", good: "bg-good", bad: "bg-bad", warn: "bg-warn", brand: "bg-blue" }[tone];
  return <span aria-hidden className={`inline-block h-[6px] w-[6px] shrink-0 ${c}`} />;
}

// token / chain icon: a circle with the symbol's first letters (real logos arrive with the token data in phase 6)
const HUES: Record<string, string> = { ETH: "#627eea", USDC: "#2775ca", SOL: "#9945ff", BTC: "#f7931a", USDT: "#26a17b", ARB: "#28a0f0", OP: "#ff0420", BASE: "#0052ff", MATIC: "#8247e5", POL: "#8247e5", BNB: "#f3ba2f", AVAX: "#e84142", JUP: "#c7f284", HYPE: "#50d2c1" };
export function TokenIcon({ symbol, size = 32, src }: { symbol: string; size?: number; src?: string }) {
  const hue = HUES[symbol.toUpperCase()] ?? "#3a3a3a";
  if (src) return <img src={src} alt="" width={size} height={size} className="round shrink-0 bg-overlay" />;
  return (
    <span
      aria-hidden
      className="round inline-grid shrink-0 place-items-center font-medium text-white"
      style={{ width: size, height: size, background: hue, fontSize: Math.max(9, size * 0.34) }}
    >
      {symbol.slice(0, symbol.length > 4 ? 3 : 4).toUpperCase().slice(0, 3)}
    </span>
  );
}

export const shortAddr = (a: string, n = 4) => (a.length > n * 2 + 4 ? `${a.slice(0, n + 2)}…${a.slice(-n)}` : a);

export function CopyBtn({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      aria-label={done ? "Copied" : label}
      title={done ? "Copied" : label}
      onClick={() => {
        void navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1400);
      }}
      className="inline-grid h-[24px] w-[24px] place-items-center text-muted transition-colors hover:text-ink"
    >
      {done ? <ICheck size={14} className="text-good" /> : <ICopy size={14} />}
    </button>
  );
}

export function Address({ value, full = false, copy = true }: { value: string; full?: boolean; copy?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className={`mono selectable text-body1 ${full ? "break-all" : ""}`} title={value}>
        {full ? value : shortAddr(value)}
      </span>
      {copy && <CopyBtn text={value} label="Copy address" />}
    </span>
  );
}

export function Skeleton({ w = "100%", h = 16 }: { w?: number | string; h?: number }) {
  return <span aria-hidden className="skel block" style={{ width: w, height: h }} />;
}

export function Empty({ title, sub, action, art }: { title: string; sub?: string; action?: ReactNode; art?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-6 px-12 py-40 text-center">
      {art}
      <p className="text-body2 font-medium text-ink">{title}</p>
      {sub && <p className="max-w-[42ch] text-body1 text-muted">{sub}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

export function Notice({ tone = "info", title, children }: { tone?: "info" | "warn" | "bad" | "good"; title: string; children?: ReactNode }) {
  const t = {
    info: ["bg-brand-subtle", "text-brand-text", <IInfo key="i" size={16} />],
    warn: ["bg-warn-bg", "text-warn", <IWarn key="w" size={16} />],
    bad: ["bg-bad-bg", "text-bad", <IWarn key="b" size={16} />],
    good: ["bg-good-bg", "text-good", <ICheck key="g" size={16} />],
  }[tone] as [string, string, ReactNode];
  return (
    <div role={tone === "bad" ? "alert" : "note"} className={`flex gap-6 p-8 ${t[0]}`}>
      <span className={`mt-[2px] ${t[1]}`}>{t[2]}</span>
      <div className="min-w-0">
        <p className={`text-body1 font-medium ${t[1]}`}>{title}</p>
        {children && <div className="mt-2 text-body1 text-soft">{children}</div>}
      </div>
    </div>
  );
}

// a big number in the pixel face
export function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: ReactNode; tone?: "good" | "bad" }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="label text-muted">{label}</p>
      <p title={value} className={`pix tabular truncate text-title3 ${tone === "good" ? "text-good" : tone === "bad" ? "text-bad" : "text-ink"}`}>{value}</p>
      {sub && <div className="text-caption1 text-muted">{sub}</div>}
    </div>
  );
}

export function Row({ k, v, strong = false }: { k: ReactNode; v: ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-12 py-6 [&+&]:border-t [&+&]:border-line">
      <span className="text-body1 text-muted">{k}</span>
      <span className={`text-right text-body1 ${strong ? "font-medium text-ink" : "text-soft"}`}>{v}</span>
    </div>
  );
}

// ---------- modal: focus trapped, Esc closes, focus returns where it was ----------

export function Modal({ open, onClose, title, children, width = 480, footer }: { open: boolean; onClose: () => void; title: string; children: ReactNode; width?: number; footer?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const was = document.activeElement as HTMLElement | null;
    const el = box.current!;
    const focusables = () => [...el.querySelectorAll<HTMLElement>('button:not([disabled]),input,select,textarea,[tabindex]:not([tabindex="-1"])')];
    (focusables()[1] ?? focusables()[0])?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
      if (e.key !== "Tab") return;
      const f = focusables();
      if (!f.length) return;
      const [a, z] = [f[0], f[f.length - 1]];
      if (e.shiftKey && document.activeElement === a) {
        e.preventDefault();
        z.focus();
      } else if (!e.shiftKey && document.activeElement === z) {
        e.preventDefault();
        a.focus();
      }
    };
    el.addEventListener("keydown", key);
    return () => {
      el.removeEventListener("keydown", key);
      was?.focus();
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="blanket-in fixed inset-0 z-[100] grid place-items-center bg-[var(--color-blanket)] p-16" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} role="dialog" aria-modal="true" aria-label={title} className="panel-in flex max-h-[calc(100vh-64px)] w-full flex-col bg-raised shadow-[inset_0_0_0_1px_var(--color-border-bold)]" style={{ maxWidth: width }}>
        <div className="flex items-center justify-between gap-8 border-b border-line px-12 py-8">
          <h2 className="text-body2 font-medium">{title}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="sq sq-sm">
            <IClose size={14} />
          </button>
        </div>
        <div className="scroll flex-1 px-12 py-12">{children}</div>
        {footer && <div className="flex justify-end gap-6 border-t border-line px-12 py-8">{footer}</div>}
      </div>
    </div>
  );
}

// ---------- toasts ----------

type Toast = { id: number; title: string; sub?: string; tone: "good" | "bad" | "info" };
const ToastCtx = createContext<(t: Omit<Toast, "id">) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastHost({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const push = useCallback((t: Omit<Toast, "id">) => {
    const id = Date.now() + Math.random();
    setList((l) => [...l, { ...t, id }]);
    setTimeout(() => setList((l) => l.filter((x) => x.id !== id)), 4200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed right-16 bottom-16 z-[150] flex w-[360px] flex-col gap-4">
        {list.map((t) => (
          <div key={t.id} className="panel-in pointer-events-auto flex gap-6 bg-overlay p-8 shadow-[inset_0_0_0_1px_var(--color-border-bold)]">
            <span className={`mt-[2px] ${t.tone === "good" ? "text-good" : t.tone === "bad" ? "text-bad" : "text-brand-text"}`}>
              {t.tone === "good" ? <ICheck /> : t.tone === "bad" ? <IWarn /> : <IInfo />}
            </span>
            <div>
              <p className="text-body1 font-medium">{t.title}</p>
              {t.sub && <p className="text-caption1 text-muted">{t.sub}</p>}
            </div>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// FAQ row
export function QA({ q, children }: { q: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`qa ${open ? "open" : ""}`}>
      <button type="button" className="qa-q" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="text-body2">{q}</span>
        <i aria-hidden />
      </button>
      <div className="qa-a">
        <div>
          <div className="px-2 pb-8 text-body1 text-soft">{children}</div>
        </div>
      </div>
    </div>
  );
}

export function Spinner({ size = 16 }: { size?: number }) {
  return (
    <span aria-label="Loading" role="status" className="inline-grid grid-cols-2 gap-[2px]" style={{ width: size, height: size }}>
      {[0, 1, 3, 2].map((i) => (
        <span key={i} className="bg-blue" style={{ animation: `spin-sq 0.8s ${i * 0.2}s steps(1) infinite` }} />
      ))}
    </span>
  );
}
