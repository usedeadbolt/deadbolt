import { PublicKey, VersionedTransaction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { Hex } from "viem";
import { chainById } from "../shared/chains";
import type { Check, PreparedView, SwapQuote } from "../shared/ipc";
import { evmMeta } from "./balances";
import { rememberSpender } from "./history";
import { api, rpc } from "./net";
import type { Sender } from "./tx";

// Swaps. EVM through 0x (AllowanceHolder flow), Solana through Jupiter. Deadbolt's fee is 0.5% (50 bps), taken by the
// aggregator inside the swap and sent to Deadbolt's fee wallets. The quote you review is the one that's signed.

export const FEE_BPS = 50;
export const FEE_EVM = "0xe3079b3085cd243a43c72d5f9b34f1245a1a4e3f";
export const FEE_SOL = "3bz1zH76AWphvXiSJrzZnDUsbHMCQhVXpnCV8dLaSDRz";
export const NATIVE_EVM = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE";
export const WSOL = "So11111111111111111111111111111111111111112";
// 0x's AllowanceHolder: the only contract a 0x swap transaction may go to (same address on its chains)
const ALLOWANCE_HOLDER = new Set(["0x0000000000001ff3684f28c67538d4d072c22734", "0x0000000000005e88410ccdfade4a5efae4b49562"]);

const fromUnits = (raw: bigint, d: number) => {
  const s = raw.toString().padStart(d + 1, "0");
  const i = s.slice(0, s.length - d), f = s.slice(s.length - d).replace(/0+$/, "");
  return f ? `${i}.${f.slice(0, 8)}` : i;
};
const toUnits = (v: string, d: number) => {
  const [i, f = ""] = v.trim().split(".");
  if (!/^\d*$/.test(i) || !/^\d*$/.test(f)) throw new Error("That amount isn't a number.");
  return BigInt((i || "0") + f.padEnd(d, "0").slice(0, d));
};

type TokenInfo = { address: string; symbol: string; decimals: number };
async function tokenInfo(chain: string, address: string): Promise<TokenInfo> {
  const c = chainById(chain)!;
  if (c.kind === "evm") {
    if (address.toLowerCase() === NATIVE_EVM.toLowerCase()) return { address: NATIVE_EVM, symbol: c.symbol, decimals: c.decimals };
    const m = await evmMeta(c, address);
    if (!m) throw new Error("Couldn't read that token.");
    return { address, symbol: m.symbol, decimals: m.decimals };
  }
  if (address === WSOL) return { address, symbol: "SOL", decimals: 9 };
  const r = await rpc<{ token_info?: { decimals?: number; symbol?: string }; content?: { metadata?: { symbol?: string } } }>(c, "getAsset", { id: address });
  if (r?.token_info?.decimals === undefined) throw new Error("That isn't a Solana token.");
  return { address, symbol: r.token_info.symbol || r.content?.metadata?.symbol || address.slice(0, 4), decimals: r.token_info.decimals };
}

// our own balance / allowance reads (on the chain Deadbolt talks to), rather than trusting the aggregator's view
const pad = (a: string) => a.slice(2).toLowerCase().padStart(64, "0");
async function erc20Read(chain: string, token: string, data: string): Promise<bigint> {
  const r = await rpc<string>(chainById(chain)!, "eth_call", [{ to: token, data }, "latest"]);
  return BigInt(r && r !== "0x" ? r : "0x0");
}
const balanceOf = (chain: string, token: string, owner: string) => erc20Read(chain, token, "0x70a08231" + pad(owner));
const allowanceOf = (chain: string, token: string, owner: string, spender: string) => erc20Read(chain, token, "0xdd62ed3e" + pad(owner) + pad(spender));
async function evmChecks(chain: string, sell: TokenInfo, sellRaw: bigint, owner: string) {
  const native = sell.address.toLowerCase() === NATIVE_EVM.toLowerCase();
  const bal = native ? BigInt(await rpc<string>(chainById(chain)!, "eth_getBalance", [owner, "latest"])) : await balanceOf(chain, sell.address, owner);
  const allowed = native ? sellRaw : await allowanceOf(chain, sell.address, owner, "0x0000000000001ff3684f28c67538d4d072c22734");
  return { lowBalance: bal < sellRaw, needsApproval: allowed < sellRaw };
}

// ---------- 0x ----------

type ZxQuote = {
  liquidityAvailable: boolean;
  buyAmount: string;
  minBuyAmount: string;
  sellAmount: string;
  fees: { integratorFee: { amount: string; token: string } | null; zeroExFee: { amount: string; token: string } | null };
  issues: { allowance: { actual: string; spender: string } | null; balance: { actual: string; expected: string } | null; simulationIncomplete: boolean };
  transaction?: { to: string; data: string; value: string; gas: string | null };
  route: { fills: { source: string; proportionBps: string }[] };
};

async function zx(chainId: number, sell: TokenInfo, buy: TokenInfo, sellRaw: bigint, taker: string, slippageBps: number, withTx: boolean): Promise<ZxQuote> {
  const q = new URLSearchParams({ chainId: String(chainId), sellToken: sell.address, buyToken: buy.address, sellAmount: sellRaw.toString(), taker, slippageBps: String(slippageBps), swapFeeRecipient: FEE_EVM, swapFeeBps: String(FEE_BPS), swapFeeToken: sell.address });
  return api<ZxQuote>(`/0x/swap/allowance-holder/${withTx ? "quote" : "price"}?${q}`);
}

// ---------- Jupiter ----------

type JupQuote = { inAmount: string; outAmount: string; otherAmountThreshold: string; priceImpactPct: string; platformFee: { amount: string; feeBps: number } | null; routePlan: { swapInfo: { label: string } }[] };

async function feeAccountFor(mint: string): Promise<string | null> {
  // the fee wallet's token account for this mint (it must already exist; we never make users pay to create it)
  const c = chainById("solana")!;
  for (const program of ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"]) {
    const ata = getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(FEE_SOL), false, new PublicKey(program)).toBase58();
    const info = await rpc<{ value: unknown | null }>(c, "getAccountInfo", [ata, { encoding: "base64" }]).catch(() => ({ value: null }));
    if (info.value) return ata;
  }
  return null;
}

async function jup(sell: TokenInfo, buy: TokenInfo, sellRaw: bigint, slippageBps: number): Promise<{ q: JupQuote; feeAccount: string | null }> {
  // Jupiter takes the platform fee in the output token, into the fee wallet's account for it
  const feeAccount = await feeAccountFor(buy.address);
  const q = new URLSearchParams({ inputMint: sell.address, outputMint: buy.address, amount: sellRaw.toString(), slippageBps: String(slippageBps), ...(feeAccount ? { platformFeeBps: String(FEE_BPS) } : {}) });
  return { q: await api<JupQuote>(`/jup/swap/v1/quote?${q}`), feeAccount };
}

// ---------- quote (for the screen; no transaction yet) ----------

export async function quote(a: { chain: string; sell: string; buy: string; amount: string; slippageBps: number; taker: string }): Promise<SwapQuote> {
  const c = chainById(a.chain);
  if (!c) throw new Error("Unknown network.");
  if (a.sell.toLowerCase() === a.buy.toLowerCase()) throw new Error("Pick two different tokens.");
  const [sell, buy] = await Promise.all([tokenInfo(a.chain, a.sell), tokenInfo(a.chain, a.buy)]);
  const sellRaw = toUnits(a.amount, sell.decimals);
  if (sellRaw <= 0n) throw new Error("Enter an amount above zero.");
  if (c.kind === "evm") {
    const r = await zx(c.chainId!, sell, buy, sellRaw, a.taker, a.slippageBps, false);
    if (!r.liquidityAvailable) throw new Error("No route for this pair right now.");
    const own = await evmChecks(c.id, sell, sellRaw, a.taker);
    return {
      chain: c.id, sell: { ...sell, amount: fromUnits(sellRaw, sell.decimals) }, buy: { ...buy, amount: fromUnits(BigInt(r.buyAmount), buy.decimals) },
      minBuy: fromUnits(BigInt(r.minBuyAmount), buy.decimals),
      fee: r.fees.integratorFee ? fromUnits(BigInt(r.fees.integratorFee.amount), sell.decimals) : "0", feeSymbol: sell.symbol,
      venueFee: r.fees.zeroExFee ? fromUnits(BigInt(r.fees.zeroExFee.amount), sell.decimals) : null,
      route: [...new Set(r.route.fills.map((f) => f.source.replace(/_/g, " ")))].join(", "), via: "0x",
      priceImpact: null, needsApproval: own.needsApproval, lowBalance: own.lowBalance, at: Date.now(),
    };
  }
  const { q, feeAccount } = await jup(sell, buy, sellRaw, a.slippageBps);
  return {
    chain: c.id, sell: { ...sell, amount: fromUnits(sellRaw, sell.decimals) }, buy: { ...buy, amount: fromUnits(BigInt(q.outAmount), buy.decimals) },
    minBuy: fromUnits(BigInt(q.otherAmountThreshold), buy.decimals),
    fee: q.platformFee ? fromUnits(BigInt(q.platformFee.amount), buy.decimals) : "0", feeSymbol: buy.symbol, venueFee: null,
    route: [...new Set(q.routePlan.map((r) => r.swapInfo.label))].join(", "), via: "Jupiter",
    priceImpact: Number(q.priceImpactPct) * 100, needsApproval: false, lowBalance: false, feeOff: !feeAccount, at: Date.now(),
  };
}

// ---------- prepare (builds the exact transaction to review and sign) ----------

// Step 1 when needed (EVM): approve exactly the amount being sold to 0x's AllowanceHolder. Never unlimited.
export async function prepareApproval(sender: Sender, a: { accountIndex: number; from: string; chain: string; sell: string; amount: string }): Promise<PreparedView> {
  const c = chainById(a.chain)!;
  const sell = await tokenInfo(a.chain, a.sell);
  const raw = toUnits(a.amount, sell.decimals);
  const spender = "0x0000000000001ff3684f28c67538d4d072c22734";
  const data = ("0x095ea7b3" + spender.slice(2).padStart(64, "0") + raw.toString(16).padStart(64, "0")) as Hex;
  return sender.prepareEvmCall({
    accountIndex: a.accountIndex, from: a.from, chain: c.id, to: sell.address, data, kind: "approve", symbol: sell.symbol, amount: fromUnits(raw, sell.decimals),
    title: `Approved ${fromUnits(raw, sell.decimals)} ${sell.symbol} for 0x`,
    checks: [{ level: "ok", title: `Exact amount only: ${fromUnits(raw, sell.decimals)} ${sell.symbol}, not unlimited` }, { level: "ok", title: "Spender is 0x AllowanceHolder" }],
    after: () => rememberSpender(c.id, spender),
  });
}

export async function prepareSwap(sender: Sender, a: { accountIndex: number; from: string; chain: string; sell: string; buy: string; amount: string; slippageBps: number }): Promise<{ tx: PreparedView; quote: SwapQuote }> {
  const c = chainById(a.chain)!;
  const [sell, buy] = await Promise.all([tokenInfo(a.chain, a.sell), tokenInfo(a.chain, a.buy)]);
  const sellRaw = toUnits(a.amount, sell.decimals);
  if (c.kind === "evm") {
    const r = await zx(c.chainId!, sell, buy, sellRaw, a.from, a.slippageBps, true);
    if (!r.liquidityAvailable || !r.transaction) throw new Error("No route for this pair right now.");
    const own = await evmChecks(c.id, sell, sellRaw, a.from);
    if (own.lowBalance) throw new Error(`Not enough ${sell.symbol}.`);
    if (own.needsApproval) throw new Error("Approve the token first.");
    const checks: Check[] = [];
    if (!ALLOWANCE_HOLDER.has(r.transaction.to.toLowerCase())) throw new Error("The swap would go to an unexpected contract. Deadbolt won't sign it.");
    checks.push({ level: "ok", title: "Goes to 0x's AllowanceHolder contract" });
    checks.push({ level: "ok", title: `You get at least ${fromUnits(BigInt(r.minBuyAmount), buy.decimals)} ${buy.symbol}, or the swap cancels itself` });
    if (r.issues.simulationIncomplete) checks.push({ level: "warn", title: "0x couldn't fully simulate this route", sub: "It may still work. Deadbolt also simulates it before signing." });
    const q: SwapQuote = {
      chain: c.id, sell: { ...sell, amount: fromUnits(sellRaw, sell.decimals) }, buy: { ...buy, amount: fromUnits(BigInt(r.buyAmount), buy.decimals) }, minBuy: fromUnits(BigInt(r.minBuyAmount), buy.decimals),
      fee: r.fees.integratorFee ? fromUnits(BigInt(r.fees.integratorFee.amount), sell.decimals) : "0", feeSymbol: sell.symbol, venueFee: r.fees.zeroExFee ? fromUnits(BigInt(r.fees.zeroExFee.amount), sell.decimals) : null,
      route: [...new Set(r.route.fills.map((f) => f.source.replace(/_/g, " ")))].join(", "), via: "0x", priceImpact: null, needsApproval: false, lowBalance: false, at: Date.now(),
    };
    const tx = await sender.prepareEvmCall({
      accountIndex: a.accountIndex, from: a.from, chain: c.id, to: r.transaction.to, data: r.transaction.data as Hex, value: BigInt(r.transaction.value || "0"),
      gas: r.transaction.gas ? BigInt(r.transaction.gas) : undefined, kind: "swap", symbol: sell.symbol, amount: q.sell.amount,
      title: `Swapped ${q.sell.amount} ${sell.symbol} for ${q.buy.amount} ${buy.symbol}`, checks, ttl: 60_000,
    });
    return { tx, quote: q };
  }
  // Solana: Jupiter builds the whole transaction; Deadbolt checks the fee payer, simulates, then signs it as is
  const { q, feeAccount } = await jup(sell, buy, sellRaw, a.slippageBps);
  const built = await api<{ swapTransaction: string; lastValidBlockHeight: number }>(`/jup/swap/v1/swap`, {
    method: "POST",
    body: JSON.stringify({ quoteResponse: q, userPublicKey: a.from, wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true, prioritizationFeeLamports: { priorityLevelWithMaxLamports: { maxLamports: 2_000_000, priorityLevel: "high" } }, ...(feeAccount ? { feeAccount } : {}) }),
  });
  const quoteView: SwapQuote = {
    chain: c.id, sell: { ...sell, amount: fromUnits(sellRaw, sell.decimals) }, buy: { ...buy, amount: fromUnits(BigInt(q.outAmount), buy.decimals) }, minBuy: fromUnits(BigInt(q.otherAmountThreshold), buy.decimals),
    fee: q.platformFee ? fromUnits(BigInt(q.platformFee.amount), buy.decimals) : "0", feeSymbol: buy.symbol, venueFee: null, route: [...new Set(q.routePlan.map((r) => r.swapInfo.label))].join(", "), via: "Jupiter",
    priceImpact: Number(q.priceImpactPct) * 100, needsApproval: false, lowBalance: false, feeOff: !feeAccount, at: Date.now(),
  };
  const tx = await sender.prepareSolRaw({
    accountIndex: a.accountIndex, from: a.from, chain: c.id, b64: built.swapTransaction, kind: "swap", symbol: sell.symbol, amount: quoteView.sell.amount,
    title: `Swapped ${quoteView.sell.amount} ${sell.symbol} for ${quoteView.buy.amount} ${buy.symbol}`,
    checks: [{ level: "ok", title: `You get at least ${quoteView.minBuy} ${buy.symbol}, or the swap cancels itself` }, ...(Number(q.priceImpactPct) > 0.03 ? [{ level: "warn" as const, title: `High price impact: ${(Number(q.priceImpactPct) * 100).toFixed(1)}%`, sub: "You'd get noticeably less than the market price. Try a smaller amount." }] : [])],
  });
  return { tx, quote: quoteView };
}

export const decodeSolTx = (b64: string) => VersionedTransaction.deserialize(Buffer.from(b64, "base64"));
