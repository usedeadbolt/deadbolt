import { useEffect, useState, type ReactNode } from "react";
import type { Check } from "@shared/ipc";
import { useStore } from "../store";
import { Btn } from "./Btn";
import { IWarn } from "./icons";
import { Modal, Notice, Row, Tag } from "./kit";

export type { Check };

// The review sheet every signature goes through: what is being signed, the checks, and Sign. Sign stays disabled
// while signing is locked, and a critical warning needs an explicit "I understand" first (HIG: no irreversible
// action without a clear confirm step). Enter never signs.
export function ReviewSheet({
  open,
  onClose,
  title,
  rows,
  checks,
  signLabel,
  onSign,
  extra,
  note,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  rows: [ReactNode, ReactNode][];
  checks: Check[];
  signLabel: string;
  onSign: () => Promise<string | null | void> | void; // returns an error message to show, if any
  extra?: ReactNode;
  note?: string | null;
}) {
  const { lock, askUnlock } = useStore();
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!open) {
      setAck(false);
      setErr(null);
      setBusy(false);
    }
  }, [open]);
  const critical = checks.some((c) => c.level === "critical");
  const locked = lock !== "unlocked";
  const sign = async () => {
    setBusy(true);
    setErr(null);
    const e = await onSign();
    setBusy(false);
    if (e) setErr(e);
  };
  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      title={title}
      width={520}
      footer={
        <>
          <Btn variant="line" arrow={false} onClick={onClose} disabled={busy}>
            Cancel
          </Btn>
          {lock === "locked" ? (
            <Btn onClick={() => askUnlock()}>Unlock to sign</Btn>
          ) : (
            <Btn disabled={locked || busy || (critical && !ack)} onClick={() => void sign()} onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}>
              {locked ? "Plug in your USB to sign" : busy ? "Signing…" : signLabel}
            </Btn>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-12">
        <div>
          {rows.map(([k, v], i) => (
            <Row key={i} k={k} v={v} strong={i === 0} />
          ))}
        </div>
        {extra}
        {note && <Notice tone="info" title={note} />}
        <div className="flex flex-col gap-4">
          <p className="label text-muted">Checks</p>
          {checks.map((c) =>
            c.level === "ok" ? (
              <div key={c.title} className="flex items-center gap-6 text-body1 text-soft">
                <Tag tone="good">OK</Tag> {c.title}
              </div>
            ) : (
              <Notice key={c.title} tone={c.level === "critical" ? "bad" : "warn"} title={c.level === "critical" ? `Critical: ${c.title}` : c.title}>
                {c.sub}
              </Notice>
            ),
          )}
          <p className="text-caption1 text-muted">These checks bring possible problems into view. They don't promise an address or contract is safe.</p>
        </div>
        {critical && (
          <label className="flex cursor-pointer items-center gap-6 text-body1 text-soft">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="h-[16px] w-[16px] accent-[var(--blue-40)]" />
            <IWarn size={14} className="text-bad" /> I understand, continue anyway
          </label>
        )}
        {err && <Notice tone="bad" title="Not sent">{err}</Notice>}
      </div>
    </Modal>
  );
}
