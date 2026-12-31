// One square-cut icon set, 16px grid, 1.5px strokes, square caps (matches the square-corner look).
import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement> & { size?: number };
const base = ({ size = 16, ...p }: P) => ({
  width: size,
  height: size,
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "square" as const,
  strokeLinejoin: "miter" as const,
  "aria-hidden": true,
  ...p,
});

export const IHome = (p: P) => (<svg {...base(p)}><path d="M2 7.5 8 2.5l6 5V14H2z" /><path d="M6.5 14V10h3v4" /></svg>);
export const ISend = (p: P) => (<svg {...base(p)}><path d="M3 13 13 3M6 3h7v7" /></svg>);
export const IReceive = (p: P) => (<svg {...base(p)}><path d="M13 3 3 13M10 13H3V6" /></svg>);
export const ISwap = (p: P) => (<svg {...base(p)}><path d="M2.5 5.5h10M10 3l2.5 2.5L10 8M13.5 10.5h-10M6 8l-2.5 2.5L6 13" /></svg>);
export const IPerps = (p: P) => (<svg {...base(p)}><path d="M2 12.5 6 8.5l2.5 2.5L14 5" /><path d="M10.5 5H14v3.5" /></svg>);
export const IChart = (p: P) => (<svg {...base(p)}><path d="M2.5 2v11.5H14" /><path d="M5 10V8M8 10V5.5M11 10V7" /></svg>);
export const IList = (p: P) => (<svg {...base(p)}><path d="M5.5 4H14M5.5 8H14M5.5 12H14M2 4h1M2 8h1M2 12h1" /></svg>);
export const IShield = (p: P) => (<svg {...base(p)}><path d="M8 1.75 13.5 4v4c0 3-2.4 5.3-5.5 6.25C4.9 13.3 2.5 11 2.5 8V4z" /><path d="m5.5 8 1.75 1.75L10.5 6.5" /></svg>);
export const IPlug = (p: P) => (<svg {...base(p)}><path d="M5.5 2v3M10.5 2v3M3.5 5h9v3a4.5 4.5 0 0 1-9 0zM8 12.5V15" /></svg>);
export const ILink = (p: P) => (<svg {...base(p)}><path d="M6.5 9.5 9.5 6.5M7 4.5l1.5-1.5a2.83 2.83 0 0 1 4 4L11 8.5M9 11.5 7.5 13a2.83 2.83 0 0 1-4-4L5 7.5" /></svg>);
export const ISettings = (p: P) => (<svg {...base(p)}><path d="M2 4.5h6M11 4.5h3M2 11.5h2M7 11.5h7" /><path d="M8 3v3h3V3zM4 10v3h3v-3z" /></svg>);
export const ICopy = (p: P) => (<svg {...base(p)}><path d="M5.5 5.5h8v8h-8z" /><path d="M10.5 3V2.5h-8v8H3" /></svg>);
export const ICheck = (p: P) => (<svg {...base(p)}><path d="m3 8.5 3.25 3.25L13 5" /></svg>);
export const IClose = (p: P) => (<svg {...base(p)}><path d="m3.5 3.5 9 9M12.5 3.5l-9 9" /></svg>);
export const IChevron = (p: P) => (<svg {...base(p)}><path d="m4 6 4 4 4-4" /></svg>);
export const IArrowRight = (p: P) => (<svg {...base(p)}><path d="M2.5 8h11M9.5 4l4 4-4 4" /></svg>);
export const IWarn = (p: P) => (<svg {...base(p)}><path d="M8 1.75 14.75 14H1.25z" /><path d="M8 6.5v3.5M8 11.75v.5" /></svg>);
export const IInfo = (p: P) => (<svg {...base(p)}><path d="M2 2h12v12H2z" /><path d="M8 7v4.5M8 4.75v.5" /></svg>);
export const IExternal = (p: P) => (<svg {...base(p)}><path d="M9.5 2.5H13.5V6.5M13.5 2.5 7.5 8.5M11.5 9.5v4h-9v-9h4" /></svg>);
export const IPlus = (p: P) => (<svg {...base(p)}><path d="M8 2.5v11M2.5 8h11" /></svg>);
export const ISearch = (p: P) => (<svg {...base(p)}><path d="M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM10.5 10.5l3 3" /></svg>);
export const IRefresh = (p: P) => (<svg {...base(p)}><path d="M13 7.5A5 5 0 1 0 12 11M13 3v4.5H8.5" /></svg>);
export const IQr = (p: P) => (<svg {...base(p)}><path d="M2.5 2.5h4v4h-4zM9.5 2.5h4v4h-4zM2.5 9.5h4v4h-4zM9.5 9.5h1.5v1.5M13.5 9.5v1M9.5 13.5h4" /></svg>);
export const IKey = (p: P) => (<svg {...base(p)}><path d="M5.5 7.5a3 3 0 1 0 0 3h0a3 3 0 0 0 0-3zM8.5 9H14M12 9v2.5M14 9v2" /></svg>);
export const IUsb = (p: P) => (<svg {...base(p)}><path d="M5 1.5h6v5H5zM4 6.5h8v8H4z" /><path d="M7 3.5v1M9 3.5v1" /></svg>);
export const ILock = (p: P) => (<svg {...base(p)}><path d="M3 7h10v7H3zM5 7V4.5a3 3 0 0 1 6 0V7" /></svg>);
export const IUnlock = (p: P) => (<svg {...base(p)}><path d="M3 7h10v7H3zM5 7V4.5a3 3 0 0 1 5.8-1" /></svg>);
export const ITimer = (p: P) => (<svg {...base(p)}><path d="M8 4.5a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM8 7v2.5l1.5 1.5M6 1.5h4" /></svg>);
export const IEye = (p: P) => (<svg {...base(p)}><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" /><path d="M8 6.25a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5z" /></svg>);
export const IBolt = (p: P) => (<svg {...base(p)}><path d="M2 4h7v8H2zM9 6.5h5v3H9z" /></svg>);
