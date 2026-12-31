import { EventEmitter } from "node:events";
import { CHAINS, MAINNETS, chainById, type Chain } from "../shared/chains";
import type { Asset, Portfolio } from "../shared/ipc";
import { api, rpc } from "./net";
import { readJson, writeJson } from "./store";

// Balances for an account on every network, with prices. Assets are identified by network + contract (never by
// ticker), and a token without a price is shown as "No price", not guessed.
//
//   EVM:    native balance (eth_getBalance) + ERC-20s (Alchemy's token balances), names from token metadata (cached)
//   Solana: Helius DAS getAssetsByOwner (SPL + Token-2022, with names and decimals) + native SOL
//   Prices: DefiLlama (coingecko:<id> for natives, <chain>:<address> for tokens) + 24 h change
// Tokens nobody prices are usually airdropped spam; they're counted but listed apart ("hidden") unless the user added
// them on purpose.

type Meta = { symbol: string; name: string; decimals: number };
type Custom = { chain: string; address: string };
const metaCache = new Map<string, Meta | null>(Object.entries(readJson<Record<string, Meta | null>>("tokens-meta.json", {})));
const saveMeta = () => writeJson("tokens-meta.json", Object.fromEntries(metaCache));
export const customTokens = (): Custom[] => readJson<Custom[]>("tokens-custom.json", []);
const userHidden = (): string[] => readJson<string[]>("tokens-hidden.json", []);
export function setHidden(chain: string, address: string, hide: boolean) {
  const k = key(chain, address);
  const list = userHidden().filter((x) => x !== k);
  writeJson("tokens-hidden.json", hide ? [...list, k] : list);
}
const key = (chain: string, address: string) => `${chain}:${address.toLowerCase()}`;

const fromUnits = (raw: bigint, decimals: number): string => {
  const neg = raw < 0n;
  const v = neg ? -raw : raw;
  const s = v.toString().padStart(decimals + 1, "0");
  const int = s.slice(0, s.length - decimals) || "0";
  const frac = decimals ? s.slice(s.length - decimals).replace(/0+$/, "") : "";
  return (neg ? "-" : "") + int + (frac ? "." + frac : "");
};
const num = (s: string) => Number(s);

// ---------- EVM ----------

const ERC20 = { name: "0x06fdde03", symbol: "0x95d89b41", decimals: "0x313ce567", balanceOf: "0x70a08231" };
function decodeString(hex: string): string {
  const h = hex.replace(/^0x/, "");
  if (h.length === 64) return Buffer.from(h, "hex").toString("utf8").replace(/\0+$/, ""); // bytes32 tokens (old MKR)
  if (h.length < 128) return "";
  const len = parseInt(h.slice(64, 128), 16);
  return Buffer.from(h.slice(128, 128 + len * 2), "hex").toString("utf8");
}

export async function evmMeta(c: Chain, address: string): Promise<Meta | null> {
  const k = key(c.id, address);
  if (metaCache.has(k)) return metaCache.get(k)!;
  let m: Meta | null = null;
  try {
    const r = await rpc<{ name: string | null; symbol: string | null; decimals: number | null }>(c, "alchemy_getTokenMetadata", [address]);
    if (r && r.decimals !== null && r.symbol) m = { name: r.name || r.symbol, symbol: r.symbol, decimals: r.decimals };
  } catch {
    // Alchemy doesn't know it: read it from the contract itself
    try {
      const [n, s, d] = await Promise.all(["name", "symbol", "decimals"].map((f) => rpc<string>(c, "eth_call", [{ to: address, data: ERC20[f as "name"] }, "latest"])));
      m = { name: decodeString(n) || decodeString(s), symbol: decodeString(s), decimals: parseInt(d, 16) };
      if (!m.symbol || !Number.isFinite(m.decimals)) m = null;
    } catch {
      m = null;
    }
  }
  metaCache.set(k, m);
  saveMeta();
  return m;
}

async function evmAssets(c: Chain, owner: string): Promise<Asset[]> {
  const out: Asset[] = [];
  const wei = BigInt(await rpc<string>(c, "eth_getBalance", [owner, "latest"]));
  out.push({ chain: c.id, address: null, symbol: c.symbol, name: c.symbol === "ETH" ? "Ether" : c.symbol, decimals: c.decimals, raw: wei.toString(), amount: fromUnits(wei, c.decimals), price: null, usd: null, change: null, custom: false, hidden: false });
  let list: { contractAddress: string; tokenBalance: string | null }[] = [];
  try {
    const r = await rpc<{ tokenBalances: typeof list }>(c, "alchemy_getTokenBalances", [owner, "erc20"]);
    list = r.tokenBalances ?? [];
  } catch {
    list = []; // public fallback node: only custom tokens below
  }
  const custom = customTokens().filter((t) => t.chain === c.id).map((t) => t.address.toLowerCase());
  const seen = new Set<string>();
  // all-ones balances are a classic spam trick; skip zeros too
  const held = list.map((t) => ({ t, raw: t.tokenBalance ? BigInt(t.tokenBalance) : 0n })).filter(({ raw }) => raw !== 0n && raw.toString(16).length < 64);
  const metas = new Map<string, Meta | null>();
  for (let i = 0; i < held.length; i += 10) await Promise.all(held.slice(i, i + 10).map(async ({ t }) => metas.set(t.contractAddress, await evmMeta(c, t.contractAddress))));
  for (const { t, raw } of held) {
    seen.add(t.contractAddress.toLowerCase());
    const m = metas.get(t.contractAddress);
    if (!m) continue;
    out.push({ chain: c.id, address: t.contractAddress.toLowerCase(), symbol: m.symbol, name: m.name, decimals: m.decimals, raw: raw.toString(), amount: fromUnits(raw, m.decimals), price: null, usd: null, change: null, custom: custom.includes(t.contractAddress.toLowerCase()), hidden: false });
  }
  // custom tokens Alchemy didn't list (or with a zero balance): read balanceOf directly
  for (const addr of custom.filter((a) => !seen.has(a))) {
    const m = await evmMeta(c, addr);
    if (!m) continue;
    let raw = 0n;
    try {
      raw = BigInt(await rpc<string>(c, "eth_call", [{ to: addr, data: ERC20.balanceOf + owner.slice(2).toLowerCase().padStart(64, "0") }, "latest"]));
    } catch {
      /* keep 0 */
    }
    out.push({ chain: c.id, address: addr, symbol: m.symbol, name: m.name, decimals: m.decimals, raw: raw.toString(), amount: fromUnits(raw, m.decimals), price: null, usd: null, change: null, custom: true, hidden: false });
  }
  return out;
}

// ---------- Solana ----------

const SOL_MINT = "So11111111111111111111111111111111111111112";
type DasItem = { id: string; interface: string; content?: { metadata?: { name?: string; symbol?: string } }; token_info?: { balance?: number | string; decimals?: number; symbol?: string; price_info?: { price_per_token?: number } } };

async function solAssets(c: Chain, owner: string): Promise<Asset[]> {
  const out: Asset[] = [];
  const custom = customTokens().filter((t) => t.chain === c.id).map((t) => t.address);
  try {
    const r = await rpc<{ items: DasItem[]; nativeBalance?: { lamports: number } }>(c, "getAssetsByOwner", { ownerAddress: owner, page: 1, limit: 1000, displayOptions: { showFungible: true, showNativeBalance: true, showZeroBalance: false } });
    const lamports = BigInt(r.nativeBalance?.lamports ?? 0);
    out.push({ chain: c.id, address: null, symbol: "SOL", name: "Solana", decimals: 9, raw: lamports.toString(), amount: fromUnits(lamports, 9), price: null, usd: null, change: null, custom: false, hidden: false });
    for (const it of r.items) {
      if (it.interface !== "FungibleToken" && it.interface !== "FungibleAsset") continue;
      const ti = it.token_info;
      if (!ti || ti.decimals === undefined || !ti.balance) continue;
      const raw = BigInt(ti.balance);
      if (raw === 0n) continue;
      const symbol = ti.symbol || it.content?.metadata?.symbol || it.id.slice(0, 4);
      out.push({ chain: c.id, address: it.id, symbol, name: it.content?.metadata?.name || symbol, decimals: ti.decimals, raw: raw.toString(), amount: fromUnits(raw, ti.decimals), price: null, usd: null, change: null, custom: custom.includes(it.id), hidden: false });
    }
  } catch {
    // no DAS (public node): native balance only
    const lamports = BigInt((await rpc<{ value: number }>(c, "getBalance", [owner])).value);
    out.push({ chain: c.id, address: null, symbol: "SOL", name: "Solana", decimals: 9, raw: lamports.toString(), amount: fromUnits(lamports, 9), price: null, usd: null, change: null, custom: false, hidden: false });
  }
  return out;
}

// ---------- prices ----------

const llamaId = (a: Asset): string | null => {
  const c = chainById(a.chain)!;
  if (c.testnet) return null;
  if (!a.address) return `coingecko:${c.coingecko}`;
  return `${c.llama}:${a.address}`;
};

async function price(assets: Asset[]): Promise<number> {
  const ids = [...new Set(assets.map(llamaId).filter(Boolean) as string[])];
  let at = Date.now();
  for (let i = 0; i < ids.length; i += 80) {
    const part = ids.slice(i, i + 80).join(",");
    try {
      const [p, ch] = await Promise.all([api<{ coins: Record<string, { price: number; timestamp: number; confidence?: number }> }>(`/prices?coins=${part}`), api<{ coins: Record<string, number> }>(`/change?coins=${part}`).catch(() => ({ coins: {} as Record<string, number> }))]);
      for (const a of assets) {
        const id = llamaId(a);
        const q = id ? p.coins[id] : undefined;
        // DefiLlama marks thin prices with low confidence; treat those as no price
        if (!q || (q.confidence !== undefined && q.confidence < 0.5)) continue;
        a.price = q.price;
        a.usd = num(a.amount) * q.price;
        a.change = id && ch.coins[id] !== undefined ? ch.coins[id] : null;
        at = Math.min(at, q.timestamp * 1000);
      }
    } catch {
      /* prices are optional: assets stay "No price" */
    }
  }
  return at;
}

// ---------- the portfolio ----------

export class Balances extends EventEmitter {
  private cache = new Map<string, Portfolio>(Object.entries(readJson<Record<string, Portfolio>>("balances.json", {})));
  private running = new Map<string, Promise<Portfolio>>();

  get(evm: string, sol: string, testnets = false): Portfolio | null {
    return this.cache.get(`${evm}|${sol}|${testnets ? 1 : 0}`) ?? null;
  }

  refresh(evm: string, sol: string, testnets = false): Promise<Portfolio> {
    const k = `${evm}|${sol}|${testnets ? 1 : 0}`;
    const r = this.running.get(k);
    if (r) return r;
    const p = this.load(evm, sol, testnets).finally(() => this.running.delete(k));
    this.running.set(k, p);
    return p;
  }

  private async load(evm: string, sol: string, testnets: boolean): Promise<Portfolio> {
    const chains = testnets ? CHAINS : MAINNETS;
    const failed: string[] = [];
    const lists = await Promise.all(
      chains.map(async (c) => {
        try {
          return c.kind === "evm" ? await evmAssets(c, evm) : await solAssets(c, sol);
        } catch {
          failed.push(c.id);
          return [] as Asset[];
        }
      }),
    );
    const assets = lists.flat().filter((a) => a.raw !== "0" || a.custom);
    const pricedAt = await price(assets);
    const hid = new Set(userHidden());
    // unpriced and not added on purpose: likely spam. Or hidden by the user.
    for (const a of assets) a.hidden = (a.usd === null && !!a.address && !a.custom) || (!!a.address && hid.has(key(a.chain, a.address)));
    assets.sort((a, b) => (b.usd ?? -1) - (a.usd ?? -1));
    const shown = assets.filter((a) => !a.hidden);
    const p: Portfolio = {
      evm,
      sol,
      assets,
      totalUsd: shown.reduce((s, a) => s + (a.usd ?? 0), 0),
      partial: shown.some((a) => a.usd === null) || failed.length > 0,
      failed,
      pricedAt,
      updatedAt: Date.now(),
    };
    this.cache.set(`${evm}|${sol}|${testnets ? 1 : 0}`, p);
    writeJson("balances.json", Object.fromEntries(this.cache));
    this.emit("updated", p);
    return p;
  }
}

// ---------- custom tokens ----------

export async function previewToken(chain: string, address: string): Promise<Meta & { chain: string; address: string }> {
  const c = chainById(chain);
  if (!c) throw new Error("Unknown network.");
  if (c.kind === "evm") {
    if (!/^0x[0-9a-fA-F]{40}$/.test(address)) throw new Error("That isn't a contract address.");
    const code = await rpc<string>(c, "eth_getCode", [address, "latest"]);
    if (!code || code === "0x") throw new Error(`There's no contract at that address on ${c.name}.`);
    metaCache.delete(key(c.id, address));
    const m = await evmMeta(c, address);
    if (!m) throw new Error("That contract doesn't look like a token (no symbol or decimals).");
    return { ...m, chain, address: address.toLowerCase() };
  }
  const r = await rpc<DasItem>(c, "getAsset", { id: address });
  if (!r?.token_info || r.token_info.decimals === undefined) throw new Error("That isn't a Solana token mint.");
  const symbol = r.token_info.symbol || r.content?.metadata?.symbol || address.slice(0, 4);
  return { chain, address, symbol, name: r.content?.metadata?.name || symbol, decimals: r.token_info.decimals };
}

export function addToken(chain: string, address: string) {
  const list = customTokens();
  if (!list.some((t) => t.chain === chain && t.address.toLowerCase() === address.toLowerCase())) writeJson("tokens-custom.json", [...list, { chain, address }]);
}
export function removeToken(chain: string, address: string) {
  writeJson("tokens-custom.json", customTokens().filter((t) => !(t.chain === chain && t.address.toLowerCase() === address.toLowerCase())));
}
export { SOL_MINT };
