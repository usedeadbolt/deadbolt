import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Files in Deadbolt's data folder (%APPDATA%\Deadbolt, or DEADBOLT_DATA_DIR for tests and dev):
//   vault.json     the sealed wallet (vault.ts)
//   settings.json  auto-lock minutes and other preferences
//   public.json    addresses and account names (not secret: they show while locked)
// Writes go to a temp file first and are then renamed, so a crash never leaves half a file.

let dir = "";
export function setDataDir(d: string, allowOverride = false) {
  dir = (allowOverride && process.env.DEADBOLT_DATA_DIR) || d;
  mkdirSync(dir, { recursive: true });
}
export const dataDir = () => dir;

export function readJson<T>(name: string, fallback: T): T {
  const p = join(dir, name);
  if (!existsSync(p)) return fallback;
  try {
    return JSON.parse(readFileSync(p, "utf8")) as T;
  } catch {
    return fallback;
  }
}

export function writeJson(name: string, data: unknown) {
  const p = join(dir, name);
  const tmp = `${p}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2));
  renameSync(tmp, p);
}

export function exists(name: string) {
  return existsSync(join(dir, name));
}

export type Settings = { autoLockMin: number; confirmBigOrders: boolean; bigOrderUsd: number; showTestnets: boolean };
export const DEFAULT_SETTINGS: Settings = { autoLockMin: 15, confirmBigOrders: true, bigOrderUsd: 5000, showTestnets: false };
export const getSettings = (): Settings => ({ ...DEFAULT_SETTINGS, ...readJson<Partial<Settings>>("settings.json", {}) });
export const saveSettings = (s: Partial<Settings>) => writeJson("settings.json", { ...getSettings(), ...s });
