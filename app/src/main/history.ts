import { CHAINS, MAINNETS, chainById, explorerTx, type Chain } from "../shared/chains";
import type { ActivityItem, Approval } from "../shared/ipc";
import { api, rpc } from "./net";
import { evmMeta } from "./balances";
import { sentHistory } from "./tx";
import { readJson, writeJson } from "./store";

// Activity and approvals for an account.
//
// Activity: Deadbolt's own record of what it sent (with live status) merged with each network's history:
//   EVM     Alchemy asset transfers (in and out; Etherscan for Mantle, where Alchemy has no transfer index)
//   Solana  recent signatures + the parsed transactions, as balance changes for this wallet
// Incoming tokens nobody prices are almost always spam airdrops; they're flagged so the screen can fold them away.
//
// Approvals (EVM): token allowances still open. Full history from Etherscan where its free plan covers the chain;
// everywhere else, your tokens are checked against well-known spenders plus any contract you've used.
// Solana: token accounts with a delegate.

const APPROVAL_TOPIC = "0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925";
const ETHERSCAN_FREE = new Set([1, 42161, 137, 59144, 5000, 42220, 11155111]);

// spenders people actually approve, same address on most chains
export const KNOWN_SPENDERS: Record<string, string> = {
  "0x000000000022d473030f116ddee9f6b43ac78ba3": "Permit2 (Uniswap, 0x and others)",
  "0x3fc91a3afd70395cd496c647d5a6cc9d4b2b7fad": "Uniswap Universal Router",
  "0x66a9893cc07d91d95644aedd05d03f95e1dba8af": "Uniswap Universal Router v4",
  "0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45": "Uniswap Swap Router 02",
  "0xe592427a0aece92de3edee1f18e0157c05861564": "Uniswap Swap Router",
  "0x0000000000001ff3684f28c67538d4d072c22734": "0x AllowanceHolder",
  "0xdef1c0ded9bec7f1a1670819833240f027b25eff": "0x Exchange Proxy",
  "0x111111125421ca6dc452d289314280a0f8842a65": "1inch Router v6",
  "0x1111111254eeb25477b68fb85ed929f73a960582": "1inch Router v5",
  "0x6131b5fae19ea4f9d964eac0408e4408b66337b5": "KyberSwap",
  "0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae": "LI.FI",
  "0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2": "Aave v3 Pool",
  "0x794a61358d6845594f94dc1db02a252b5b4814ad": "Aave v3 Pool",
  "0xa5e0829caced8ffdd4de3c43696c57f7d7a678ff": "QuickSwap Router",
  "0x10ed43c718714eb63d5aa57b78b54704e256024e": "PancakeSwap Router",
  "0x13f4ea83d0bd40e75c8222255bc855a974568dd4": "PancakeSwap Smart Router",
  "0x2a9c5afb0d0e4bab2bcdae109ec4b0c4be15a165": "Hyperliquid Bridge",
};
export const spenderName = (a: string) => KNOWN_SPENDERS[a.toLowerCase()] ?? null;

// Etherscan's free plan allows 5 calls a second: one at a time, 250 ms apart
let esChain: Promise<unknown> = Promise.resolve();
function etherscan<T>(q: string): Promise<T> {
  const run = esChain.then(() => api<T>(`/etherscan?${q}`));
  esChain = run.catch(() => {}).then(() => new Promise((r) => setTimeout(r, 250)));
  return run;
}

const pad = (a: string) => "0x" + a.slice(2).toLowerCase().padStart(64, "0");
const fmtUnits = (raw: bigint, d: number) => {
  const s = raw.toString().padStart(d + 1, "0");
  const i = s.slice(0, s.length - d), f = s.slice(s.length - d).replace(/0+$/, "");
  return f ? `${i}.${f.slice(0, 6)}` : i;
};
const MAX_SANE = 2n ** 200n; // anything this big is "unlimited" in practice

// ---------- activity ----------

type Transfer = { hash: string; from: string; to: string | null; value: number | null; asset: string | null; category: string; rawContract?: { address: string | null }; metadata?: { blockTimestamp?: string } };

async function evmActivity(c: Chain, owner: string): Promise<ActivityItem[]> {
  const out: ActivityItem[] = [];
  const own = owner.toLowerCase();
  if (c.id === "mantle") {
    const r = await etherscan<{ status: string; result: { hash: string; from: string; to: string; value: string; timeStamp: string; isError: string }[] }>(`chainid=${c.chainId}&module=account&action=txlist&address=${owner}&page=1&offset=25&sort=desc`);
    for (const t of Array.isArray(r.result) ? r.result : []) {
      const outgoing = t.from.toLowerCase() === own;
      out.push({ id: `${c.id}:${t.hash}`, chain: c.id, hash: t.hash, url: explorerTx(c, t.hash), kind: outgoing ? "send" : "receive", title: `${outgoing ? "Sent" : "Received"} ${fmtUnits(BigInt(t.value), 18)} MNT`, counterparty: outgoing ? t.to : t.from, at: Number(t.timeStamp) * 1000, status: t.isError === "1" ? "failed" : "confirmed", spam: false, usd: null });
    }
    return out;
  }
  const params = (dir: "fromAddress" | "toAddress") => [{ [dir]: owner, category: ["external", "erc20"], withMetadata: true, excludeZeroValue: true, maxCount: "0x19", order: "desc" }];
  const [sent, recv] = await Promise.all([
    rpc<{ transfers: Transfer[] }>(c, "alchemy_getAssetTransfers", params("fromAddress")).catch(() => ({ transfers: [] as Transfer[] })),
    rpc<{ transfers: Transfer[] }>(c, "alchemy_getAssetTransfers", params("toAddress")).catch(() => ({ transfers: [] as Transfer[] })),
  ]);
  for (const t of [...sent.transfers, ...recv.transfers]) {
    const outgoing = t.from.toLowerCase() === own;
    const sym = t.asset ?? "token";
    const amount = t.value !== null ? Number(t.value).toLocaleString("en-US", { maximumSignificantDigits: 6 }) : "";
    out.push({
      id: `${c.id}:${t.hash}:${t.rawContract?.address ?? "native"}:${outgoing ? "o" : "i"}`,
      chain: c.id,
      hash: t.hash,
      url: explorerTx(c, t.hash),
      kind: outgoing ? "send" : "receive",
      title: `${outgoing ? "Sent" : "Received"} ${amount} ${sym}`.replace(/\s+/g, " "),
      counterparty: outgoing ? t.to : t.from,
      at: t.metadata?.blockTimestamp ? Date.parse(t.metadata.blockTimestamp) : 0,
      status: "confirmed",
      // incoming tokens Alchemy can't name, or with junk-looking symbols, are almost always airdrop spam
      spam: !outgoing && t.category === "erc20" && (!t.asset || /https?:|www\.|\.com|\.io|claim|visit|reward/i.test(t.asset)),
      usd: null,
    });
  }
  return out;
}

type SolTx = { blockTime: number | null; meta: { err: unknown; preBalances: number[]; postBalances: number[]; preTokenBalances?: { owner?: string; mint: string; uiTokenAmount: { uiAmount: number | null } }[]; postTokenBalances?: { owner?: string; mint: string; uiTokenAmount: { uiAmount: number | null } }[] } | null; transaction: { message: { accountKeys: { pubkey: string }[] } } };

async function solActivity(c: Chain, owner: string): Promise<ActivityItem[]> {
  const sigs = await rpc<{ signature: string; blockTime: number | null; err: unknown }[]>(c, "getSignaturesForAddress", [owner, { limit: 15 }]);
  const out: ActivityItem[] = [];
  await Promise.all(
    sigs.map(async (s) => {
      let title = "Transaction", kind: ActivityItem["kind"] = "contract", counterparty: string | null = null;
      try {
        const tx = await rpc<SolTx | null>(c, "getTransaction", [s.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }]);
        if (tx?.meta) {
          const keys = tx.transaction.message.accountKeys.map((k) => k.pubkey);
          const i = keys.indexOf(owner);
          const solDelta = i >= 0 ? (tx.meta.postBalances[i] - tx.meta.preBalances[i]) / 1e9 : 0;
          const tok = new Map<string, number>();
          for (const b of tx.meta.preTokenBalances ?? []) if (b.owner === owner) tok.set(b.mint, (tok.get(b.mint) ?? 0) - (b.uiTokenAmount.uiAmount ?? 0));
          for (const b of tx.meta.postTokenBalances ?? []) if (b.owner === owner) tok.set(b.mint, (tok.get(b.mint) ?? 0) + (b.uiTokenAmount.uiAmount ?? 0));
          const moved = [...tok].filter(([, d]) => Math.abs(d) > 0);
          const up = moved.filter(([, d]) => d > 0), down = moved.filter(([, d]) => d < 0);
          const sym = (m: string) => (m === "So11111111111111111111111111111111111111112" ? "SOL" : `${m.slice(0, 4)}…`);
          if (up.length && down.length) {
            kind = "swap";
            title = `Swapped ${Math.abs(down[0][1]).toLocaleString("en-US", { maximumSignificantDigits: 6 })} ${sym(down[0][0])} for ${up[0][1].toLocaleString("en-US", { maximumSignificantDigits: 6 })} ${sym(up[0][0])}`;
          } else if (up.length) {
            kind = "receive";
            title = `Received ${up[0][1].toLocaleString("en-US", { maximumSignificantDigits: 6 })} ${sym(up[0][0])}`;
          } else if (down.length) {
            kind = "send";
            title = `Sent ${Math.abs(down[0][1]).toLocaleString("en-US", { maximumSignificantDigits: 6 })} ${sym(down[0][0])}`;
          } else if (Math.abs(solDelta) > 0.000006) {
            kind = solDelta > 0 ? "receive" : "send";
            title = `${solDelta > 0 ? "Received" : "Sent"} ${Math.abs(solDelta).toLocaleString("en-US", { maximumSignificantDigits: 6 })} SOL`;
            counterparty = keys.find((k, j) => j !== i && tx.meta!.postBalances[j] - tx.meta!.preBalances[j] === -(tx.meta!.postBalances[i] - tx.meta!.preBalances[i])) ?? null;
          }
        }
      } catch {
        /* keep the plain row */
      }
      out.push({ id: `${c.id}:${s.signature}`, chain: c.id, hash: s.signature, url: explorerTx(c, s.signature), kind, title, counterparty, at: (s.blockTime ?? 0) * 1000, status: s.err ? "failed" : "confirmed", spam: false, usd: null });
    }),
  );
  return out;
}

export async function activity(evm: string, sol: string, testnets: boolean): Promise<{ items: ActivityItem[]; failed: string[] }> {
  const chains = testnets ? CHAINS : MAINNETS;
  const failed: string[] = [];
  const lists = await Promise.all(
    chains.map((c) =>
      (c.kind === "evm" ? evmActivity(c, evm) : solActivity(c, sol)).catch(() => {
        failed.push(c.id);
        return [] as ActivityItem[];
      }),
    ),
  );
  // Deadbolt's own records first: they carry the live status and a clear title (swaps, revokes, perps)
  const mine: ActivityItem[] = sentHistory()
    .filter((s) => s.from.toLowerCase() === evm.toLowerCase() || s.from === sol)
    .map((s) => {
      const c = chainById(s.chain)!;
      const verb = { send: "Sent", swap: "Swapped", approve: "Approved", revoke: "Revoked", dapp: "App request", perp: "Perps" }[s.kind];
      return { id: `${s.chain}:${s.hash}:own`, chain: s.chain, hash: s.hash, url: explorerTx(c, s.hash), kind: s.kind === "send" ? "send" : s.kind === "swap" ? "swap" : "contract", title: s.title ?? `${verb} ${s.amount} ${s.symbol}`, counterparty: s.to, at: s.at, status: s.status, spam: false, usd: null };
    });
  const seen = new Set(mine.map((m) => m.hash.toLowerCase()));
  const chain = lists.flat().filter((x) => !seen.has(x.hash.toLowerCase()) || (seen.delete(x.hash.toLowerCase()), false));
  // one row per transaction hash for chain history (a swap shows up as one send and one receive)
  const byHash = new Map<string, ActivityItem>();
  for (const it of chain) {
    const k = `${it.chain}:${it.hash}`;
    const prev = byHash.get(k);
    if (!prev) byHash.set(k, it);
    else if (prev.kind !== it.kind && (prev.kind === "send" || prev.kind === "receive") && (it.kind === "send" || it.kind === "receive")) {
      const s = prev.kind === "send" ? prev : it, r = prev.kind === "send" ? it : prev;
      byHash.set(k, { ...prev, kind: "swap", title: s.title.replace(/^Sent/, "Swapped") + r.title.replace(/^Received/, " for"), spam: false });
    }
  }
  const items = [...mine, ...byHash.values()].sort((a, b) => b.at - a.at).slice(0, 200);
  return { items, failed };
}

// ---------- approvals ----------

async function allowance(c: Chain, token: string, owner: string, spender: string): Promise<bigint> {
  const r = await rpc<string>(c, "eth_call", [{ to: token, data: "0xdd62ed3e" + pad(owner).slice(2) + pad(spender).slice(2) }, "latest"]);
  return BigInt(r && r !== "0x" ? r : "0x0");
}

const usedSpenders = (chain: string) => readJson<Record<string, string[]>>("spenders.json", {})[chain] ?? [];
export function rememberSpender(chain: string, spender: string) {
  const all = readJson<Record<string, string[]>>("spenders.json", {});
  const l = new Set(all[chain] ?? []);
  l.add(spender.toLowerCase());
  writeJson("spenders.json", { ...all, [chain]: [...l] });
}

async function evmApprovals(c: Chain, owner: string, tokens: string[]): Promise<{ list: Approval[]; full: boolean }> {
  const pairs = new Set<string>();
  let full = false;
  if (ETHERSCAN_FREE.has(c.chainId!)) {
    try {
      const r = await etherscan<{ status: string; message: string; result: { address: string; topics: string[] }[] | string }>(`chainid=${c.chainId}&module=logs&action=getLogs&fromBlock=0&toBlock=latest&topic0=${APPROVAL_TOPIC}&topic0_1_opr=and&topic1=${pad(owner)}&page=1&offset=1000`);
      // "No records found" is a full answer too
      if (!Array.isArray(r.result) && /no records/i.test(r.message)) full = true;
      if (Array.isArray(r.result)) {
        for (const l of r.result) if (l.topics.length === 3) pairs.add(`${l.address.toLowerCase()}|0x${l.topics[2].slice(26)}`);
        full = true;
      }
    } catch {
      /* fall back below */
    }
  }
  // where the full history isn't available: your (non-spam) tokens x the well-known spenders and ones you've used
  if (!full) {
    const spenders = new Set([...Object.keys(KNOWN_SPENDERS), ...usedSpenders(c.id)]);
    for (const t of tokens.slice(0, 40)) for (const s of spenders) pairs.add(`${t.toLowerCase()}|${s}`);
  }
  const list: Approval[] = [];
  const arr = [...pairs];
  for (let i = 0; i < arr.length; i += 12) {
    await Promise.all(
      arr.slice(i, i + 12).map(async (p) => {
        const [token, spender] = p.split("|");
        const a = await allowance(c, token, owner, spender).catch(() => 0n);
        if (a === 0n) return;
        const m = await evmMeta(c, token);
        list.push({ chain: c.id, token, symbol: m?.symbol ?? "token", spender, spenderName: spenderName(spender), amount: a >= MAX_SANE ? "Unlimited" : m ? fmtUnits(a, m.decimals) : a.toString(), unlimited: a >= MAX_SANE, raw: a.toString() });
      }),
    );
  }
  return { list, full };
}

type ParsedTokenAccount = { pubkey: string; account: { owner: string; data: { parsed: { info: { mint: string; delegate?: string; delegatedAmount?: { uiAmountString: string } } } } } };
async function solApprovals(c: Chain, owner: string): Promise<Approval[]> {
  const out: Approval[] = [];
  for (const program of ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"]) {
    const r = await rpc<{ value: ParsedTokenAccount[] }>(c, "getTokenAccountsByOwner", [owner, { programId: program }, { encoding: "jsonParsed" }]);
    for (const ta of r.value) {
      const info = ta.account.data.parsed.info;
      if (!info.delegate) continue;
      out.push({ chain: c.id, token: info.mint, symbol: `${info.mint.slice(0, 4)}…`, spender: info.delegate, spenderName: null, amount: info.delegatedAmount?.uiAmountString ?? "?", unlimited: false, raw: ta.pubkey, tokenAccount: ta.pubkey, program });
    }
  }
  return out;
}

// tokens: the ERC-20s this account holds (from balances), per chain
export async function approvals(evm: string, sol: string, tokensByChain: Record<string, string[]>, testnets: boolean): Promise<{ items: Approval[]; fullScan: string[]; failed: string[] }> {
  const chains = testnets ? CHAINS : MAINNETS;
  const failed: string[] = [], fullScan: string[] = [];
  const lists = await Promise.all(
    chains.map(async (c) => {
      try {
        if (c.kind === "solana") return await solApprovals(c, sol);
        const r = await evmApprovals(c, evm, tokensByChain[c.id] ?? []);
        if (r.full) fullScan.push(c.id);
        return r.list;
      } catch {
        failed.push(c.id);
        return [] as Approval[];
      }
    }),
  );
  return { items: lists.flat().sort((a, b) => Number(b.unlimited) - Number(a.unlimited)), fullScan, failed };
}
