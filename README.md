# Deadbolt

**Your USB. Your lock.** A crypto wallet for Windows that only signs while your USB is plugged in.

Plug in your USB and type your password to sign. Pull it out and signing locks within half a second. Swaps, perps on
Hyperliquid, connected apps and 14 networks, in one free app.

[Download](https://usedeadbolt.org/download) · [Website](https://usedeadbolt.org) · [Security](SECURITY.md) · [Releases](https://github.com/TEAM-DEADBOLT/deadbolt-releases/releases)

This is the full source of the desktop app: the vault, the USB lock, signing, the review checks and the update
check. Read every line before you trust it with your coins.

## How the lock works

- Your wallet is encrypted with a random key (AES-256-GCM). That key is split in two halves.
- One half is sealed with your password (Argon2id, 64 MiB). The other half is sealed with a random secret that only
  lives on your USB, tied to that stick's volume serial.
- Neither half works alone. Deadbolt needs the USB **and** the password.
- Pull the USB out, let auto-lock run out, or press Lock now, and the key is wiped from memory. The USB is checked
  again right before every signature.

The full threat model is in [SECURITY.md](SECURITY.md).

## Where things are

| Path | What it is |
|------|------------|
| `app/src/main/vault.ts` | The encrypted vault: key splitting, Argon2id, AES-256-GCM |
| `app/src/main/usb.ts` | Finding paired USB sticks and their key files |
| `app/src/main/lock.ts` | The lock: unlock, auto-lock, wipe on unplug |
| `app/src/main/keys.ts` | Deriving EVM and Solana keys from the phrase |
| `app/src/main/tx.ts` | Building, simulating, checking and signing transactions |
| `app/src/main/swap.ts`, `perps.ts` | Swaps (0x, Jupiter) and perps (Hyperliquid) |
| `app/src/main/walletconnect.ts` | Connected apps and their requests |
| `app/src/main/updater.ts` | Updates, checked against Deadbolt's release signature |
| `app/src/shared/ipc.ts` | The fixed list of what the window may ask the main process for |
| `app/src/renderer` | The interface (React). It never sees keys |

## Build it yourself

Needs Windows 10 or 11 and Node.js 24.

```sh
cd app
npm install
npm test          # unit tests
npm run dev       # run it in development
npm run build     # production build
```

`npm run dist` makes the installer and signs it with Deadbolt's release key, which is not in this repo. A build you
make yourself runs fine, but it won't be accepted as an update by installed copies of Deadbolt.

## Check a download

Every installer's SHA-256 fingerprint is on [usedeadbolt.org/download](https://usedeadbolt.org/download). In
PowerShell: `Get-FileHash .\Deadbolt-Setup-<version>.exe`.

## License

[Functional Source License 1.1, Apache 2.0 future license](LICENSE.md). You can read, run, change and share this
code for anything except building a competing product. Each version becomes Apache 2.0 two years after its release.

© 2026 Deadbolt LLC
