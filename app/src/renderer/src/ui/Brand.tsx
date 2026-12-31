// Deadbolt's mark: a lock body with a bolt bar thrown out into a strike plate, on a blue square.
// `draw` draws it in, the loader style. The same shapes drive the LockBolt status below.

export function Mark({ size = 28, draw = false, tone = "brand" }: { size?: number; draw?: boolean; tone?: "brand" | "white" }) {
  const box = tone === "brand" ? "var(--blue-40)" : "#fff";
  const ink = tone === "brand" ? "#fff" : "var(--blue-40)";
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden className={`shrink-0 ${draw ? "draw" : ""}`}>
      <rect width="100" height="100" fill={box} />
      <path d="M22 30h36v40H22z" pathLength={1} stroke={ink} strokeWidth="8" fill="none" style={draw ? { animationDelay: "0.1s" } : undefined} />
      <rect x="58" y="44" width="20" height="12" fill={ink} />
      <rect x="78" y="34" width="6" height="32" fill={ink} />
    </svg>
  );
}

export function Logo({ size = 24 }: { size?: number }) {
  return (
    <span className="inline-flex items-center gap-6 text-subtitle1 font-medium tracking-[-0.04em] text-ink">
      <Mark size={size} />
      Deadbolt
    </span>
  );
}
