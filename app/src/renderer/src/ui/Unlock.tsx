import { useEffect, useState } from "react";
import { useStore } from "../store";
import { Btn } from "./Btn";
import { IEye, IUsb } from "./icons";
import { Field, Input, Modal, Notice } from "./kit";
import { BoltGlyph } from "./LockBolt";

// Unlock: the USB is in, type the password. The password goes to the back half once and is never kept on this side.
export function UnlockDialog() {
  const { unlockOpen, askUnlock, info } = useStore();
  const [pw, setPw] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (!unlockOpen) {
      setPw("");
      setErr(null);
    }
  }, [unlockOpen]);

  // a countdown after too many wrong passwords
  useEffect(() => {
    if (!info.retryAt) return setWait(0);
    const tick = () => setWait(Math.max(0, Math.ceil((info.retryAt! - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 250);
    return () => clearInterval(t);
  }, [info.retryAt]);

  const submit = async () => {
    if (!pw || busy || wait) return;
    setBusy(true);
    setErr(null);
    const r = await window.deadbolt.invoke("lock:unlock", { password: pw });
    setBusy(false);
    setPw("");
    if (!r.ok) setErr(r.message);
  };

  return (
    <Modal open={unlockOpen && info.state === "locked"} onClose={() => askUnlock(false)} title="Unlock signing" width={420}>
      <form
        className="flex flex-col gap-12"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="flex items-center gap-8">
          <BoltGlyph state="locked" size={48} />
          <p className="flex items-center gap-4 text-body1 text-soft">
            <IUsb size={14} className="text-brand-text" /> {info.usbLabel ?? "USB"} is plugged in
          </p>
        </div>
        <Field label="Password" htmlFor="unlock-pw" error={err ?? undefined}>
          <Input
            id="unlock-pw"
            type={show ? "text" : "password"}
            value={pw}
            onChange={setPw}
            autoFocus
            bad={!!err}
            suffix={
              <button type="button" aria-label={show ? "Hide password" : "Show password"} className="text-muted hover:text-ink" onClick={() => setShow((s) => !s)}>
                <IEye />
              </button>
            }
          />
        </Field>
        {wait > 0 && <Notice tone="warn" title={`Too many tries. Try again in ${wait} s.`} />}
        <Btn size="lg" block type="submit" disabled={!pw || busy || wait > 0}>
          {busy ? "Checking…" : "Unlock"}
        </Btn>
        <p className="text-caption1 text-muted">Signing locks again when you pull the USB out, after the auto-lock time, or when you press Lock now.</p>
      </form>
    </Modal>
  );
}
