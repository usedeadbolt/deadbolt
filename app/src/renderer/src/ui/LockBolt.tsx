import { useEffect, useRef, useState } from "react";
import { ILock, ITimer, IUnlock } from "./icons";

export type LockState = "locked" | "unlocked" | "no-usb";

// The lock status: the bolt bar slides into the strike when signing locks and pulls back when it unlocks (Deadbolt's
// own motion). Always shown with words and an icon too, never colour alone.
export function BoltGlyph({ state, size = 40 }: { state: LockState; size?: number }) {
  const on = state === "unlocked";
  return (
    <svg className="bolt" data-state={on ? "unlocked" : "locked"} width={size} height={size * 0.6} viewBox="0 0 50 30" aria-hidden>
      <rect x="1" y="3" width="22" height="24" fill="none" stroke={on ? "var(--blue-60)" : "var(--gray-7)"} strokeWidth="2" style={{ transition: "stroke var(--dur-ultraslow)" }} />
      <rect className="bolt__bar" x="23" y="11" width="18" height="8" fill={on ? "var(--blue-60)" : "var(--gray-9)"} />
      <rect className="bolt__strike" x="41" y="5" width="5" height="20" fill="var(--gray-6)" />
    </svg>
  );
}

const COPY: Record<LockState, { title: string; sub: string }> = {
  locked: { title: "Signing locked", sub: "USB in. Enter your password to unlock." },
  unlocked: { title: "Signing unlocked", sub: "Pull the USB out to lock." },
  "no-usb": { title: "Signing locked", sub: "Plug in your USB to unlock." },
};

export function LockStatus({ state, minutesLeft, variant = "box" }: { state: LockState; minutesLeft?: number; variant?: "box" | "bar" }) {
  const compact = variant === "bar";
  const prev = useRef(state);
  const [flash, setFlash] = useState(0);
  useEffect(() => {
    if (prev.current !== state) setFlash((n) => n + 1);
    prev.current = state;
  }, [state]);
  const c = COPY[state];
  const on = state === "unlocked";
  return (
    <div
      key={flash}
      role="status"
      aria-live="polite"
      className={`flex items-center gap-8 ${compact ? "" : "bg-raised px-12 py-8 shadow-[inset_0_0_0_1px_var(--color-border)]"} ${flash ? "bolt-flash" : ""}`}
    >
      <BoltGlyph state={state} size={compact ? 32 : 40} />
      <div className="min-w-0">
        <p className={`flex items-center gap-4 text-body1 font-medium ${on ? "text-brand-text" : "text-ink"}`}>
          {on ? <IUnlock size={14} /> : <ILock size={14} />}
          {c.title}
        </p>
        <p className="text-caption1 text-muted">{c.sub}</p>
        {on && minutesLeft !== undefined && !compact && (
          <p className="mt-2 flex items-center gap-4 text-caption1 text-muted mono tabular">
            <ITimer size={12} /> Auto-lock in {minutesLeft} min
          </p>
        )}
      </div>
    </div>
  );
}
