# Deadbolt: how it protects you, and where it can't

Plain-language threat model. Found a security issue? Email hello@usedeadbolt.org with "Security" in the subject, and please don't share it publicly until it's fixed.

## What Deadbolt is

A software wallet for Windows with a USB lock. It is **not** a hardware wallet. Your keys are encrypted on your PC
and can only be opened with a paired USB **and** your password together. Signing happens on your PC.

## How the lock works

- The wallet secret (your recovery phrase's entropy) is encrypted with a random key (DEK, AES-256-GCM).
- The DEK is split in two: DEK = A xor B.
  - B is sealed with your password (Argon2id, 64 MiB, 3 passes).
  - A is sealed once per paired USB, with a random secret that lives only on that USB (`X:\.deadbolt\key.json`).
- So the password alone opens nothing, and the USB alone opens nothing. A key file copied to another stick is
  refused (the USB's volume serial is checked). A USB removed in Settings stops working (its slot is deleted).
- Pull out the USB that unlocked signing, let the auto-lock timer run out, or press Lock now, and the secret is wiped
  from memory within half a second. The USB is checked again right before every signature.
- After 3 wrong passwords, unlocking slows down (1, 2, 4 ... up to 30 seconds between tries).

## What it protects against

- **Someone using your PC while you're away:** without your USB, nothing can be signed.
- **Someone stealing your USB:** without your password, the USB is useless.
- **Someone copying the files from your PC:** they need your USB and your password too.
- **Signing the wrong thing by accident:** every transaction is built, simulated and checked before you sign.
  The checks flag burn addresses, address typos, first-time recipients, contracts, unlimited approvals, approvals for
  all your NFTs, permits, phishing sites (WalletConnect Verify), and transactions that would fail.
- **Apps asking for too much:** connected apps can only ask. Every request comes to Deadbolt for review, and blind
  `eth_sign` is never offered.
- **Swaps going wrong:** you always set a maximum slippage, the swap cancels itself if the price moves past it, and
  token approvals for swaps are for the exact amount, never unlimited.

## What it does NOT protect against

- **Malware on your PC while signing is unlocked.** Deadbolt is a software wallet: if your PC is compromised while
  the USB is in and unlocked, malware could sign. Keep the USB out when you're not using it; the auto-lock helps.
- **Someone who has both your USB (or a copy of its key on the same stick) and your password.** That's the
  whole key, by design.
- **Your recovery phrase being found.** Anyone with the 12 words owns the wallet, with or without the USB.
- **Signing a bad transaction after reading the warning.** The checks bring problems into view; they don't promise
  an address, token or contract is safe.
- **Losing every USB and the phrase.** Then nobody, including Deadbolt, can get the wallet back.

## How the app itself is locked down

- The screen runs sandboxed with no access to Node, files or the network (strict content security policy). It can only
  ask the back half for a fixed list of things (`src/shared/ipc.ts`); keys never reach it.
- Release builds: Electron fuses on (no run-as-Node, no NODE_OPTIONS, no --inspect, app code integrity-checked, only
  loads from its own archive), refuses to start with Chromium debugging switches, dev tools off, no navigation or new
  windows, all permissions denied, screen served from a private `deadbolt://` scheme limited to its own files.
- Dev-only switches (test data folder, fake USB letters, local chain copy, Hyperliquid testnet, backend override) are
  ignored by release builds.
- Dependencies: `npm audit` clean (vulnerable sub-dependencies pinned to fixed versions in package.json overrides).

## Deadbolt's backend (server/)

The app can't hold API keys (anyone could pull them out of the installer), so data calls go through a small backend
that adds the keys. It sees your **addresses** (to look up balances and history) and already-signed transactions it
passes on. It never sees keys, your phrase or your password, stores nothing, and only allows wallet methods (no
general node access). If it's down, Deadbolt falls back to each network's public nodes. Prices come from DefiLlama,
swaps from 0x and Jupiter, perps from Hyperliquid, and connected apps go through WalletConnect's relay; each of those
sees the requests it serves.

## Fees, shown before you sign

- Swaps: 0.5% to Deadbolt (plus 0x's own 0.15% on EVM swaps where it applies).
- Perps: 0.05% per trade to Deadbolt, on top of Hyperliquid's own fee, only after you allow it once.
