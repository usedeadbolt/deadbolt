import { useState } from "react";
import { PixelBand } from "../fx/pixel-band";
import { TypeText } from "../fx/text-fx";
import { Btn, IconBtn } from "../ui/Btn";
import { ICopy, IPlus, ISend, ISettings } from "../ui/icons";
import { BoltGlyph, LockStatus, type LockState } from "../ui/LockBolt";
import { Card, CardHead, Dot, Field, Input, Notice, PageHead, Segmented, Select, Skeleton, Spinner, Stat, Tag, Toggle, TokenIcon, useToast } from "../ui/kit";

// The design page: every piece of the spec in one place (design/SPEC.md). Dev only, reached at #/design.
const RAMP = ["caption2", "caption1", "body1", "body2", "subtitle1", "title3", "title2", "title1", "large"] as const;
const SPACE = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"];

export function Design() {
  const [lock, setLock] = useState<LockState>("locked");
  const toast = useToast();
  const [v, setV] = useState("");
  const [t, setT] = useState(true);
  const [seg, setSeg] = useState<"a" | "b" | "c">("a");
  const [sel, setSel] = useState("base");
  return (
    <>
      <PageHead label="Design" title="Deadbolt design system" sub="Apple HIG as the base; numbers from Carbon, Fluent 2, Material 3 and Atlassian." />
      <div className="grid grid-cols-12 gap-12">
        <Card className="col-span-12 overflow-hidden" pad={false}>
          <div className="p-12">
            <p className="text-display font-light tracking-[-0.045em] text-ink">
              <TypeText parts={[["Your USB. "], ["Your lock.", "text-brand-text"]]} />
            </p>
          </div>
          <PixelBand height={120} edge="top" />
        </Card>

        <Card className="col-span-6 flex flex-col gap-8">
          <CardHead title="Lock state" sub="The bolt slides into the strike when signing locks" />
          <Segmented label="Demo lock state" value={lock} onChange={(s) => setLock(s as LockState)} options={[{ value: "no-usb", label: "No USB" }, { value: "locked", label: "USB in" }, { value: "unlocked", label: "Unlocked" }]} />
          <LockStatus state={lock} minutesLeft={14} />
          <div className="flex items-center gap-12">
            <BoltGlyph state="locked" size={64} />
            <BoltGlyph state="unlocked" size={64} />
          </div>
        </Card>

        <Card className="col-span-6 flex flex-col gap-8">
          <CardHead title="Buttons" sub="Square flip + scramble; 32 / 40 / 48 tall" />
          <div className="flex flex-wrap items-center gap-6">
            <Btn size="lg">Primary large</Btn>
            <Btn>Primary</Btn>
            <Btn size="sm">Small</Btn>
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <Btn variant="line">Secondary</Btn>
            <Btn variant="ghost">Ghost</Btn>
            <Btn variant="danger" arrow={false}>Delete</Btn>
            <Btn disabled>Disabled</Btn>
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <Btn icon={<ISend size={14} />}>With icon</Btn>
            <IconBtn label="Copy"><ICopy /></IconBtn>
            <IconBtn label="Add"><IPlus /></IconBtn>
            <IconBtn label="Settings" size="sm"><ISettings size={14} /></IconBtn>
          </div>
        </Card>

        <Card className="col-span-6 flex flex-col gap-8">
          <CardHead title="Inputs" />
          <Field label="Address" help="Help text sits under the field" htmlFor="d1">
            <Input id="d1" value={v} onChange={setV} placeholder="0x…" mono />
          </Field>
          <Field label="With an error" error="That isn't a valid address." htmlFor="d2">
            <Input id="d2" value="0x12" onChange={() => {}} bad mono />
          </Field>
          <div className="flex items-center gap-8">
            <Select label="Network" value={sel} onChange={setSel} options={[{ value: "base", label: "Base", icon: <TokenIcon symbol="BASE" size={18} /> }, { value: "solana", label: "Solana", icon: <TokenIcon symbol="SOL" size={18} /> }]} />
            <Segmented label="Demo" value={seg} onChange={setSeg} options={[{ value: "a", label: "One" }, { value: "b", label: "Two" }, { value: "c", label: "Three" }]} />
            <Toggle checked={t} onChange={setT} label="Demo toggle" />
          </div>
        </Card>

        <Card className="col-span-6 flex flex-col gap-8">
          <CardHead title="Status" sub="Never colour alone: always a word or icon too" />
          <div className="flex flex-wrap gap-4">
            <Tag>Neutral</Tag>
            <Tag tone="brand">Brand</Tag>
            <Tag tone="good">Confirmed</Tag>
            <Tag tone="warn">Pending</Tag>
            <Tag tone="bad">Failed</Tag>
            <span className="flex items-center gap-2 text-caption1 text-soft"><Dot tone="good" /> Live</span>
            <Spinner />
          </div>
          <Notice tone="info" title="Info">Plain words, short.</Notice>
          <Notice tone="bad" title="Critical: burn address">Tokens sent here can never be recovered.</Notice>
          <div className="flex gap-8">
            <Btn size="sm" variant="line" onClick={() => toast({ tone: "good", title: "Signed and sent", sub: "0.25 ETH to 0x8a3F…9c21" })}>Show toast</Btn>
            <Skeleton w={120} h={24} />
          </div>
        </Card>

        <Card className="col-span-6">
          <CardHead title="Type ramp" sub="Fluent 2 sizes, Geist / Geist Mono / Geist Pixel" />
          {RAMP.map((r) => (
            <p key={r} className={`text-${r} truncate text-ink`}>
              <span className="label mr-6 inline-block w-[72px] text-muted">{r}</span>Plug in. Unlock. Sign.
            </p>
          ))}
          <p className="mono mt-6 text-body1 text-soft">0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266</p>
          <Stat label="Pixel" value="$12,402.18" />
        </Card>

        <Card className="col-span-6">
          <CardHead title="Spacing" sub="Carbon's one scale: 2 to 96 px" />
          {SPACE.map((s) => (
            <div key={s} className="flex items-center gap-6 py-1">
              <span className="label w-[56px] text-muted">space-{s}</span>
              <span className="h-[8px] bg-blue" style={{ width: `var(--space-${s})` }} />
            </div>
          ))}
          <div className="mt-12 grid grid-cols-6 gap-4">
            {["blue-30", "blue-40", "blue-50", "blue-60", "blue-70", "blue-90", "gray-0", "gray-1", "gray-2", "gray-3", "gray-4", "gray-9"].map((c) => (
              <div key={c}>
                <div className="h-[32px] shadow-[inset_0_0_0_1px_var(--color-border)]" style={{ background: `var(--${c})` }} />
                <p className="label mt-2 text-muted">{c}</p>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </>
  );
}
