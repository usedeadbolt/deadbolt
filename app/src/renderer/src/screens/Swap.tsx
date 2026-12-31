import { useEffect, useMemo, useRef, useState } from "react";
import type { PreparedView, SwapQuote } from "@shared/ipc";
import { chainById } from "@shared/chains";
import { NATIVE_EVM, POPULAR, WSOL } from "@shared/tokens";
import { usd } from "../mock";
import { useStore } from "../store";
import { Btn } from "../ui/Btn";
import { ISwap } from "../ui/icons";
import { Card, CardHead, Field, Input, Notice, PageHead, Row, Segmented, Select, Spinner, TokenIcon, useToast } from "../ui/kit";
import { ReviewSheet } from "../ui/Review";
import { amt, chainLabel } from "./Home";
import { useChains } from "./Send";

const FEE_PCT = 0.5;
type Tok = { address: string; symbol: string; balance?: string };

export function Swap() {
  const toast = useToast();
  const { current, portfolio, refresh, lock, askUnlock } = useStore();
  const chains = useChains().filter((c) => !c.testnet);
  const [chain, setChain] = useState("base");
  const c = chainById(chain)!;
  const native = c.kind === "evm" ? NATIVE_EVM : WSOL;

  // tokens to pick from: the network coin, what you hold here, then popular ones
  const tokens = useMemo<Tok[]>(() => {
    const list: Tok[] = [];
    const add = (t: Tok) => !list.some((x) => x.address.toLowerCase() === t.address.toLowerCase()) && list.push(t);
    const held = (portfolio?.assets ?? []).filter((a) => a.chain === chain && !a.hidden);
    add({ address: native, symbol: c.symbol, balance: held.find((a) => !a.address)?.amount ?? "0" });
    for (const a of held) if (a.address) add({ address: a.address, symbol: a.symbol, balance: a.amount });
    for (const p of POPULAR[chain] ?? []) add({ ...p, balance: held.find((a) => a.address?.toLowerCase() === p.address.toLowerCase())?.amount ?? "0" });
    return list;
  }, [portfolio, chain, c.symbol, native]);

  const [sell, setSell] = useState(native);
  const [buy, setBuy] = useState(POPULAR.base[0].address);
  const [amount, setAmount] = useState("");
  const [slip, setSlip] = useState<"50" | "100" | "300">("50");
  const [q, setQ] = useState<SwapQuote | null>(null);
  const [qErr, setQErr] = useState<string | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [step, setStep] = useState<null | { kind: "approve" | "swap"; tx: PreparedView }>(null);
  const [waiting, setWaiting] = useState<string | null>(null); // approval hash we're waiting on
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    setSell(native);
    setBuy((POPULAR[chain]?.[0]?.address) ?? native);
    setQ(null);
  }, [chain, native]);

  // live quote: 500 ms after typing stops, then every 15 s
  useEffect(() => {
    setQ(null);
    setQErr(null);
    if (!current || !(Number(amount) > 0) || sell.toLowerCase() === buy.toLowerCase()) return;
    const run = async () => {
      const my = ++seq.current;
      setQuoting(true);
      const r = await window.deadbolt.invoke("swap:quote", { accountIndex: current.index, chain, sell, buy, amount, slippageBps: Number(slip) });
      if (my !== seq.current) return;
      setQuoting(false);
      if (r.ok) {
        setQ(r.quote);
        setQErr(null);
      } else {
        setQ(null);
        setQErr(r.message);
      }
    };
    const t = setTimeout(run, 500);
    const i = setInterval(run, 15_000);
    return () => {
      clearTimeout(t);
      clearInterval(i);
    };
  }, [current, chain, sell, buy, amount, slip]);

  const sellTok = tokens.find((t) => t.address.toLowerCase() === sell.toLowerCase());
  const buyTok = tokens.find((t) => t.address.toLowerCase() === buy.toLowerCase());
  const sellPrice = portfolio?.assets.find((a) => a.chain === chain && (a.address ?? native).toLowerCase() === sell.toLowerCase())?.price ?? null;

  const prepareSwap = async () => {
    setBusy(true);
    setErr(null);
    const r = await window.deadbolt.invoke("swap:prepare", { accountIndex: current!.index, chain, sell, buy, amount, slippageBps: Number(slip) });
    setBusy(false);
    if (r.ok) setStep({ kind: "swap", tx: r.tx });
    else setErr(r.message);
  };
  const review = async () => {
    if (lock !== "unlocked") return lock === "locked" ? askUnlock() : toast({ tone: "info", title: "Plug in your USB first" });
    if (q?.needsApproval) {
      setBusy(true);
      setErr(null);
      const r = await window.deadbolt.invoke("swap:prepareApproval", { accountIndex: current!.index, chain, sell, amount });
      setBusy(false);
      if (r.ok) setStep({ kind: "approve", tx: r.tx });
      else setErr(r.message);
      return;
    }
    await prepareSwap();
  };

  // after the approval confirms, go straight to the swap review
  useEffect(() => {
    if (!waiting) return;
    return window.deadbolt.on("tx:status", (s) => {
      if (s.hash !== waiting) return;
      setWaiting(null);
      if (s.status === "confirmed") void prepareSwap();
      else setErr("The approval failed on chain. Nothing was swapped.");
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting]);

  const sign = async () => {
    const r = await window.deadbolt.invoke("tx:sign", { id: step!.tx.id });
    if (!r.ok) return r.message;
    if (step!.kind === "approve") {
      setWaiting(r.hash);
      toast({ tone: "info", title: "Approval sent", sub: "The swap review opens once it confirms" });
    } else {
      toast({ tone: "info", title: "Swap sent", sub: step!.tx.title ?? "" });
      setAmount("");
      const off = window.deadbolt.on("tx:status", (s) => {
        if (s.hash !== r.hash) return;
        off();
        toast({ tone: s.status === "confirmed" ? "good" : "bad", title: s.status === "confirmed" ? "Swap confirmed" : "Swap failed on chain" });
        void refresh();
      });
    }
    setStep(null);
    return null;
  };

  const opts = (exclude: string) => tokens.filter((t) => t.address.toLowerCase() !== exclude.toLowerCase()).map((t) => ({ value: t.address, label: t.symbol, hint: t.balance && t.balance !== "0" ? amt(t.balance) : undefined, icon: <TokenIcon symbol={t.symbol} size={18} /> }));

  return (
    <>
      <PageHead label="Swap" title="Swap" sub="Trade one token for another on the same network. Deadbolt finds the best price across exchanges." />
      <div className="grid grid-cols-12 gap-12">
        <Card className="col-span-7 flex flex-col gap-8">
          <Field label="Network">
            <Select wide label="Network" value={chain} onChange={setChain} options={chains.map((x) => ({ value: x.id, label: x.name, icon: <TokenIcon symbol={x.symbol} size={18} /> }))} />
          </Field>
          <div className="bg-sunken p-8 shadow-[inset_0_0_0_1px_var(--color-border)]">
            <div className="mb-4 flex justify-between text-caption1 text-muted">
              <span>You pay</span>
              <button type="button" className="hover:text-ink" onClick={() => sellTok?.balance && setAmount(sell === native ? String(Math.max(0, Number(sellTok.balance) * 0.98)) : sellTok.balance)}>
                Balance {amt(sellTok?.balance ?? "0")}
              </button>
            </div>
            <div className="flex items-center gap-8">
              <div className="w-[176px] shrink-0">
                <Select label="Pay with" value={sell} onChange={setSell} options={opts(buy)} />
              </div>
              <div className="flex-1">
                <Input value={amount} onChange={(v) => setAmount(v.replace(/[^0-9.]/g, ""))} placeholder="0.00" large inputMode="decimal" />
              </div>
            </div>
            {sellPrice !== null && Number(amount) > 0 && <p className="mt-2 text-right text-caption1 text-muted">≈ {usd(Number(amount) * sellPrice)}</p>}
          </div>
          <div className="-my-4 flex justify-center">
            <button type="button" aria-label="Flip tokens" onClick={() => { setSell(buy); setBuy(sell); }} className="sq z-10 transition-transform duration-300 hover:rotate-180">
              <ISwap />
            </button>
          </div>
          <div className="bg-sunken p-8 shadow-[inset_0_0_0_1px_var(--color-border)]">
            <div className="mb-4 text-caption1 text-muted">You get (estimate)</div>
            <div className="flex items-center gap-8">
              <div className="w-[176px] shrink-0">
                <Select label="Receive" value={buy} onChange={setBuy} options={opts(sell)} />
              </div>
              <p className="pix tabular flex flex-1 items-center justify-end gap-6 text-title3 text-ink">
                {quoting && <Spinner size={12} />}
                {q ? amt(q.buy.amount) : "0.00"}
              </p>
            </div>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-caption1 text-muted">Max slippage</span>
            <Segmented size="sm" label="Max slippage" value={slip} onChange={setSlip} options={[{ value: "50", label: "0.5%" }, { value: "100", label: "1%" }, { value: "300", label: "3%" }]} />
          </div>
          {qErr && <Notice tone="warn" title="No quote">{qErr}</Notice>}
          {q?.lowBalance && <Notice tone="warn" title={`Not enough ${q.sell.symbol}`}>Lower the amount.</Notice>}
          {err && <Notice tone="bad" title="Can't swap this">{err}</Notice>}
          {waiting && (
            <p className="flex items-center gap-6 text-body1 text-soft">
              <Spinner size={12} /> Waiting for the approval to confirm…
            </p>
          )}
          <Btn size="lg" block disabled={!q || q.lowBalance || busy || !!waiting} onClick={() => void review()}>
            {busy ? "Preparing…" : q?.needsApproval ? `Approve ${q.sell.symbol}, then swap` : "Review swap"}
          </Btn>
        </Card>
        <Card className="col-span-5">
          <CardHead title="Quote" sub="Refreshes every 15 seconds" />
          <Row k="Rate" v={q ? `1 ${q.sell.symbol} = ${amt(String(Number(q.buy.amount) / Number(q.sell.amount)))} ${q.buy.symbol}` : "-"} />
          <Row k="You get at least" v={q ? `${amt(q.minBuy)} ${q.buy.symbol}` : "-"} />
          {q?.priceImpact !== null && q?.priceImpact !== undefined && <Row k="Price impact" v={`${q.priceImpact.toFixed(2)}%`} />}
          <Row k={`Deadbolt fee (${FEE_PCT}%)`} v={q ? (q.feeOff ? "None on this swap" : `${amt(q.fee)} ${q.feeSymbol}`) : "-"} />
          {q?.venueFee && Number(q.venueFee) > 0 && <Row k="0x fee (0.15%)" v={`${amt(q.venueFee)} ${q.feeSymbol}`} />}
          <Row k="Route" v={q ? `${q.via}: ${q.route || "direct"}` : "-"} />
          <div className="mt-12">
            <Notice tone="info" title="Every fee is shown before you sign">
              {q?.needsApproval ? `First you approve exactly ${amt(amount)} ${q.sell.symbol} for 0x (never unlimited), then you sign the swap.` : "The quote you review is the one you sign. If the price moves past your slippage, the swap cancels itself."}
            </Notice>
          </div>
        </Card>
      </div>
      {step && (
        <ReviewSheet
          open
          onClose={() => setStep(null)}
          title={step.kind === "approve" ? `Approve ${sellTok?.symbol}` : "Review swap"}
          rows={
            step.kind === "approve"
              ? [
                  ["Approve", `${amt(step.tx.amount)} ${step.tx.symbol}`],
                  ["For", "0x AllowanceHolder"],
                  ["Network", chainLabel(chain)],
                  ["Network fee", `≈ ${amt(step.tx.feeNative)} ${step.tx.feeSymbol}${step.tx.feeUsd !== null ? ` (${usd(step.tx.feeUsd, 4)})` : ""}`],
                ]
              : [
                  ["You pay", `${amt(amount)} ${sellTok?.symbol}`],
                  ["You get about", `${q ? amt(q.buy.amount) : "?"} ${buyTok?.symbol}`],
                  ["Network", chainLabel(chain)],
                  [`Deadbolt fee (${FEE_PCT}%)`, q?.feeOff ? "None" : `${q ? amt(q.fee) : "?"} ${q?.feeSymbol}`],
                  ["Network fee", `≈ ${amt(step.tx.feeNative)} ${step.tx.feeSymbol}${step.tx.feeUsd !== null ? ` (${usd(step.tx.feeUsd, 4)})` : ""}`],
                ]
          }
          checks={step.tx.checks}
          signLabel={step.kind === "approve" ? `Sign approval` : "Sign swap"}
          onSign={sign}
        />
      )}
    </>
  );
}
