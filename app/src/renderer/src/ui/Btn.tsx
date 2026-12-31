import { useRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Scramble, type ScrambleHandle } from "../fx/text-fx";

type Variant = "brand" | "ink" | "line" | "ghost" | "danger";

// The button: the small square flips out left on hover, the label slides over and
// scrambles in, an arrow slides in from the right. A real <button>, so it works with the keyboard.
export function Btn({
  children,
  variant = "brand",
  size,
  arrow = true,
  block = false,
  icon,
  className = "",
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
  children: string;
  variant?: Variant;
  size?: "sm" | "lg";
  arrow?: boolean;
  block?: boolean;
  icon?: ReactNode;
}) {
  const label = useRef<ScrambleHandle>(null);
  return (
    <button
      type="button"
      {...rest}
      onPointerEnter={(e) => {
        if (e.pointerType === "mouse" && !rest.disabled) label.current?.play();
        rest.onPointerEnter?.(e);
      }}
      className={`btn btn-${variant} ${size ? `btn-${size}` : ""} ${arrow ? "" : "btn-noarrow"} ${block ? "btn-block" : ""} ${className}`}
    >
      {icon ? <span className="btn__sq !bg-transparent !w-auto !h-auto !mt-0 -translate-y-1/2 flex">{icon}</span> : <span aria-hidden className="btn__sq" />}
      <span className="btn__label">
        <Scramble ref={label} text={children} passive />
      </span>
      {arrow && (
        <svg aria-hidden viewBox="0 0 14 14" fill="currentColor" className="btn__arrow">
          <path d="M8.1 1.6 13.5 7l-5.4 5.4-1.06-1.06 3.59-3.59H.5v-1.5h10.13L7.04 2.66z" />
        </svg>
      )}
    </button>
  );
}

export function IconBtn({
  label,
  children,
  size,
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; size?: "sm"; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} {...rest} className={`sq ${size === "sm" ? "sq-sm" : ""} ${className}`}>
      {children}
    </button>
  );
}
