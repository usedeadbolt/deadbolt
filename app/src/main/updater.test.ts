import { describe, expect, it, vi } from "vitest";
import { createPrivateKey, generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";

vi.mock("electron", () => ({ app: { getVersion: () => "1.0.0", isPackaged: false, getPath: () => "." } }));
vi.mock("electron-updater", () => ({ default: { autoUpdater: {} } }));
const { checkSignature, signedMessage } = await import("./updater");

// the real release key (kept out of git) signs; the app only trusts its public half
const key = createPrivateKey(readFileSync("../release-key/deadbolt-release.key"));
const info = (over: Record<string, unknown> = {}) => {
  const base = { version: "1.0.1", files: [{ url: "Deadbolt-Setup-1.0.1.exe", sha512: "abc==", size: 1 }], path: "", sha512: "", releaseDate: "" };
  const msg = signedMessage(base.version, base.files[0].url, base.files[0].sha512);
  return { ...base, deadboltSignature: sign(null, Buffer.from(msg), key).toString("base64"), ...over };
};

describe("update signature", () => {
  it("accepts an update signed with Deadbolt's release key", () => {
    expect(checkSignature(info())).toBe(true);
  });
  it("refuses an unsigned update", () => {
    expect(checkSignature(info({ deadboltSignature: undefined }))).toBe(false);
  });
  it("refuses a swapped installer (different hash)", () => {
    expect(checkSignature(info({ files: [{ url: "Deadbolt-Setup-1.0.1.exe", sha512: "evil==", size: 1 }] }))).toBe(false);
  });
  it("refuses a different version with an old signature", () => {
    expect(checkSignature(info({ version: "9.9.9" }))).toBe(false);
  });
  it("refuses a signature from any other key", () => {
    const other = generateKeyPairSync("ed25519").privateKey;
    const msg = signedMessage("1.0.1", "Deadbolt-Setup-1.0.1.exe", "abc==");
    expect(checkSignature(info({ deadboltSignature: sign(null, Buffer.from(msg), other).toString("base64") }))).toBe(false);
  });
});
