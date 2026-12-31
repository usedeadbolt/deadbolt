import { useCallback, useEffect, useState } from "react";
import type { Approval, DappSession, PreparedView } from "@shared/ipc";
import { usd } from "../mock";
import { ReviewSheet } from "../ui/Review";
import { IconBtn } from "../ui/Btn";
import { IRefresh } from "../ui/icons";
import { Notice, Skeleton, Spinner, useToast } from "../ui/kit";
import { chainLabel } from "./Home";
import { useStore } from "../store";
import { Btn } from "../ui/Btn";
import { ILink, IQr } from "../ui/icons";
import { Card, CardHead, Empty, Field, Input, PageHead, Tag, TokenIcon } from "../ui/kit";

export function Approvals() {
  const { current, settings, lock, askUnlock } = useStore();
  const toast = useToast();
  const [data, setData] = useState<{ items: Approval[]; fullScan: string[]; failed: string[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [prep, setPrep] = useState<{ tx: PreparedView; a: Approval } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!current) return;
    setLoading(true);
    const r = await window.deadbolt.invoke("approvals:list", { evm: current.evm, sol: current.sol, testnets: !!settings?.showTestnets });
    setLoading(false);
    if (r.ok) setData({ items: r.items, fullScan: r.fullScan, failed: r.failed });
    else setErr(r.message);
  }, [current, settings?.showTestnets]);
  useEffect(() => {
    void load();
    return window.deadbolt.on("tx:status", () => void load());
  }, [load]);

  const revoke = async (a: Approval) => {
    if (lock !== "unlocked") return lock === "locked" ? askUnlock() : toast({ tone: "info", title: "Plug in your USB first" });
    setBusyKey(a.chain + a.token + a.spender);
    const r = await window.deadbolt.invoke("approvals:prepareRevoke", { accountIndex: current!.index, approval: a });
    setBusyKey(null);
    if (r.ok) setPrep({ tx: r.tx, a });
    else toast({ tone: "bad", title: "Can't revoke this", sub: r.message });
  };
  const sign = async () => {
    const r = await window.deadbolt.invoke("tx:sign", { id: prep!.tx.id });
    if (!r.ok) return r.message;
    toast({ tone: "info", title: "Revoke sent", sub: "The list updates once the network confirms it" });
    setPrep(null);
    return null;
  };
  const evmScanned = (data?.fullScan ?? []).map(chainLabel);

  return (
    <>
      <PageHead
        label="Approvals"
        title="Approvals"
        sub="Apps you've let spend your tokens. Revoke any you no longer use."
        action={
          <IconBtn label="Refresh approvals" onClick={() => void load()} disabled={loading}>
            {loading ? <Spinner size={12} /> : <IRefresh />}
          </IconBtn>
        }
      />
      {err && <div className="mb-12"><Notice tone="warn" title="Couldn't load approvals">{err}</Notice></div>}
      <Card pad={false}>
        {!data ? (
          <div className="flex flex-col gap-6 p-12">{[0, 1, 2].map((i) => <Skeleton key={i} h={48} />)}</div>
        ) : data.items.length === 0 ? (
          <Empty title="No open approvals found" sub="When you approve an app to spend a token, it shows up here so you can take it back." />
        ) : (
          <table className="w-full text-body1">
            <thead>
              <tr className="label text-left text-muted">
                <th className="px-12 pt-8 pb-4 font-normal">Token</th>
                <th className="pt-8 pb-4 font-normal">Spender</th>
                <th className="pt-8 pb-4 font-normal">Network</th>
                <th className="pt-8 pb-4 text-right font-normal">Allowed</th>
                <th className="px-12 pt-8 pb-4" />
              </tr>
            </thead>
            <tbody>
              {data.items.map((a) => (
                <tr key={a.chain + a.token + a.spender} className="h-[56px] border-t border-line transition-colors hover:bg-hover">
                  <td className="px-12">
                    <span className="flex items-center gap-6">
                      <TokenIcon symbol={a.symbol} size={24} /> {a.symbol}
                    </span>
                  </td>
                  <td className="text-soft">
                    <span className="block">{a.spenderName ?? "Unknown contract"}</span>
                    <span className="mono block text-caption1 text-muted">{a.spender.slice(0, 8)}…{a.spender.slice(-6)}</span>
                  </td>
                  <td className="text-soft">{chainLabel(a.chain)}</td>
                  <td className="text-right">{a.unlimited ? <Tag tone="warn">Unlimited</Tag> : <span className="mono tabular">{a.amount}</span>}</td>
                  <td className="px-12 text-right">
                    <Btn size="sm" variant="line" arrow={false} disabled={busyKey === a.chain + a.token + a.spender} onClick={() => void revoke(a)}>
                      {busyKey === a.chain + a.token + a.spender ? "Checking…" : "Revoke"}
                    </Btn>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <p className="mt-8 max-w-[90ch] text-caption1 text-muted">
        {evmScanned.length ? `Full history checked on ${evmScanned.join(", ")}. ` : ""}On other networks Deadbolt checks your tokens against well-known apps (Permit2, Uniswap, 0x, 1inch, Aave and more) and every contract you've used from Deadbolt, so an approval to an unusual contract may not show.
      </p>
      {prep && (
        <ReviewSheet
          open
          onClose={() => setPrep(null)}
          title="Review revoke"
          rows={[
            ["Revoke", `${prep.a.symbol} for ${prep.a.spenderName ?? "unknown contract"}`],
            ["Network", chainLabel(prep.tx.chain)],
            ["Spender", <span key="s" className="mono">{prep.a.spender.slice(0, 8)}…{prep.a.spender.slice(-6)}</span>],
            ["Network fee", `≈ ${prep.tx.feeNative} ${prep.tx.feeSymbol}${prep.tx.feeUsd !== null ? ` (${usd(prep.tx.feeUsd, 4)})` : ""}`],
          ]}
          checks={prep.tx.checks}
          signLabel="Sign revoke"
          onSign={sign}
        />
      )}
    </>
  );
}

export function Dapps() {
  const toast = useToast();
  const [uri, setUri] = useState("");
  const [sessions, setSessions] = useState<DappSession[] | null>(null);
  const [busy, setBusy] = useState<null | "pair" | "screen" | "clip">(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    void window.deadbolt.invoke("wc:sessions").then(setSessions);
    return window.deadbolt.on("wc:sessions", setSessions);
  }, []);
  const pair = async (u: string) => {
    setBusy("pair");
    setErr(null);
    const r = await window.deadbolt.invoke("wc:pair", { uri: u });
    setBusy(null);
    if (r.ok) {
      setUri("");
      toast({ tone: "info", title: "Link accepted", sub: "The app's connection request will pop up in a moment" });
    } else setErr(r.message);
  };
  const fromScreen = async () => {
    setBusy("screen");
    setErr(null);
    const r = await window.deadbolt.invoke("wc:fromScreen");
    setBusy(null);
    if (!r.ok) return setErr(r.message);
    if (!r.uri) return setErr("No WalletConnect QR code on your screen. Open the app's WalletConnect option so its QR code is showing, then try again.");
    await pair(r.uri);
  };
  const fromClip = async () => {
    setBusy("clip");
    const r = await window.deadbolt.invoke("wc:fromClipboard");
    setBusy(null);
    if (!r.uri) return setErr("There's no WalletConnect link on your clipboard. In the app, choose WalletConnect, then copy the link.");
    await pair(r.uri);
  };
  return (
    <>
      <PageHead label="Connected apps" title="Connected apps" sub="Use Uniswap, Jupiter and other apps through WalletConnect. Every request comes here for review." />
      <div className="grid grid-cols-12 gap-12">
        <Card className="col-span-5 flex flex-col gap-8">
          <CardHead title="Connect an app" sub="On the app's site, choose WalletConnect" />
          <Btn block onClick={() => void fromScreen()} disabled={!!busy} icon={<IQr size={14} />}>{busy === "screen" ? "Looking for the QR code…" : "Read the QR code on my screen"}</Btn>
          <Btn block variant="line" onClick={() => void fromClip()} disabled={!!busy}>{busy === "clip" ? "Reading…" : "Paste the link I copied"}</Btn>
          <Field label="Or paste the link here" htmlFor="wc">
            <Input id="wc" value={uri} onChange={(v) => { setUri(v); setErr(null); }} placeholder="wc:…" mono />
          </Field>
          <Btn variant="line" disabled={!uri.trim().startsWith("wc:") || !!busy} onClick={() => void pair(uri)}>{busy === "pair" ? "Connecting…" : "Connect"}</Btn>
          {err && <Notice tone="warn" title={err} />}
          <p className="text-caption1 text-muted">Connecting shares your address with the app. Signing anything still needs your USB and a review here.</p>
        </Card>
        <Card pad={false} className="col-span-7">
          <div className="p-12 pb-4">
            <CardHead title="Connected" />
          </div>
          {!sessions ? (
            <div className="p-12 pt-0"><Skeleton h={48} /></div>
          ) : sessions.length === 0 ? (
            <Empty art={<ILink size={24} className="text-muted" />} title="No apps connected" sub="Connect one with the buttons on the left." />
          ) : (
            <ul>
              {sessions.map((d) => (
                <li key={d.topic} className="flex h-[64px] items-center gap-8 border-t border-line px-12">
                  <span className="grid h-[32px] w-[32px] place-items-center bg-overlay text-soft"><ILink size={14} /></span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-body1 text-ink">{d.name}</p>
                    <p className="truncate text-caption1 text-muted">{d.url.replace(/^https?:\/\//, "")} · {d.chains.join(", ")}</p>
                  </div>
                  <Btn size="sm" variant="line" arrow={false} onClick={() => void window.deadbolt.invoke("wc:disconnect", { topic: d.topic })}>Disconnect</Btn>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
