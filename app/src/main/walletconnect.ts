import { EventEmitter } from "node:events";
import { join } from "node:path";
import { clipboard, desktopCapturer, screen } from "electron";
import { Core } from "@walletconnect/core";
import { WalletKit, type WalletKitTypes } from "@reown/walletkit";
import { buildApprovedNamespaces, getSdkError } from "@walletconnect/utils";
import { privateKeyToAccount } from "viem/accounts";
import { hexToString, isHex, toHex, type Hex } from "viem";
import { Keypair, VersionedTransaction, Transaction } from "@solana/web3.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import bs58 from "bs58";
import jsQR from "jsqr";
import { CHAINS, evmChainById } from "../shared/chains";
import type { Check, DappProposal, DappRequest, DappSession, PreparedView } from "../shared/ipc";
import type { Lock } from "./lock";
import { evmKey, seedFrom, solKey } from "./keys";
import { rpc } from "./net";
import { dataDir } from "./store";
import type { Sender } from "./tx";
import type { Account } from "./accounts";

// Connected apps through WalletConnect (Reown WalletKit), in the back half. Apps can only *ask*: every transaction,
// message and permit becomes a review on screen, and nothing is signed until the user presses Sign with the USB in.
// eth_sign (blind hash signing) is never offered.

const PROJECT_ID = "6e992d5f7cd637d96b4469a0bfd6b512"; // Reown project "deadbolt" (public by design: it identifies the app)
const SOL_MAIN = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
const SOL_DEV = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1";
const EVM_METHODS = ["eth_sendTransaction", "personal_sign", "eth_signTypedData", "eth_signTypedData_v4", "wallet_switchEthereumChain", "wallet_addEthereumChain", "eth_accounts", "eth_requestAccounts", "eth_chainId"];
const SOL_METHODS = ["solana_signTransaction", "solana_signAndSendTransaction", "solana_signMessage", "solana_signAllTransactions"];

type Pending = { view: DappRequest; topic: string; id: number; run: () => Promise<unknown> };

const verdict = (v?: { validation?: string; isScam?: boolean }): DappProposal["verified"] => (v?.isScam ? "scam" : v?.validation === "VALID" ? "valid" : v?.validation === "INVALID" ? "invalid" : "unknown");

export class Dapps extends EventEmitter {
  private kit: InstanceType<typeof WalletKit> | null = null;
  private proposals = new Map<number, WalletKitTypes.SessionProposal>();
  private requests = new Map<number, Pending>();
  private ready: Promise<void> | null = null;

  constructor(
    private lock: Lock,
    private sender: Sender,
    private accounts: () => Account[],
  ) {
    super();
  }

  init() {
    this.ready ??= (async () => {
      const core = new Core({ projectId: PROJECT_ID, storageOptions: { database: join(dataDir(), "walletconnect") } });
      this.kit = await WalletKit.init({ core, metadata: { name: "Deadbolt", description: "A crypto wallet that only signs while your USB is plugged in.", url: "https://usedeadbolt.org", icons: ["https://usedeadbolt.org/icon.png"] } });
      this.kit.on("session_proposal", (p) => this.onProposal(p));
      this.kit.on("session_request", (r) => void this.onRequest(r));
      this.kit.on("session_delete", ({ topic }) => {
        for (const [id, q] of this.requests) if (q.topic === topic) this.requests.delete(id);
        this.emit("sessions", this.sessions());
      });
      // WalletConnect answers requests one at a time. Anything left unanswered from before a restart would block every
      // new request, and its review screen is gone, so tell those apps "rejected" and start clean.
      for (const r of this.kit.getPendingSessionRequests()) {
        await this.kit.respondSessionRequest({ topic: r.topic, response: { id: r.id, jsonrpc: "2.0", error: getSdkError("USER_REJECTED") } }).catch(() => {});
      }
    })();
    return this.ready;
  }

  sessions(): DappSession[] {
    if (!this.kit) return [];
    return Object.values(this.kit.getActiveSessions()).map((s) => ({
      topic: s.topic,
      name: s.peer.metadata.name || "App",
      url: s.peer.metadata.url,
      chains: [...new Set(Object.values(s.namespaces).flatMap((n) => n.accounts.map((a) => a.split(":").slice(0, 2).join(":"))))].map(chainName),
      expiry: s.expiry * 1000,
    }));
  }

  // ---------- pairing ----------

  async pair(uri: string) {
    await this.init();
    const u = uri.trim();
    if (!/^wc:[0-9a-f]{64}@2\?/i.test(u)) throw new Error("That isn't a WalletConnect link. It starts with wc: and comes from the app's WalletConnect option.");
    await this.kit!.pair({ uri: u });
  }

  async fromClipboard(): Promise<string | null> {
    const t = (await clipboard.readText()).trim();
    return t.startsWith("wc:") ? t : null;
  }

  // Reads a WalletConnect QR code off the screen (the app's site is usually open right there), no camera needed
  async fromScreen(): Promise<string | null> {
    for (const d of screen.getAllDisplays()) {
      const size = { width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor) };
      const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: size });
      for (const s of sources) {
        const img = s.thumbnail;
        const { width, height } = img.getSize();
        const bgra = img.toBitmap();
        const rgba = new Uint8ClampedArray(bgra.length);
        for (let i = 0; i < bgra.length; i += 4) {
          rgba[i] = bgra[i + 2];
          rgba[i + 1] = bgra[i + 1];
          rgba[i + 2] = bgra[i];
          rgba[i + 3] = 255;
        }
        const code = jsQR(rgba, width, height, { inversionAttempts: "attemptBoth" });
        if (code?.data.startsWith("wc:")) return code.data;
      }
      break; // getSources returns every screen at once
    }
    return null;
  }

  // ---------- proposals ----------

  private onProposal(p: WalletKitTypes.SessionProposal) {
    this.proposals.set(p.id, p);
    const req = [...Object.values(p.params.requiredNamespaces ?? {}), ...Object.values(p.params.optionalNamespaces ?? {})];
    const asked = [...new Set(req.flatMap((n) => n.chains ?? []))];
    const ours = new Set(supportedChains());
    const md = p.params.proposer.metadata;
    const view: DappProposal = {
      id: p.id,
      name: md.name || "Unknown app",
      url: md.url,
      description: md.description,
      verified: verdict(p.verifyContext?.verified),
      chains: asked.filter((c) => ours.has(c)).map(chainName),
      unsupported: asked.filter((c) => !ours.has(c)).map(chainName),
    };
    this.emit("proposal", view);
  }

  async approve(id: number, accountIndex: number) {
    const p = this.proposals.get(id);
    if (!p) throw new Error("That request expired. Connect again.");
    const acc = this.accounts().find((a) => a.index === accountIndex);
    if (!acc) throw new Error("Unknown account.");
    const evm = CHAINS.filter((c) => c.kind === "evm").map((c) => `eip155:${c.chainId}`);
    const supportedNamespaces = {
      eip155: { chains: evm, methods: EVM_METHODS, events: ["accountsChanged", "chainChanged"], accounts: evm.map((c) => `${c}:${acc.evm}`) },
      solana: { chains: [SOL_MAIN, SOL_DEV], methods: SOL_METHODS, events: [], accounts: [SOL_MAIN, SOL_DEV].map((c) => `${c}:${acc.sol}`) },
    };
    let namespaces;
    try {
      namespaces = buildApprovedNamespaces({ proposal: p.params, supportedNamespaces });
    } catch (e) {
      await this.kit!.rejectSession({ id, reason: getSdkError("UNSUPPORTED_CHAINS") });
      throw new Error(`This app needs something Deadbolt doesn't support: ${e instanceof Error ? e.message : e}`);
    }
    await this.kit!.approveSession({ id, namespaces });
    this.proposals.delete(id);
    this.emit("sessions", this.sessions());
  }

  async reject(id: number) {
    this.proposals.delete(id);
    await this.kit?.rejectSession({ id, reason: getSdkError("USER_REJECTED") });
  }

  async disconnect(topic: string) {
    await this.kit?.disconnectSession({ topic, reason: getSdkError("USER_DISCONNECTED") });
    this.emit("sessions", this.sessions());
  }

  // ---------- requests ----------

  private accountFor(address: string): Account | undefined {
    const a = address.toLowerCase();
    return this.accounts().find((x) => x.evm.toLowerCase() === a || x.sol === address);
  }

  private async onRequest(r: WalletKitTypes.SessionRequest) {
    const { topic, id, params } = r;
    const { request, chainId } = params;
    const session = this.kit!.getActiveSessions()[topic];
    const app = { name: session?.peer.metadata.name || "App", url: session?.peer.metadata.url || "", verified: verdict(r.verifyContext?.verified) };
    const respond = (result: unknown) => this.kit!.respondSessionRequest({ topic, response: { id, jsonrpc: "2.0", result } });
    const fail = (message: string, code = 5000) => this.kit!.respondSessionRequest({ topic, response: { id, jsonrpc: "2.0", error: { code, message } } });
    const p = request.params as unknown[] & Record<string, unknown>;
    try {
      // answers that need no signature
      if (request.method === "eth_chainId") return void respond(toHex(Number(chainId.split(":")[1])));
      if (request.method === "eth_accounts" || request.method === "eth_requestAccounts") {
        const ns = session?.namespaces.eip155?.accounts ?? [];
        return void respond([...new Set(ns.map((a) => a.split(":")[2]))]);
      }
      if (request.method === "wallet_switchEthereumChain" || request.method === "wallet_addEthereumChain") {
        const want = Number((p as unknown as { chainId: string }[])[0]?.chainId);
        const ok = session?.namespaces.eip155?.chains?.includes(`eip155:${want}`);
        if (!ok) return void fail("Deadbolt doesn't support that network.", 4902);
        await this.kit!.emitSessionEvent({ topic, event: { name: "chainChanged", data: want }, chainId: `eip155:${want}` });
        return void respond(null);
      }

      const appCheck: Check[] = app.verified === "scam" ? [{ level: "critical", title: "This app is flagged as a scam", sub: "WalletConnect's verify service lists this site as malicious. Don't sign." }] : app.verified === "invalid" ? [{ level: "critical", title: "The app's address doesn't match its claimed name", sub: `It says it's ${app.name} but is coming from a different site. This is how phishing works.` }] : app.verified === "unknown" ? [{ level: "warn", title: "This app couldn't be verified", sub: "Make sure you opened it from its real address." }] : [{ level: "ok", title: `Verified: ${app.url}` }];
      const base = { id, app, chain: chainName(chainId), method: request.method, checks: appCheck };
      let view: DappRequest;
      let run: () => Promise<unknown>;

      if (request.method === "eth_sendTransaction") {
        const tx = (p as unknown as { from: string; to: string; data?: string; value?: string; gas?: string }[])[0];
        const acc = this.accountFor(tx.from);
        if (!acc) return void fail("That account isn't in this wallet.", 4100);
        const chain = evmChainById(Number(chainId.split(":")[1]));
        if (!chain) return void fail("Unsupported network.", 4902);
        const extra = inspectCalldata(tx.data ?? "0x");
        const prepared = await this.sender.prepareEvmCall({ accountIndex: acc.index, from: acc.evm, chain: chain.id, to: tx.to, data: (tx.data ?? "0x") as Hex, value: tx.value ? BigInt(tx.value) : 0n, gas: tx.gas ? BigInt(tx.gas) : undefined, title: `${app.name}: transaction`, kind: "dapp", checks: [...appCheck, ...extra], symbol: chain.symbol, amount: tx.value ? fmtWei(BigInt(tx.value)) : "0", ttl: 300_000 });
        view = { ...base, kind: "tx", title: `${app.name} wants to send a transaction`, rows: [["Network", chain.name], ["Contract", tx.to], ["Sends", `${prepared.amount} ${chain.symbol}`], ["Network fee", `≈ ${prepared.feeNative} ${prepared.feeSymbol}`]], tx: prepared };
        run = async () => (await this.sender.sign(prepared.id)).hash;
      } else if (request.method === "personal_sign") {
        const [msg, addr] = p as unknown as [string, string];
        const acc = this.accountFor(addr) ?? this.accountFor(msg);
        const raw = this.accountFor(addr) ? msg : addr; // some apps swap the order
        if (!acc) return void fail("That account isn't in this wallet.", 4100);
        const text = isHex(raw) ? safeText(raw) : raw;
        view = { ...base, kind: "message", title: `${app.name} wants you to sign a message`, rows: [["Account", acc.name]], message: text, checks: [...appCheck, { level: "ok", title: "A message signature can't move funds by itself" }] };
        run = () => this.withEvm(acc.index, acc.evm, (w) => w.signMessage({ message: isHex(raw) ? { raw: raw as Hex } : raw }));
      } else if (request.method === "eth_signTypedData_v4" || request.method === "eth_signTypedData") {
        const [addr, json] = p as unknown as [string, string | object];
        const acc = this.accountFor(addr);
        if (!acc) return void fail("That account isn't in this wallet.", 4100);
        const data = (typeof json === "string" ? JSON.parse(json) : json) as { domain: Record<string, unknown>; types: Record<string, unknown>; primaryType: string; message: Record<string, unknown> };
        const permit = /permit/i.test(data.primaryType);
        const sameChain = data.domain.chainId === undefined || Number(data.domain.chainId) === Number(chainId.split(":")[1]);
        const checks: Check[] = [...appCheck];
        if (permit) checks.push({ level: "warn", title: "This is a permit: it lets someone spend your tokens", sub: `Spender ${String(data.message.spender ?? (data.message.details as Record<string, unknown>)?.spender ?? "(see below)")}. Only sign if you're making a swap or deposit right now on this app.` });
        if (!sameChain) checks.push({ level: "critical", title: "It's for a different network than the one you're connected on", sub: `Signature for chain ${data.domain.chainId}.` });
        view = { ...base, kind: "typed", title: permit ? `${app.name} wants permission to spend your tokens` : `${app.name} wants you to sign data`, rows: [["Account", acc.name], ["Type", data.primaryType], ["For contract", String(data.domain.verifyingContract ?? "-")]], message: JSON.stringify(data.message, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2), checks };
        run = () => this.withEvm(acc.index, acc.evm, (w) => w.signTypedData(data as never));
      } else if (request.method === "solana_signMessage") {
        const { message, pubkey } = p as unknown as { message: string; pubkey: string };
        const acc = this.accountFor(pubkey);
        if (!acc) return void fail("That account isn't in this wallet.", 4100);
        const bytes = bs58.decode(message);
        view = { ...base, kind: "message", title: `${app.name} wants you to sign a message`, rows: [["Account", acc.name]], message: new TextDecoder().decode(bytes), checks: [...appCheck, { level: "ok", title: "A message signature can't move funds by itself" }] };
        run = async () => ({ signature: bs58.encode(this.withSol(acc.index, acc.sol, (kp) => ed25519.sign(bytes, kp.secretKey.slice(0, 32)))) });
      } else if (request.method === "solana_signTransaction" || request.method === "solana_signAndSendTransaction" || request.method === "solana_signAllTransactions") {
        const list = request.method === "solana_signAllTransactions" ? ((p as unknown as { transactions: string[] }).transactions ?? []) : [(p as unknown as { transaction: string }).transaction];
        const acc = this.accounts().find((a) => session?.namespaces.solana?.accounts.some((x) => x.endsWith(a.sol)));
        if (!acc) return void fail("No Solana account in this session.", 4100);
        const txs = list.map(decodeSolTx);
        const sol = CHAINS.find((c) => c.id === (chainId === SOL_DEV ? "solana-devnet" : "solana"))!;
        const sims = await Promise.all(txs.map((t) => rpc<{ value: { err: unknown } }>(sol, "simulateTransaction", [Buffer.from(t.serialize({ requireAllSignatures: false, verifySignatures: false } as never)).toString("base64"), { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true }]).catch(() => ({ value: { err: "could not simulate" } }))));
        const failed = sims.find((s) => s.value.err);
        const checks: Check[] = [...appCheck, failed ? { level: "critical", title: "Simulation says this transaction fails", sub: JSON.stringify(failed.value.err) } : { level: "ok", title: "Simulated: it goes through" }];
        view = { ...base, kind: "sol-tx", title: `${app.name} wants to ${request.method === "solana_signAndSendTransaction" ? "send" : "sign"} ${txs.length > 1 ? `${txs.length} transactions` : "a transaction"}`, rows: [["Network", sol.name], ["Account", acc.name]], checks };
        run = async () => {
          const signed = txs.map((t) => this.withSol(acc.index, acc.sol, (kp) => signSol(t, kp)));
          if (request.method === "solana_signAllTransactions") return { transactions: signed.map((s) => s.b64) };
          if (request.method === "solana_signTransaction") return { signature: signed[0].sig, transaction: signed[0].b64 };
          const sig = await rpc<string>(sol, "sendTransaction", [signed[0].b64, { encoding: "base64", maxRetries: 5 }]);
          return { signature: sig };
        };
      } else {
        return void fail(`Deadbolt doesn't support ${request.method}.`, 4200);
      }
      this.requests.set(id, { view, topic, id, run });
      this.emit("request", view);
    } catch (e) {
      await fail(e instanceof Error ? e.message : "Couldn't prepare this request.");
      this.emit("error", { app: app.name, message: e instanceof Error ? e.message : String(e) });
    }
  }

  async approveRequest(id: number) {
    const q = this.requests.get(id);
    if (!q) throw new Error("That request expired.");
    const result = await q.run();
    this.requests.delete(id);
    await this.kit!.respondSessionRequest({ topic: q.topic, response: { id, jsonrpc: "2.0", result } });
    return result;
  }

  async rejectRequest(id: number) {
    const q = this.requests.get(id);
    this.requests.delete(id);
    if (q) await this.kit!.respondSessionRequest({ topic: q.topic, response: { id, jsonrpc: "2.0", error: getSdkError("USER_REJECTED") } });
  }

  // ---------- signing helpers: the key exists only inside these, USB checked at that moment ----------

  private withEvm<T>(index: number, from: string, fn: (w: ReturnType<typeof privateKeyToAccount>) => Promise<T>): Promise<T> {
    return this.lock.withSecret(async (secret) => {
      const seed = seedFrom(secret);
      const k = evmKey(seed, index);
      seed.fill(0);
      try {
        if (k.address.toLowerCase() !== from.toLowerCase()) throw new Error("Account mismatch.");
        return await fn(privateKeyToAccount(toHex(k.priv)));
      } finally {
        k.priv.fill(0);
      }
    });
  }

  private withSol<T>(index: number, from: string, fn: (kp: Keypair) => T): T {
    return this.lock.withSecret((secret) => {
      const seed = seedFrom(secret);
      const k = solKey(seed, index);
      seed.fill(0);
      try {
        if (k.address !== from) throw new Error("Account mismatch.");
        const kp = Keypair.fromSeed(k.priv);
        try {
          return fn(kp);
        } finally {
          kp.secretKey.fill(0);
        }
      } finally {
        k.priv.fill(0);
      }
    });
  }
}

// ---------- helpers ----------

function supportedChains() {
  return [...CHAINS.filter((c) => c.kind === "evm").map((c) => `eip155:${c.chainId}`), SOL_MAIN, SOL_DEV];
}

export function chainName(caip: string): string {
  if (caip === SOL_MAIN) return "Solana";
  if (caip === SOL_DEV) return "Solana Devnet";
  const [ns, id] = caip.split(":");
  if (ns === "eip155") return evmChainById(Number(id))?.name ?? `Chain ${id}`;
  return caip;
}

const fmtWei = (v: bigint) => {
  const s = v.toString().padStart(19, "0");
  const i = s.slice(0, -18), f = s.slice(-18).replace(/0+$/, "");
  return f ? `${i}.${f.slice(0, 8)}` : i;
};

function safeText(hex: string): string {
  try {
    const t = hexToString(hex as Hex);
    return /^[\x09\x0a\x0d\x20-\x7e -￿]*$/.test(t) ? t : hex;
  } catch {
    return hex;
  }
}

// a few calls worth calling out by name
function inspectCalldata(data: string): Check[] {
  const sel = data.slice(0, 10).toLowerCase();
  if (sel === "0x095ea7b3") {
    const amount = BigInt("0x" + (data.slice(74, 138) || "0"));
    const spender = "0x" + data.slice(34, 74);
    return amount >= 2n ** 200n ? [{ level: "warn", title: "Unlimited approval", sub: `Lets ${spender} spend all of this token, now and later. Revoke it in Approvals when you're done.` }] : [{ level: "ok", title: `Approves a set amount for ${spender}` }];
  }
  if (sel === "0xa22cb465") {
    const on = data.slice(-1) === "1";
    return on ? [{ level: "critical", title: "Approval for ALL your NFTs in this collection", sub: "This is how most NFT thefts happen. Only sign on a marketplace you trust." }] : [];
  }
  return [];
}

function decodeSolTx(s: string): VersionedTransaction | Transaction {
  let bytes: Uint8Array;
  try {
    bytes = Buffer.from(s, "base64");
    if (bytes.length < 64) throw new Error();
  } catch {
    bytes = bs58.decode(s);
  }
  try {
    return VersionedTransaction.deserialize(bytes);
  } catch {
    return Transaction.from(bytes);
  }
}

function signSol(t: VersionedTransaction | Transaction, kp: Keypair): { sig: string; b64: string } {
  if (t instanceof VersionedTransaction) {
    t.sign([kp]);
    const i = t.message.staticAccountKeys.findIndex((k) => k.equals(kp.publicKey));
    return { sig: bs58.encode(t.signatures[Math.max(0, i)]), b64: Buffer.from(t.serialize()).toString("base64") };
  }
  t.partialSign(kp);
  const s = t.signatures.find((x) => x.publicKey.equals(kp.publicKey))?.signature;
  return { sig: s ? bs58.encode(s) : "", b64: t.serialize({ requireAllSignatures: false }).toString("base64") };
}

export type { PreparedView };
