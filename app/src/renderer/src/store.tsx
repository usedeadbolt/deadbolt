import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Account, LockInfo, Portfolio, Settings } from "@shared/ipc";
import type { LockState } from "./ui/LockBolt";
import type { ChainId } from "./mock";

// Screen-side state: which screen, account and network, plus the lock state the back half reports (lock:state).

export type Route = "home" | "send" | "receive" | "swap" | "perps" | "pnl" | "activity" | "approvals" | "dapps" | "settings" | "design";
export const ROUTES: Route[] = ["home", "send", "receive", "swap", "perps", "pnl", "activity", "approvals", "dapps", "settings", "design"];

type Store = {
  route: Route;
  go: (r: Route) => void;
  info: LockInfo;
  lock: LockState; // what the screens draw: setup counts as no-usb
  minutesLeft: number | undefined;
  unlockOpen: boolean;
  setupMode: "first" | "recover" | null;
  setSetupMode: (m: "first" | "recover" | null) => void;
  askUnlock: (open?: boolean) => void;
  lockNow: () => void;
  accounts: Account[];
  current: Account | undefined; // the selected account (undefined before setup)
  account: string;
  setAccount: (id: string) => void;
  chain: ChainId | "all";
  setChain: (c: ChainId | "all") => void;
  portfolio: Portfolio | null;
  loading: boolean;
  loadError: string | null;
  refresh: () => Promise<void>;
  settings: Settings | null;
  setSettings: (s: Settings) => void;
};

const Ctx = createContext<Store | null>(null);
export const useStore = () => useContext(Ctx)!;

const fromHash = (): Route => {
  const h = location.hash.replace(/^#\/?/, "") as Route;
  return ROUTES.includes(h) ? h : "home";
};

const START: LockInfo = { state: "no-usb", usbLabel: null, lockAt: null, retryAt: null };

export function StoreProvider({ children }: { children: ReactNode }) {
  const [route, setRoute] = useState<Route>(fromHash);
  const [info, setInfo] = useState<LockInfo>(START);
  const [now, setNow] = useState(Date.now());
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [setupMode, setSetupMode] = useState<"first" | "recover" | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [account, setAccount] = useState("0");
  const [chain, setChain] = useState<ChainId | "all">("all");
  const [portfolio, setPortfolio] = useState<Portfolio | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const cur = accounts.find((a) => String(a.index) === account) ?? accounts[0];
  const testnets = !!settings?.showTestnets;

  const refresh = async () => {
    if (!cur) return;
    setLoading(true);
    const r = await window.deadbolt.invoke("balances:refresh", { evm: cur.evm, sol: cur.sol, testnets });
    setLoading(false);
    if (r.ok) {
      setPortfolio(r.portfolio);
      setLoadError(null);
    } else setLoadError(r.message);
  };

  // balances: cached first (instant), then fresh, then every minute
  useEffect(() => {
    if (!cur) return;
    let live = true;
    void window.deadbolt.invoke("balances:get", { evm: cur.evm, sol: cur.sol, testnets }).then((p) => live && setPortfolio(p));
    void refresh();
    const t = setInterval(() => void refresh(), 60_000);
    const off = window.deadbolt.on("balances:updated", (p) => p.evm === cur.evm && p.sol === cur.sol && setPortfolio(p));
    return () => {
      live = false;
      clearInterval(t);
      off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur?.evm, cur?.sol, testnets]);

  useEffect(() => {
    void window.deadbolt.invoke("settings:get").then(setSettings);
  }, []);

  useEffect(() => {
    const on = () => setRoute(fromHash());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);

  // the lock state comes from the back half, live
  useEffect(() => {
    const apply = (i: LockInfo) => {
      setInfo(i);
      // no wallet: setup takes the window (and stays until its last step, even after the state changes)
      if (i.state === "setup") setSetupMode((m) => m ?? "first");
    };
    void window.deadbolt.invoke("lock:info").then(apply);
    void window.deadbolt.invoke("accounts:list").then(setAccounts);
    const offA = window.deadbolt.on("accounts:changed", setAccounts);
    const offL = window.deadbolt.on("lock:state", (i) => {
      apply(i);
      if (i.state !== "locked") setUnlockOpen(false);
    });
    return () => {
      offA();
      offL();
    };
  }, []);

  // using the app pushes auto-lock back (at most every 20 s, so it costs nothing)
  useEffect(() => {
    let last = 0;
    const touch = () => {
      if (Date.now() - last < 20_000) return;
      last = Date.now();
      void window.deadbolt.invoke("lock:touch");
    };
    addEventListener("pointerdown", touch, { passive: true });
    addEventListener("keydown", touch);
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => {
      removeEventListener("pointerdown", touch);
      removeEventListener("keydown", touch);
      clearInterval(t);
    };
  }, []);

  const go = (r: Route) => {
    location.hash = `/${r}`;
    setRoute(r);
  };

  const lock: LockState = info.state === "unlocked" ? "unlocked" : info.state === "locked" ? "locked" : "no-usb";
  const minutesLeft = info.lockAt ? Math.max(1, Math.ceil((info.lockAt - now) / 60_000)) : undefined;

  return (
    <Ctx.Provider
      value={{
        route,
        go,
        info,
        lock,
        minutesLeft,
        unlockOpen,
        setupMode,
        setSetupMode,
        askUnlock: (o = true) => setUnlockOpen(o),
        lockNow: () => void window.deadbolt.invoke("lock:lock").then(setInfo),
        accounts,
        current: accounts.find((a) => String(a.index) === account) ?? accounts[0],
        account,
        setAccount,
        chain,
        setChain,
        portfolio,
        loading,
        loadError,
        refresh,
        settings,
        setSettings,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}
