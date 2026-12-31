import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { encodeFunctionData, getAddress, isAddress, parseUnits, toHex, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ComputeBudgetProgram, Keypair, PublicKey, SystemProgram, TransactionMessage, VersionedTransaction, type TransactionInstruction } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { chainById, explorerTx, type Chain } from "../shared/chains";
import type { Check, PreparedView, TxStatus } from "../shared/ipc";
import type { Lock } from "./lock";
import { evmKey, seedFrom, solKey } from "./keys";
import { api, rpc, RpcError } from "./net";
import { readJson, writeJson } from "./store";
import { evmMeta } from "./balances";

// Sending: prepare (build + check + simulate), show the review, then sign and broadcast only on the user's "Sign".
// Nothing is signed during prepare. Signing re-checks the USB at that exact moment (lock.withSecret).
// Checks are there to bring problems into view; they don't promise an address or contract is safe.

const ERC20_TRANSFER = [{ type: "function", name: "transfer", stateMutability: "nonpayable", inputs: [{ name: "to", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ type: "bool" }] }] as const;
const BURN = new Set(["0x0000000000000000000000000000000000000000", "0x000000000000000000000000000000000000dead", "0xdead000000000000000042069420694206942069"]);
const SOL_BURN = new Set(["1nc1nerator11111111111111111111111111111111", "11111111111111111111111111111111"]);
const TTL = 120_000;

export type SentRecord = { chain: string; from: string; to: string; hash: string; at: number; symbol: string; amount: string; asset: string | null; status: TxStatus["status"]; kind: "send" | "swap" | "approve" | "revoke" | "dapp" | "perp"; title?: string };
export const sentHistory = () => readJson<SentRecord[]>("sent.json", []);
const saveSent = (l: SentRecord[]) => writeJson("sent.json", l.slice(-2000));

type Prepared = PreparedView & {
  accountIndex: number;
  kind: SentRecord["kind"];
  title?: string;
  after?: (hash: string) => void; // e.g. remember the spender of an approval
  evm?: { chainId: number; nonce: number; to: Hex; value: bigint; data: Hex; gas: bigint; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint };
  sol?: { instructions: TransactionInstruction[]; payer: string };
  solRaw?: string; // a transaction built elsewhere (Jupiter), signed as is
  expires: number;
};
const prepared = new Map<string, Prepared>();

const fmt = (raw: bigint, d: number) => {
  const s = raw.toString().padStart(d + 1, "0");
  const i = s.slice(0, s.length - d), f = s.slice(s.length - d).replace(/0+$/, "");
  return f ? `${i}.${f.slice(0, 8)}` : i;
};

async function nativeUsd(c: Chain): Promise<number | null> {
  if (!c.coingecko) return null;
  try {
    const r = await api<{ coins: Record<string, { price: number }> }>(`/prices?coins=coingecko:${c.coingecko}`);
    return r.coins[`coingecko:${c.coingecko}`]?.price ?? null;
  } catch {
    return null;
  }
}

const firstTime = (chain: string, to: string) => !sentHistory().some((s) => s.chain === chain && s.to.toLowerCase() === to.toLowerCase() && s.status !== "failed");

export class TxError extends Error {
  constructor(message: string) {
    super(message);
  }
}

// ---------- EVM ----------

async function prepareEvm(c: Chain, from: string, toIn: string, asset: string | null, amount: string): Promise<Omit<Prepared, "id" | "accountIndex" | "expires" | "kind">> {
  const checks: Check[] = [];
  const to = toIn.trim();
  if (!isAddress(to, { strict: false })) throw new TxError(`That isn't a valid ${c.name} address.`);
  if (/[A-F]/.test(to.slice(2)) && /[a-f]/.test(to.slice(2)) && !isAddress(to, { strict: true })) throw new TxError("That address has a typo: its capital letters don't match its checksum. Copy it again.");
  const toAddr = getAddress(to);

  const chainId = Number(await rpc<string>(c, "eth_chainId"));
  if (chainId !== c.chainId) throw new TxError(`The node answered for chain ${chainId}, not ${c.name} (${c.chainId}). Deadbolt won't sign this.`);
  checks.push({ level: "ok", title: `Node chain ID matches ${c.name}` });

  let symbol = c.symbol, decimals = c.decimals;
  if (asset) {
    const m = await evmMeta(c, asset);
    if (!m) throw new TxError("Couldn't read that token.");
    symbol = m.symbol;
    decimals = m.decimals;
  }
  // "max": the whole token balance, or the native balance minus the most the fee can be
  const max = amount === "max";
  let raw = 0n;
  if (!max) {
    try {
      raw = parseUnits(amount, decimals);
    } catch {
      throw new TxError("That amount isn't a number.");
    }
    if (raw <= 0n) throw new TxError("Enter an amount above zero.");
  }

  if (BURN.has(toAddr.toLowerCase())) checks.push({ level: "critical", title: "Burn address", sub: "Anything sent here can never be recovered." });
  if (asset && toAddr.toLowerCase() === asset.toLowerCase()) checks.push({ level: "critical", title: "That's the token's own contract", sub: "Tokens sent to their own contract are almost always lost." });
  if (toAddr.toLowerCase() === from.toLowerCase()) checks.push({ level: "warn", title: "You're sending to yourself", sub: "This only costs a network fee." });
  const code = await rpc<string>(c, "eth_getCode", [toAddr, "latest"]);
  // EIP-7702 delegated wallets have code starting with 0xef0100; they're still wallets
  if (code && code !== "0x" && !code.startsWith("0xef0100")) checks.push({ level: "warn", title: "The recipient is a contract", sub: "Make sure it's meant to receive this. Exchanges and smart wallets are fine; random contracts can trap funds." });
  if (firstTime(c.id, toAddr)) checks.push({ level: "warn", title: "First-time recipient", sub: "You haven't sent to this address before. Check every character." });

  // balances
  const nativeBal = BigInt(await rpc<string>(c, "eth_getBalance", [from, "latest"]));
  if (asset) {
    const bal = BigInt(await rpc<string>(c, "eth_call", [{ to: asset, data: "0x70a08231" + from.slice(2).toLowerCase().padStart(64, "0") }, "latest"]));
    if (max) raw = bal;
    if (raw <= 0n) throw new TxError(`You have no ${symbol} to send.`);
    if (bal < raw) throw new TxError(`Not enough ${symbol}. You have ${fmt(bal, decimals)}.`);
  }

  // fees first (for "max" the amount depends on them)
  const block = await rpc<{ baseFeePerGas?: string }>(c, "eth_getBlockByNumber", ["latest", false]);
  const base = BigInt(block.baseFeePerGas ?? (await rpc<string>(c, "eth_gasPrice")));
  let tip: bigint;
  try {
    tip = BigInt(await rpc<string>(c, "eth_maxPriorityFeePerGas"));
  } catch {
    tip = c.id === "ethereum" ? 1_500_000_000n : 1_000_000n;
  }
  const maxFee = base * 2n + tip; // EIP-1559: 2x base fee + tip is the usual safe ceiling; you pay the actual base fee
  if (max && !asset) {
    const est = BigInt(await rpc<string>(c, "eth_estimateGas", [{ from, to: toAddr, value: "0x0", data: "0x" }]).catch(() => "0x5208"));
    raw = nativeBal - ((est * 12n) / 10n) * maxFee;
    if (raw <= 0n) throw new TxError(`Your ${c.symbol} balance doesn't cover the network fee.`);
  }

  const value = asset ? 0n : raw;
  const data: Hex = asset ? encodeFunctionData({ abi: ERC20_TRANSFER, functionName: "transfer", args: [toAddr, raw] }) : "0x";
  const target = (asset ? getAddress(asset) : toAddr) as Hex;

  // simulate by estimating gas: a send that would fail fails here, before anything is signed
  let gas: bigint;
  try {
    gas = BigInt(await rpc<string>(c, "eth_estimateGas", [{ from, to: target, value: toHex(value), data }]));
  } catch (e) {
    const why = e instanceof RpcError ? e.message : "the network didn't answer";
    if (/insufficient funds/i.test(why)) throw new TxError(`Not enough ${c.symbol} to cover the amount and the network fee.`);
    throw new TxError(`This send would fail: ${why}`);
  }
  gas = (gas * 12n) / 10n; // 20% headroom
  checks.push({ level: "ok", title: "Simulated: the send goes through" });

  const feeMax = gas * maxFee, feeLikely = gas * (base + tip);
  if (nativeBal < value + feeMax) throw new TxError(`Not enough ${c.symbol} to cover ${asset ? "the network fee" : "the amount plus the network fee"}. You have ${fmt(nativeBal, c.decimals)} ${c.symbol}.`);

  const nonce = Number(await rpc<string>(c, "eth_getTransactionCount", [from, "pending"]));
  const px = await nativeUsd(c);
  return {
    chain: c.id,
    from,
    to: toAddr,
    asset,
    symbol,
    decimals,
    amount: fmt(raw, decimals),
    raw: raw.toString(),
    feeNative: fmt(feeLikely, c.decimals),
    feeSymbol: c.symbol,
    feeUsd: px !== null ? (Number(fmt(feeLikely, c.decimals)) * px) : null,
    feeMax: fmt(feeMax, c.decimals),
    checks,
    blocked: false,
    note: null,
    evm: { chainId: c.chainId!, nonce, to: target, value, data, gas, maxFeePerGas: maxFee, maxPriorityFeePerGas: tip },
  };
}

// ---------- Solana ----------

async function mintProgram(c: Chain, mint: PublicKey): Promise<PublicKey> {
  const info = await rpc<{ value: { owner: string } | null }>(c, "getAccountInfo", [mint.toBase58(), { encoding: "base64" }]);
  if (!info.value) throw new TxError("That token mint doesn't exist.");
  if (info.value.owner === TOKEN_2022_PROGRAM_ID.toBase58()) return TOKEN_2022_PROGRAM_ID;
  if (info.value.owner === TOKEN_PROGRAM_ID.toBase58()) return TOKEN_PROGRAM_ID;
  throw new TxError("That isn't a token mint.");
}

async function solPriorityFee(c: Chain): Promise<number> {
  try {
    const r = await rpc<{ prioritizationFee: number }[]>(c, "getRecentPrioritizationFees", [[]]);
    const v = r.map((x) => x.prioritizationFee).sort((a, b) => a - b);
    return Math.min(2_000_000, Math.max(1000, v[Math.floor(v.length * 0.6)] ?? 1000)); // micro-lamports per CU
  } catch {
    return 10_000;
  }
}

async function simulateSol(c: Chain, payer: PublicKey, ixs: TransactionInstruction[]): Promise<{ err: unknown; units: number; logs: string[] }> {
  const { value } = await rpc<{ value: { blockhash: string } }>(c, "getLatestBlockhash", [{ commitment: "confirmed" }]);
  const msg = new TransactionMessage({ payerKey: payer, recentBlockhash: value.blockhash, instructions: ixs }).compileToV0Message();
  const tx = new VersionedTransaction(msg);
  const b64 = Buffer.from(tx.serialize()).toString("base64");
  const r = await rpc<{ value: { err: unknown; unitsConsumed?: number; logs?: string[] } }>(c, "simulateTransaction", [b64, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" }]);
  return { err: r.value.err, units: r.value.unitsConsumed ?? 0, logs: r.value.logs ?? [] };
}

export async function buildSolTransfer(c: Chain, from: string, toIn: string, asset: string | null, amount: string) {
  const checks: Check[] = [];
  let to: PublicKey;
  try {
    to = new PublicKey(toIn.trim());
  } catch {
    throw new TxError("That isn't a valid Solana address.");
  }
  const payer = new PublicKey(from);
  checks.push({ level: "ok", title: `Talking to ${c.name}` });
  if (SOL_BURN.has(to.toBase58())) checks.push({ level: "critical", title: "Burn address", sub: "Anything sent here can never be recovered." });
  if (to.equals(payer)) checks.push({ level: "warn", title: "You're sending to yourself", sub: "This only costs a network fee." });
  if (!PublicKey.isOnCurve(to.toBytes())) checks.push({ level: "warn", title: "The recipient is a program address, not a wallet", sub: "Make sure it's meant to receive this." });
  if (firstTime(c.id, to.toBase58())) checks.push({ level: "warn", title: "First-time recipient", sub: "You haven't sent to this address before. Check every character." });

  const ixs: TransactionInstruction[] = [];
  let symbol = "SOL", decimals = 9, raw = 0n, rentNote: string | null = null;
  const toInfo = await rpc<{ value: { owner: string; data: [string, string] } | null }>(c, "getAccountInfo", [to.toBase58(), { encoding: "base64" }]);
  if (toInfo.value && (toInfo.value.owner === TOKEN_PROGRAM_ID.toBase58() || toInfo.value.owner === TOKEN_2022_PROGRAM_ID.toBase58()))
    checks.push({ level: "critical", title: "That's a token account or mint, not a wallet", sub: "Send to the person's wallet address instead. Tokens sent here can be lost." });

  const max = amount === "max";
  if (!asset) {
    if (max) {
      // everything minus the base fee and a priority-fee allowance (emptying an account fully is allowed)
      const bal = BigInt((await rpc<{ value: number }>(c, "getBalance", [from])).value);
      raw = bal - 5000n - 20_000n;
      if (raw <= 0n) throw new TxError("Your SOL balance doesn't cover the network fee.");
    } else raw = parseUnits(amount, 9);
    ixs.push(SystemProgram.transfer({ fromPubkey: payer, toPubkey: to, lamports: raw }));
  } else {
    const mint = new PublicKey(asset);
    if (mint.equals(to)) checks.push({ level: "critical", title: "That's the token's own mint", sub: "Tokens sent to their mint are lost." });
    const program = await mintProgram(c, mint);
    const meta = await rpc<{ token_info?: { decimals?: number; symbol?: string }; content?: { metadata?: { symbol?: string } } }>(c, "getAsset", { id: asset }).catch(() => null);
    const mintInfo = await rpc<{ value: { data: { parsed: { info: { decimals: number } } } } }>(c, "getAccountInfo", [asset, { encoding: "jsonParsed" }]);
    decimals = mintInfo.value.data.parsed.info.decimals;
    symbol = meta?.token_info?.symbol || meta?.content?.metadata?.symbol || asset.slice(0, 4);
    const fromAta = getAssociatedTokenAddressSync(mint, payer, false, program, ASSOCIATED_TOKEN_PROGRAM_ID);
    if (max) {
      const r = await rpc<{ value: { amount: string } }>(c, "getTokenAccountBalance", [fromAta.toBase58()]).catch(() => ({ value: { amount: "0" } }));
      raw = BigInt(r.value.amount);
    } else raw = parseUnits(amount, decimals);
    const toAta = getAssociatedTokenAddressSync(mint, to, true, program, ASSOCIATED_TOKEN_PROGRAM_ID);
    const ataInfo = await rpc<{ value: unknown | null }>(c, "getAccountInfo", [toAta.toBase58(), { encoding: "base64" }]);
    if (!ataInfo.value) {
      ixs.push(createAssociatedTokenAccountIdempotentInstruction(payer, toAta, to, mint, program, ASSOCIATED_TOKEN_PROGRAM_ID));
      rentNote = "The recipient has no account for this token yet. Creating one costs about 0.002 SOL, paid by you.";
    }
    ixs.push(createTransferCheckedInstruction(fromAta, mint, toAta, payer, raw, decimals, [], program));
  }
  if (raw <= 0n) throw new TxError("Enter an amount above zero.");
  return { checks, ixs, payer, to, symbol, decimals, raw, rentNote };
}

// Solana's errors in plain words. Accounts must keep about 0.00089 SOL ("rent") unless they're emptied completely.
function solFailure(err: unknown, logs: string[], ixs: TransactionInstruction[]): string {
  const e = JSON.stringify(err);
  const rent = e.match(/InsufficientFundsForRent[^0-9]*(d+)/);
  if (rent) {
    const idx = Number(rent[1]);
    // account 0 is always the payer (you)
    return idx === 0
      ? "Your SOL would drop below Solana's minimum balance (about 0.00089 SOL). Leave at least that much, or send all of it."
      : "The recipient's account is new, and Solana needs at least about 0.00089 SOL to open it. Send at least that much.";
  }
  if (/insufficient lamports|InsufficientFunds|"Custom":1/.test(e) || logs.some((l) => /insufficient/i.test(l))) return "Not enough balance to cover the amount and the network fee.";
  if (/AccountNotFound/.test(e)) return "Your account doesn't exist on Solana yet. Receive some SOL first.";
  void ixs;
  return `This send would fail: ${e}`;
}

async function prepareSol(c: Chain, from: string, toIn: string, asset: string | null, amount: string): Promise<Omit<Prepared, "id" | "accountIndex" | "expires" | "kind">> {
  const b = await buildSolTransfer(c, from, toIn, asset, amount);
  const sim = await simulateSol(c, b.payer, b.ixs);
  if (sim.err) throw new TxError(solFailure(sim.err, sim.logs, b.ixs));
  b.checks.push({ level: "ok", title: "Simulated: the send goes through" });
  const units = Math.max(1000, Math.ceil(sim.units * 1.2) + 2000);
  const micro = await solPriorityFee(c);
  const ixs = [ComputeBudgetProgram.setComputeUnitLimit({ units }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: micro }), ...b.ixs];
  const feeLamports = 5000n + BigInt(Math.ceil((units * micro) / 1_000_000));
  const px = await nativeUsd(c);
  return {
    chain: c.id,
    from,
    to: b.to.toBase58(),
    asset,
    symbol: b.symbol,
    decimals: b.decimals,
    amount: fmt(b.raw, b.decimals),
    raw: b.raw.toString(),
    feeNative: fmt(feeLamports, 9),
    feeSymbol: "SOL",
    feeUsd: px !== null ? Number(fmt(feeLamports, 9)) * px : null,
    feeMax: fmt(feeLamports, 9),
    checks: b.checks,
    blocked: false,
    note: b.rentNote,
    sol: { instructions: ixs, payer: from },
  };
}

// ---------- the flow ----------

export class Sender extends EventEmitter {
  constructor(private lock: Lock) {
    super();
  }

  async prepare(a: { accountIndex: number; from: string; chain: string; to: string; asset: string | null; amount: string }): Promise<PreparedView> {
    const c = chainById(a.chain);
    if (!c) throw new TxError("Unknown network.");
    const base = c.kind === "evm" ? await prepareEvm(c, a.from, a.to, a.asset, a.amount) : await prepareSol(c, a.from, a.to, a.asset, a.amount);
    return this.keep({ ...base, id: randomUUID(), accountIndex: a.accountIndex, expires: Date.now() + TTL, kind: "send" });
  }

  private keep(p: Prepared): PreparedView {
    prepared.set(p.id, p);
    for (const [k, v] of prepared) if (v.expires < Date.now()) prepared.delete(k);
    return view(p);
  }

  // Any EVM contract call (revoke, swap, approve, app requests). Simulated with eth_estimateGas first.
  async prepareEvmCall(a: { accountIndex: number; from: string; chain: string; to: string; data: Hex; value?: bigint; title: string; kind: SentRecord["kind"]; symbol?: string; amount?: string; checks?: Check[]; note?: string | null; gas?: bigint; after?: (hash: string) => void; ttl?: number }): Promise<PreparedView> {
    const c = chainById(a.chain);
    if (!c || c.kind !== "evm") throw new TxError("Unknown network.");
    const checks: Check[] = [...(a.checks ?? [])];
    const chainId = Number(await rpc<string>(c, "eth_chainId"));
    if (chainId !== c.chainId) throw new TxError(`The node answered for chain ${chainId}, not ${c.name}. Deadbolt won't sign this.`);
    checks.unshift({ level: "ok", title: `Node chain ID matches ${c.name}` });
    const value = a.value ?? 0n;
    let gas: bigint;
    try {
      gas = BigInt(await rpc<string>(c, "eth_estimateGas", [{ from: a.from, to: a.to, value: toHex(value), data: a.data }]));
    } catch (e) {
      const why = e instanceof RpcError ? e.message : "the network didn't answer";
      if (/insufficient funds/i.test(why)) throw new TxError(`Not enough ${c.symbol} to cover the network fee.`);
      throw new TxError(`This would fail: ${why}`);
    }
    gas = a.gas && a.gas > gas ? a.gas : (gas * 13n) / 10n;
    checks.push({ level: "ok", title: "Simulated: it goes through" });
    const block = await rpc<{ baseFeePerGas?: string }>(c, "eth_getBlockByNumber", ["latest", false]);
    const base = BigInt(block.baseFeePerGas ?? (await rpc<string>(c, "eth_gasPrice")));
    const tip = await rpc<string>(c, "eth_maxPriorityFeePerGas").then(BigInt).catch(() => (c.id === "ethereum" ? 1_500_000_000n : 1_000_000n));
    const maxFee = base * 2n + tip;
    const bal = BigInt(await rpc<string>(c, "eth_getBalance", [a.from, "latest"]));
    if (bal < value + gas * maxFee) throw new TxError(`Not enough ${c.symbol} for this plus the network fee.`);
    const nonce = Number(await rpc<string>(c, "eth_getTransactionCount", [a.from, "pending"]));
    const px = await nativeUsd(c);
    const fee = gas * (base + tip);
    return this.keep({
      id: randomUUID(),
      chain: c.id,
      from: a.from,
      to: a.to,
      asset: null,
      symbol: a.symbol ?? "",
      decimals: 0,
      amount: a.amount ?? "",
      raw: value.toString(),
      feeNative: fmt(fee, c.decimals),
      feeSymbol: c.symbol,
      feeUsd: px !== null ? Number(fmt(fee, c.decimals)) * px : null,
      feeMax: fmt(gas * maxFee, c.decimals),
      checks,
      blocked: false,
      note: a.note ?? null,
      accountIndex: a.accountIndex,
      expires: Date.now() + (a.ttl ?? TTL),
      kind: a.kind,
      title: a.title,
      after: a.after,
      evm: { chainId: c.chainId!, nonce, to: a.to as Hex, value, data: a.data, gas, maxFeePerGas: maxFee, maxPriorityFeePerGas: tip },
    });
  }

  // A Solana transaction built by someone else (Jupiter). Deadbolt checks the fee payer is this account, simulates it
  // and signs it unchanged. Its blockhash is only good for about a minute, so the review is short-lived.
  async prepareSolRaw(a: { accountIndex: number; from: string; chain: string; b64: string; title: string; kind: SentRecord["kind"]; symbol?: string; amount?: string; checks?: Check[] }): Promise<PreparedView> {
    const c = chainById(a.chain);
    if (!c || c.kind !== "solana") throw new TxError("Unknown network.");
    const tx = VersionedTransaction.deserialize(Buffer.from(a.b64, "base64"));
    const payer = tx.message.staticAccountKeys[0];
    if (!payer.equals(new PublicKey(a.from))) throw new TxError("That transaction pays from a different account. Deadbolt won't sign it.");
    const r = await rpc<{ value: { err: unknown; logs?: string[] } }>(c, "simulateTransaction", [a.b64, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" }]);
    if (r.value.err) throw new TxError(solFailure(r.value.err, r.value.logs ?? [], []));
    const fee = await rpc<{ value: number | null }>(c, "getFeeForMessage", [Buffer.from(tx.message.serialize()).toString("base64"), { commitment: "confirmed" }]).then((x) => BigInt(x.value ?? 5000)).catch(() => 5000n);
    const px = await nativeUsd(c);
    return this.keep({
      id: randomUUID(), chain: c.id, from: a.from, to: "", asset: null, symbol: a.symbol ?? "", decimals: 0, amount: a.amount ?? "", raw: "0",
      feeNative: fmt(fee, 9), feeSymbol: "SOL", feeUsd: px !== null ? Number(fmt(fee, 9)) * px : null, feeMax: fmt(fee, 9),
      checks: [{ level: "ok", title: "Pays from your account" }, ...(a.checks ?? []), { level: "ok", title: "Simulated: it goes through" }],
      blocked: false, note: null, accountIndex: a.accountIndex, expires: Date.now() + 50_000, kind: a.kind, title: a.title, solRaw: a.b64,
    });
  }

  // Any Solana instructions (revoke, swaps). Simulated first.
  async prepareSolIxs(a: { accountIndex: number; from: string; chain: string; ixs: TransactionInstruction[]; title: string; kind: SentRecord["kind"]; symbol?: string; amount?: string; checks?: Check[]; note?: string | null; to?: string }): Promise<PreparedView> {
    const c = chainById(a.chain);
    if (!c || c.kind !== "solana") throw new TxError("Unknown network.");
    const payer = new PublicKey(a.from);
    const sim = await simulateSol(c, payer, a.ixs);
    if (sim.err) throw new TxError(solFailure(sim.err, sim.logs, a.ixs));
    const units = Math.max(1000, Math.ceil(sim.units * 1.2) + 2000);
    const micro = await solPriorityFee(c);
    const ixs = [ComputeBudgetProgram.setComputeUnitLimit({ units }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: micro }), ...a.ixs];
    const fee = 5000n + BigInt(Math.ceil((units * micro) / 1_000_000));
    const px = await nativeUsd(c);
    return this.keep({
      id: randomUUID(),
      chain: c.id,
      from: a.from,
      to: a.to ?? "",
      asset: null,
      symbol: a.symbol ?? "",
      decimals: 0,
      amount: a.amount ?? "",
      raw: "0",
      feeNative: fmt(fee, 9),
      feeSymbol: "SOL",
      feeUsd: px !== null ? Number(fmt(fee, 9)) * px : null,
      feeMax: fmt(fee, 9),
      checks: [{ level: "ok", title: `Talking to ${c.name}` }, ...(a.checks ?? []), { level: "ok", title: "Simulated: it goes through" }],
      blocked: false,
      note: a.note ?? null,
      accountIndex: a.accountIndex,
      expires: Date.now() + TTL,
      kind: a.kind,
      title: a.title,
      sol: { instructions: ixs, payer: a.from },
    });
  }

  // Signs exactly what was reviewed, then broadcasts. The key is derived, used once and wiped.
  async sign(id: string): Promise<{ hash: string; url: string }> {
    const p = prepared.get(id);
    if (!p) throw new TxError("This review expired. Prepare the send again.");
    if (p.expires < Date.now()) {
      prepared.delete(id);
      throw new TxError("This review expired (quotes and fees go stale). Prepare it again.");
    }
    prepared.delete(id); // one signature per review
    const c = chainById(p.chain)!;
    let hash: string;
    if (p.evm) {
      const e = p.evm;
      const signed = await this.lock.withSecret(async (secret) => {
        const seed = seedFrom(secret);
        const k = evmKey(seed, p.accountIndex);
        seed.fill(0);
        try {
          if (k.address.toLowerCase() !== p.from.toLowerCase()) throw new TxError("Account mismatch.");
          return await privateKeyToAccount(toHex(k.priv)).signTransaction({ type: "eip1559", chainId: e.chainId, nonce: e.nonce, to: e.to, value: e.value, data: e.data, gas: e.gas, maxFeePerGas: e.maxFeePerGas, maxPriorityFeePerGas: e.maxPriorityFeePerGas });
        } finally {
          k.priv.fill(0);
        }
      });
      hash = await rpc<string>(c, "eth_sendRawTransaction", [signed]);
    } else if (p.solRaw) {
      const tx = VersionedTransaction.deserialize(Buffer.from(p.solRaw, "base64"));
      this.lock.withSecret((secret) => {
        const seed = seedFrom(secret);
        const k = solKey(seed, p.accountIndex);
        seed.fill(0);
        try {
          if (k.address !== p.from) throw new TxError("Account mismatch.");
          const kp = Keypair.fromSeed(k.priv);
          tx.sign([kp]);
          kp.secretKey.fill(0);
        } finally {
          k.priv.fill(0);
        }
      });
      hash = await rpc<string>(c, "sendTransaction", [Buffer.from(tx.serialize()).toString("base64"), { encoding: "base64", skipPreflight: true, maxRetries: 5 }]);
    } else {
      const s = p.sol!;
      const { value } = await rpc<{ value: { blockhash: string } }>(c, "getLatestBlockhash", [{ commitment: "confirmed" }]);
      const msg = new TransactionMessage({ payerKey: new PublicKey(s.payer), recentBlockhash: value.blockhash, instructions: s.instructions }).compileToV0Message();
      const tx = new VersionedTransaction(msg);
      this.lock.withSecret((secret) => {
        const seed = seedFrom(secret);
        const k = solKey(seed, p.accountIndex);
        seed.fill(0);
        try {
          if (k.address !== p.from) throw new TxError("Account mismatch.");
          const kp = Keypair.fromSeed(k.priv);
          tx.sign([kp]);
          kp.secretKey.fill(0);
        } finally {
          k.priv.fill(0);
        }
      });
      hash = await rpc<string>(c, "sendTransaction", [Buffer.from(tx.serialize()).toString("base64"), { encoding: "base64", skipPreflight: false, preflightCommitment: "confirmed", maxRetries: 5 }]);
    }
    const rec: SentRecord = { chain: c.id, from: p.from, to: p.to, hash, at: Date.now(), symbol: p.symbol, amount: p.amount, asset: p.asset, status: "pending", kind: p.kind, title: p.title };
    saveSent([...sentHistory(), rec]);
    p.after?.(hash);
    this.track(c, hash);
    return { hash, url: explorerTx(c, hash) };
  }

  // poll until the network confirms (or fails) it
  track(c: Chain, hash: string) {
    let tries = 0;
    const done = (status: TxStatus["status"]) => {
      saveSent(sentHistory().map((s) => (s.hash === hash ? { ...s, status } : s)));
      this.emit("status", { chain: c.id, hash, status } satisfies TxStatus);
    };
    const tick = async () => {
      tries++;
      try {
        if (c.kind === "evm") {
          const r = await rpc<{ status: string } | null>(c, "eth_getTransactionReceipt", [hash]);
          if (r) return done(r.status === "0x1" ? "confirmed" : "failed");
        } else {
          const r = await rpc<{ value: ({ confirmationStatus?: string; err: unknown } | null)[] }>(c, "getSignatureStatuses", [[hash], { searchTransactionHistory: true }]);
          const s = r.value[0];
          if (s && s.err) return done("failed");
          if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized")) return done("confirmed");
        }
      } catch {
        /* keep trying */
      }
      if (tries < 120) setTimeout(tick, tries < 10 ? 1500 : 5000);
    };
    setTimeout(tick, 1000);
  }
}

const view = (p: Prepared): PreparedView => {
  const { evm, sol, solRaw, accountIndex, expires, kind, title, after, ...v } = p;
  void [evm, sol, solRaw, accountIndex, expires, kind, after];
  return { ...v, title: title ?? null };
};
