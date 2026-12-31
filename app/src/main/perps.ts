import { EventEmitter } from "node:events";
import { app } from "electron";
import { randomUUID } from "node:crypto";
import { ExchangeClient, HttpTransport, InfoClient, SubscriptionClient, WebSocketTransport } from "@nktkas/hyperliquid";
import { privateKeyToAccount } from "viem/accounts";
import { toHex, type Hex } from "viem";
import type { Check, PerpAccount, PerpMarket, PreparedView } from "../shared/ipc";
import type { Lock } from "./lock";
import { evmKey, seedFrom } from "./keys";
import type { Sender } from "./tx";

// Perps on Hyperliquid. Every action (orders, withdrawals, the builder-fee approval) is signed by the account's own
// key, inside lock.withSecret, so nothing can trade without the USB. There is no "agent key" that would sign for you.
// Stop-loss and take-profit orders live on Hyperliquid, so they keep working after the USB is pulled.
//
// Deadbolt's builder fee: 0.05% per trade (Hyperliquid's "f" is in tenths of a basis point: 50 = 0.05%), paid to the
// builder address. Hyperliquid only pays builders that keep 100 USDC in their perps account, so Deadbolt only attaches
// the builder field once that's true.

export const BUILDER = "0xe3079b3085cd243a43c72d5f9b34f1245a1a4e3f";
export const BUILDER_F = 50;
export const BUILDER_RATE = "0.05%";
export const BRIDGE = "0x2Df1c51E09aECF9cacB7bc98cB1742757f163dF7"; // Hyperliquid Bridge2 on Arbitrum
export const USDC_ARB = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831";
export const MIN_DEPOSIT = 5;

const TESTNET = !app.isPackaged && !!process.env.DEADBOLT_HL_TESTNET; // dev only
const http = new HttpTransport({ isTestnet: TESTNET, timeout: 12_000 });
export const info = new InfoClient({ transport: http });

type Pending = { id: string; title: string; run: (ex: ExchangeClient) => Promise<unknown>; accountIndex: number; from: string; expires: number };
const pending = new Map<string, Pending>();

export class Perps extends EventEmitter {
  private ws: SubscriptionClient | null = null;
  private wsT: WebSocketTransport | null = null;
  private mids: Record<string, string> = {};
  private lastPush = 0;
  private candleSub: { unsubscribe: () => Promise<void> } | null = null;
  private metaCache: { at: number; markets: PerpMarket[] } | null = null;

  constructor(
    private lock: Lock,
    private sender: Sender,
  ) {
    super();
  }

  // ---------- live prices ----------

  async startLive() {
    if (this.ws) return;
    this.wsT = new WebSocketTransport({ isTestnet: TESTNET });
    this.ws = new SubscriptionClient({ transport: this.wsT });
    await this.ws.allMids((d) => {
      Object.assign(this.mids, d.mids);
      // at most 2 pushes a second to the screen
      if (Date.now() - this.lastPush > 500) {
        this.lastPush = Date.now();
        this.emit("mids", this.mids);
      }
    });
  }

  async watchCandles(coin: string, interval: "1m" | "5m" | "15m" | "1h" | "4h" | "1d") {
    await this.startLive();
    await this.candleSub?.unsubscribe().catch(() => {});
    this.candleSub = await this.ws!.candle({ coin, interval }, (c) => this.emit("candle", { coin, interval, t: c.t, o: +c.o, h: +c.h, l: +c.l, c: +c.c, v: +c.v }));
  }

  async stopLive() {
    await this.candleSub?.unsubscribe().catch(() => {});
    this.candleSub = null;
    try {
      await this.wsT?.close();
    } catch {
      /* already closed */
    }
    this.ws = null;
    this.wsT = null;
  }

  // ---------- reads ----------

  async markets(): Promise<PerpMarket[]> {
    if (this.metaCache && Date.now() - this.metaCache.at < 10_000) return this.metaCache.markets;
    const [meta, ctxs] = await info.metaAndAssetCtxs();
    const markets = meta.universe
      .map((u, i) => {
        const c = ctxs[i];
        const mark = Number(c.markPx), prev = Number(c.prevDayPx);
        return {
          coin: u.name,
          index: i,
          szDecimals: u.szDecimals,
          maxLeverage: u.maxLeverage,
          onlyIsolated: !!(u as { onlyIsolated?: boolean }).onlyIsolated,
          delisted: !!(u as { isDelisted?: boolean }).isDelisted,
          mark,
          change: prev ? ((mark - prev) / prev) * 100 : 0,
          funding: Number(c.funding) * 100, // % per hour
          openInterestUsd: Number(c.openInterest) * mark,
          volumeUsd: Number(c.dayNtlVlm),
        };
      })
      .filter((m) => !m.delisted)
      .sort((a, b) => b.volumeUsd - a.volumeUsd);
    this.metaCache = { at: Date.now(), markets };
    return markets;
  }

  async candles(coin: string, interval: "1m" | "5m" | "15m" | "1h" | "4h" | "1d") {
    const span = { "1m": 6, "5m": 24, "15m": 72, "1h": 24 * 10, "4h": 24 * 40, "1d": 24 * 365 }[interval] * 3600_000;
    const r = await info.candleSnapshot({ coin, interval, startTime: Date.now() - span, endTime: Date.now() });
    return r.map((c) => ({ t: c.t, o: +c.o, h: +c.h, l: +c.l, c: +c.c, v: +c.v }));
  }

  async account(user: string): Promise<PerpAccount> {
    const [st, orders, builderMax, builderState] = await Promise.all([
      info.clearinghouseState({ user }),
      info.frontendOpenOrders({ user }),
      info.maxBuilderFee({ user, builder: BUILDER }).catch(() => 0),
      info.clearinghouseState({ user: BUILDER }).catch(() => null),
    ]);
    return {
      user,
      accountValue: Number(st.marginSummary.accountValue),
      withdrawable: Number(st.withdrawable),
      marginUsed: Number(st.marginSummary.totalMarginUsed),
      positions: st.assetPositions.map(({ position: p }) => ({
        coin: p.coin,
        size: Number(p.szi),
        entry: Number(p.entryPx),
        value: Number(p.positionValue),
        pnl: Number(p.unrealizedPnl),
        roe: Number(p.returnOnEquity) * 100,
        liq: p.liquidationPx ? Number(p.liquidationPx) : null,
        leverage: p.leverage.value,
        cross: p.leverage.type === "cross",
        margin: Number(p.marginUsed),
      })),
      orders: orders.map((o) => ({
        oid: o.oid,
        coin: o.coin,
        side: o.side === "B" ? "buy" : "sell",
        size: Number(o.sz),
        price: Number(o.limitPx),
        trigger: o.isTrigger ? Number(o.triggerPx) : null,
        kind: o.orderType,
        reduceOnly: o.reduceOnly,
        tpsl: o.isPositionTpsl ? true : false,
      })),
      builderApproved: Number(builderMax) >= BUILDER_F,
      builderActive: !!builderState && Number(builderState.marginSummary.accountValue) >= 100,
      testnet: TESTNET,
    };
  }

  // ---------- actions: reviewed first, then signed with the account's key ----------

  prepareAction(a: { accountIndex: number; from: string; title: string; rows: [string, string][]; checks: Check[]; run: (ex: ExchangeClient) => Promise<unknown>; ttl?: number }): PreparedView {
    const id = randomUUID();
    pending.set(id, { id, title: a.title, run: a.run, accountIndex: a.accountIndex, from: a.from, expires: Date.now() + (a.ttl ?? 60_000) });
    return { id, title: a.title, chain: "hyperliquid", from: a.from, to: "", asset: null, symbol: "", decimals: 0, amount: "", raw: "0", feeNative: "0", feeSymbol: "", feeUsd: 0, feeMax: "0", checks: a.checks, blocked: false, note: a.rows.map(([k, v]) => `${k}: ${v}`).join(" · ") };
  }

  // Runs an action with the account's key. Key derived, used, wiped; the USB is checked at this moment.
  async runSigned<T>(accountIndex: number, from: string, run: (ex: ExchangeClient) => Promise<T>): Promise<T> {
    return this.lock.withSecret(async (secret) => {
      const seed = seedFrom(secret);
      const k = evmKey(seed, accountIndex);
      seed.fill(0);
      try {
        if (k.address.toLowerCase() !== from.toLowerCase()) throw new Error("Account mismatch.");
        const wallet = privateKeyToAccount(toHex(k.priv) as Hex);
        const ex = new ExchangeClient({ transport: http, wallet });
        return await run(ex);
      } finally {
        k.priv.fill(0);
      }
    });
  }

  async signAction(id: string): Promise<unknown> {
    const p = pending.get(id);
    pending.delete(id);
    if (!p || p.expires < Date.now()) throw new Error("This review expired. Start again.");
    return this.runSigned(p.accountIndex, p.from, p.run);
  }

  // ---------- money in and out ----------

  // Deposit: send USDC on Arbitrum to Hyperliquid's bridge. It shows up in the perps account in about a minute.
  depositPrepare(a: { accountIndex: number; from: string; amount: string }) {
    const n = Number(a.amount);
    if (!(n >= MIN_DEPOSIT)) throw new Error(`Hyperliquid's minimum deposit is ${MIN_DEPOSIT} USDC. Smaller amounts are lost.`);
    const raw = BigInt(Math.round(n * 1e6));
    const data = ("0xa9059cbb" + BRIDGE.slice(2).toLowerCase().padStart(64, "0") + raw.toString(16).padStart(64, "0")) as Hex;
    return this.sender.prepareEvmCall({
      accountIndex: a.accountIndex, from: a.from, chain: "arbitrum", to: USDC_ARB, data, kind: "perp", symbol: "USDC", amount: a.amount,
      title: `Deposited ${a.amount} USDC to Hyperliquid`,
      checks: [{ level: "ok", title: "Goes to Hyperliquid's official bridge on Arbitrum" }, { level: "ok", title: `At least the ${MIN_DEPOSIT} USDC minimum` }],
      note: "It arrives in your perps account in about a minute. Only native USDC on Arbitrum works.",
    });
  }

  withdrawPrepare(a: { accountIndex: number; from: string; amount: string; withdrawable: number }) {
    const n = Number(a.amount);
    if (!(n > 1)) throw new Error("Withdraw more than 1 USDC (Hyperliquid charges a 1 USDC fee).");
    if (a.withdrawable <= 0) throw new Error("There's nothing to withdraw yet.");
    if (n > a.withdrawable) throw new Error(`You can withdraw up to ${a.withdrawable.toFixed(2)} USDC right now (the rest backs your open positions).`);
    return this.prepareAction({
      accountIndex: a.accountIndex, from: a.from, title: `Withdrew ${a.amount} USDC from Hyperliquid`,
      rows: [["Amount", `${a.amount} USDC`], ["To", "Your same address on Arbitrum"], ["Fee", "1 USDC (Hyperliquid's)"]],
      checks: [{ level: "ok", title: "Goes to your own address on Arbitrum" }, { level: "ok", title: "Arrives in about 5 minutes" }],
      run: (ex) => ex.withdraw3({ destination: a.from, amount: String(n) }),
    });
  }

  builderPrepare(a: { accountIndex: number; from: string }) {
    return this.prepareAction({
      accountIndex: a.accountIndex, from: a.from, title: "Allowed Deadbolt's trading fee",
      rows: [["Fee", `${BUILDER_RATE} per trade, at most`], ["Paid to", "Deadbolt"]],
      checks: [{ level: "ok", title: `Caps Deadbolt's fee at ${BUILDER_RATE} of each trade` }, { level: "ok", title: "You can take it back any time" }],
      run: (ex) => ex.approveBuilderFee({ builder: BUILDER, maxFeeRate: BUILDER_RATE }),
    });
  }
}
