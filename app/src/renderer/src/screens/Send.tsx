import { useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import type { PreparedView } from "@shared/ipc";
import { CHAINS, chainById } from "@shared/chains";
import { usd } from "../mock";
import { useStore } from "../store";
import { Btn } from "../ui/Btn";
import { IExternal } from "../ui/icons";
import { Address, Card, CardHead, CopyBtn, Field, Input, Notice, PageHead, Row, Select, Spinner, TokenIcon, useToast } from "../ui/kit";
import { ReviewSheet } from "../ui/Review";
import { amt, chainLabel } from "./Home";

const short = (a: string) => (a.length > 14 ? `${a.slice(0, 8)}…${a.slice(-6)}` : a);

export function useChains() {
  const { settings } = useStore();
  return CHAINS.filter((c) => !c.testnet || settings?.showTestnets);
}

export function Send() {
  const toast = useToast();
  const { current, portfolio, refresh } = useStore();
  const chains = useChains();
  const [chain, setChain] = useState("base");
  const [asset, setAsset] = useState<string>("native");
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [isMax, setIsMax] = useState(false);
  const [prep, setPrep] = useState<PreparedView | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState<{ hash: string; url: string; status: string; label: string } | null>(null);
  const c = chainById(chain)!;

  // what you hold on this network (native coin always listed)
  const owned = useMemo(() => {
    const held = (portfolio?.assets ?? []).filter((a) => a.chain === chain && !a.hidden);
    if (!held.some((a) => !a.address)) held.unshift({ chain, address: null, symbol: c.symbol, name: c.symbol, decimals: c.decimals, raw: "0", amount: "0", price: null, usd: null, change: null, custom: false, hidden: false });
    return held;
  }, [portfolio, chain, c]);
  const a = owned.find((x) => (x.address ?? "native") === asset) ?? owned[0];
  const from = c.kind === "solana" ? current?.sol : current?.evm;

  useEffect(() => {
    if (!sent) return;
    return window.deadbolt.on("tx:status", (s) => {
      if (s.hash !== sent.hash) return;
      setSent((x) => (x ? { ...x, status: s.status } : x));
      toast({ tone: s.status === "confirmed" ? "good" : "bad", title: s.status === "confirmed" ? "Confirmed" : "Failed on chain", sub: sent.label });
      void refresh();
    });
  }, [sent, toast, refresh]);

  const review = async () => {
    if (!current) return;
    setBusy(true);
    setErr(null);
    const r = await window.deadbolt.invoke("tx:prepare", { accountIndex: current.index, chain, to, asset: a.address, amount: isMax ? "max" : amount });
    setBusy(false);
    if (r.ok) setPrep(r.tx);
    else setErr(r.message);
  };

  const sign = async () => {
    const r = await window.deadbolt.invoke("tx:sign", { id: prep!.id });
    if (!r.ok) return r.message;
    const label = `${amt(prep!.amount)} ${prep!.symbol} to ${short(prep!.to)}`;
    setSent({ hash: r.hash, url: r.url, status: "pending", label });
    setPrep(null);
    setTo("");
    setAmount("");
    setIsMax(false);
    toast({ tone: "info", title: "Signed and sent", sub: `${label}. Waiting for the network…` });
    return null;
  };

  const ready = !!to.trim() && (isMax || Number(amount) > 0);

  return (
    <>
      <PageHead label="Send" title="Send" sub="Pick the network and asset, then who gets it. You'll review everything before you sign." />
      <div className="grid grid-cols-12 gap-12">
        <Card className="col-span-7 flex flex-col gap-12">
          <div className="grid grid-cols-2 gap-8">
            <Field label="Network">
              <Select wide label="Network" value={chain} onChange={(v) => { setChain(v); setAsset("native"); setErr(null); }} options={chains.map((x) => ({ value: x.id, label: x.name, icon: <TokenIcon symbol={x.symbol} size={18} /> }))} />
            </Field>
            <Field label="Asset">
              <Select wide label="Asset" value={a.address ?? "native"} onChange={(v) => { setAsset(v); setErr(null); }} options={owned.map((x) => ({ value: x.address ?? "native", label: `${x.symbol}${x.address ? "" : " (network coin)"}`, hint: amt(x.amount), icon: <TokenIcon symbol={x.symbol} size={18} /> }))} />
            </Field>
          </div>
          <Field label="To" htmlFor="to" help="Paste the address. Deadbolt checks it against the network you picked.">
            <Input id="to" value={to} onChange={(v) => { setTo(v); setErr(null); }} placeholder={c.kind === "solana" ? "Solana address" : "0x…"} mono />
          </Field>
          <Field label="Amount" htmlFor="amt" aside={<button type="button" className="text-caption1 text-brand-text hover:text-ink" onClick={() => { setIsMax(true); setAmount(""); }}>Max {amt(a.amount)}</button>}>
            <Input id="amt" value={isMax ? "Max (minus the network fee)" : amount} onChange={(v) => { setIsMax(false); setAmount(v.replace(/[^0-9.]/g, "")); setErr(null); }} placeholder="0.00" inputMode="decimal" large suffix={<span className="text-body1 text-muted">{a.symbol}</span>} />
          </Field>
          {a.price !== null && !isMax && Number(amount) > 0 && <p className="-mt-6 text-caption1 text-muted">≈ {usd(Number(amount) * a.price)}</p>}
          {err && <Notice tone="bad" title="Can't send this">{err}</Notice>}
          <div className="flex justify-end">
            <Btn size="lg" disabled={!ready || busy || !current} onClick={() => void review()}>
              {busy ? "Checking…" : "Review send"}
            </Btn>
          </div>
        </Card>
        <Card className="col-span-5 flex flex-col">
          <CardHead title="Sending from" />
          <Row k="Account" v={current?.name ?? "-"} />
          <Row k="Address" v={from ? <Address value={from} /> : "-"} />
          <Row k="Network" v={c.name} />
          <Row k="Balance" v={`${amt(a.amount)} ${a.symbol}`} />
          {sent ? (
            <div className="mt-12 flex flex-col gap-6 bg-sunken p-8 shadow-[inset_0_0_0_1px_var(--color-border)]">
              <p className="flex items-center gap-6 text-body1 text-ink">{sent.status === "pending" ? <Spinner size={12} /> : null} {sent.status === "pending" ? "Waiting for the network" : sent.status === "confirmed" ? "Confirmed" : "Failed on chain"}</p>
              <p className="text-caption1 text-muted">{sent.label}</p>
              <button type="button" onClick={() => window.open(sent.url)} className="flex items-center gap-4 self-start text-caption1 text-brand-text hover:text-ink">
                View on explorer <IExternal size={12} />
              </button>
            </div>
          ) : (
            <div className="mt-12">
              <Notice tone="info" title="You'll see every detail first">Deadbolt builds the transaction, simulates it, runs its checks, and only signs after you press Sign with your USB plugged in.</Notice>
            </div>
          )}
        </Card>
      </div>
      {prep && (
        <ReviewSheet
          open
          onClose={() => setPrep(null)}
          title="Review send"
          rows={[
            ["Amount", `${amt(prep.amount)} ${prep.symbol}`],
            ["From", `${current?.name} · ${short(prep.from)}`],
            ["To", <span key="to" className="mono selectable" title={prep.to}>{short(prep.to)}</span>],
            ["Network", chainLabel(prep.chain)],
            ["Network fee", `≈ ${amt(prep.feeNative)} ${prep.feeSymbol}${prep.feeUsd !== null ? ` (${usd(prep.feeUsd, prep.feeUsd < 0.01 ? 4 : 2)})` : ""}`],
          ]}
          note={prep.note}
          checks={prep.checks}
          signLabel={`Sign and send ${amt(prep.amount)} ${prep.symbol}`}
          onSign={sign}
          extra={<p className="mono selectable bg-sunken p-6 text-caption1 break-all text-soft">To {prep.to}</p>}
        />
      )}
    </>
  );
}

export function Receive() {
  const { current } = useStore();
  const chains = useChains();
  const [chain, setChain] = useState("base");
  const c = chainById(chain)!;
  const addr = (c.kind === "solana" ? current?.sol : current?.evm) ?? "";
  const [svg, setSvg] = useState("");
  useEffect(() => {
    if (addr) void QRCode.toString(addr, { type: "svg", margin: 0, errorCorrectionLevel: "M", color: { dark: "#0a0a0b", light: "#ffffff" } }).then(setSvg);
  }, [addr]);
  return (
    <>
      <PageHead label="Receive" title="Receive" sub="Share this address. Make sure the sender uses the same network." />
      <div className="grid grid-cols-12 gap-12">
        <Card className="col-span-7 min-w-0">
          <div className="flex gap-16">
            <div className="shrink-0 bg-white p-8">
              <div className="h-[184px] w-[184px] [&_svg]:h-full [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} aria-label={`QR code for ${addr}`} role="img" />
            </div>
            <div className="flex min-w-0 flex-col gap-8">
              <Field label="Network">
                <Select wide label="Network" value={chain} onChange={setChain} options={chains.map((x) => ({ value: x.id, label: x.name, icon: <TokenIcon symbol={x.symbol} size={18} /> }))} />
              </Field>
              <div>
                <p className="mb-4 text-caption1 font-medium text-soft">Your {c.name} address</p>
                <p className="mono selectable bg-sunken p-8 text-body2 break-all text-ink shadow-[inset_0_0_0_1px_var(--color-border)]">{addr}</p>
              </div>
              <div className="flex items-center gap-4 text-caption1 text-muted">
                <CopyBtn text={addr} label="Copy address" /> Copy address
              </div>
            </div>
          </div>
        </Card>
        <Card className="col-span-5 flex min-w-0 flex-col gap-8">
          <CardHead title="Before you share" />
          <Notice tone="warn" title={`Only send ${c.kind === "solana" ? "Solana" : "EVM"} assets here`}>
            {c.kind === "solana" ? "This address works on Solana only." : "This address is the same on every EVM network, but the sender must pick the network you expect."}
          </Notice>
          <p className="text-body1 text-soft">Receiving never needs your USB. Anyone can send to this address while Deadbolt is locked.</p>
        </Card>
      </div>
    </>
  );
}
