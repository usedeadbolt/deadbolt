import { EventEmitter } from "node:events";
import { createHash, createPublicKey, verify } from "node:crypto";
import { createReadStream, appendFileSync } from "node:fs";
import { join } from "node:path";
import { app } from "electron";
import electronUpdater, { type UpdateInfo } from "electron-updater";
import type { UpdateState } from "../shared/ipc";

// Updates from GitHub Releases (TEAM-DEADBOLT/deadbolt-releases). The installer isn't code-signed yet, so on top of
// electron-updater's own hash check, every release carries Deadbolt's own Ed25519 signature over
// "version|file|sha512" (added to latest.yml by scripts/sign-release.mjs with the private key in release-key/).
// An update without a valid signature is never installed, even if someone took over the GitHub account.
// A verified update installs the next time Deadbolt closes, or right away with "Restart to update".

const RELEASE_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAGFXjNlVggPtdQ7NFqX7V+yTU4l44d8DNLq5vJqjFSgo=
-----END PUBLIC KEY-----`;

const { autoUpdater } = electronUpdater;
type SignedInfo = UpdateInfo & { deadboltSignature?: string };

export const signedMessage = (version: string, file: string, sha512: string) => `deadbolt-update|${version}|${file}|${sha512}`;

export function checkSignature(info: SignedInfo): boolean {
  const f = info.files?.[0];
  if (!info.deadboltSignature || !f) return false;
  try {
    return verify(null, Buffer.from(signedMessage(info.version, f.url, f.sha512)), createPublicKey(RELEASE_PUBLIC_KEY), Buffer.from(info.deadboltSignature, "base64"));
  } catch {
    return false;
  }
}

const sha512File = (p: string) =>
  new Promise<string>((res, rej) => {
    const h = createHash("sha512");
    createReadStream(p).on("data", (d) => h.update(d)).on("end", () => res(h.digest("base64"))).on("error", rej);
  });

export class Updater extends EventEmitter {
  state: UpdateState = { status: "idle", version: app.getVersion(), next: null, message: null };
  private verified = false;

  private set(s: Partial<UpdateState>) {
    this.state = { ...this.state, ...s };
    this.log(`${this.state.status} ${this.state.next ?? ""} ${this.state.message ?? ""}`);
    this.emit("state", this.state);
  }

  private log(line: string) {
    try {
      appendFileSync(join(app.getPath("userData"), "updater.log"), `${new Date().toISOString()} ${line}\n`);
    } catch {
      /* logging is best effort */
    }
  }

  start() {
    if (!app.isPackaged) return; // dev builds don't update themselves
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = false; // only after our own signature check passes
    autoUpdater.allowPrerelease = false;
    autoUpdater.on("checking-for-update", () => this.set({ status: "checking", message: null }));
    autoUpdater.on("update-not-available", () => this.set({ status: "current", next: null }));
    autoUpdater.on("update-available", (i: UpdateInfo) => {
      // refuse before downloading anything if the signature is missing or wrong
      if (!checkSignature(i as SignedInfo)) {
        this.set({ status: "rejected", next: i.version, message: "This update isn't signed by Deadbolt. It was not installed." });
        autoUpdater.autoDownload = false;
        return;
      }
      this.set({ status: "downloading", next: i.version });
    });
    autoUpdater.on("update-downloaded", async (e) => {
      const i = e as SignedInfo & { downloadedFile: string };
      const okSig = checkSignature(i);
      const okHash = okSig && (await sha512File(i.downloadedFile).catch(() => "")) === i.files[0].sha512;
      if (!okSig || !okHash) {
        this.set({ status: "rejected", next: i.version, message: "The downloaded update didn't match its signature. It was not installed." });
        return;
      }
      this.verified = true;
      // electron-updater decides on install-on-quit the moment the download ends, before this check finishes, so
      // turn it on and register its quit handler only now that the signature has passed
      autoUpdater.autoInstallOnAppQuit = true;
      (autoUpdater as unknown as { addQuitHandler?: () => void }).addQuitHandler?.();
      this.set({ status: "ready", next: i.version });
    });
    autoUpdater.on("error", (err) => this.set({ status: "error", message: String(err?.message ?? err).slice(0, 200) }));
    void this.check();
    setInterval(() => void this.check(), 6 * 3600_000);
  }

  async check() {
    if (!app.isPackaged) return this.set({ status: "dev", message: "Updates are off in development builds." });
    try {
      await autoUpdater.checkForUpdates();
    } catch (e) {
      this.set({ status: "error", message: String((e as Error)?.message ?? e).slice(0, 200) });
    }
  }

  restartNow() {
    if (!this.verified) throw new Error("No verified update is ready.");
    autoUpdater.quitAndInstall(true, true);
  }
}
