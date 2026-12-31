// The short list of things the screen is allowed to ask the back half for. The screen never sees a key, a
// recovery phrase or a password after it is typed: it asks, the back half does the work and answers with plain data.
// Every channel is listed here once; the preload only forwards these names, and the main process only answers these.

export type LockStateName = "setup" | "no-usb" | "locked" | "unlocked";
export type LockInfo = { state: LockStateName; usbLabel: string | null; lockAt: number | null; retryAt: number | null };
export type Drive = { letter: string; label: string; removable: boolean; size: number; free: number; volSerial: string; hasKey: boolean };
export type Settings = { autoLockMin: number; confirmBigOrders: boolean; bigOrderUsd: number; showTestnets: boolean };
// a holding: `address` is the token contract / mint, null for the network's own coin
export type Asset = { chain: string; address: string | null; symbol: string; name: string; decimals: number; raw: string; amount: string; price: number | null; usd: number | null; change: number | null; custom: boolean; hidden: boolean };
export type Portfolio = { evm: string; sol: string; assets: Asset[]; totalUsd: number; partial: boolean; failed: string[]; pricedAt: number; updatedAt: number };
export type TokenPreview = { chain: string; address: string; symbol: string; name: string; decimals: number };
export type Check = { level: "critical" | "warn" | "ok"; title: string; sub?: string };
// a transaction built and checked but not signed: what the review sheet shows
export type PreparedView = { title?: string | null; id: string; chain: string; from: string; to: string; asset: string | null; symbol: string; decimals: number; amount: string; raw: string; feeNative: string; feeSymbol: string; feeUsd: number | null; feeMax: string; checks: Check[]; blocked: boolean; note: string | null };
export type TxStatus = { chain: string; hash: string; status: "pending" | "confirmed" | "failed" };
export type ActivityItem = { id: string; chain: string; hash: string; url: string; kind: "send" | "receive" | "swap" | "contract" | "perp"; title: string; counterparty: string | null; at: number; status: "pending" | "confirmed" | "failed"; spam: boolean; usd: number | null };
export type Approval = { chain: string; token: string; symbol: string; spender: string; spenderName: string | null; amount: string; unlimited: boolean; raw: string; tokenAccount?: string; program?: string };
export type SwapQuote = { chain: string; sell: { address: string; symbol: string; decimals: number; amount: string }; buy: { address: string; symbol: string; decimals: number; amount: string }; minBuy: string; fee: string; feeSymbol: string; venueFee: string | null; route: string; via: "0x" | "Jupiter"; priceImpact: number | null; needsApproval: boolean; lowBalance: boolean; feeOff?: boolean; at: number };
export type PerpMarket = { coin: string; index: number; szDecimals: number; maxLeverage: number; onlyIsolated: boolean; delisted: boolean; mark: number; change: number; funding: number; openInterestUsd: number; volumeUsd: number };
export type PerpPosition = { coin: string; size: number; entry: number; value: number; pnl: number; roe: number; liq: number | null; leverage: number; cross: boolean; margin: number };
export type PerpOrder = { oid: number; coin: string; side: "buy" | "sell"; size: number; price: number; trigger: number | null; kind: string; reduceOnly: boolean; tpsl: boolean };
export type PerpAccount = { user: string; accountValue: number; withdrawable: number; marginUsed: number; positions: PerpPosition[]; orders: PerpOrder[]; builderApproved: boolean; builderActive: boolean; testnet: boolean };
export type Candle = { t: number; o: number; h: number; l: number; c: number; v: number };
export type CandleInterval = "1m" | "5m" | "15m" | "1h" | "4h" | "1d";
export type PnlRange = "1d" | "1w" | "1m" | "all";
export type PnlReport = { range: PnlRange; total: number; walletNow: number; change: number; perps: { value: number; pnl: number }; series: { t: number; v: number; estimated: boolean }[]; estimatedBefore: number | null; byChain: { chain: string; usd: number }[]; swaps: { title: string; chain: string; at: number; status: string }[] };
export type DappProposal = { id: number; name: string; url: string; description: string; verified: "valid" | "invalid" | "unknown" | "scam"; chains: string[]; unsupported: string[] };
export type DappRequest = { id: number; app: { name: string; url: string; verified: DappProposal["verified"] }; chain: string; method: string; kind: "tx" | "message" | "typed" | "sol-tx"; title: string; rows: [string, string][]; checks: Check[]; message?: string; tx?: PreparedView };
export type DappSession = { topic: string; name: string; url: string; chains: string[]; expiry: number };
export type UpdateState = { status: "idle" | "dev" | "checking" | "current" | "downloading" | "ready" | "rejected" | "error"; version: string; next: string | null; message: string | null };
export type Account = { index: number; name: string; evm: string; sol: string };
export type SlotInfo = { usbId: string; label: string; added: number; plugged: boolean; letter: string | null };

// expected failures come back as data, not thrown errors (Electron flattens thrown errors into one string)
export type Fail = { ok: false; code: string; message: string };
export type Result<T = object> = ({ ok: true } & T) | Fail;

export type Channels = {
  "app:ping": { req: void; res: "pong" };
  "app:info": { req: void; res: { name: string; version: string; electron: string; platform: string } };
  "lock:info": { req: void; res: LockInfo };
  "lock:unlock": { req: { password: string }; res: Result<{ info: LockInfo }> };
  "lock:lock": { req: void; res: LockInfo };
  "lock:touch": { req: void; res: void };
  "usb:drives": { req: void; res: Drive[] };
  "settings:get": { req: void; res: Settings };
  "settings:set": { req: Partial<Settings>; res: Settings };
  "setup:newPhrase": { req: void; res: { words: string[] } };
  "setup:quiz": { req: void; res: Result<{ positions: number[] }> };
  "setup:check": { req: { answers: string[] }; res: { ok: boolean } };
  "setup:import": { req: { phrase: string }; res: Result<{ words: number }> };
  "setup:create": { req: { letter: string; password: string; replace?: boolean }; res: Result };
  "setup:cancel": { req: void; res: void };
  "usb:slots": { req: void; res: SlotInfo[] };
  "usb:pairBackup": { req: { letter: string; password: string }; res: Result };
  "usb:remove": { req: { usbId: string; erase: boolean }; res: Result };
  "pw:change": { req: { oldPassword: string; newPassword: string }; res: Result };
  "phrase:reveal": { req: { password: string }; res: Result<{ words: string[] }> };
  "wallet:reset": { req: { erase: boolean }; res: Result };
  "accounts:list": { req: void; res: Account[] };
  "accounts:add": { req: { name: string }; res: Result<{ account: Account }> };
  "accounts:rename": { req: { index: number; name: string }; res: Account[] };
  "accounts:hide": { req: { index: number }; res: Account[] };
  "net:status": { req: void; res: { backend: boolean; api: string } };
  "chain:ping": { req: { id: string }; res: Result<{ chainId: string; ms: number }> };
  "balances:get": { req: { evm: string; sol: string; testnets?: boolean }; res: Portfolio | null };
  "balances:refresh": { req: { evm: string; sol: string; testnets?: boolean }; res: Result<{ portfolio: Portfolio }> };
  "tokens:preview": { req: { chain: string; address: string }; res: Result<{ token: TokenPreview }> };
  "tokens:add": { req: { chain: string; address: string }; res: void };
  "tokens:remove": { req: { chain: string; address: string }; res: void };
  "tokens:hide": { req: { chain: string; address: string; hide: boolean }; res: void };
  "tx:prepare": { req: { accountIndex: number; chain: string; to: string; asset: string | null; amount: string }; res: Result<{ tx: PreparedView }> };
  "tx:sign": { req: { id: string }; res: Result<{ hash: string; url: string }> };
  "activity:list": { req: { evm: string; sol: string; testnets?: boolean }; res: Result<{ items: ActivityItem[]; failed: string[] }> };
  "approvals:list": { req: { evm: string; sol: string; testnets?: boolean }; res: Result<{ items: Approval[]; fullScan: string[]; failed: string[] }> };
  "approvals:prepareRevoke": { req: { accountIndex: number; approval: Approval }; res: Result<{ tx: PreparedView }> };
  "swap:quote": { req: { accountIndex: number; chain: string; sell: string; buy: string; amount: string; slippageBps: number }; res: Result<{ quote: SwapQuote }> };
  "swap:prepareApproval": { req: { accountIndex: number; chain: string; sell: string; amount: string }; res: Result<{ tx: PreparedView }> };
  "swap:prepare": { req: { accountIndex: number; chain: string; sell: string; buy: string; amount: string; slippageBps: number }; res: Result<{ tx: PreparedView; quote: SwapQuote }> };
  "perps:markets": { req: void; res: Result<{ markets: PerpMarket[] }> };
  "perps:account": { req: { accountIndex: number }; res: Result<{ account: PerpAccount }> };
  "perps:candles": { req: { coin: string; interval: CandleInterval }; res: Result<{ candles: Candle[] }> };
  "perps:watch": { req: { coin: string; interval: CandleInterval }; res: void };
  "perps:depositPrepare": { req: { accountIndex: number; amount: string }; res: Result<{ tx: PreparedView }> };
  "perps:withdrawPrepare": { req: { accountIndex: number; amount: string }; res: Result<{ tx: PreparedView }> };
  "perps:builderPrepare": { req: { accountIndex: number }; res: Result<{ tx: PreparedView }> };
  "perps:sign": { req: { id: string }; res: Result<{ result: unknown }> };
  "perps:order": { req: { accountIndex: number; coin: string; side: "long" | "short"; size: number; kind: "market" | "limit"; limitPx?: number; leverage: number; cross: boolean; tp?: number | null; sl?: number | null }; res: Result<{ message: string; statuses: string[]; builder: boolean }> };
  "perps:cancel": { req: { accountIndex: number; coin: string; oid: number }; res: Result<{ message: string }> };
  "perps:close": { req: { accountIndex: number; coin: string; fraction: number }; res: Result<{ message: string }> };
  "perps:tpsl": { req: { accountIndex: number; coin: string; tp: number | null; sl: number | null }; res: Result<{ message: string }> };
  "pnl:get": { req: { accountIndex: number; range: PnlRange }; res: Result<{ report: PnlReport }> };
  "wc:pair": { req: { uri: string }; res: Result };
  "wc:fromClipboard": { req: void; res: { uri: string | null } };
  "wc:fromScreen": { req: void; res: Result<{ uri: string | null }> };
  "wc:sessions": { req: void; res: DappSession[] };
  "wc:approve": { req: { id: number; accountIndex: number }; res: Result };
  "wc:reject": { req: { id: number }; res: void };
  "wc:disconnect": { req: { topic: string }; res: void };
  "wc:approveRequest": { req: { id: number }; res: Result };
  "wc:rejectRequest": { req: { id: number }; res: void };
  "update:state": { req: void; res: UpdateState };
  "update:check": { req: void; res: void };
  "update:restart": { req: void; res: Result };
  "dev:swapFrom": { req: { from: string; chain: string; sell: string; buy: string; amount: string; slippageBps: number }; res: Result<{ tx: PreparedView; quote: SwapQuote }> };
  "dev:prepareFrom": { req: { from: string; chain: string; to: string; asset: string | null; amount: string }; res: Result<{ tx: PreparedView }> };
};

export type Channel = keyof Channels;
export type Req<C extends Channel> = Channels[C]["req"];
export type Res<C extends Channel> = Channels[C]["res"];

// Events the back half pushes to the screen. Same rule: listed once.
export type Events = {
  "app:hello": { at: number };
  "lock:state": LockInfo;
  "accounts:changed": Account[];
  "balances:updated": Portfolio;
  "tx:status": TxStatus;
  "perps:mids": Record<string, string>;
  "perps:candle": Candle & { coin: string; interval: CandleInterval };
  "wc:proposal": DappProposal;
  "wc:request": DappRequest;
  "wc:sessions": DappSession[];
  "wc:error": { app: string; message: string };
  "update:state": UpdateState;
};
export type EventName = keyof Events;

export const CHANNELS = ["app:ping", "app:info", "lock:info", "lock:unlock", "lock:lock", "lock:touch", "usb:drives", "settings:get", "settings:set", "setup:newPhrase", "setup:quiz", "setup:check", "setup:import", "setup:create", "setup:cancel", "usb:slots", "usb:pairBackup", "usb:remove", "pw:change", "phrase:reveal", "wallet:reset", "accounts:list", "accounts:add", "accounts:rename", "accounts:hide", "net:status", "chain:ping", "balances:get", "balances:refresh", "tokens:preview", "tokens:add", "tokens:remove", "tokens:hide", "tx:prepare", "tx:sign", "dev:prepareFrom", "activity:list", "approvals:list", "approvals:prepareRevoke", "swap:quote", "swap:prepareApproval", "swap:prepare", "dev:swapFrom", "perps:markets", "perps:account", "perps:candles", "perps:watch", "perps:depositPrepare", "perps:withdrawPrepare", "perps:builderPrepare", "perps:sign", "perps:order", "perps:cancel", "perps:close", "perps:tpsl", "pnl:get", "wc:pair", "wc:fromClipboard", "wc:fromScreen", "wc:sessions", "wc:approve", "wc:reject", "wc:disconnect", "wc:approveRequest", "wc:rejectRequest", "update:state", "update:check", "update:restart"] as const satisfies readonly Channel[];
export const EVENTS = ["app:hello", "lock:state", "accounts:changed", "balances:updated", "tx:status", "perps:mids", "perps:candle", "wc:proposal", "wc:request", "wc:sessions", "wc:error", "update:state"] as const satisfies readonly EventName[];

// What the preload puts on window.deadbolt
export type Bridge = {
  invoke<C extends Channel>(channel: C, ...req: Req<C> extends void ? [] : [Req<C>]): Promise<Res<C>>;
  on<E extends EventName>(event: E, fn: (data: Events[E]) => void): () => void;
};

// compile-time check: every channel and event above is in the allow-lists
type MissingChannel = Exclude<Channel, (typeof CHANNELS)[number]>;
type MissingEvent = Exclude<EventName, (typeof EVENTS)[number]>;
export const LISTS_COMPLETE: [MissingChannel, MissingEvent] extends [never, never] ? true : never = true;
