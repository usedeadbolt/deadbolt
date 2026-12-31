import { useCallback, useEffect, useState } from "react";
import type { Settings as S, SlotInfo, UpdateState } from "@shared/ipc";
import { useStore } from "../store";
import { Btn } from "../ui/Btn";
import { IEye, IPlus, IUsb } from "../ui/icons";
import { LockStatus } from "../ui/LockBolt";
import { Card, CardHead, Field, Input, Modal, Notice, PageHead, QA, Row, Select, Tag, Toggle, useToast } from "../ui/kit";
import { PickUsb, strength } from "./Setup";

const when = (t: number) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

export function Settings() {
  const { lock, minutesLeft, setSetupMode, askUnlock } = useStore();
  const toast = useToast();
  const [slots, setSlots] = useState<SlotInfo[]>([]);
  const [st, setSt] = useState<S | null>(null);
  const [modal, setModal] = useState<null | "backup" | "password" | "phrase" | "reset" | { remove: SlotInfo }>(null);
  const unlocked = lock === "unlocked";

  const load = useCallback(() => {
    void window.deadbolt.invoke("usb:slots").then(setSlots);
    void window.deadbolt.invoke("settings:get").then(setSt);
  }, []);
  useEffect(() => {
    load();
    return window.deadbolt.on("lock:state", load);
  }, [load]);

  const { setSettings } = useStore();
  const set = async (p: Partial<S>) => {
    const s = await window.deadbolt.invoke("settings:set", p);
    setSt(s);
    setSettings(s);
  };
  const needUnlock = (fn: () => void) => () => (unlocked ? fn() : lock === "locked" ? askUnlock() : toast({ tone: "info", title: "Plug in your USB first" }));

  return (
    <>
      <PageHead label="Settings" title="Settings" sub="Your USB keys, auto-lock, password and recovery." />
      <div className="grid grid-cols-12 gap-12">
        <Card className="col-span-7 flex flex-col gap-12">
          <CardHead title="USB keys" sub="Any paired USB unlocks signing with your password" action={<Btn size="sm" icon={<IPlus size={12} />} onClick={needUnlock(() => setModal("backup"))}>Pair a USB</Btn>} />
          <div className="flex flex-col gap-4">
            {slots.map((s) => (
              <div key={s.usbId} className="flex items-center gap-8 bg-sunken p-8 shadow-[inset_0_0_0_1px_var(--color-border)]">
                <IUsb size={20} className={s.plugged ? "text-brand-text" : "text-muted"} />
                <div className="flex-1">
                  <p className="flex items-center gap-6 text-body1 text-ink">
                    {s.label} {s.plugged && <Tag tone="brand">Plugged in{s.letter ? ` (${s.letter}:)` : ""}</Tag>}
                  </p>
                  <p className="text-caption1 text-muted">Paired {when(s.added)}</p>
                </div>
                <Btn size="sm" variant="line" arrow={false} disabled={slots.length < 2} title={slots.length < 2 ? "Pair a backup before removing your only USB" : undefined} onClick={needUnlock(() => setModal({ remove: s }))}>
                  Remove
                </Btn>
              </div>
            ))}
          </div>
          {slots.length < 2 && <Notice tone="info" title="Pair a backup USB">If you lose your only USB, you'll need the recovery phrase. A backup USB in a drawer avoids that.</Notice>}
        </Card>

        <Card className="col-span-5 flex flex-col gap-8">
          <CardHead title="Lock" />
          <LockStatus state={lock} minutesLeft={minutesLeft} />
          {st && (
            <>
              <Field label="Auto-lock after" help="Signing locks after this long without use, even with the USB in.">
                <Select wide label="Auto-lock after" value={String(st.autoLockMin)} onChange={(v) => void set({ autoLockMin: Number(v) })} options={[{ value: "5", label: "5 minutes" }, { value: "15", label: "15 minutes" }, { value: "30", label: "30 minutes" }, { value: "60", label: "1 hour" }]} />
              </Field>
              <div className="flex items-center justify-between gap-8">
                <div>
                  <p className="text-body1 text-ink">Confirm big perps orders</p>
                  <p className="text-caption1 text-muted">Ask before orders over ${st.bigOrderUsd.toLocaleString()}</p>
                </div>
                <Toggle checked={st.confirmBigOrders} onChange={(v) => void set({ confirmBigOrders: v })} label="Confirm big perps orders" />
              </div>
              <div className="flex items-center justify-between gap-8">
                <div>
                  <p className="text-body1 text-ink">Show test networks</p>
                  <p className="text-caption1 text-muted">Sepolia, Base Sepolia and Solana Devnet</p>
                </div>
                <Toggle checked={st.showTestnets} onChange={(v) => void set({ showTestnets: v })} label="Show test networks" />
              </div>
            </>
          )}
        </Card>

        <Accounts />
        <Network />
        <Updates />

        <Card className="col-span-7 flex flex-col gap-4">
          <CardHead title="Password and recovery" />
          <Row k="Password" v={<Btn size="sm" variant="line" arrow={false} onClick={needUnlock(() => setModal("password"))}>Change</Btn>} />
          <Row k="Recovery phrase" v={<Btn size="sm" variant="line" arrow={false} onClick={needUnlock(() => setModal("phrase"))}>Show phrase</Btn>} />
          <Row k="Lost every USB?" v={<Btn size="sm" variant="line" arrow={false} onClick={() => setSetupMode("recover")}>Recover with phrase</Btn>} />
          <Row k="Remove this wallet from this PC" v={<Btn size="sm" variant="danger" arrow={false} onClick={() => setModal("reset")}>Reset</Btn>} />
        </Card>

        <Card className="col-span-5">
          <CardHead title="What Deadbolt is" />
          <QA q="Is Deadbolt a hardware wallet?">No. It's a software wallet with a USB lock. Your keys are encrypted on this PC and only open with your USB and password together.</QA>
          <QA q="What if I lose my USB?">Use your backup USB, or rebuild the wallet from your recovery phrase with a new USB and password.</QA>
          <QA q="What's on the USB?">A small hidden folder with a random key. Not your coins and not your phrase. Copying it to another stick doesn't work.</QA>
          <QA q="Do my stop-losses work when I unplug?">Yes. They sit on Hyperliquid and fire on their own.</QA>
        </Card>
      </div>

      {modal === "backup" && <PairModal main={slots.find((s) => s.plugged)?.letter ?? null} onClose={() => { setModal(null); load(); }} />}
      {modal === "password" && <PasswordModal onClose={() => setModal(null)} />}
      {modal === "phrase" && <PhraseModal onClose={() => setModal(null)} />}
      {modal === "reset" && <ResetModal onClose={() => setModal(null)} />}
      {modal && typeof modal === "object" && <RemoveModal slot={modal.remove} onClose={() => { setModal(null); load(); }} />}
    </>
  );
}

function PairModal({ main, onClose }: { main: string | null; onClose: () => void }) {
  const toast = useToast();
  const [pick, setPick] = useState<string | null>(null);
  const [drive, setDrive] = useState<string | null>(null);
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    const r = await window.deadbolt.invoke("usb:pairBackup", { letter: drive!, password: pw });
    setBusy(false);
    setPw("");
    if (r.ok) {
      toast({ tone: "good", title: "Backup USB paired", sub: `${drive}: now unlocks this wallet too` });
      onClose();
    } else setErr(r.message);
  };
  return (
    <Modal open onClose={onClose} title="Pair a backup USB" width={560} footer={drive ? <Btn disabled={!pw || busy} onClick={go}>{busy ? "Pairing…" : "Pair USB"}</Btn> : undefined}>
      {!drive ? (
        <PickUsb value={pick} onChange={setPick} exclude={main} onBack={onClose} onNext={() => setDrive(pick)} title="Plug in the second USB" sub="Keep your main USB plugged in. Pick the new one." />
      ) : (
        <div className="flex flex-col gap-8">
          <p className="text-body1 text-soft">Deadbolt writes a key to {drive}:. Your files on it stay as they are.</p>
          <Field label="Password" htmlFor="pp" error={err ?? undefined}>
            <Input id="pp" type="password" value={pw} onChange={setPw} autoFocus />
          </Field>
        </div>
      )}
    </Modal>
  );
}

function RemoveModal({ slot, onClose }: { slot: SlotInfo; onClose: () => void }) {
  const toast = useToast();
  const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    const r = await window.deadbolt.invoke("usb:remove", { usbId: slot.usbId, erase: slot.plugged });
    if (r.ok) {
      toast({ tone: "good", title: `${slot.label} removed`, sub: "It can't unlock this wallet any more" });
      onClose();
    } else setErr(r.message);
  };
  return (
    <Modal open onClose={onClose} title={`Remove ${slot.label}?`} footer={<><Btn variant="line" arrow={false} onClick={onClose}>Cancel</Btn><Btn variant="danger" arrow={false} onClick={go}>Remove USB</Btn></>}>
      <div className="flex flex-col gap-8">
        <p className="text-body1 text-soft">This USB stops unlocking the wallet. {slot.plugged ? "Its key is deleted from the stick too." : "Its key stays on the stick but no longer works here."}</p>
        {err && <Notice tone="bad" title={err} />}
      </div>
    </Modal>
  );
}

function PasswordModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [c, setC] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const s = strength(b);
  const ok = a && b.length >= 10 && s.score >= 2 && b === c;
  const go = async () => {
    const r = await window.deadbolt.invoke("pw:change", { oldPassword: a, newPassword: b });
    if (r.ok) {
      toast({ tone: "good", title: "Password changed", sub: "Use the new one next time you unlock" });
      onClose();
    } else setErr(r.message);
  };
  return (
    <Modal open onClose={onClose} title="Change password" footer={<Btn disabled={!ok} onClick={go}>Change password</Btn>}>
      <div className="flex flex-col gap-8">
        <Field label="Current password" htmlFor="o" error={err ?? undefined}><Input id="o" type="password" value={a} onChange={setA} autoFocus /></Field>
        <Field label="New password" htmlFor="n" help={s.label ? `Strength: ${s.label}` : "At least 10 characters."}><Input id="n" type="password" value={b} onChange={setB} /></Field>
        <Field label="New password again" htmlFor="n2" error={c && b !== c ? "They don't match." : undefined}><Input id="n2" type="password" value={c} onChange={setC} /></Field>
        <p className="text-caption1 text-muted">Your USBs keep working. Only the password changes.</p>
      </div>
    </Modal>
  );
}

function PhraseModal({ onClose }: { onClose: () => void }) {
  const [pw, setPw] = useState("");
  const [words, setWords] = useState<string[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => () => setWords(null), []);
  const go = async () => {
    const r = await window.deadbolt.invoke("phrase:reveal", { password: pw });
    setPw("");
    if (r.ok) setWords(r.words);
    else setErr(r.message);
  };
  return (
    <Modal open onClose={onClose} title="Recovery phrase" width={560} footer={words ? <Btn variant="line" arrow={false} onClick={onClose}>Done</Btn> : <Btn icon={<IEye size={14} />} disabled={!pw} onClick={go}>Show phrase</Btn>}>
      {words ? (
        <ol className="grid grid-cols-3 gap-4">
          {words.map((w, i) => (
            <li key={i} className="flex h-[40px] items-center gap-6 bg-sunken px-8 shadow-[inset_0_0_0_1px_var(--color-border)]">
              <span className="mono w-[20px] text-caption1 text-muted">{i + 1}</span>
              <span className="mono text-body1 text-ink">{w}</span>
            </li>
          ))}
        </ol>
      ) : (
        <div className="flex flex-col gap-8">
          <Notice tone="warn" title="Make sure nobody can see your screen" />
          <Field label="Password" htmlFor="rp" error={err ?? undefined}><Input id="rp" type="password" value={pw} onChange={setPw} autoFocus /></Field>
        </div>
      )}
    </Modal>
  );
}

function ResetModal({ onClose }: { onClose: () => void }) {
  const { setSetupMode } = useStore();
  const [typed, setTyped] = useState("");
  const go = async () => {
    const r = await window.deadbolt.invoke("wallet:reset", { erase: true });
    if (r.ok) {
      onClose();
      setSetupMode("first");
    }
  };
  return (
    <Modal open onClose={onClose} title="Reset this wallet?" footer={<><Btn variant="line" arrow={false} onClick={onClose}>Cancel</Btn><Btn variant="danger" arrow={false} disabled={typed !== "RESET"} onClick={go}>Reset wallet</Btn></>}>
      <div className="flex flex-col gap-8">
        <Notice tone="bad" title="This removes the wallet from this PC">Your coins stay on their blockchains, but you'll need your recovery phrase to get them back. The key on the plugged-in USB is deleted too.</Notice>
        <Field label='Type "RESET" to confirm' htmlFor="rs"><Input id="rs" value={typed} onChange={setTyped} mono /></Field>
      </div>
    </Modal>
  );
}

function Accounts() {
  const { accounts, lock, askUnlock } = useStore();
  const toast = useToast();
  const [name, setName] = useState("");
  const [edit, setEdit] = useState<number | null>(null);
  const [val, setVal] = useState("");
  const add = async () => {
    if (lock !== "unlocked") return lock === "locked" ? askUnlock() : toast({ tone: "info", title: "Plug in your USB first" });
    const r = await window.deadbolt.invoke("accounts:add", { name });
    if (r.ok) {
      toast({ tone: "good", title: `${r.account.name} added` });
      setName("");
    } else toast({ tone: "bad", title: r.message });
  };
  return (
    <Card className="col-span-7 flex flex-col gap-8">
      <CardHead title="Accounts" sub="All from the same recovery phrase. Names stay on this PC." />
      <ul className="flex flex-col">
        {accounts.map((a) => (
          <li key={a.index} className="flex h-[56px] items-center gap-8 border-b border-line last:border-0">
            <span className="pix w-[24px] text-body1 text-muted">{a.index + 1}</span>
            {edit === a.index ? (
              <div className="flex flex-1 gap-4">
                <div className="flex-1"><Input value={val} onChange={setVal} autoFocus /></div>
                <Btn size="sm" arrow={false} onClick={async () => { await window.deadbolt.invoke("accounts:rename", { index: a.index, name: val }); setEdit(null); }}>Save</Btn>
              </div>
            ) : (
              <>
                <div className="min-w-0 flex-1">
                  <p className="text-body1 text-ink">{a.name}</p>
                  <p className="mono truncate text-caption1 text-muted">{a.evm} · {a.sol.slice(0, 6)}…{a.sol.slice(-4)}</p>
                </div>
                <Btn size="sm" variant="ghost" arrow={false} onClick={() => { setEdit(a.index); setVal(a.name); }}>Rename</Btn>
              </>
            )}
          </li>
        ))}
      </ul>
      <div className="flex gap-4">
        <div className="flex-1"><Input value={name} onChange={setName} placeholder="New account name, e.g. Trading" /></div>
        <Btn icon={<IPlus size={12} />} onClick={add}>Add account</Btn>
      </div>
    </Card>
  );
}

function Network() {
  const [s, setS] = useState<{ backend: boolean; api: string } | null>(null);
  useEffect(() => {
    void window.deadbolt.invoke("net:status").then(setS);
  }, []);
  return (
    <Card className="col-span-5 flex flex-col gap-4">
      <CardHead title="Network" sub="Where Deadbolt reads the blockchains from" />
      <Row k="Deadbolt service" v={s ? <Tag tone={s.backend ? "good" : "warn"}>{s.backend ? "Connected" : "Using public nodes"}</Tag> : "…"} />
      <p className="text-caption1 text-muted">Deadbolt's service sees your addresses (to look up balances), never your keys. If it's down, Deadbolt falls back to each network's public nodes.</p>
    </Card>
  );
}

function Updates() {
  const [s, setS] = useState<UpdateState | null>(null);
  useEffect(() => {
    void window.deadbolt.invoke("update:state").then(setS);
    return window.deadbolt.on("update:state", setS);
  }, []);
  const text: Record<UpdateState["status"], string> = {
    idle: "Not checked yet",
    dev: "Off in development builds",
    checking: "Checking…",
    current: "You're up to date",
    downloading: `Downloading ${s?.next ?? ""}…`,
    ready: `${s?.next} is ready to install`,
    rejected: "An update was refused",
    error: "Couldn't check for updates",
  };
  return (
    <Card className="col-span-5 flex flex-col gap-4">
      <CardHead title="Updates" sub="Every update is checked against Deadbolt's signature before it installs" />
      <Row k="Version" v={<span className="mono">{s?.version ?? "…"}</span>} />
      <Row k="Status" v={s ? <Tag tone={s.status === "rejected" || s.status === "error" ? "bad" : s.status === "ready" ? "brand" : "neutral"}>{text[s.status]}</Tag> : "…"} />
      {s?.message && <p className="text-caption1 text-muted">{s.message}</p>}
      <div className="mt-4 flex gap-4">
        {s?.status === "ready" ? (
          <Btn size="sm" onClick={() => void window.deadbolt.invoke("update:restart")}>Restart to update</Btn>
        ) : (
          <Btn size="sm" variant="line" arrow={false} disabled={s?.status === "checking" || s?.status === "downloading" || s?.status === "dev"} onClick={() => void window.deadbolt.invoke("update:check")}>Check for updates</Btn>
        )}
      </div>
    </Card>
  );
}
