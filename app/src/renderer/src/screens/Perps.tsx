import { useCallback, useEffect, useMemo, useState } from "react";
import type { CandleInterval, PerpAccount, PerpMarket, PreparedView } from "@shared/ipc";
import { usd } from "../mock";
import { useStore } from "../store";
import { Btn } from "../ui/Btn";
import { ILock, ISearch } from "../ui/icons";
import { Card, CardHead, Empty, Field, Input, Modal, Notice, PageHead, Row, Segmented, Skeleton, Tag, TokenIcon, useToast } from "../ui/kit";
import { PriceChart } from "../ui/PriceChart";
import { ReviewSheet } from "../ui/Review";

const HL_TAKER = 0.045; // % Hyperliquid's base taker fee
const DB_FEE = 0.05; // % Deadbolt's builder fee
const px = (n: number) => (n >= 1000 ? n.toLocaleString("en-US", { maximumFractionDigits: 1 }) : n >= 1 ? n.toLocaleString("en-US", { maximumFractionDigits: 4 }) : n.toPrecision(4));
const big = (n: number) => (n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : `$${Math.round(n).toLocaleString()}`);

export function Perps() {
  const toast = useToast();
  const { lock, askUnlock, current, settings } = useStore();
  const locked = lock !== "unlocked";
  const [markets, setMarkets] = useState<PerpMarket[] | null>(null);
  const [mids, setMids] = useState<Record<string, string>>({});
  const [acct, setAcct] = useState<PerpAccount | null>(null);
  const [acctErr, setAcctErr] = useState<string | null>(null);
  const [coin, setCoin] = useState("ETH");
  const [interval, setIntervalV] = useState<CandleInterval>("15m");
  const [q, setQ] = useState("");
  const [review, setReview] = useState<null | { kind: "evm" | "hl"; tx: PreparedView; title: string }>(null);
  const [money, setMoney] = useState<null | "deposit" | "withdraw">(null);
  const [tpslFor, setTpslFor] = useState<string | null>(null);

  // markets every 10 s, live mid prices in between
  useEffect(() => {
    let live = true;
    const load = () => window.deadbolt.invoke("perps:markets").then((r) => live && r.ok && setMarkets(r.markets));
    void load();
    const t = setInterval(load, 10_000);
    const off = window.deadbolt.on("perps:mids", (m) => setMids({ ...m }));
    return () => {
      live = false;
      clearInterval(t);
      off();
    };
  }, []);

  const loadAcct = useCallback(async () => {
    if (!current) return;
    const r = await window.deadbolt.invoke("perps:account", { accountIndex: current.index });
    if (r.ok) {
      setAcct(r.account);
      setAcctErr(null);
    } else setAcctErr(r.message);
  }, [current]);
  useEffect(() => {
    void loadAcct();
    const t = setInterval(loadAcct, 5000);
    return () => clearInterval(t);
  }, [loadAcct]);

  const m = markets?.find((x) => x.coin === coin);
  const mark = Number(mids[coin] ?? m?.mark ?? 0);
  const list = useMemo(() => (markets ?? []).filter((x) => !q || x.coin.toLowerCase().includes(q.toLowerCase())).slice(0, 60), [markets, q]);

  const needUnlock = () => {
    if (lock === "locked") askUnlock();
    else toast({ tone: "info", title: "Plug in your USB to trade" });
  };

  const prepBuilder = async () => {
    if (locked) return needUnlock();
    const r = await window.deadbolt.invoke("perps:builderPrepare", { accountIndex: current!.index });
    if (r.ok) setReview({ kind: "hl", tx: r.tx, title: "Allow Deadbolt's trading fee" });
    else toast({ tone: "bad", title: r.message });
  };

  const signReview = async () => {
    const r = review!;
    if (r.kind === "evm") {
      const s = await window.deadbolt.invoke("tx:sign", { id: r.tx.id });
      if (!s.ok) return s.message;
      toast({ tone: "info", title: "Deposit sent", sub: "It shows up here in about a minute" });
    } else {
      const s = await window.deadbolt.invoke("perps:sign", { id: r.tx.id });
      if (!s.ok) return s.message;
      toast({ tone: "good", title: r.tx.title ?? "Done" });
    }
    setReview(null);
    void loadAcct();
    return null;
  };

  return (
    <>
      <PageHead
        label="Perps"
        title="Perps"
        sub="Trade perpetuals on Hyperliquid. Orders sign instantly while your USB is in."
        action={
          <>
            <Btn variant="line" size="sm" onClick={() => setMoney("deposit")}>Deposit</Btn>
            <Btn variant="line" size="sm" onClick={() => setMoney("withdraw")} disabled={!acct || acct.withdrawable <= 0}>Withdraw</Btn>
          </>
        }
      />
      {acct?.testnet && <div className="mb-12"><Notice tone="warn" title="Hyperliquid test network">Dev build connected to Hyperliquid's testnet.</Notice></div>}
      {locked && (
        <div className="mb-12">
          <Notice tone="info" title="Trading locked: plug in to trade. Your open orders are still live.">Stop-loss and take-profit orders sit on Hyperliquid, so they keep working after you pull the USB out.</Notice>
        </div>
      )}

      <div className="mb-12 grid grid-cols-4 gap-12">
        {[
          ["Account value", acct ? usd(acct.accountValue) : null],
          ["Withdrawable", acct ? usd(acct.withdrawable) : null],
          ["Margin in use", acct ? usd(acct.marginUsed) : null],
          ["Open P&L", acct ? usd(acct.positions.reduce((s, p) => s + p.pnl, 0)) : null],
        ].map(([k, v]) => (
          <Card key={k as string} className="!p-8">
            <p className="label text-muted">{k}</p>
            <p className="pix tabular mt-2 text-subtitle1 text-ink">{v ?? <Skeleton w={100} h={24} />}</p>
          </Card>
        ))}
      </div>
      {acctErr && <div className="mb-12"><Notice tone="warn" title="Couldn't load your Hyperliquid account">{acctErr}</Notice></div>}
      {acct && !acct.builderApproved && (
        <div className="mb-12 flex items-center justify-between gap-12 bg-brand-subtle p-8">
          <div>
            <p className="text-body1 font-medium text-brand-text">One step before your first trade</p>
            <p className="text-body1 text-soft">Allow Deadbolt's {DB_FEE}% fee per trade (on top of Hyperliquid's own fee). It's capped and you can revoke it.</p>
          </div>
          <Btn onClick={() => void prepBuilder()}>Allow fee</Btn>
        </div>
      )}

      <div className="grid grid-cols-12 gap-12">
        <Card pad={false} className="col-span-3 flex max-h-[640px] flex-col">
          <div className="p-6">
            <Input value={q} onChange={setQ} placeholder="Search markets" prefix={<ISearch className="text-muted" />} />
          </div>
          <ul role="listbox" aria-label="Markets" className="scroll flex-1">
            {!markets ? (
              <div className="flex flex-col gap-4 p-6">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} h={44} />)}</div>
            ) : (
              list.map((x) => {
                const live = Number(mids[x.coin] ?? x.mark);
                return (
                  <li key={x.coin}>
                    <button type="button" role="option" aria-selected={x.coin === coin} onClick={() => setCoin(x.coin)} className={`flex h-[52px] w-full items-center gap-6 px-8 text-left transition-colors ${x.coin === coin ? "bg-selected" : "hover:bg-hover"}`}>
                      <TokenIcon symbol={x.coin} size={24} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-body1 text-ink">{x.coin}</span>
                        <span className="block text-caption1 text-muted">{x.maxLeverage}x</span>
                      </span>
                      <span className="text-right">
                        <span className="mono tabular block text-body1">{px(live)}</span>
                        <span className={`mono tabular block text-caption1 ${x.change >= 0 ? "text-good" : "text-bad"}`}>{x.change >= 0 ? "+" : ""}{x.change.toFixed(2)}%</span>
                      </span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </Card>

        <Card pad={false} className="col-span-5 min-w-0">
          <div className="flex flex-col gap-4 p-8">
            <div className="flex items-baseline gap-8 whitespace-nowrap">
              <p className="text-subtitle1 text-ink">{coin}-PERP</p>
              <p className="pix tabular text-subtitle1">{mark ? px(mark) : "…"}</p>
              {m && <span className={`mono text-caption1 ${m.change >= 0 ? "text-good" : "text-bad"}`}>{m.change >= 0 ? "+" : ""}{m.change.toFixed(2)}%</span>}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-6">
              {m && (
                <p className="flex flex-wrap gap-x-8 gap-y-2 text-caption1 text-muted">
                  <span>Funding <span className="mono text-soft">{m.funding.toFixed(4)}%/h</span></span>
                  <span>OI <span className="mono text-soft">{big(m.openInterestUsd)}</span></span>
                  <span>24h vol <span className="mono text-soft">{big(m.volumeUsd)}</span></span>
                </p>
              )}
              <Segmented size="sm" label="Chart interval" value={interval} onChange={setIntervalV} options={(["1m", "5m", "15m", "1h", "4h", "1d"] as CandleInterval[]).map((v) => ({ value: v, label: v }))} />
            </div>
          </div>
          <PriceChart coin={coin} interval={interval} height={360} />
        </Card>

        <Ticket coin={coin} market={m} mark={mark} acct={acct} locked={locked} onNeedUnlock={needUnlock} onDone={loadAcct} bigOrderUsd={settings?.confirmBigOrders ? settings.bigOrderUsd : null} />

        <Positions acct={acct} mids={mids} locked={locked} onNeedUnlock={needUnlock} onChanged={loadAcct} onTpsl={setTpslFor} onPick={setCoin} />
      </div>

      {money && current && <MoneyModal kind={money} acct={acct} onClose={() => setMoney(null)} onReview={(kind, tx, title) => { setMoney(null); setReview({ kind, tx, title }); }} />}
      {tpslFor && acct && <TpslModal coin={tpslFor} acct={acct} mark={Number(mids[tpslFor] ?? markets?.find((x) => x.coin === tpslFor)?.mark ?? 0)} onClose={() => setTpslFor(null)} onDone={loadAcct} />}
      {review && (
        <ReviewSheet
          open
          onClose={() => setReview(null)}
          title={review.title}
          rows={review.kind === "evm" ? [["Deposit", `${review.tx.amount} USDC`], ["From", "Arbitrum"], ["To", "Hyperliquid bridge"], ["Network fee", `≈ ${review.tx.feeNative} ETH${review.tx.feeUsd !== null ? ` (${usd(review.tx.feeUsd, 4)})` : ""}`]] : (review.tx.note ?? "").split(" · ").filter(Boolean).map((x) => x.split(": ") as [string, string])}
          note={review.kind === "evm" ? review.tx.note : null}
          checks={review.tx.checks}
          signLabel="Sign"
          onSign={signReview}
        />
      )}
    </>
  );
}

function Ticket({ coin, market, mark, acct, locked, onNeedUnlock, onDone, bigOrderUsd }: { coin: string; market?: PerpMarket; mark: number; acct: PerpAccount | null; locked: boolean; onNeedUnlock: () => void; onDone: () => void; bigOrderUsd: number | null }) {
  const toast = useToast();
  const { current } = useStore();
  const [side, setSide] = useState<"long" | "short">("long");
  const [kind, setKind] = useState<"market" | "limit">("market");
  const [usdSize, setUsdSize] = useState("");
  const [limit, setLimit] = useState("");
  const [lev, setLev] = useState(5);
  const [cross, setCross] = useState<"cross" | "isolated">("cross");
  const [tp, setTp] = useState("");
  const [sl, setSl] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const max = market?.maxLeverage ?? 20;
  useEffect(() => setLev((l) => Math.min(l, max)), [max]);
  useEffect(() => {
    if (market?.onlyIsolated) setCross("isolated");
  }, [market]);
  const price = kind === "limit" ? Number(limit) : mark;
  const notional = Number(usdSize) || 0;
  const sizeCoin = price ? notional / price : 0;
  const margin = notional / lev;
  // rough liquidation estimate (ignores maintenance tiers and other positions): price moves ~1/lev against you
  const liq = price && notional ? (side === "long" ? price * (1 - 1 / lev + 0.005) : price * (1 + 1 / lev - 0.005)) : 0;
  const canTrade = !!acct && acct.builderApproved;

  const place = async () => {
    if (locked) return onNeedUnlock();
    setBusy(true);
    setErr(null);
    const r = await window.deadbolt.invoke("perps:order", { accountIndex: current!.index, coin, side, size: sizeCoin, kind, limitPx: kind === "limit" ? Number(limit) : undefined, leverage: lev, cross: cross === "cross", tp: tp ? Number(tp) : null, sl: sl ? Number(sl) : null });
    setBusy(false);
    setConfirm(false);
    if (!r.ok) return setErr(r.message);
    const bad = r.statuses.find((s) => s.startsWith("Refused"));
    if (bad) return setErr(bad);
    toast({ tone: "good", title: r.message, sub: `${side === "long" ? "Long" : "Short"} ${coin} · ${lev}x` });
    setUsdSize("");
    setTp("");
    setSl("");
    onDone();
  };
  const go = () => (bigOrderUsd !== null && notional > bigOrderUsd ? setConfirm(true) : void place());

  return (
    <Card className="col-span-4 flex flex-col gap-8">
      <Segmented full label="Side" value={side} onChange={setSide} options={[{ value: "long", label: "Long" }, { value: "short", label: "Short" }]} />
      <Segmented full size="sm" label="Order type" value={kind} onChange={setKind} options={[{ value: "market", label: "Market" }, { value: "limit", label: "Limit" }]} />
      <Segmented full size="sm" label="Margin" value={cross} onChange={(v) => !market?.onlyIsolated && setCross(v)} options={[{ value: "cross", label: "Cross margin" }, { value: "isolated", label: "Isolated" }]} />
      {kind === "limit" && (
        <Field label="Limit price">
          <Input value={limit} onChange={(v) => setLimit(v.replace(/[^0-9.]/g, ""))} placeholder={mark ? px(mark) : "Price"} inputMode="decimal" />
        </Field>
      )}
      <Field label="Size (USD)" aside={sizeCoin > 0 ? <span className="mono text-caption1 text-muted">≈ {sizeCoin.toPrecision(4)} {coin}</span> : undefined}>
        <Input value={usdSize} onChange={(v) => setUsdSize(v.replace(/[^0-9.]/g, ""))} placeholder="0" inputMode="decimal" />
      </Field>
      <Field label="Leverage" aside={<span className="mono text-caption1 text-ink">{lev}x</span>}>
        <input type="range" min={1} max={max} value={lev} onChange={(e) => setLev(Number(e.target.value))} className="range" style={{ ["--fill" as string]: `${((lev - 1) / Math.max(1, max - 1)) * 100}%` }} aria-label="Leverage" />
      </Field>
      <div className="grid grid-cols-2 gap-6">
        <Field label="Take profit">
          <Input value={tp} onChange={(v) => setTp(v.replace(/[^0-9.]/g, ""))} placeholder="Price" inputMode="decimal" />
        </Field>
        <Field label="Stop loss">
          <Input value={sl} onChange={(v) => setSl(v.replace(/[^0-9.]/g, ""))} placeholder="Price" inputMode="decimal" />
        </Field>
      </div>
      <div>
        <Row k="Margin needed" v={notional ? usd(margin) : "-"} />
        <Row k="Liquidation (estimate)" v={liq ? px(liq) : "-"} />
        <Row k="Fees" v={notional ? `${usd(notional * (HL_TAKER + DB_FEE) / 100)} (${HL_TAKER}% + ${DB_FEE}%)` : `${HL_TAKER}% + ${DB_FEE}%`} />
      </div>
      {err && <Notice tone="bad" title="Not placed">{err}</Notice>}
      {locked ? (
        <Btn block size="lg" icon={<ILock size={14} />} onClick={onNeedUnlock}>Plug in to trade</Btn>
      ) : (
        <Btn block size="lg" variant={side === "long" ? "brand" : "danger"} disabled={!canTrade || busy || !(sizeCoin > 0) || (kind === "limit" && !Number(limit))} onClick={go}>
          {busy ? "Placing…" : !canTrade ? "Allow the fee first" : `${side === "long" ? "Long" : "Short"} ${coin}`}
        </Btn>
      )}
      {confirm && (
        <Modal open onClose={() => setConfirm(false)} title="Confirm a big order" footer={<><Btn variant="line" arrow={false} onClick={() => setConfirm(false)}>Cancel</Btn><Btn variant={side === "long" ? "brand" : "danger"} onClick={() => void place()}>{`${side === "long" ? "Long" : "Short"} ${usd(notional, 0)} of ${coin}`}</Btn></>}>
          <p className="text-body1 text-soft">This order is over your {usd(bigOrderUsd ?? 0, 0)} confirm limit (Settings). {lev}x leverage, {usd(margin)} margin.</p>
        </Modal>
      )}
    </Card>
  );
}

function Positions({ acct, mids, locked, onNeedUnlock, onChanged, onTpsl, onPick }: { acct: PerpAccount | null; mids: Record<string, string>; locked: boolean; onNeedUnlock: () => void; onChanged: () => void; onTpsl: (c: string) => void; onPick: (c: string) => void }) {
  const toast = useToast();
  const { current } = useStore();
  const [busy, setBusy] = useState<string | null>(null);
  const act = async (key: string, fn: () => Promise<{ ok: boolean; message: string }>) => {
    if (locked) return onNeedUnlock();
    setBusy(key);
    const r = await fn();
    setBusy(null);
    toast({ tone: r.ok ? "good" : "bad", title: r.message });
    onChanged();
  };
  const tpsl = (coin: string) => acct?.orders.filter((o) => o.coin === coin && o.tpsl) ?? [];
  return (
    <>
      <Card pad={false} className="col-span-12">
        <div className="p-12 pb-4">
          <CardHead title="Positions" sub="Live on Hyperliquid" />
        </div>
        {!acct ? (
          <div className="p-12 pt-0"><Skeleton h={48} /></div>
        ) : acct.positions.length === 0 ? (
          <Empty title="No open positions" sub="Pick a market, set the size and leverage, and go long or short." />
        ) : (
          <table className="w-full text-body1">
            <thead>
              <tr className="label text-left text-muted">
                {["Market", "Size", "Entry", "Mark", "Liq. price", "TP / SL", "P&L", ""].map((h, i) => (
                  <th key={i} className={`pb-4 font-normal ${i === 0 ? "px-12" : ""} ${i >= 1 && i <= 6 ? "text-right" : ""}`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {acct.positions.map((p) => {
                const t = tpsl(p.coin);
                const tp = t.find((o) => o.kind.toLowerCase().includes("profit"))?.trigger, sl = t.find((o) => o.kind.toLowerCase().includes("stop"))?.trigger;
                return (
                  <tr key={p.coin} className="h-[56px] border-t border-line">
                    <td className="px-12">
                      <button type="button" onClick={() => onPick(p.coin)} className="flex items-center gap-6 hover:text-brand-text">
                        {p.coin}-PERP <Tag tone={p.size > 0 ? "good" : "bad"}>{p.size > 0 ? "Long" : "Short"} {p.leverage}x</Tag>
                      </button>
                    </td>
                    <td className="mono tabular text-right">{Math.abs(p.size)}</td>
                    <td className="mono tabular text-right text-soft">{px(p.entry)}</td>
                    <td className="mono tabular text-right text-soft">{px(Number(mids[p.coin] ?? p.entry))}</td>
                    <td className="mono tabular text-right text-warn">{p.liq ? px(p.liq) : "-"}</td>
                    <td className="mono tabular text-right text-soft">{tp ? px(tp) : "-"} / {sl ? px(sl) : "-"}</td>
                    <td className={`mono tabular text-right ${p.pnl >= 0 ? "text-good" : "text-bad"}`}>{p.pnl >= 0 ? "+" : ""}{usd(p.pnl)} <span className="text-caption1">({p.roe.toFixed(1)}%)</span></td>
                    <td className="px-12 text-right">
                      <span className="inline-flex gap-4">
                        <Btn size="sm" variant="ghost" arrow={false} onClick={() => (locked ? onNeedUnlock() : onTpsl(p.coin))}>TP/SL</Btn>
                        <Btn size="sm" variant="line" arrow={false} disabled={busy === p.coin + "h"} onClick={() => void act(p.coin + "h", () => window.deadbolt.invoke("perps:close", { accountIndex: current!.index, coin: p.coin, fraction: 0.5 }).then((r) => ({ ok: r.ok, message: r.ok ? r.message : r.message })))}>Close 50%</Btn>
                        <Btn size="sm" variant="line" arrow={false} disabled={busy === p.coin} onClick={() => void act(p.coin, () => window.deadbolt.invoke("perps:close", { accountIndex: current!.index, coin: p.coin, fraction: 1 }).then((r) => ({ ok: r.ok, message: r.message })))}>{busy === p.coin ? "Closing…" : "Close"}</Btn>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
      {acct && acct.orders.length > 0 && (
        <Card pad={false} className="col-span-12">
          <div className="p-12 pb-4">
            <CardHead title="Open orders" sub="These stay live on Hyperliquid even when Deadbolt is locked" />
          </div>
          <table className="w-full text-body1">
            <thead>
              <tr className="label text-left text-muted">
                {["Market", "Type", "Side", "Size", "Price", ""].map((h, i) => <th key={i} className={`pb-4 font-normal ${i === 0 ? "px-12" : ""} ${i >= 3 && i <= 4 ? "text-right" : ""}`}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {acct.orders.map((o) => (
                <tr key={o.oid} className="h-[48px] border-t border-line">
                  <td className="px-12">{o.coin}</td>
                  <td className="text-soft">{o.kind}{o.reduceOnly ? " · reduce only" : ""}</td>
                  <td className={o.side === "buy" ? "text-good" : "text-bad"}>{o.side === "buy" ? "Buy" : "Sell"}</td>
                  <td className="mono tabular text-right">{o.size || "Whole position"}</td>
                  <td className="mono tabular text-right text-soft">{o.trigger ? `Trigger ${px(o.trigger)}` : px(o.price)}</td>
                  <td className="px-12 text-right">
                    <Btn size="sm" variant="line" arrow={false} disabled={busy === String(o.oid)} onClick={() => void act(String(o.oid), () => window.deadbolt.invoke("perps:cancel", { accountIndex: current!.index, coin: o.coin, oid: o.oid }).then((r) => ({ ok: r.ok, message: r.message })))}>Cancel</Btn>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}

function MoneyModal({ kind, acct, onClose, onReview }: { kind: "deposit" | "withdraw"; acct: PerpAccount | null; onClose: () => void; onReview: (kind: "evm" | "hl", tx: PreparedView, title: string) => void }) {
  const { current, portfolio, lock, askUnlock } = useStore();
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const usdcArb = portfolio?.assets.find((a) => a.chain === "arbitrum" && a.address === "0xaf88d065e77c8cc2239327c5edb3a432268e5831")?.amount ?? "0";
  const go = async () => {
    if (lock !== "unlocked") return lock === "locked" ? askUnlock() : setErr("Plug in your USB first.");
    setBusy(true);
    setErr(null);
    const r = kind === "deposit" ? await window.deadbolt.invoke("perps:depositPrepare", { accountIndex: current!.index, amount }) : await window.deadbolt.invoke("perps:withdrawPrepare", { accountIndex: current!.index, amount });
    setBusy(false);
    if (r.ok) onReview(kind === "deposit" ? "evm" : "hl", r.tx, kind === "deposit" ? "Review deposit" : "Review withdrawal");
    else setErr(r.message);
  };
  return (
    <Modal open onClose={onClose} title={kind === "deposit" ? "Deposit to Hyperliquid" : "Withdraw from Hyperliquid"} footer={<Btn disabled={!(Number(amount) > 0) || busy} onClick={() => void go()}>{busy ? "Checking…" : "Review"}</Btn>}>
      <div className="flex flex-col gap-8">
        <Field label="Amount (USDC)" aside={<button type="button" className="text-caption1 text-brand-text hover:text-ink" onClick={() => setAmount(kind === "deposit" ? usdcArb : String(Math.max(0, (acct?.withdrawable ?? 0)).toFixed(2)))}>{kind === "deposit" ? `You have ${usdcArb} on Arbitrum` : `Withdrawable ${usd(acct?.withdrawable ?? 0)}`}</button>}>
          <Input value={amount} onChange={(v) => setAmount(v.replace(/[^0-9.]/g, ""))} placeholder="0.00" inputMode="decimal" large autoFocus />
        </Field>
        <p className="text-caption1 text-muted">{kind === "deposit" ? "Send native USDC from your Arbitrum balance. Minimum 5 USDC. It arrives in about a minute." : "It goes to your same address on Arbitrum in about 5 minutes. Hyperliquid charges 1 USDC."}</p>
        {err && <Notice tone="bad" title={err} />}
      </div>
    </Modal>
  );
}

function TpslModal({ coin, acct, mark, onClose, onDone }: { coin: string; acct: PerpAccount; mark: number; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const { current } = useStore();
  const pos = acct.positions.find((p) => p.coin === coin)!;
  const cur = acct.orders.filter((o) => o.coin === coin && o.tpsl);
  const [tp, setTp] = useState(String(cur.find((o) => o.kind.toLowerCase().includes("profit"))?.trigger ?? ""));
  const [sl, setSl] = useState(String(cur.find((o) => o.kind.toLowerCase().includes("stop"))?.trigger ?? ""));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    const r = await window.deadbolt.invoke("perps:tpsl", { accountIndex: current!.index, coin, tp: tp ? Number(tp) : null, sl: sl ? Number(sl) : null });
    setBusy(false);
    if (!r.ok) return setErr(r.message);
    toast({ tone: "good", title: r.message, sub: "It keeps working after you unplug" });
    onDone();
    onClose();
  };
  return (
    <Modal open onClose={onClose} title={`Take profit / stop loss · ${coin}`} footer={<Btn disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</Btn>}>
      <div className="flex flex-col gap-8">
        <p className="text-body1 text-soft">{pos.size > 0 ? "Long" : "Short"} {Math.abs(pos.size)} {coin} from {px(pos.entry)}. Now {px(mark)}.</p>
        <div className="grid grid-cols-2 gap-8">
          <Field label="Take profit"><Input value={tp} onChange={(v) => setTp(v.replace(/[^0-9.]/g, ""))} placeholder="None" inputMode="decimal" autoFocus /></Field>
          <Field label="Stop loss"><Input value={sl} onChange={(v) => setSl(v.replace(/[^0-9.]/g, ""))} placeholder="None" inputMode="decimal" /></Field>
        </div>
        <Notice tone="info" title="These keep working when you unplug">They sit on Hyperliquid and close the whole position when the price gets there.</Notice>
        {err && <Notice tone="bad" title={err} />}
      </div>
    </Modal>
  );
}
