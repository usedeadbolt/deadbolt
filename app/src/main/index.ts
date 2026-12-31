import { app, BrowserWindow, net, protocol, session, shell } from "electron";
import { join, normalize, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { handle, send, trustSender } from "./ipc";
import { Lock } from "./lock";
import { getSettings, saveSettings, setDataDir } from "./store";
import { listDrives } from "./usb";
import { VaultError } from "./vault";
import * as setup from "./setup";
import * as accounts from "./accounts";
import { API, backendUp, rpc } from "./net";
import { Balances, addToken, previewToken, removeToken, setHidden } from "./balances";
import { Sender, sentHistory } from "./tx";
import { activity, approvals, spenderName } from "./history";
import * as swap from "./swap";
import { Perps } from "./perps";
import * as orders from "./perps-orders";
import { recordSnapshot, report } from "./pnl";
import { Dapps } from "./walletconnect";
import { Updater } from "./updater";
import { PublicKey } from "@solana/web3.js";
import { createRevokeInstruction } from "@solana/spl-token";
import type { Approval } from "../shared/ipc";

// The back half. It owns the window, and later the USB watcher, the vault and all signing. The screen (renderer)
// runs sandboxed with no Node, and can only reach this file through the channels in shared/ipc.ts.

const DEV_URL = process.env.ELECTRON_RENDERER_URL; // set by electron-vite in dev only
// Release builds serve the screen from a private scheme (deadbolt://app/), not file://: the security fuses take away
// file://'s extra rights, and a custom scheme can only ever serve files from the app's own renderer folder.
const RENDERER = normalize(join(__dirname, "../renderer"));
const PAGE_URL = "deadbolt://app/index.html";
protocol.registerSchemesAsPrivileged([{ scheme: "deadbolt", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

// A release build never runs with a debugger attached: anyone who can attach one could read the screen half or
// drive it. (Electron fuses block --inspect; this blocks Chromium's remote debugging.)
if (app.isPackaged && ["remote-debugging-port", "remote-debugging-pipe", "inspect", "inspect-brk", "js-flags"].some((s) => app.commandLine.hasSwitch(s))) {
  app.exit(1);
}

// one Deadbolt at a time: two copies could fight over the vault and the USB
if (!app.requestSingleInstanceLock()) app.quit();

let win: BrowserWindow | null = null;
let lock: Lock;

const fail = (e: unknown) => ({ ok: false as const, code: e instanceof VaultError ? e.code : "error", message: e instanceof Error ? e.message : String(e) });

function isOurPage(url: string) {
  if (DEV_URL && url.startsWith(DEV_URL)) return true;
  return url.split("#")[0] === PAGE_URL || url.split("#")[0] === "deadbolt://app/";
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    backgroundColor: "#0a0a0b",
    title: "Deadbolt",
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      devTools: !app.isPackaged,
      // dev only: keep animations running when the window is behind others, so test screenshots show end states
      backgroundThrottling: app.isPackaged,
    },
  });
  win.once("ready-to-show", () => win?.show());
  // Windows says a device arrived or left (WM_DEVICECHANGE): look for the USB right away instead of at the next poll
  win.hookWindowMessage(0x0219, () => void lock.usb.scan());

  // nothing navigates away from the app; outside links open in the real browser (https only)
  win.webContents.on("will-navigate", (e, url) => {
    if (!isOurPage(url)) e.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-attach-webview", (e) => e.preventDefault());

  void win.loadURL(DEV_URL ?? PAGE_URL);

  win.webContents.on("did-finish-load", () => send(win?.webContents, "app:hello", { at: Date.now() }));
  win.on("closed", () => (win = null));
}

app.on("second-instance", () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

// any web contents created anywhere get the same rules
app.on("web-contents-created", (_e, contents) => {
  contents.on("will-navigate", (e, url) => {
    if (!isOurPage(url)) e.preventDefault();
  });
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
});

app.whenReady().then(() => {
  protocol.handle("deadbolt", (req) => {
    const u = new URL(req.url);
    const file = normalize(join(RENDERER, decodeURIComponent(u.pathname === "/" ? "/index.html" : u.pathname)));
    // nothing outside the renderer folder, ever
    if (u.host !== "app" || !(file + sep).startsWith(RENDERER + sep) || file === RENDERER) return new Response("Not found", { status: 404 });
    return net.fetch(pathToFileURL(file).href);
  });

  setDataDir(join(app.getPath("userData"), "data"), !app.isPackaged);
  lock = new Lock();
  lock.on("state", (info) => {
    // first unlock of a (new or recovered) wallet: make account 0
    if (info.state === "unlocked") {
      try {
        accounts.ensureFirst(lock);
      } catch {
        /* USB pulled in the same moment; next unlock does it */
      }
    }
    send(win?.webContents, "lock:state", info);
    send(win?.webContents, "accounts:changed", accounts.listAccounts());
  });
  lock.start();

  // no camera, mic, location, notifications etc. unless a later phase asks for one on purpose
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);

  trustSender((sender, url) => sender === win?.webContents && isOurPage(url));
  handle("app:ping", () => "pong");
  handle("app:info", () => ({
    name: app.getName(),
    version: app.getVersion(),
    electron: process.versions.electron,
    platform: process.platform,
  }));

  handle("lock:info", () => lock.info());
  handle("lock:unlock", async ({ password }) => {
    try {
      return { ok: true, info: await lock.unlock(password) };
    } catch (e) {
      return fail(e);
    }
  });
  handle("lock:lock", () => {
    lock.lockNow();
    return lock.info();
  });
  handle("lock:touch", () => lock.touch());
  handle("usb:drives", () => listDrives(app.isPackaged));
  handle("settings:get", () => getSettings());
  handle("settings:set", (s) => {
    saveSettings(s);
    if (s.autoLockMin) lock.touch();
    return getSettings();
  });

  // every handler that can fail returns { ok: false, code, message } instead of throwing
  const safe =
    <A, R extends object>(fn: (a: A) => Promise<R | void> | R | void) =>
    async (a: A) => {
      try {
        return { ok: true as const, ...((await fn(a)) ?? {}) } as { ok: true } & R;
      } catch (e) {
        return fail(e);
      }
    };
  const P = app.isPackaged;
  handle("setup:newPhrase", () => setup.newPhrase());
  handle("setup:quiz", safe(() => setup.makeQuiz()));
  handle("setup:check", ({ answers }) => ({ ok: setup.checkQuiz(answers) }));
  handle("setup:import", ({ phrase }) => setup.importPhrase(phrase) as never);
  handle("setup:create", safe((a: { letter: string; password: string; replace?: boolean }) => setup.createWallet(lock, { ...a, isPackaged: P })));
  handle("setup:cancel", () => setup.wipePending());
  handle("usb:slots", () => {
    const cur = lock.usb.current;
    return (lock.vaultFile?.slots ?? []).map((s) => ({ usbId: s.usbId, label: s.label, added: s.added, plugged: cur?.key.usbId === s.usbId, letter: cur?.key.usbId === s.usbId ? cur.letter : null }));
  });
  const needUnlocked = () => {
    if (lock.state() !== "unlocked") throw new VaultError("bad-usb", "Unlock first.");
  };
  handle("usb:pairBackup", safe((a: { letter: string; password: string }) => (needUnlocked(), setup.pairBackup(lock, { ...a, isPackaged: P }))));
  handle(
    "usb:remove",
    safe(({ usbId, erase }: { usbId: string; erase: boolean }) => {
      needUnlocked();
      const cur = lock.usb.current;
      return setup.removeUsb(lock, { usbId, eraseLetter: erase && cur?.key.usbId === usbId ? cur.letter : undefined });
    }),
  );
  handle("pw:change", safe((a: { oldPassword: string; newPassword: string }) => (needUnlocked(), setup.changePw(lock, a))));
  handle("phrase:reveal", safe(({ password }: { password: string }) => (needUnlocked(), setup.revealPhrase(lock, password))));
  handle("wallet:reset", safe(({ erase }: { erase: boolean }) => setup.resetWallet(lock, { eraseLetter: erase ? lock.usb.current?.letter : undefined })));

  const balances = new Balances();
  balances.on("updated", (p) => {
    send(win?.webContents, "balances:updated", p);
    void perps
      .account(p.evm)
      .then((a) => a.accountValue)
      .catch(() => 0)
      .then((pv) => recordSnapshot(p.evm, p.sol, p.totalUsd, pv));
  });
  handle("balances:get", ({ evm, sol, testnets }) => balances.get(evm, sol, testnets));
  handle("balances:refresh", safe(async ({ evm, sol, testnets }: { evm: string; sol: string; testnets?: boolean }) => ({ portfolio: await balances.refresh(evm, sol, testnets) })));
  handle("tokens:preview", safe(async ({ chain, address }: { chain: string; address: string }) => ({ token: await previewToken(chain, address.trim()) })));
  handle("tokens:add", ({ chain, address }) => addToken(chain, address.trim()));
  handle("tokens:remove", ({ chain, address }) => removeToken(chain, address));
  handle("tokens:hide", ({ chain, address, hide }) => setHidden(chain, address, hide));
  const sender = new Sender(lock);
  sender.on("status", (s) => send(win?.webContents, "tx:status", s));
  handle(
    "tx:prepare",
    safe(async (a: { accountIndex: number; chain: string; to: string; asset: string | null; amount: string }) => {
      const acc = accounts.listAccounts().find((x) => x.index === a.accountIndex);
      if (!acc) throw new Error("Unknown account.");
      const c = (await import("../shared/chains")).chainById(a.chain);
      return { tx: await sender.prepare({ ...a, from: c?.kind === "solana" ? acc.sol : acc.evm }) };
    }),
  );
  handle("tx:sign", safe(({ id }: { id: string }) => sender.sign(id)));
  handle(
    "dev:prepareFrom",
    safe(async (a: { from: string; chain: string; to: string; asset: string | null; amount: string }) => {
      if (app.isPackaged) throw new Error("Not available.");
      return { tx: await sender.prepare({ ...a, accountIndex: -1 }) };
    }),
  );
  handle("activity:list", safe(({ evm, sol, testnets }: { evm: string; sol: string; testnets?: boolean }) => activity(evm, sol, !!testnets)));
  handle(
    "approvals:list",
    safe(({ evm, sol, testnets }: { evm: string; sol: string; testnets?: boolean }) => {
      // tokens to check: what the account holds now, plus anything it ever sent or swapped
      const byChain: Record<string, string[]> = {};
      const add = (c: string, a: string | null) => a && (byChain[c] ??= []).includes(a.toLowerCase()) === false && byChain[c].push(a.toLowerCase());
      for (const a of balances.get(evm, sol, testnets)?.assets ?? []) if (!a.hidden) add(a.chain, a.address);
      for (const s of sentHistory()) if (s.from.toLowerCase() === evm.toLowerCase()) add(s.chain, s.asset);
      return approvals(evm, sol, byChain, !!testnets);
    }),
  );
  handle(
    "approvals:prepareRevoke",
    safe(async ({ accountIndex, approval: a }: { accountIndex: number; approval: Approval }) => {
      const acc = accounts.listAccounts().find((x) => x.index === accountIndex);
      if (!acc) throw new Error("Unknown account.");
      const who = a.spenderName ?? `${a.spender.slice(0, 6)}…${a.spender.slice(-4)}`;
      if (a.chain.startsWith("solana")) {
        const ix = createRevokeInstruction(new PublicKey(a.tokenAccount!), new PublicKey(acc.sol), [], new PublicKey(a.program!));
        return { tx: await sender.prepareSolIxs({ accountIndex, from: acc.sol, chain: a.chain, ixs: [ix], title: `Revoked ${a.symbol} for ${who}`, kind: "revoke", symbol: a.symbol, amount: "0", to: a.spender }) };
      }
      const data = ("0x095ea7b3" + a.spender.slice(2).toLowerCase().padStart(64, "0") + "0".repeat(64)) as `0x${string}`;
      return {
        tx: await sender.prepareEvmCall({
          accountIndex,
          from: acc.evm,
          chain: a.chain,
          to: a.token,
          data,
          title: `Revoked ${a.symbol} for ${who}`,
          kind: "revoke",
          symbol: a.symbol,
          amount: "0",
          checks: [{ level: "ok", title: `Sets ${who}'s allowance to 0 ${a.symbol}` }],
        }),
      };
    }),
  );
  void spenderName;
  const fromFor = (index: number, chain: string) => {
    const acc = accounts.listAccounts().find((x) => x.index === index);
    if (!acc) throw new Error("Unknown account.");
    return chain.startsWith("solana") ? acc.sol : acc.evm;
  };
  const perps = new Perps(lock, sender);
  perps.on("mids", (m) => send(win?.webContents, "perps:mids", m));
  perps.on("candle", (c) => send(win?.webContents, "perps:candle", c));
  const evmOf = (index: number) => fromFor(index, "arbitrum");
  handle(
    "pnl:get",
    safe(async ({ accountIndex, range }: { accountIndex: number; range: "1d" | "1w" | "1m" | "all" }) => {
      const acc = accounts.listAccounts().find((x) => x.index === accountIndex);
      if (!acc) throw new Error("Unknown account.");
      const port = balances.get(acc.evm, acc.sol) ?? (await balances.refresh(acc.evm, acc.sol));
      return { report: await report(acc.evm, acc.sol, port.assets, range) };
    }),
  );
  handle("perps:markets", safe(async () => ({ markets: await perps.markets() })));
  handle("perps:account", safe(async ({ accountIndex }: { accountIndex: number }) => ({ account: await perps.account(evmOf(accountIndex)) })));
  handle("perps:candles", safe(async ({ coin, interval }: { coin: string; interval: "1m" | "5m" | "15m" | "1h" | "4h" | "1d" }) => ({ candles: await perps.candles(coin, interval) })));
  handle("perps:watch", ({ coin, interval }) => void perps.watchCandles(coin, interval).catch(() => {}));
  handle("perps:depositPrepare", safe(async ({ accountIndex, amount }: { accountIndex: number; amount: string }) => ({ tx: await perps.depositPrepare({ accountIndex, from: evmOf(accountIndex), amount }) })));
  handle(
    "perps:withdrawPrepare",
    safe(async ({ accountIndex, amount }: { accountIndex: number; amount: string }) => {
      const acct = await perps.account(evmOf(accountIndex));
      return { tx: perps.withdrawPrepare({ accountIndex, from: evmOf(accountIndex), amount, withdrawable: acct.withdrawable }) };
    }),
  );
  handle("perps:builderPrepare", safe(({ accountIndex }: { accountIndex: number }) => ({ tx: perps.builderPrepare({ accountIndex, from: evmOf(accountIndex) }) })));
  handle("perps:sign", safe(async ({ id }: { id: string }) => ({ result: JSON.parse(JSON.stringify(await perps.signAction(id))) })));
  // Hyperliquid's refusals come back as errors with its own message; pass that on in plain words
  const hl = <A extends { accountIndex: number }, R extends object>(fn: (a: A & { from: string }) => Promise<R>) =>
    safe(async (a: A) => {
      try {
        return await fn({ ...a, from: evmOf(a.accountIndex) });
      } catch (e) {
        const m = e instanceof Error ? e.message : String(e);
        throw new Error(m.replace(/^.*?(Must deposit|Insufficient margin|Order|Price|Reduce only|Multi-sig)/s, "$1").slice(0, 300));
      }
    });
  handle("perps:order", hl((a: orders.OrderInput) => orders.placeOrder(perps, a)) as never);
  handle("perps:cancel", hl((a: { accountIndex: number; from: string; coin: string; oid: number }) => orders.cancelOrder(perps, a)) as never);
  handle("perps:close", hl((a: { accountIndex: number; from: string; coin: string; fraction: number }) => orders.closePosition(perps, a)) as never);
  handle("perps:tpsl", hl((a: { accountIndex: number; from: string; coin: string; tp: number | null; sl: number | null }) => orders.setPositionTpsl(perps, a)) as never);
  const dapps = new Dapps(lock, sender, accounts.listAccounts);
  dapps.on("proposal", (p) => {
    send(win?.webContents, "wc:proposal", p);
    if (win && !win.isFocused()) win.flashFrame(true);
  });
  dapps.on("request", (r) => {
    send(win?.webContents, "wc:request", r);
    if (win && !win.isFocused()) win.flashFrame(true);
  });
  dapps.on("sessions", (s) => send(win?.webContents, "wc:sessions", s));
  dapps.on("error", (e) => send(win?.webContents, "wc:error", e));
  // connect to the relay in the background so saved sessions come back after a restart
  void dapps.init().then(() => send(win?.webContents, "wc:sessions", dapps.sessions())).catch(() => {});
  handle("wc:pair", safe(({ uri }: { uri: string }) => dapps.pair(uri)));
  handle("wc:fromClipboard", async () => ({ uri: await dapps.fromClipboard() }));
  handle("wc:fromScreen", safe(async () => ({ uri: await dapps.fromScreen() })));
  handle("wc:sessions", async () => (await dapps.init().catch(() => {}), dapps.sessions()));
  handle("wc:approve", safe(({ id, accountIndex }: { id: number; accountIndex: number }) => dapps.approve(id, accountIndex)));
  handle("wc:reject", ({ id }) => void dapps.reject(id).catch(() => {}));
  handle("wc:disconnect", ({ topic }) => void dapps.disconnect(topic).catch(() => {}));
  handle("wc:approveRequest", safe(async ({ id }: { id: number }) => void (await dapps.approveRequest(id))));
  handle("wc:rejectRequest", ({ id }) => void dapps.rejectRequest(id).catch(() => {}));
  handle("swap:quote", safe(async (a: { accountIndex: number; chain: string; sell: string; buy: string; amount: string; slippageBps: number }) => ({ quote: await swap.quote({ ...a, taker: fromFor(a.accountIndex, a.chain) }) })));
  handle("swap:prepareApproval", safe(async (a: { accountIndex: number; chain: string; sell: string; amount: string }) => ({ tx: await swap.prepareApproval(sender, { ...a, from: fromFor(a.accountIndex, a.chain) }) })));
  handle(
    "dev:swapFrom",
    safe((a: { from: string; chain: string; sell: string; buy: string; amount: string; slippageBps: number }) => {
      if (app.isPackaged) throw new Error("Not available.");
      return swap.prepareSwap(sender, { ...a, accountIndex: -1 });
    }),
  );
  handle("swap:prepare", safe((a: { accountIndex: number; chain: string; sell: string; buy: string; amount: string; slippageBps: number }) => swap.prepareSwap(sender, { ...a, from: fromFor(a.accountIndex, a.chain) })));
  handle("accounts:list", () => accounts.listAccounts());
  handle("accounts:add", safe(({ name }: { name: string }) => ({ account: accounts.addAccount(lock, name) })));
  handle("accounts:rename", ({ index, name }) => (accounts.renameAccount(index, name), accounts.listAccounts()));
  handle("accounts:hide", ({ index }) => (accounts.hideAccount(index), accounts.listAccounts()));
  handle("net:status", async () => ({ backend: await backendUp(), api: API }));
  handle(
    "chain:ping",
    safe(async ({ id }: { id: string }) => {
      const t = Date.now();
      const r = await rpc<string | number>(id, id.startsWith("solana") ? "getSlot" : "eth_chainId");
      return { chainId: String(r), ms: Date.now() - t };
    }),
  );

  const updater = new Updater();
  updater.on("state", (s) => send(win?.webContents, "update:state", s));
  handle("update:state", () => updater.state);
  handle("update:check", () => void updater.check());
  handle("update:restart", safe(() => updater.restartNow()));

  createWindow();
  updater.start();
});

app.on("window-all-closed", () => app.quit());
app.on("before-quit", () => lock?.lockNow());
