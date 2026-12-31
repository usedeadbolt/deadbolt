import { useEffect, useState } from "react";
import type { PnlRange, PnlReport } from "@shared/ipc";
import { usd } from "../mock";
import { useStore } from "../store";
import { ColorReveal } from "../fx/text-fx";
import { IconBtn } from "../ui/Btn";
import { IRefresh } from "../ui/icons";
import { Card, CardHead, Empty, Notice, PageHead, Row, Segmented, Skeleton, Spinner, Stat, Tag } from "../ui/kit";
import { chainLabel } from "./Home";

// Value over time. Recorded days are a solid line; the rebuilt part (today's holdings at past prices) is dashed.
export function AreaChart({ data, height = 240 }: { data: { t: number; v: number; estimated: boolean }[]; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  if (data.length < 2) return <div style={{ height }} className="grid place-items-center text-body1 text-muted">Not enough history yet. Check back tomorrow.</div>;
  const W = 800, H = height, t0 = data[0].t, t1 = data[data.length - 1].t;
  const hi = Math.max(...data.map((d) => d.v)), lo = Math.min(...data.map((d) => d.v));
  const x = (t: number) => ((t - t0) / (t1 - t0 || 1)) * W;
  const y = (v: number) => 8 + ((hi - v) / (hi - lo || 1)) * (H - 16);
  const path = (pts: typeof data) => pts.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
  const split = data.findIndex((d) => !d.estimated);
  const est = split > 0 ? data.slice(0, split + 1) : [];
  const rec = split >= 0 ? data.slice(Math.max(0, split)) : data;
  const all = path(data);
  const h = hover !== null ? data[hover] : null;
  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="block w-full"
        style={{ height }}
        role="img"
        aria-label="Value over time"
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const t = t0 + ((e.clientX - r.left) / r.width) * (t1 - t0);
          let best = 0;
          data.forEach((d, i) => Math.abs(d.t - t) < Math.abs(data[best].t - t) && (best = i));
          setHover(best);
        }}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id="area" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="var(--blue-50)" stopOpacity="0.3" />
            <stop offset="1" stopColor="var(--blue-50)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={`${all}L${W},${H}L0,${H}Z`} fill="url(#area)" />
        {est.length > 1 && <path d={path(est)} fill="none" stroke="var(--blue-60)" strokeWidth="2" strokeDasharray="5 5" vectorEffect="non-scaling-stroke" />}
        <path d={path(rec)} fill="none" stroke="var(--blue-60)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        {h && <line x1={x(h.t)} x2={x(h.t)} y1={0} y2={H} stroke="var(--gray-6)" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
      </svg>
      {h && (
        <div className="pointer-events-none absolute top-0 left-0 bg-overlay px-6 py-4 shadow-[inset_0_0_0_1px_var(--color-border-bold)]" style={{ left: `min(calc(${(x(h.t) / W) * 100}% + 8px), calc(100% - 160px))` }}>
          <p className="mono tabular text-body1 text-ink">{usd(h.v)}</p>
          <p className="text-caption1 text-muted">{new Date(h.t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric" })}{h.estimated ? " · estimate" : ""}</p>
        </div>
      )}
    </div>
  );
}

export function Pnl() {
  const { current } = useStore();
  const [range, setRange] = useState<PnlRange>("1m");
  const [r, setR] = useState<PnlReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const load = async () => {
    if (!current) return;
    setLoading(true);
    const res = await window.deadbolt.invoke("pnl:get", { accountIndex: current.index, range });
    setLoading(false);
    if (res.ok) {
      setR(res.report);
      setErr(null);
    } else setErr(res.message);
  };
  useEffect(() => {
    setR(null);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.index, range]);

  return (
    <>
      <PageHead
        label="Profit and loss"
        title="Profit and loss"
        sub="Your value over time, perps results and swaps, across every network."
        action={
          <>
            <Segmented label="Range" value={range} onChange={setRange} options={[{ value: "1d", label: "Day" }, { value: "1w", label: "Week" }, { value: "1m", label: "Month" }, { value: "all", label: "Year" }]} />
            <IconBtn label="Refresh" onClick={() => void load()} disabled={loading}>{loading ? <Spinner size={12} /> : <IRefresh />}</IconBtn>
          </>
        }
      />
      {err && <div className="mb-12"><Notice tone="warn" title="Couldn't build the report">{err}</Notice></div>}
      <div className="grid grid-cols-12 gap-12">
        <Card className="col-span-12">
          <div className="mb-12 grid grid-cols-4 gap-12">
            {r ? (
              <>
                <Stat label="Total value" value={usd(r.total)} sub="Wallet + perps account" />
                <Stat label="Change in range" value={`${r.change >= 0 ? "+" : ""}${usd(r.change)}`} tone={r.change >= 0 ? "good" : "bad"} />
                <Stat label="Perps P&L" value={`${r.perps.pnl >= 0 ? "+" : ""}${usd(r.perps.pnl)}`} tone={r.perps.pnl >= 0 ? "good" : "bad"} sub={`Perps account ${usd(r.perps.value)}`} />
                <Stat label="Swaps" value={String(r.swaps.length)} sub="Made from Deadbolt in range" />
              </>
            ) : (
              [0, 1, 2, 3].map((i) => <Skeleton key={i} h={64} />)
            )}
          </div>
          {r ? <AreaChart data={r.series} /> : <Skeleton h={240} />}
          {r?.series.some((s) => s.estimated) && (
            <p className="mt-6 flex items-center gap-6 text-caption1 text-muted">
              <Tag tone="neutral">Dashed</Tag> Estimate: today's holdings at past prices. <Tag tone="brand">Solid</Tag> Recorded by Deadbolt each day.
            </p>
          )}
        </Card>
        <Card className="col-span-6">
          <CardHead title="By network" sub="What you hold now" />
          {!r ? <Skeleton h={120} /> : r.byChain.length === 0 ? <p className="text-body1 text-muted">Nothing with a price yet.</p> : r.byChain.map((b) => <Row key={b.chain} k={chainLabel(b.chain)} v={usd(b.usd)} />)}
        </Card>
        <Card className="col-span-6 flex flex-col gap-8">
          <CardHead title="How this is worked out" />
          <ColorReveal as="p" className="text-body1 text-soft">
            Deadbolt saves your total once a day from the day you install it. Days before that are rebuilt from price history, using what you hold today, so they show price moves rather than your actual past balances. Perps numbers come straight from Hyperliquid.
          </ColorReveal>
          <Notice tone="warn" title="Some values are estimates">Tokens without a price aren't counted.</Notice>
        </Card>
        <Card pad={false} className="col-span-12">
          <div className="p-12 pb-4"><CardHead title="Swaps in this range" /></div>
          {!r ? (
            <div className="p-12 pt-0"><Skeleton h={48} /></div>
          ) : r.swaps.length === 0 ? (
            <Empty title="No swaps in this range" sub="Swaps you make from Deadbolt show up here." />
          ) : (
            <ul>
              {r.swaps.map((s, i) => (
                <li key={i} className="flex h-[56px] items-center gap-8 border-t border-line px-12">
                  <span className="flex-1 text-body1 text-ink">{s.title}</span>
                  <span className="text-caption1 text-muted">{chainLabel(s.chain)} · {new Date(s.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
                  <Tag tone={s.status === "confirmed" ? "good" : s.status === "pending" ? "warn" : "bad"}>{s.status === "confirmed" ? "Confirmed" : s.status === "pending" ? "Pending" : "Failed"}</Tag>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
