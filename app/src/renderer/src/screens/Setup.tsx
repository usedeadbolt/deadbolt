import { useEffect, useMemo, useState } from "react";
import type { Drive } from "@shared/ipc";
import { PixelBand } from "../fx/pixel-band";
import { Rise, TypeText } from "../fx/text-fx";
import { SmoothPanel } from "../fx/smooth";
import { Btn } from "../ui/Btn";
import { Logo } from "../ui/Brand";
import { ICheck, IEye, IUsb } from "../ui/icons";
import { BoltGlyph } from "../ui/LockBolt";
import { Field, Input, Label, Notice, Spinner } from "../ui/kit";

// First run (and recovery). Order: pick the USB, set the password, write down the phrase, check three words,
// create, optionally pair a backup USB. Importing swaps the phrase steps for one "enter your phrase" step.

type Mode = "create" | "import" | "recover";
type Step = "welcome" | "usb" | "password" | "phrase" | "confirm" | "import" | "creating" | "backup" | "done";

const FLOW: Record<Mode, Step[]> = {
  create: ["usb", "password", "phrase", "confirm", "creating", "backup", "done"],
  import: ["import", "usb", "password", "creating", "backup", "done"],
  recover: ["import", "usb", "password", "creating", "backup", "done"],
};
const STEP_NAME: Partial<Record<Step, string>> = { usb: "Pick your USB", password: "Set a password", phrase: "Recovery phrase", confirm: "Check the phrase", import: "Enter your phrase", backup: "Backup USB" };

export function strength(pw: string): { score: 0 | 1 | 2 | 3 | 4; label: string } {
  if (!pw) return { score: 0, label: "" };
  const kinds = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/].filter((r) => r.test(pw)).length;
  const bits = pw.length * Math.log2([0, 26, 52, 62, 94][kinds] || 26);
  const score = (pw.length < 10 ? 1 : bits < 50 ? 1 : bits < 65 ? 2 : bits < 80 ? 3 : 4) as 1 | 2 | 3 | 4;
  return { score, label: ["", "Too weak", "Okay", "Good", "Strong"][score] };
}

export function Setup({ mode: start = null, onExit }: { mode?: Mode | null; onExit?: () => void }) {
  const [mode, setMode] = useState<Mode | null>(start);
  const [step, setStep] = useState<Step>(start ? FLOW[start][0] : "welcome");
  const [drive, setDrive] = useState<string | null>(null);
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const flow = mode ? FLOW[mode] : [];
  const visible = flow.filter((s) => STEP_NAME[s]);
  const next = () => {
    setErr(null);
    setStep(flow[flow.indexOf(step) + 1]);
  };
  const back = () => {
    setErr(null);
    const i = flow.indexOf(step);
    if (i <= 0) {
      void window.deadbolt.invoke("setup:cancel");
      if (start && onExit) return onExit();
      setMode(null);
      setStep("welcome");
    } else setStep(flow[i - 1]);
  };

  const create = async () => {
    setStep("creating");
    const r = await window.deadbolt.invoke("setup:create", { letter: drive!, password: pw, replace: mode === "recover" });
    if (!r.ok) {
      setErr(r.message);
      setStep("password");
      return;
    }
    setPw("");
    setStep("backup");
  };

  return (
    <div className="relative z-[1] grid h-full grid-cols-[minmax(360px,5fr)_7fr]">
      <aside className="relative flex min-h-0 flex-col justify-between overflow-hidden border-r border-line bg-sunken">
        <div className="p-16">
          <Logo size={28} />
        </div>
        <div className="px-16">
          {mode ? (
            <ol className="flex flex-col gap-2">
              {visible.map((s, i) => {
                const at = flow.indexOf(step), me = flow.indexOf(s);
                const done = me < at, now = s === step;
                return (
                  <li key={s} className={`flex h-[40px] items-center gap-6 text-body1 transition-colors ${now ? "text-ink" : done ? "text-soft" : "text-muted"}`}>
                    <span className={`grid h-[24px] w-[24px] place-items-center text-caption1 ${now ? "bg-brand text-white" : done ? "bg-overlay text-good" : "bg-overlay"}`}>{done ? <ICheck size={12} /> : i + 1}</span>
                    {STEP_NAME[s]}
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="max-w-[28ch] text-body2 text-soft">A crypto wallet that only signs while your USB is plugged in.</p>
          )}
        </div>
        <PixelBand height={200} edge="top" />
      </aside>

      <SmoothPanel className="min-h-0" resetKey={step}>
        <div key={step} className="screen-in mx-auto flex min-h-full max-w-[640px] flex-col justify-center px-16 py-40">
          {step === "welcome" && (
            <div className="flex flex-col gap-12">
              <Label text="Deadbolt" />
              <h1 className="text-large font-light tracking-[-0.045em] text-ink">
                <TypeText parts={[["Your USB. "], ["Your lock.", "text-brand-text"]]} />
              </h1>
              <p className="max-w-[48ch] text-body2 text-soft">Plug in your USB and type your password to sign. Pull it out and signing locks. Your balances stay on screen either way.</p>
              <div className="mt-6 flex gap-6">
                <Btn size="lg" onClick={() => { setMode("create"); setStep("usb"); }}>Create a new wallet</Btn>
                <Btn size="lg" variant="line" onClick={() => { setMode("import"); setStep("import"); }}>I have a recovery phrase</Btn>
              </div>
              <p className="mt-12 text-caption1 text-muted">Deadbolt is a software wallet with a USB lock, not a hardware wallet. Your keys are encrypted on this PC and need both the USB and your password.</p>
            </div>
          )}

          {step === "usb" && <PickUsb value={drive} onChange={setDrive} onBack={back} onNext={next} />}
          {step === "password" && <SetPassword value={pw} onChange={setPw} error={err} onBack={back} onNext={mode === "create" ? next : create} last={mode !== "create"} />}
          {step === "phrase" && <ShowPhrase onBack={back} onNext={next} />}
          {step === "confirm" && <Confirm onBack={back} onNext={create} />}
          {step === "import" && <ImportPhrase recover={mode === "recover"} onBack={back} onNext={next} />}
          {step === "creating" && (
            <div className="flex flex-col items-center gap-12 text-center">
              <BoltGlyph state="locked" size={96} />
              <p className="flex items-center gap-6 text-body2 text-soft"><Spinner /> Writing your key to the USB…</p>
            </div>
          )}
          {step === "backup" && <Backup onDone={next} />}
          {step === "done" && (
            <div className="flex flex-col gap-12">
              <Label text="Ready" />
              <h1 className="text-title1 text-ink"><Rise>Your wallet is ready.</Rise></h1>
              <p className="text-body2 text-soft">Signing is unlocked now. Pull the USB out any time to lock it.</p>
              <div className="mt-6"><Btn size="lg" onClick={() => onExit?.()}>Open my wallet</Btn></div>
            </div>
          )}
        </div>
      </SmoothPanel>
    </div>
  );
}

function StepHead({ label, title, sub }: { label: string; title: string; sub: string }) {
  return (
    <div className="mb-16">
      <Label text={label} className="mb-6" />
      <h1 className="text-title1 text-ink">{title}</h1>
      <p className="mt-4 text-body2 text-soft">{sub}</p>
    </div>
  );
}

function Nav({ onBack, onNext, ok, label = "Continue" }: { onBack: () => void; onNext: () => void; ok: boolean; label?: string }) {
  return (
    <div className="mt-16 flex justify-between">
      <Btn variant="ghost" arrow={false} onClick={onBack}>Back</Btn>
      <Btn size="lg" disabled={!ok} onClick={onNext}>{label}</Btn>
    </div>
  );
}

const gb = (n: number) => (n ? `${(n / 1e9).toFixed(n > 1e10 ? 0 : 1)} GB` : "");

export function PickUsb({ value, onChange, onBack, onNext, exclude, title = "Pick your USB", sub = "Any ordinary USB stick works. Deadbolt adds one small hidden folder; your files stay as they are." }: { value: string | null; onChange: (l: string | null) => void; onBack: () => void; onNext: () => void; exclude?: string | null; title?: string; sub?: string }) {
  const [drives, setDrives] = useState<Drive[] | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => window.deadbolt.invoke("usb:drives").then((d) => live && setDrives(d.filter((x) => x.letter !== exclude)));
    void load();
    const t = setInterval(load, 2000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [exclude]);
  useEffect(() => {
    if (value && drives && !drives.some((d) => d.letter === value)) onChange(null);
  }, [drives, value, onChange]);
  return (
    <>
      <StepHead label="USB" title={title} sub={sub} />
      {!drives ? (
        <Spinner />
      ) : drives.length === 0 ? (
        <div className="flex items-center gap-12 bg-raised p-12 shadow-[inset_0_0_0_1px_var(--color-border)]">
          <BoltGlyph state="unlocked" size={64} />
          <div>
            <p className="text-body2 text-ink">Plug in a USB stick</p>
            <p className="text-body1 text-muted">It shows up here as soon as Windows sees it.</p>
          </div>
        </div>
      ) : (
        <ul role="radiogroup" aria-label="USB drives" className="flex flex-col gap-4">
          {drives.map((d) => (
            <li key={d.letter}>
              <button type="button" role="radio" aria-checked={value === d.letter} onClick={() => onChange(d.letter)} className={`flex w-full items-center gap-8 p-8 text-left transition-colors ${value === d.letter ? "bg-selected shadow-[inset_0_0_0_1px_var(--blue-60)]" : "bg-raised shadow-[inset_0_0_0_1px_var(--color-border)] hover:bg-hover"}`}>
                <IUsb size={24} className={value === d.letter ? "text-brand-text" : "text-muted"} />
                <span className="flex-1">
                  <span className="block text-body2 text-ink">{d.label} ({d.letter}:)</span>
                  <span className="block text-caption1 text-muted">{[gb(d.size), d.hasKey ? "Has a Deadbolt key (it will be replaced)" : d.removable ? "USB drive" : "Dev drive"].filter(Boolean).join(" · ")}</span>
                </span>
                {value === d.letter && <ICheck className="text-brand-text" />}
              </button>
            </li>
          ))}
        </ul>
      )}
      <Nav onBack={onBack} onNext={onNext} ok={!!value} />
    </>
  );
}

function SetPassword({ value, onChange, error, onBack, onNext, last }: { value: string; onChange: (v: string) => void; error: string | null; onBack: () => void; onNext: () => void; last: boolean }) {
  const [again, setAgain] = useState("");
  const [show, setShow] = useState(false);
  const s = strength(value);
  const match = again.length > 0 && again === value;
  const ok = value.length >= 10 && s.score >= 2 && match;
  return (
    <>
      <StepHead label="Password" title="Set a password" sub="You'll type it each time you unlock. Nobody can reset it, so pick one you'll remember." />
      <div className="flex flex-col gap-12">
        <Field label="Password" htmlFor="pw1" error={error ?? undefined} help="At least 10 characters. A few random words works well.">
          <Input id="pw1" type={show ? "text" : "password"} value={value} onChange={onChange} autoFocus suffix={<button type="button" aria-label={show ? "Hide password" : "Show password"} className="text-muted hover:text-ink" onClick={() => setShow((x) => !x)}><IEye /></button>} />
        </Field>
        <div aria-live="polite" className="flex items-center gap-6">
          <div className="grid flex-1 grid-cols-4 gap-2">
            {[1, 2, 3, 4].map((i) => (
              <span key={i} className={`h-[4px] transition-colors duration-300 ${s.score >= i ? (s.score <= 1 ? "bg-bad" : s.score === 2 ? "bg-warn" : "bg-good") : "bg-overlay"}`} />
            ))}
          </div>
          <span className="w-[72px] text-right text-caption1 text-muted">{s.label}</span>
        </div>
        <Field label="Type it again" htmlFor="pw2" error={again && !match ? "The two passwords don't match." : undefined}>
          <Input id="pw2" type={show ? "text" : "password"} value={again} onChange={setAgain} bad={!!again && !match} />
        </Field>
      </div>
      <Nav onBack={onBack} onNext={onNext} ok={ok} label={last ? "Create wallet" : "Continue"} />
    </>
  );
}

function ShowPhrase({ onBack, onNext }: { onBack: () => void; onNext: () => void }) {
  const [words, setWords] = useState<string[]>([]);
  const [shown, setShown] = useState(false);
  const [wrote, setWrote] = useState(false);
  useEffect(() => {
    void window.deadbolt.invoke("setup:newPhrase").then((r) => setWords(r.words));
  }, []);
  return (
    <>
      <StepHead label="Phrase" title="Write down your recovery phrase" sub="These 12 words rebuild your wallet if you lose every USB. Write them on paper, in order. Never type them into a website." />
      <div className="relative">
        <ol className={`grid grid-cols-3 gap-4 transition-[filter] duration-300 ${shown ? "" : "blur-[6px] select-none"}`} aria-hidden={!shown}>
          {words.map((w, i) => (
            <li key={i} className="flex h-[48px] items-center gap-6 bg-raised px-8 shadow-[inset_0_0_0_1px_var(--color-border)]">
              <span className="mono w-[20px] text-caption1 text-muted">{i + 1}</span>
              <span className="mono selectable text-body2 text-ink">{w}</span>
            </li>
          ))}
        </ol>
        {!shown && (
          <div className="absolute inset-0 grid place-items-center">
            <Btn variant="ink" icon={<IEye size={14} />} onClick={() => setShown(true)}>Show phrase</Btn>
          </div>
        )}
      </div>
      <div className="mt-12">
        <Notice tone="warn" title="Anyone with these words owns your wallet">Deadbolt will never ask for them. Keep them offline, away from your USB.</Notice>
      </div>
      <label className="mt-12 flex cursor-pointer items-center gap-6 text-body1 text-soft">
        <input type="checkbox" checked={wrote} disabled={!shown} onChange={(e) => setWrote(e.target.checked)} className="h-[16px] w-[16px] accent-[var(--blue-40)]" />
        I wrote all 12 words down, in order
      </label>
      <Nav onBack={onBack} onNext={onNext} ok={shown && wrote} />
    </>
  );
}

function Confirm({ onBack, onNext }: { onBack: () => void; onNext: () => void }) {
  const [pos, setPos] = useState<number[]>([]);
  const [ans, setAns] = useState<string[]>(["", "", ""]);
  const [bad, setBad] = useState(false);
  useEffect(() => {
    void window.deadbolt.invoke("setup:quiz").then((r) => r.ok && setPos(r.positions));
  }, []);
  const check = async () => {
    const r = await window.deadbolt.invoke("setup:check", { answers: ans });
    if (r.ok) onNext();
    else setBad(true);
  };
  return (
    <>
      <StepHead label="Check" title="Check the phrase" sub="Type these words from your paper, so we know it's right." />
      <div className="grid grid-cols-3 gap-8">
        {pos.map((p, i) => (
          <Field key={p} label={`Word ${p}`} htmlFor={`w${p}`}>
            <Input id={`w${p}`} value={ans[i]} mono autoFocus={i === 0} bad={bad} onChange={(v) => { setBad(false); setAns((a) => a.map((x, j) => (j === i ? v : x))); }} />
          </Field>
        ))}
      </div>
      {bad && <div className="mt-8"><Notice tone="bad" title="That doesn't match">Check your paper. Go back to see the phrase again.</Notice></div>}
      <Nav onBack={onBack} onNext={check} ok={ans.every((a) => a.trim())} label="Check" />
    </>
  );
}

function ImportPhrase({ onBack, onNext, recover }: { onBack: () => void; onNext: () => void; recover: boolean }) {
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const n = useMemo(() => text.trim().split(/\s+/).filter(Boolean).length, [text]);
  const go = async () => {
    const r = await window.deadbolt.invoke("setup:import", { phrase: text });
    setText("");
    if (r.ok) onNext();
    else setErr(r.message);
  };
  return (
    <>
      <StepHead label={recover ? "Recover" : "Import"} title={recover ? "Recover with your phrase" : "Enter your recovery phrase"} sub={recover ? "Lost your USB? Your phrase rebuilds the wallet with a new USB and password." : "Works with phrases from MetaMask, Phantom and other wallets (12 or 24 words)."} />
      {recover && <div className="mb-12"><Notice tone="warn" title="Your old USBs stop working">After this, only the new USB unlocks the wallet on this PC.</Notice></div>}
      <Field label="Recovery phrase" htmlFor="phrase" error={err ?? undefined} aside={<span className="mono text-caption1 text-muted">{n} words</span>}>
        <div className="field !h-auto py-6">
          <textarea id="phrase" rows={4} value={text} spellCheck={false} autoComplete="off" onChange={(e) => { setErr(null); setText(e.target.value); }} className="mono selectable w-full resize-none bg-transparent text-body2 text-ink outline-0" placeholder="word1 word2 word3 …" />
        </div>
      </Field>
      <Nav onBack={onBack} onNext={go} ok={n === 12 || n === 24 || n === 15 || n === 18 || n === 21} />
    </>
  );
}

function Backup({ onDone }: { onDone: () => void }) {
  const [want, setWant] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  const [drive, setDrive] = useState<string | null>(null);
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [main, setMain] = useState<string | null>(null);
  useEffect(() => {
    void window.deadbolt.invoke("usb:slots").then((s) => setMain(s.find((x) => x.plugged)?.letter ?? null));
  }, []);
  if (!want)
    return (
      <>
        <StepHead label="Optional" title="Pair a backup USB?" sub="A second USB that also unlocks this wallet. If you lose the main one, use the backup instead of the phrase." />
        <div className="flex gap-6">
          <Btn size="lg" onClick={() => setWant(true)}>Pair a backup now</Btn>
          <Btn size="lg" variant="line" onClick={onDone}>Later</Btn>
        </div>
      </>
    );
  if (!drive || !pw)
    return drive ? (
      <>
        <StepHead label="Backup" title="Your password again" sub="Pairing a USB needs your password." />
        <BackupPw onBack={() => setDrive(null)} onNext={setPw} />
      </>
    ) : (
      <PickUsb value={pick} onChange={setPick} exclude={main} onBack={() => setWant(false)} onNext={() => setDrive(pick)} title="Plug in the backup USB" sub="Keep your main USB plugged in too. Pick the second one here." />
    );
  const pair = async () => {
    setBusy(true);
    const r = await window.deadbolt.invoke("usb:pairBackup", { letter: drive, password: pw });
    setBusy(false);
    if (r.ok) onDone();
    else {
      setErr(r.message);
      setPw("");
    }
  };
  return (
    <>
      <StepHead label="Backup" title="Pair it" sub={`Deadbolt writes a key to ${drive}:. Keep this USB somewhere other than the main one.`} />
      {err && <div className="mb-8"><Notice tone="bad" title={err} /></div>}
      <Btn size="lg" disabled={busy} onClick={pair}>{busy ? "Pairing…" : "Pair backup USB"}</Btn>
    </>
  );
}

function BackupPw({ onBack, onNext }: { onBack: () => void; onNext: (pw: string) => void }) {
  const [v, setV] = useState("");
  return (
    <>
      <Field label="Password" htmlFor="bpw">
        <Input id="bpw" type="password" value={v} onChange={setV} autoFocus />
      </Field>
      <Nav onBack={onBack} onNext={() => onNext(v)} ok={v.length > 0} />
    </>
  );
}
