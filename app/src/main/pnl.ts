import type { Asset, PnlReport, PnlRange } from "../shared/ipc";
import { chainById } from "../shared/chains";
import { info } from "./perps";
import { api } from "./net";
import { sentHistory } from "./tx";
import { readJson, writeJson } from "./store";

// Profit and loss: value over time, perps results, swaps.
//
// Value over time = real daily snapshots Deadbolt saved (one per day per account, from the day it was installed),
// and before that an estimate: today's holdings priced at past prices (DefiLlama). The two are marked apart, so
// the screen can say which part is recorded and which is rebuilt. Perps figures come from Hyperliquid's own
// portfolio history.

type Snap = { day: string; t: number; usd: number; perps: number };
const KEY = (evm: string, sol: string) => `${evm.toLowerCase()}|${sol}`;
const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);

export function recordSnapshot(evm: string, sol: string, walletUsd: number, perpsUsd: number) {
  const all = readJson<Record<string, Snap[]>>("snapshots.json", {});
  const k = KEY(evm, sol);
  const list = (all[k] ?? []).filter((s) => s.day !== dayOf(Date.now()));
  list.push({ day: dayOf(Date.now()), t: Date.now(), usd: walletUsd, perps: perpsUsd });
  all[k] = list.slice(-1500);
  writeJson("snapshots.json", all);
}

const RANGE: Record<PnlRange, { ms: number; hl: string; period: string; span: number }> = {
  "1d": { ms: 86_400_000, hl: "day", period: "1h", span: 24 },
  "1w": { ms: 7 * 86_400_000, hl: "week", period: "4h", span: 42 },
  "1m": { ms: 30 * 86_400_000, hl: "month", period: "1d", span: 30 },
  all: { ms: 365 * 86_400_000, hl: "allTime", period: "1w", span: 52 },
};

const llamaId = (a: Asset) => {
  const c = chainById(a.chain);
  if (!c || c.testnet) return null;
  return a.address ? `${c.llama}:${a.address}` : `coingecko:${c.coingecko}`;
};

export async function report(evm: string, sol: string, assets: Asset[], range: PnlRange): Promise<PnlReport> {
  const r = RANGE[range];
  const now = Date.now(), start = now - r.ms;
  const held = assets.filter((a) => !a.hidden && a.usd !== null && a.usd > 0.01);
  const walletNow = held.reduce((s, a) => s + (a.usd ?? 0), 0);

  // perps: Hyperliquid's own history for this range
  let perps = { value: 0, pnl: 0, series: [] as [number, number][] };
  try {
    const p = (await info.portfolio({ user: evm })) as unknown as [string, { accountValueHistory: [number, string][]; pnlHistory: [number, string][] }][];
    const row = p.find(([k]) => k === r.hl)?.[1];
    if (row) {
      const av = row.accountValueHistory.map(([t, v]) => [t, Number(v)] as [number, number]);
      const pn = row.pnlHistory.map(([t, v]) => Number(v));
      perps = { value: av.at(-1)?.[1] ?? 0, pnl: (pn.at(-1) ?? 0) - (pn[0] ?? 0), series: av };
    }
  } catch {
    /* no perps account yet */
  }

  // wallet: estimate from today's holdings at past prices
  const est: [number, number][] = [];
  const ids = [...new Set(held.map(llamaId).filter(Boolean) as string[])].slice(0, 40);
  if (ids.length) {
    try {
      const h = await api<{ coins: Record<string, { prices: { timestamp: number; price: number }[] }> }>(`/history?coins=${ids.join(",")}&start=${Math.floor(start / 1000)}&span=${r.span}&period=${r.period}`);
      const points = new Map<number, number>();
      for (const a of held) {
        const id = llamaId(a);
        const series = id ? h.coins[id]?.prices : undefined;
        if (!series) continue;
        for (const pt of series) {
          const t = pt.timestamp * 1000;
          // bucket to the nearest period so every coin lands on the same x
          const b = Math.round(t / (r.ms / r.span)) * (r.ms / r.span);
          points.set(b, (points.get(b) ?? 0) + Number(a.amount) * pt.price);
        }
      }
      est.push(...[...points].sort((x, y) => x[0] - y[0]));
    } catch {
      /* history is optional */
    }
  }

  // recorded snapshots override the estimate on the days they exist
  const snaps = (readJson<Record<string, Snap[]>>("snapshots.json", {})[KEY(evm, sol)] ?? []).filter((s) => s.t >= start);
  const recordedFrom = snaps.length ? snaps[0].t : null;
  const perpsAt = (t: number) => {
    let v = 0;
    for (const [pt, pv] of perps.series) if (pt <= t) v = pv;
    return v;
  };
  const series = [
    ...est.filter(([t]) => recordedFrom === null || t < recordedFrom).map(([t, v]) => ({ t, v: v + perpsAt(t), estimated: true })),
    ...snaps.map((s) => ({ t: s.t, v: s.usd + s.perps, estimated: false })),
  ];
  series.push({ t: now, v: walletNow + perps.value, estimated: false });

  const byChain = new Map<string, number>();
  for (const a of held) byChain.set(a.chain, (byChain.get(a.chain) ?? 0) + (a.usd ?? 0));

  const swaps = sentHistory()
    .filter((s) => s.kind === "swap" && s.at >= start && (s.from.toLowerCase() === evm.toLowerCase() || s.from === sol))
    .map((s) => ({ title: s.title ?? `Swapped ${s.amount} ${s.symbol}`, chain: s.chain, at: s.at, status: s.status }))
    .reverse();

  return {
    range,
    total: walletNow + perps.value,
    walletNow,
    change: series.length > 1 ? series[series.length - 1].v - series[0].v : 0,
    perps: { value: perps.value, pnl: perps.pnl },
    series,
    estimatedBefore: recordedFrom,
    byChain: [...byChain].map(([chain, usd]) => ({ chain, usd })).sort((a, b) => b.usd - a.usd),
    swaps,
  };
}
