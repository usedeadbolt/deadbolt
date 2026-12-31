import { useEffect, useState } from "react";
import type { DappProposal, DappRequest } from "@shared/ipc";
import { useStore } from "../store";
import { Btn } from "./Btn";
import { IWarn } from "./icons";
import { Modal, Notice, Row, Select, Tag, useToast } from "./kit";

// Pop-ups for connected apps, shown over any screen: a connection request, and each signing request. Nothing is
// signed until Sign is pressed with the USB in; Reject always answers the app straight away.

const verifiedTag = (v: DappProposal["verified"]) =>
  v === "valid" ? <Tag tone="good">Verified</Tag> : v === "scam" ? <Tag tone="bad">Flagged as scam</Tag> : v === "invalid" ? <Tag tone="bad">Address mismatch</Tag> : <Tag tone="warn">Not verified</Tag>;

export function DappPrompts() {
  const toast = useToast();
  const { accounts, current, lock, askUnlock } = useStore();
  const [proposals, setProposals] = useState<DappProposal[]>([]);
  const [requests, setRequests] = useState<DappRequest[]>([]);
  const [acc, setAcc] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ack, setAck] = useState(false);

  useEffect(() => {
    const a = window.deadbolt.on("wc:proposal", (p) => setProposals((l) => [...l, p]));
    const b = window.deadbolt.on("wc:request", (r) => setRequests((l) => [...l, r]));
    const c = window.deadbolt.on("wc:error", (e) => toast({ tone: "bad", title: `${e.app}: request refused`, sub: e.message }));
    return () => {
      a();
      b();
      c();
    };
  }, [toast]);

  const p = proposals[0];
  const r = !p ? requests[0] : undefined;
  useEffect(() => {
    setErr(null);
    setAck(false);
    setAcc(String(current?.index ?? 0));
  }, [p?.id, r?.id, current?.index]);

  if (p) {
    const bad = p.verified === "scam" || p.verified === "invalid";
    const approve = async () => {
      setBusy(true);
      const res = await window.deadbolt.invoke("wc:approve", { id: p.id, accountIndex: Number(acc) });
      setBusy(false);
      if (!res.ok) return setErr(res.message);
      toast({ tone: "good", title: `Connected to ${p.name}` });
      setProposals((l) => l.slice(1));
    };
    const reject = () => {
      void window.deadbolt.invoke("wc:reject", { id: p.id });
      setProposals((l) => l.slice(1));
    };
    return (
      <Modal open onClose={reject} title="Connect an app?" width={480} footer={<><Btn variant="line" arrow={false} onClick={reject}>Reject</Btn><Btn variant={bad ? "danger" : "brand"} disabled={busy || (bad && !ack)} onClick={() => void approve()}>{busy ? "Connecting…" : "Connect"}</Btn></>}>
        <div className="flex flex-col gap-8">
          <div className="flex items-center justify-between gap-8">
            <div className="min-w-0">
              <p className="truncate text-body2 text-ink">{p.name}</p>
              <p className="mono truncate text-caption1 text-muted">{p.url}</p>
            </div>
            {verifiedTag(p.verified)}
          </div>
          {p.verified === "scam" && <Notice tone="bad" title="WalletConnect lists this site as malicious">Don't connect.</Notice>}
          {p.verified === "invalid" && <Notice tone="bad" title="The site doesn't match the app it claims to be">This is how phishing sites work. Check the address in your browser.</Notice>}
          {p.verified === "unknown" && <Notice tone="warn" title="This app couldn't be verified">Make sure you opened it from its real address.</Notice>}
          <Row k="Networks" v={p.chains.join(", ") || "None Deadbolt supports"} />
          {p.unsupported.length > 0 && <Row k="Not supported (skipped)" v={p.unsupported.join(", ")} />}
          {accounts.length > 1 && (
            <Row k="Account" v={<Select label="Account" value={acc} onChange={setAcc} options={accounts.map((a) => ({ value: String(a.index), label: a.name }))} />} />
          )}
          <p className="text-caption1 text-muted">Connecting only shares your address. The app can ask for signatures, and you'll review each one here.</p>
          {bad && (
            <label className="flex cursor-pointer items-center gap-6 text-body1 text-soft">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="h-[16px] w-[16px] accent-[var(--blue-40)]" />
              <IWarn size={14} className="text-bad" /> I understand the risk, connect anyway
            </label>
          )}
          {err && <Notice tone="bad" title={err} />}
        </div>
      </Modal>
    );
  }

  if (r) {
    const critical = r.checks.some((c) => c.level === "critical");
    const locked = lock !== "unlocked";
    const reject = () => {
      void window.deadbolt.invoke("wc:rejectRequest", { id: r.id });
      setRequests((l) => l.slice(1));
    };
    const sign = async () => {
      setBusy(true);
      setErr(null);
      const res = await window.deadbolt.invoke("wc:approveRequest", { id: r.id });
      setBusy(false);
      if (!res.ok) return setErr(res.message);
      toast({ tone: "good", title: r.kind === "tx" || r.kind === "sol-tx" ? "Signed and sent" : "Signed", sub: r.app.name });
      setRequests((l) => l.slice(1));
    };
    return (
      <Modal
        open
        onClose={reject}
        title={r.title}
        width={560}
        footer={
          <>
            <Btn variant="line" arrow={false} onClick={reject} disabled={busy}>Reject</Btn>
            {lock === "locked" ? <Btn onClick={() => askUnlock()}>Unlock to sign</Btn> : <Btn disabled={locked || busy || (critical && !ack)} onClick={() => void sign()} onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}>{locked ? "Plug in your USB to sign" : busy ? "Signing…" : "Sign"}</Btn>}
          </>
        }
      >
        <div className="flex flex-col gap-12">
          <div className="flex items-center justify-between gap-8">
            <div className="min-w-0">
              <p className="truncate text-body1 text-ink">{r.app.name}</p>
              <p className="mono truncate text-caption1 text-muted">{r.app.url}</p>
            </div>
            {verifiedTag(r.app.verified)}
          </div>
          <div>
            {r.rows.map(([k, v]) => <Row key={k} k={k} v={<span className="mono selectable break-all">{v}</span>} />)}
          </div>
          {r.message && (
            <div>
              <p className="label mb-4 text-muted">{r.kind === "typed" ? "Data" : "Message"}</p>
              <pre className="mono selectable scroll max-h-[200px] bg-sunken p-8 text-caption1 whitespace-pre-wrap break-all text-soft shadow-[inset_0_0_0_1px_var(--color-border)]">{r.message}</pre>
            </div>
          )}
          <div className="flex flex-col gap-4">
            <p className="label text-muted">Checks</p>
            {r.checks.map((c) => (c.level === "ok" ? <div key={c.title} className="flex items-center gap-6 text-body1 text-soft"><Tag tone="good">OK</Tag> {c.title}</div> : <Notice key={c.title} tone={c.level === "critical" ? "bad" : "warn"} title={c.level === "critical" ? `Critical: ${c.title}` : c.title}>{c.sub}</Notice>))}
          </div>
          {critical && (
            <label className="flex cursor-pointer items-center gap-6 text-body1 text-soft">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="h-[16px] w-[16px] accent-[var(--blue-40)]" />
              <IWarn size={14} className="text-bad" /> I understand, sign anyway
            </label>
          )}
          {requests.length > 1 && <p className="text-caption1 text-muted">{requests.length - 1} more request{requests.length > 2 ? "s" : ""} waiting after this one.</p>}
          {err && <Notice tone="bad" title="Not signed">{err}</Notice>}
        </div>
      </Modal>
    );
  }
  return null;
}
