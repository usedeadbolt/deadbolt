import type { ExchangeClient } from "@nktkas/hyperliquid";
import { BUILDER, BUILDER_F, type Perps } from "./perps";

// Orders on Hyperliquid (phase 11). While signing is unlocked, orders sign instantly: no review sheet per order (that
// would make trading unusable). Big orders get one confirm step on the screen (Settings: "Confirm big perps orders").

// Hyperliquid's price rules for perps: at most 5 significant figures and at most (6 - szDecimals) decimals.
// Integer prices are always allowed.
export function hlPrice(px: number, szDecimals: number): string {
  if (!(px > 0) || !Number.isFinite(px)) throw new Error("That price isn't valid.");
  const maxDec = Math.max(0, 6 - szDecimals);
  if (px >= 100_000) return String(Math.round(Number(px.toPrecision(5))));
  const sig = Number(px.toPrecision(5));
  const s = sig.toFixed(maxDec);
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
}

export function hlSize(sz: number, szDecimals: number): string {
  const f = 10 ** szDecimals;
  const v = Math.floor(sz * f + 1e-9) / f;
  if (!(v > 0)) throw new Error("That size is too small for this market.");
  const s = v.toFixed(szDecimals);
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
}

export type OrderInput = { accountIndex: number; from: string; coin: string; side: "long" | "short"; size: number; kind: "market" | "limit"; limitPx?: number; leverage: number; cross: boolean; tp?: number | null; sl?: number | null };
type Wire = Parameters<ExchangeClient["order"]>[0]["orders"][number];
type Status = { resting?: { oid: number }; filled?: { totalSz: string; avgPx: string; oid: number }; error?: string } | string;

const statusText = (s: Status): string => (typeof s === "string" ? s : s.error ? `Refused: ${s.error}` : s.filled ? `Filled ${s.filled.totalSz} at ${s.filled.avgPx}` : s.resting ? "Order placed" : "Done");
const trigger = (index: number, buy: boolean, px: string, size: string, tpsl: "tp" | "sl"): Wire => ({ a: index, b: buy, p: px, s: size, r: true, t: { trigger: { isMarket: true, triggerPx: px, tpsl } } });

async function builderFor(p: Perps, from: string) {
  const acct = await p.account(from);
  // only once the user allowed the fee and the builder account holds Hyperliquid's required 100 USDC
  return { acct, builder: acct.builderApproved && acct.builderActive ? { b: BUILDER as `0x${string}`, f: BUILDER_F } : undefined };
}

export function checkTpsl(isLong: boolean, mark: number, tp?: number | null, sl?: number | null) {
  if (tp && (isLong ? tp <= mark : tp >= mark)) throw new Error(`Take profit should be ${isLong ? "above" : "below"} the current price.`);
  if (sl && (isLong ? sl >= mark : sl <= mark)) throw new Error(`Stop loss should be ${isLong ? "below" : "above"} the current price.`);
}

export async function placeOrder(p: Perps, o: OrderInput) {
  const m = (await p.markets()).find((x) => x.coin === o.coin);
  if (!m) throw new Error("Unknown market.");
  if (o.leverage < 1 || o.leverage > m.maxLeverage) throw new Error(`Leverage on ${o.coin} goes from 1x to ${m.maxLeverage}x.`);
  if (m.onlyIsolated && o.cross) throw new Error(`${o.coin} only trades with isolated margin.`);
  const isBuy = o.side === "long";
  checkTpsl(isBuy, o.kind === "limit" && o.limitPx ? o.limitPx : m.mark, o.tp, o.sl);
  const { acct, builder } = await builderFor(p, o.from);
  const size = hlSize(o.size, m.szDecimals);
  // market orders are aggressive limit orders that fill now or cancel (IOC), capped 1% away from the mark price
  const px = o.kind === "market" ? hlPrice(m.mark * (isBuy ? 1.01 : 0.99), m.szDecimals) : hlPrice(o.limitPx!, m.szDecimals);
  const orders: Wire[] = [{ a: m.index, b: isBuy, p: px, s: size, r: false, t: { limit: { tif: o.kind === "market" ? "Ioc" : "Gtc" } } }];
  // take-profit / stop-loss ride along as reduce-only trigger orders on the same position
  if (o.tp) orders.push(trigger(m.index, !isBuy, hlPrice(o.tp, m.szDecimals), size, "tp"));
  if (o.sl) orders.push(trigger(m.index, !isBuy, hlPrice(o.sl, m.szDecimals), size, "sl"));
  return p.runSigned(o.accountIndex, o.from, async (ex) => {
    const cur = acct.positions.find((x) => x.coin === o.coin);
    if (!cur || cur.leverage !== o.leverage || cur.cross !== o.cross) await ex.updateLeverage({ asset: m.index, isCross: o.cross, leverage: o.leverage });
    const r = await ex.order({ orders, grouping: o.tp || o.sl ? "normalTpsl" : "na", ...(builder ? { builder } : {}) });
    const statuses = r.response.data.statuses as Status[];
    return { message: statusText(statuses[0]), statuses: statuses.map(statusText), builder: !!builder };
  });
}

export async function cancelOrder(p: Perps, a: { accountIndex: number; from: string; coin: string; oid: number }) {
  const m = (await p.markets()).find((x) => x.coin === a.coin);
  if (!m) throw new Error("Unknown market.");
  return p.runSigned(a.accountIndex, a.from, async (ex) => {
    await ex.cancel({ cancels: [{ a: m.index, o: a.oid }] });
    return { message: "Order cancelled" };
  });
}

// close all (or part) of a position with a reduce-only market order
export async function closePosition(p: Perps, a: { accountIndex: number; from: string; coin: string; fraction: number }) {
  const m = (await p.markets()).find((x) => x.coin === a.coin);
  const { acct, builder } = await builderFor(p, a.from);
  const pos = acct.positions.find((x) => x.coin === a.coin);
  if (!m || !pos || pos.size === 0) throw new Error("There's no open position on that market.");
  const isBuy = pos.size < 0; // closing a short buys
  const size = hlSize(Math.abs(pos.size) * Math.min(1, Math.max(0.01, a.fraction)), m.szDecimals);
  const px = hlPrice(m.mark * (isBuy ? 1.01 : 0.99), m.szDecimals);
  return p.runSigned(a.accountIndex, a.from, async (ex) => {
    const r = await ex.order({ orders: [{ a: m.index, b: isBuy, p: px, s: size, r: true, t: { limit: { tif: "Ioc" } } }], grouping: "na", ...(builder ? { builder } : {}) });
    return { message: statusText((r.response.data.statuses as Status[])[0]) };
  });
}

// set or replace take-profit / stop-loss on an open position (they sit on Hyperliquid and fire with the USB out)
export async function setPositionTpsl(p: Perps, a: { accountIndex: number; from: string; coin: string; tp: number | null; sl: number | null }) {
  const m = (await p.markets()).find((x) => x.coin === a.coin);
  const acct = await p.account(a.from);
  const pos = acct.positions.find((x) => x.coin === a.coin);
  if (!m || !pos || pos.size === 0) throw new Error("There's no open position on that market.");
  const isLong = pos.size > 0;
  checkTpsl(isLong, m.mark, a.tp, a.sl);
  const old = acct.orders.filter((o) => o.coin === a.coin && o.tpsl);
  const size = hlSize(Math.abs(pos.size), m.szDecimals);
  const orders: Wire[] = [];
  if (a.tp) orders.push(trigger(m.index, !isLong, hlPrice(a.tp, m.szDecimals), size, "tp"));
  if (a.sl) orders.push(trigger(m.index, !isLong, hlPrice(a.sl, m.szDecimals), size, "sl"));
  return p.runSigned(a.accountIndex, a.from, async (ex) => {
    if (old.length) await ex.cancel({ cancels: old.map((o) => ({ a: m.index, o: o.oid })) });
    if (orders.length) await ex.order({ orders, grouping: "positionTpsl" });
    return { message: orders.length ? "Take profit / stop loss set" : "Take profit / stop loss removed" };
  });
}
