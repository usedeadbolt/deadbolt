import { EventEmitter } from "node:events";
import { stillPresent, UsbWatcher, type Present } from "./usb";
import { openSecret, unlockDek, VaultError, type VaultFile } from "./vault";
import { exists, getSettings, readJson, writeJson } from "./store";

// The lock: one place that knows whether signing is possible. States:
//   setup     no wallet on this PC yet
//   no-usb    wallet exists, no paired USB plugged in
//   locked    a paired USB is in; waiting for the password
//   unlocked  USB in + password given: the wallet secret is in memory, signing works
// Pulling the USB, the auto-lock timer, or "Lock now" all wipe the secret from memory at once.

export type LockState = "setup" | "no-usb" | "locked" | "unlocked";
export type LockInfo = { state: LockState; usbLabel: string | null; lockAt: number | null; retryAt: number | null };

const MAX_DELAY_S = 30;

export class Lock extends EventEmitter {
  private vault: VaultFile | null = null;
  private secret: Buffer | null = null; // BIP39 entropy, only while unlocked
  private lockTimer: NodeJS.Timeout | null = null;
  private lockAt: number | null = null;
  private fails = 0;
  private retryAt: number | null = null;
  readonly usb: UsbWatcher;

  constructor() {
    super();
    this.vault = exists("vault.json") ? readJson<VaultFile | null>("vault.json", null) : null;
    // with no wallet yet (setup) any Deadbolt key counts; after that only keys of a slot that still exists
    this.usb = new UsbWatcher((k) => !this.vault || (k.vaultId === this.vault.vaultId && this.vault.slots.some((s) => s.usbId === k.usbId)));
    // the USB that unlocked signing left (even if another paired USB is still in): lock
    this.usb.on("change", (now: Present, before: Present) => {
      if (!now || now.key.usbId !== before?.key.usbId) this.wipe("usb-removed");
      this.emitState();
    });
  }

  start() {
    this.usb.start();
  }

  get hasVault() {
    return !!this.vault;
  }
  get vaultFile() {
    return this.vault;
  }

  state(): LockState {
    if (!this.vault) return "setup";
    if (!this.usb.current) return "no-usb";
    return this.secret ? "unlocked" : "locked";
  }

  info(): LockInfo {
    const slot = this.vault?.slots.find((s) => s.usbId === this.usb.current?.key.usbId);
    return { state: this.state(), usbLabel: slot?.label ?? null, lockAt: this.secret ? this.lockAt : null, retryAt: this.retryAt && this.retryAt > Date.now() ? this.retryAt : null };
  }

  private emitState() {
    this.emit("state", this.info());
  }

  // a new or changed vault (setup, backup pairing, password change)
  setVault(v: VaultFile) {
    this.vault = v;
    writeJson("vault.json", v);
    void this.usb.scan();
    this.emitState();
  }

  clearVault() {
    this.wipe("manual");
    this.vault = null;
    void this.usb.scan();
    this.emitState();
  }

  async unlock(password: string): Promise<LockInfo> {
    const p = this.usb.current;
    if (!this.vault) throw new VaultError("corrupt", "There's no wallet on this PC yet.");
    if (!p) throw new VaultError("bad-usb", "Plug in your USB first.");
    if (this.retryAt && this.retryAt > Date.now()) throw new VaultError("bad-password", `Too many tries. Wait ${Math.ceil((this.retryAt - Date.now()) / 1000)} s.`);
    try {
      const dek = await unlockDek(this.vault, password, p.key, p.volSerial);
      // the USB could have been pulled during the (slow, on purpose) password check
      if (!stillPresent(this.usb.current)) {
        dek.fill(0);
        throw new VaultError("bad-usb", "The USB was removed.");
      }
      this.secret = openSecret(this.vault, dek);
      dek.fill(0);
      this.fails = 0;
      this.retryAt = null;
      this.armTimer();
      this.emitState();
      return this.info();
    } catch (e) {
      if (e instanceof VaultError && e.code === "bad-password") {
        this.fails++;
        // 1, 2, 4, 8, 16, 30, 30... seconds after the 3rd wrong password
        if (this.fails >= 3) this.retryAt = Date.now() + Math.min(MAX_DELAY_S, 2 ** (this.fails - 3)) * 1000;
        this.emitState();
      }
      throw e;
    }
  }

  // any use of the app while unlocked pushes the auto-lock back
  touch() {
    if (this.secret) this.armTimer();
  }

  private armTimer() {
    if (this.lockTimer) clearTimeout(this.lockTimer);
    const ms = getSettings().autoLockMin * 60_000;
    this.lockAt = Date.now() + ms;
    this.lockTimer = setTimeout(() => {
      this.wipe("timer");
      this.emitState();
    }, ms);
  }

  lockNow() {
    this.wipe("manual");
    this.emitState();
  }

  private wipe(_why: "usb-removed" | "timer" | "manual") {
    this.secret?.fill(0);
    this.secret = null;
    this.lockAt = null;
    if (this.lockTimer) clearTimeout(this.lockTimer);
    this.lockTimer = null;
  }

  // For signing only. Checks the USB is physically still there at this moment; never caches.
  withSecret<T>(fn: (secret: Buffer) => T): T {
    if (!this.secret || !stillPresent(this.usb.current)) {
      if (this.secret) {
        this.wipe("usb-removed");
        this.emitState();
      }
      throw new VaultError("bad-usb", "Signing is locked. Plug in your USB and unlock.");
    }
    this.touch();
    return fn(this.secret);
  }
}
