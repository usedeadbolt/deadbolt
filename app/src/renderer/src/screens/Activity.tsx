import { useCallback, useEffect, useState } from "react";
import type { ActivityItem } from "@shared/ipc";
import { useStore } from "../store";
import { Btn, IconBtn } from "../ui/Btn";
import { IExternal, IPerps, IReceive, IRefresh, ISend, ISettings, ISwap } from "../ui/icons";
import { Card, Empty, Notice, PageHead, Segmented, Skeleton, Spinner, Tag } from "../ui/kit";
import { chainLabel } from "./Home";

const ICON = { send: <ISend size={14} />, receive: <IReceive size={14} />, swap: <ISwap size={14} />, perp: <IPerps size={14} />, contract: <ISettings size={14} /> };

const when = (t: number) => {
  if (!t) return "";
  const d = new Date(t), now = new Date();
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return `Today, ${time}`;
  const y = new Date(now.getTime() - 86_400_000);
  if (d.toDateString() === y.toDateString()) return `Yesterday, ${time}`;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
};

// one shared copy per account, so Home and Activity don't each fetch it
const cache = new Map<string, { items: ActivityItem[]; failed: string[]; at: number }>();

export function useActivity() {
  const { current, settings } = useStore();
  const key = current ? `${current.evm}|${current.sol}|${settings?.showTestnets ? 1 : 0}` : "";
  const [data, setData] = useState(cache.get(key) ?? null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!current) return;
    setLoading(true);
    const r = await window.deadbolt.invoke("activity:list", { evm: current.evm, sol: current.sol, testnets: !!settings?.showTestnets });
    setLoading(false);
    if (r.ok) {
      const v = { items: r.items, failed: r.failed, at: Date.now() };
      cache.set(key, v);
      setData(v);
      setErr(null);
    } else setErr(r.message);
  }, [current, settings?.showTestnets, key]);
  useEffect(() => {
    setData(cache.get(key) ?? null);
    const c = cache.get(key);
    if (!c || Date.now() - c.at > 30_000) void load();
    // a send or swap changing status refreshes the list
    return window.deadbolt.on("tx:status", () => void load());
  }, [key, load]);
  return { data, loading, err, load };
}

export function ActivityRow({ t, compact = false }: { t: ActivityItem; compact?: boolean }) {
  const tone = t.status === "confirmed" ? "good" : t.status === "pending" ? "warn" : "bad";
  return (
    <li className={`flex items-center gap-8 border-b border-line last:border-0 ${compact ? "py-6" : "h-[64px] px-12 transition-colors hover:bg-hover"} ${t.spam ? "opacity-50" : ""}`}>
      <span className={`grid h-[32px] w-[32px] shrink-0 place-items-center bg-overlay ${t.kind === "receive" ? "text-good" : "text-soft"}`}>{ICON[t.kind]}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-body1 text-ink" title={t.title}>{t.title}</p>
        <p className="truncate text-caption1 text-muted">
          {chainLabel(t.chain)} · {when(t.at)}
          {!compact && t.counterparty ? ` · ${t.kind === "receive" ? "from" : "to"} ${t.counterparty.slice(0, 6)}…${t.counterparty.slice(-4)}` : ""}
        </p>
      </div>
      {t.spam && !compact && <Tag tone="warn">Likely spam</Tag>}
      <Tag tone={tone}>{t.status === "confirmed" ? "Confirmed" : t.status === "pending" ? "Pending" : "Failed"}</Tag>
      {!compact && (
        <button type="button" onClick={() => window.open(t.url)} aria-label="View on explorer" title="View on explorer" className="sq sq-sm">
          <IExternal size={14} />
        </button>
      )}
    </li>
  );
}

export function Activity() {
  const [f, setF] = useState<"all" | "send" | "receive" | "swap" | "contract">("all");
  const [spam, setSpam] = useState(false);
  const { data, loading, err, load } = useActivity();
  const all = data?.items ?? [];
  const list = all.filter((t) => (f === "all" || t.kind === f) && (spam || !t.spam));
  const spamCount = all.filter((t) => t.spam && (f === "all" || t.kind === f)).length;
  return (
    <>
      <PageHead
        label="Activity"
        title="Activity"
        sub="What this account sent, received and swapped, on every network."
        action={
          <>
            <Segmented label="Filter" value={f} onChange={setF} options={[{ value: "all", label: "All" }, { value: "send", label: "Sent" }, { value: "receive", label: "Received" }, { value: "swap", label: "Swaps" }, { value: "contract", label: "Other" }]} />
            <IconBtn label="Refresh activity" onClick={() => void load()} disabled={loading}>
              {loading ? <Spinner size={12} /> : <IRefresh />}
            </IconBtn>
          </>
        }
      />
      {err && <div className="mb-12"><Notice tone="warn" title="Couldn't load activity">{err}</Notice></div>}
      {!!data?.failed.length && <div className="mb-12"><Notice tone="warn" title="Some networks didn't answer">{data.failed.map(chainLabel).join(", ")}</Notice></div>}
      <Card pad={false}>
        {!data ? (
          <div className="flex flex-col gap-6 p-12">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} h={48} />)}</div>
        ) : list.length === 0 ? (
          <Empty title="No activity yet" sub="Sends, receives and swaps on any network show up here." />
        ) : (
          <ul>
            {list.map((t) => (
              <ActivityRow key={t.id} t={t} />
            ))}
          </ul>
        )}
        {spamCount > 0 && (
          <div className="border-t border-line p-6">
            <Btn variant="ghost" size="sm" arrow={false} onClick={() => setSpam((s) => !s)}>
              {spam ? `Hide ${spamCount} likely spam` : `Show ${spamCount} likely spam`}
            </Btn>
          </div>
        )}
      </Card>
    </>
  );
}
