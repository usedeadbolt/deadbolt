import { useEffect, useState, type ReactNode } from "react";
import type { UpdateState } from "@shared/ipc";
import { CHAINS } from "@shared/chains";
import { useStore, type Route } from "../store";
import { SmoothPanel } from "../fx/smooth";
import { Logo } from "./Brand";
import { Btn } from "./Btn";
import { IChart, IHome, ILink, IList, ILock, IPerps, IReceive, ISend, ISettings, IShield, ISwap, ITimer, IUsb } from "./icons";
import { Select, TokenIcon } from "./kit";
import { LockStatus } from "./LockBolt";

const NAV: { group: string; items: [Route, string, ReactNode][] }[] = [
  {
    group: "Wallet",
    items: [
      ["home", "Home", <IHome key="h" />],
      ["send", "Send", <ISend key="s" />],
      ["receive", "Receive", <IReceive key="r" />],
      ["activity", "Activity", <IList key="a" />],
    ],
  },
  {
    group: "Trade",
    items: [
      ["swap", "Swap", <ISwap key="sw" />],
      ["perps", "Perps", <IPerps key="p" />],
      ["pnl", "Profit and loss", <IChart key="c" />],
    ],
  },
  {
    group: "Safety",
    items: [
      ["approvals", "Approvals", <IShield key="ap" />],
      ["dapps", "Connected apps", <ILink key="d" />],
      ["settings", "Settings", <ISettings key="st" />],
    ],
  },
];

// The app frame: a fixed 240px sidebar and one scrolling main panel (Lenis inside it), on the 12-column grid.
export function Shell({ children }: { children: ReactNode }) {
  const { route, go, lock, lockNow, askUnlock, minutesLeft, accounts, current, setAccount, chain, setChain, setSetupMode, settings } = useStore();
  return (
    <div className="relative z-[1] grid h-full grid-cols-[240px_1fr]">
      <aside className="flex min-h-0 flex-col border-r border-line bg-sunken">
        <div className="flex h-[64px] items-center px-12">
          <Logo size={24} />
        </div>
        <nav aria-label="Main" className="scroll flex-1 px-6 pb-12">
          {NAV.map((g) => (
            <div key={g.group} className="mt-12 first:mt-4">
              <p className="label mb-4 px-8 text-muted">{g.group}</p>
              <ul className="flex flex-col gap-1">
                {g.items.map(([r, name, icon]) => (
                  <li key={r}>
                    <button type="button" className="nav-item" aria-current={route === r ? "page" : undefined} onClick={() => go(r)}>
                      <span className={route === r ? "text-brand-text" : ""}>{icon}</span>
                      {name}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        <div className="flex flex-col gap-4 border-t border-line p-8">
          {lock === "unlocked" ? (
            <>
              <p className="mono tabular flex items-center gap-4 px-4 text-caption1 text-muted">
                <ITimer size={12} /> Auto-lock in {minutesLeft} min
              </p>
              <Btn variant="line" size="sm" block arrow={false} icon={<ILock size={12} />} onClick={lockNow}>
                Lock now
              </Btn>
            </>
          ) : (
            <>
              <p className="flex items-center gap-4 px-4 text-caption1 text-muted">
                <IUsb size={14} /> {lock === "no-usb" ? "No USB plugged in" : "USB plugged in"}
              </p>
              {lock === "no-usb" && (
                <button type="button" className="px-4 text-left text-caption1 text-brand-text hover:text-ink" onClick={() => setSetupMode("recover")}>
                  Lost your USB? Recover
                </button>
              )}
            </>
          )}
        </div>
      </aside>

      <div className="flex min-h-0 flex-col">
        <header className="flex h-[64px] shrink-0 items-center justify-between gap-8 border-b border-line px-16">
          <div className="flex items-center gap-6">
            {current && (
              <Select
                label="Account"
                value={String(current.index)}
                onChange={setAccount}
                options={accounts.map((a) => ({ value: String(a.index), label: a.name, hint: `${a.evm.slice(0, 6)}…${a.evm.slice(-4)}` }))}
              />
            )}
            <Select
              label="Network"
              value={chain}
              onChange={setChain}
              options={[{ value: "all" as const, label: "All networks" }, ...CHAINS.filter((c) => !c.testnet || settings?.showTestnets).map((c) => ({ value: c.id, label: c.name, icon: <TokenIcon symbol={c.symbol} size={18} /> }))]}
            />
          </div>
          <div className="flex items-center gap-8">
            <LockStatus state={lock} minutesLeft={minutesLeft} variant="bar" />
            {lock === "locked" && (
              <Btn size="sm" onClick={() => askUnlock()}>
                Unlock
              </Btn>
            )}
          </div>
        </header>
        <UpdateBar />
        <SmoothPanel className="min-h-0 flex-1" resetKey={route}>
          <main key={route} className="screen-in mx-auto w-full max-w-[1264px] px-16 py-16">
            {children}
          </main>
        </SmoothPanel>
      </div>
    </div>
  );
}

function UpdateBar() {
  const [s, setS] = useState<UpdateState | null>(null);
  useEffect(() => {
    void window.deadbolt.invoke("update:state").then(setS);
    return window.deadbolt.on("update:state", setS);
  }, []);
  if (s?.status !== "ready") return null;
  return (
    <div className="flex items-center justify-between gap-8 border-b border-line bg-brand-subtle px-16 py-4">
      <p className="text-body1 text-brand-text">Deadbolt {s.next} is ready. It installs when you close Deadbolt.</p>
      <Btn size="sm" onClick={() => void window.deadbolt.invoke("update:restart")}>Restart to update</Btn>
    </div>
  );
}
