import { describe, expect, it } from "vitest";
import { mnemonicToEntropy, mnemonicToSeedSync } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { derivePath, getPublicKey } from "ed25519-hd-key";
import { base58 } from "@scure/base";
import { accountAddresses } from "./keys";

// Known vectors: the "test test ... junk" phrase is Hardhat/Foundry's default (account 0 = 0xf39F...2266).
const TEST = "test test test test test test test test test test test junk";
const ent = (m: string) => Buffer.from(mnemonicToEntropy(m, wordlist));

describe("keys", () => {
  it("EVM addresses match MetaMask/Hardhat", () => {
    expect(accountAddresses(ent(TEST), 0).evm).toBe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
    expect(accountAddresses(ent(TEST), 1).evm).toBe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");
    expect(accountAddresses(ent(TEST), 2).evm).toBe("0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC");
  });

  it("Solana addresses match Phantom's path (checked against ed25519-hd-key, a separate implementation)", () => {
    const seed = Buffer.from(mnemonicToSeedSync(TEST)).toString("hex");
    for (const i of [0, 1, 5]) {
      const { key } = derivePath(`m/44'/501'/${i}'/0'`, seed);
      const want = base58.encode(getPublicKey(key, false));
      expect(accountAddresses(ent(TEST), i).sol).toBe(want);
    }
  });
});
