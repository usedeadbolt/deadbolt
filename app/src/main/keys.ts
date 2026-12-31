import { HDKey } from "@scure/bip32";
import { entropyToMnemonic, mnemonicToSeedSync } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha512 } from "@noble/hashes/sha2.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { base58 } from "@scure/base";

// Keys from the wallet secret (BIP39 entropy). Same paths as MetaMask and Phantom, so an imported phrase shows the
// same addresses there and here:
//   EVM     m/44'/60'/0'/0/i      (BIP44, secp256k1)
//   Solana  m/44'/501'/i'/0'      (SLIP-0010, ed25519; Phantom's default)
// Private keys only live inside a signing call and are wiped after it.

export const seedFrom = (entropy: Buffer) => mnemonicToSeedSync(entropyToMnemonic(entropy, wordlist));

export function evmAddressFromPub(pub: Uint8Array): string {
  const uncompressed = pub.length === 65 ? pub : secp256k1.Point.fromBytes(pub).toBytes(false);
  const hash = keccak_256(uncompressed.slice(1));
  return checksum(Buffer.from(hash.slice(-20)).toString("hex"));
}

// EIP-55 mixed-case checksum
export function checksum(hex40: string): string {
  const a = hex40.toLowerCase().replace(/^0x/, "");
  const h = Buffer.from(keccak_256(new TextEncoder().encode(a))).toString("hex");
  return "0x" + [...a].map((c, i) => (parseInt(h[i], 16) >= 8 ? c.toUpperCase() : c)).join("");
}

export function evmKey(seed: Uint8Array, index: number): { priv: Uint8Array; address: string } {
  const k = HDKey.fromMasterSeed(seed).derive(`m/44'/60'/0'/0/${index}`);
  return { priv: k.privateKey!, address: evmAddressFromPub(k.publicKey!) };
}

// SLIP-0010 for ed25519: hardened only
function slip10(seed: Uint8Array, path: number[]): Uint8Array {
  let I = hmac(sha512, new TextEncoder().encode("ed25519 seed"), seed);
  let k = I.slice(0, 32), c = I.slice(32);
  for (const i of path) {
    const data = new Uint8Array(37);
    data[0] = 0;
    data.set(k, 1);
    new DataView(data.buffer).setUint32(33, (i | 0x80000000) >>> 0);
    I = hmac(sha512, c, data);
    k = I.slice(0, 32);
    c = I.slice(32);
  }
  return k;
}

export function solKey(seed: Uint8Array, index: number): { priv: Uint8Array; address: string } {
  const priv = slip10(seed, [44, 501, index, 0]);
  return { priv, address: base58.encode(ed25519.getPublicKey(priv)) };
}

export type AccountKeys = { index: number; evm: string; sol: string };
export function accountAddresses(entropy: Buffer, index: number): AccountKeys {
  const seed = seedFrom(entropy);
  const e = evmKey(seed, index), s = solKey(seed, index);
  e.priv.fill(0);
  s.priv.fill(0);
  seed.fill(0);
  return { index, evm: e.address, sol: s.address };
}
