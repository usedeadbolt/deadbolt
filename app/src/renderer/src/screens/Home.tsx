import { useEffect, useState } from "react";
import type { Asset, SlotInfo, TokenPreview } from "@shared/ipc";
import { CHAINS as ALL, chainById } from "@shared/chains";
import { usd } from "../mock";
import { useStore } from "../store";
import { PixelBand } from "../fx/pixel-band";
import { Rise } from "../fx/text-fx";
import { Btn, IconBtn } from "../ui/Btn";
import { IEye, IPlus, IReceive, IRefresh, ISend, ISwap } from "../ui/icons";
import { Address, Card, CardHead, Empty, Field, Input, Label, Modal, Notice, Select, Skeleton, Spinner, Tag, TokenIcon, useToast } from "../ui/kit";
import { ActivityRow, useActivity } from "./Activity";

const ago = (t: number) => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
};
// amounts: up to 6 significant digits, thousands separated
export const amt = (s: string) => {
  const n = Number(s);
  if (!Number.isFinite(n)) return s;
  if (n === 0) return "0";
  if (n < 0.000001) return "<0.000001";
  return n.toLocaleString("en-US", { maximumSignificantDigits: n >= 1000 ? 10 : 6, maximumFractionDigits: 6 });
};
export const chainLabel = (id: string) => chainById(id)?.name ?? id;

export function Home() {
  const { go, current, chain, portfolio, loading, loadError, refresh, settings } = useStore();
  const [showHidden, setShowHidden] = useState(false);
  const [adding, setAdding] = useState(false);
  const [slots, setSlots] = useState<SlotInfo[]>([]);
  const { data: act } = useActivity();
  const recent = (act?.items ?? []).filter((t) => !t.spam).slice(0, 5);
  useEffect(() => {
    void window.deadbolt.invoke("usb:slots").then(setSlots);
  }, []);

  const all = (portfolio?.assets ?? []).filter((a) => chain === "all" || a.chain === chain);
  const shown = all.filter((a) => !a.hidden);
  const hidden = all.filter((a) => a.hidden);
  const total = shown.reduce((s, a) => s + (a.usd ?? 0), 0);
  const partial = shown.some((a) => a.usd === null) || !!portfolio?.failed.length;
  const first = !portfolio && loading;

  return (
    <div className="grid grid-cols-12 gap-12">
      {/* balance: the pixel band breaks off under the number */}
      <Card pad={false} className="col-span-8 overflow-hidden">
        <div className="p-12 pb-0">
          <div className="flex items-center justify-between gap-8">
            <Label text={chain === "all" ? "Total on all networks" : `Total on ${chainLabel(chain)}`} />
            <div className="flex items-center gap-6">
              {partial && <Tag tone="warn">Partial total</Tag>}
              <IconBtn label="Refresh balances" size="sm" onClick={() => void refresh()} disabled={loading}>
                {loading ? <Spinner size={12} /> : <IRefresh size={14} />}
              </IconBtn>
            </div>
          </div>
          <p className="pix tabular mt-8 text-large text-ink">{first ? <Skeleton w={260} h={44} /> : <Rise>{usd(total)}</Rise>}</p>
          <div className="mt-4 flex flex-wrap items-center gap-8 text-caption1 text-muted">
            <span>{current?.name}</span>
            {current && <Address value={current.evm} />}
            {portfolio && <span>Prices from {ago(portfolio.pricedAt)}</span>}
          </div>
          <div className="mt-12 flex gap-6">
            <Btn icon={<ISend size={14} />} onClick={() => go("send")}>
              Send
            </Btn>
            <Btn variant="line" icon={<IReceive size={14} />} onClick={() => go("receive")}>
              Receive
            </Btn>
            <Btn variant="line" icon={<ISwap size={14} />} onClick={() => go("swap")}>
              Swap
            </Btn>
          </div>
        </div>
        <PixelBand height={96} edge="top" className="mt-12" />
      </Card>

      <Card className="col-span-4 flex flex-col">
        <CardHead title="Protection" sub="What guards this wallet right now" />
        <ul className="flex flex-1 flex-col gap-6 text-body1">
          {(
            [
              ["USB key", slots.length ? "Paired" : "…", "good"],
              ["Backup USB", slots.length > 1 ? "Paired" : "Not paired", slots.length > 1 ? "good" : "warn"],
              ["Auto-lock", settings ? `After ${settings.autoLockMin} min` : "…", "good"],
              ["Recovery phrase", "Written down at setup", "good"],
            ] as const
          ).map(([k, v, t]) => (
            <li key={k} className="flex items-center justify-between border-b border-line pb-6 last:border-0">
              <span className="text-soft">{k}</span>
              <Tag tone={t}>{v}</Tag>
            </li>
          ))}
        </ul>
        <Btn variant="ghost" size="sm" className="mt-8 self-start" onClick={() => go("settings")}>
          Manage security
        </Btn>
      </Card>

      <Card pad={false} className="col-span-8">
        <div className="p-12 pb-6">
          <CardHead title="Assets" sub="Identified by network and contract, not by ticker" action={<Btn variant="ghost" size="sm" icon={<IPlus size={12} />} onClick={() => setAdding(true)}>Add token</Btn>} />
          {loadError && <Notice tone="warn" title="Couldn't refresh balances">{loadError}</Notice>}
          {!!portfolio?.failed.length && <Notice tone="warn" title="Some networks didn't answer">{portfolio.failed.map(chainLabel).join(", ")}. Their balances aren't in the total.</Notice>}
        </div>
        {first ? (
          <div className="flex flex-col gap-6 px-12 pb-12">{[0, 1, 2, 3].map((i) => <Skeleton key={i} h={40} />)}</div>
        ) : shown.length === 0 ? (
          <Empty title="Nothing here yet" sub="Send crypto to your address and it shows up here. Receiving never needs your USB." action={<Btn size="sm" onClick={() => go("receive")}>Show my address</Btn>} />
        ) : (
          <AssetTable assets={shown} />
        )}
        {hidden.length > 0 && (
          <div className="border-t border-line">
            <button type="button" onClick={() => setShowHidden((s) => !s)} className="flex h-[48px] w-full items-center gap-6 px-12 text-caption1 text-muted transition-colors hover:text-ink">
              <IEye size={14} /> {showHidden ? "Hide" : "Show"} {hidden.length} hidden token{hidden.length === 1 ? "" : "s"} (no price, or hidden by you)
            </button>
            {showHidden && <AssetTable assets={hidden} hiddenList />}
          </div>
        )}
      </Card>

      <Card className="col-span-4">
        <CardHead title="Recent activity" action={<Btn variant="ghost" size="sm" onClick={() => go("activity")}>All</Btn>} />
        {!act ? (
          <div className="flex flex-col gap-6">{[0, 1, 2].map((i) => <Skeleton key={i} h={40} />)}</div>
        ) : recent.length === 0 ? (
          <p className="py-12 text-body1 text-muted">Nothing yet.</p>
        ) : (
          <ul>
            {recent.map((t) => (
              <ActivityRow key={t.id} t={t} compact />
            ))}
          </ul>
        )}
      </Card>
      {adding && <AddToken onClose={() => setAdding(false)} />}
    </div>
  );
}

function AssetTable({ assets, hiddenList = false }: { assets: Asset[]; hiddenList?: boolean }) {
  const { refresh } = useStore();
  const hide = async (a: Asset, h: boolean) => {
    await window.deadbolt.invoke("tokens:hide", { chain: a.chain, address: a.address!, hide: h });
    void refresh();
  };
  return (
    <table className="w-full text-body1">
      {!hiddenList && (
        <thead>
          <tr className="label text-left text-muted">
            <th className="px-12 pb-4 font-normal">Asset</th>
            <th className="pb-4 font-normal">Network</th>
            <th className="pb-4 text-right font-normal">Amount</th>
            <th className="px-12 pb-4 text-right font-normal">Value</th>
            <th className="w-[48px]" />
          </tr>
        </thead>
      )}
      <tbody>
        {assets.map((a) => (
          <tr key={`${a.chain}:${a.address ?? "native"}`} className={`group h-[56px] border-t border-line transition-colors hover:bg-hover ${hiddenList ? "opacity-60" : ""}`}>
            <td className="px-12">
              <span className="flex items-center gap-6">
                <TokenIcon symbol={a.symbol} size={28} />
                <span className="min-w-0">
                  <span className="block max-w-[200px] truncate text-ink">{a.name}</span>
                  <span className="mono block text-caption1 text-muted" title={a.address ?? "Native coin"}>
                    {a.symbol}
                    {a.address ? ` · ${a.address.slice(0, 6)}…${a.address.slice(-4)}` : ""}
                  </span>
                </span>
              </span>
            </td>
            <td className="text-soft">{chainLabel(a.chain)}</td>
            <td className="mono tabular text-right text-soft">{amt(a.amount)}</td>
            <td className="px-12 text-right">
              <span className={`mono tabular block ${a.usd === null ? "text-muted" : "text-ink"}`}>{a.usd === null ? "No price" : usd(a.usd)}</span>
              {a.change !== null && <span className={`mono tabular block text-caption1 ${a.change >= 0 ? "text-good" : "text-bad"}`}>{a.change >= 0 ? "+" : ""}{a.change.toFixed(1)}%</span>}
            </td>
            <td className="pr-6">
              {a.address && (
                <button type="button" onClick={() => void hide(a, !hiddenList)} className="text-caption1 text-muted opacity-0 transition-opacity group-hover:opacity-100 hover:text-ink focus-visible:opacity-100">
                  {hiddenList ? "Show" : "Hide"}
                </button>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function AddToken({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const { refresh, settings } = useStore();
  const [chain, setChain] = useState("ethereum");
  const [addr, setAddr] = useState("");
  const [p, setP] = useState<TokenPreview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const look = async () => {
    setBusy(true);
    setErr(null);
    const r = await window.deadbolt.invoke("tokens:preview", { chain, address: addr });
    setBusy(false);
    if (r.ok) setP(r.token);
    else setErr(r.message);
  };
  const add = async () => {
    await window.deadbolt.invoke("tokens:add", { chain, address: p!.address });
    toast({ tone: "good", title: `${p!.symbol} added`, sub: `Deadbolt now watches it on ${chainLabel(chain)}` });
    onClose();
    void refresh();
  };
  return (
    <Modal open onClose={onClose} title="Add a token" footer={p ? <Btn onClick={add}>{`Add ${p.symbol}`}</Btn> : <Btn disabled={!addr || busy} onClick={look}>{busy ? "Reading…" : "Look up token"}</Btn>}>
      <div className="flex flex-col gap-8">
        <Field label="Network">
          <Select wide label="Network" value={chain} onChange={(c) => { setChain(c); setP(null); }} options={ALL.filter((c) => !c.testnet || settings?.showTestnets).map((c) => ({ value: c.id, label: c.name, icon: <TokenIcon symbol={c.symbol} size={18} /> }))} />
        </Field>
        <Field label={chain.startsWith("solana") ? "Mint address" : "Contract address"} htmlFor="ta" error={err ?? undefined} help="Paste it from the token's official site or a block explorer.">
          <Input id="ta" value={addr} onChange={(v) => { setAddr(v); setP(null); }} mono placeholder={chain.startsWith("solana") ? "Mint…" : "0x…"} />
        </Field>
        {p && (
          <div className="flex flex-col gap-2 bg-sunken p-8 shadow-[inset_0_0_0_1px_var(--color-border)]">
            <p className="text-body1 text-ink">{p.name}</p>
            <p className="mono text-caption1 text-muted">Symbol {p.symbol} · Decimals {p.decimals}</p>
          </div>
        )}
        <p className="text-caption1 text-muted">Removing a token later only stops Deadbolt watching it. Your balance stays on chain.</p>
      </div>
    </Modal>
  );
}
