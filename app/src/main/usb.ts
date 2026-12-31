import { execFile } from "node:child_process";
import { existsSync, promises as fs } from "node:fs";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import type { KeyFile } from "./vault";

// Watches for a Deadbolt key on any drive. A key is the file X:\.deadbolt\key.json written at pairing.
// Windows tells the window about devices arriving and leaving (WM_DEVICECHANGE, hooked in index.ts); on top of
// that we rescan every 400 ms, so an unplug is seen within half a second even if a message is missed.
//
// Real sticks report DriveType 2 (removable). For building and testing without one, DEADBOLT_DEV_DRIVES lets other
// drive letters count (e.g. a `subst` drive acting as a fake USB); release builds ignore it.

export const KEY_DIR = ".deadbolt";
export const KEY_NAME = "key.json";
const LETTERS = "DEFGHIJKLMNOPQRSTUVWXYZ".split("");
const POLL_MS = 400;

export type Drive = { letter: string; label: string; removable: boolean; size: number; free: number; volSerial: string; hasKey: boolean };
export type Present = { letter: string; volSerial: string; key: KeyFile } | null;

const devLetters = () =>
  (process.env.DEADBOLT_DEV_DRIVES ?? "")
    .toUpperCase()
    .split(/[,\s]+/)
    .filter(Boolean)
    .map((l) => l.replace(":", ""));

const run = (file: string, args: string[]) =>
  new Promise<string>((res, rej) => execFile(file, args, { windowsHide: true, timeout: 8000 }, (e, out) => (e ? rej(e) : res(out))));

// "Volume Serial Number is F6E5-AF75" -> "F6E5-AF75" (the same id Windows keeps until the stick is reformatted)
export async function volumeSerial(letter: string): Promise<string> {
  try {
    const out = await run("cmd.exe", ["/c", "vol", `${letter}:`]);
    return out.match(/([0-9A-F]{4}-[0-9A-F]{4})/i)?.[1]?.toUpperCase() ?? "";
  } catch {
    return "";
  }
}

const keyPath = (letter: string) => join(`${letter}:\\`, KEY_DIR, KEY_NAME);

export async function readKey(letter: string): Promise<KeyFile | null> {
  try {
    const k = JSON.parse(await fs.readFile(keyPath(letter), "utf8")) as KeyFile;
    return k && k.app === "deadbolt" && k.v === 1 ? k : null;
  } catch {
    return null;
  }
}

// Every drive that could be paired: removable ones, plus dev letters in development.
export async function listDrives(isPackaged: boolean): Promise<Drive[]> {
  let rows: { DeviceID: string; DriveType: number; VolumeName: string | null; VolumeSerialNumber: string | null; Size: number | null; FreeSpace: number | null }[] = [];
  try {
    const out = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID,DriveType,VolumeName,VolumeSerialNumber,Size,FreeSpace | ConvertTo-Json -Compress"]);
    const j = JSON.parse(out || "[]");
    rows = Array.isArray(j) ? j : [j];
  } catch {
    rows = [];
  }
  const dev = isPackaged ? [] : devLetters();
  const drives: Drive[] = [];
  for (const r of rows) {
    const letter = r.DeviceID.replace(":", "");
    const removable = r.DriveType === 2;
    if (!removable && !dev.includes(letter)) continue;
    const s = r.VolumeSerialNumber ?? "";
    drives.push({
      letter,
      label: r.VolumeName || (removable ? "USB drive" : "Drive"),
      removable,
      size: r.Size ?? 0,
      free: r.FreeSpace ?? 0,
      volSerial: s.length === 8 ? `${s.slice(0, 4)}-${s.slice(4)}`.toUpperCase() : await volumeSerial(letter),
      hasKey: !!(await readKey(letter)),
    });
  }
  // a subst drive (dev) doesn't show in Win32_LogicalDisk; add dev letters that exist anyway
  for (const l of dev) {
    if (drives.some((d) => d.letter === l) || !existsSync(`${l}:\\`)) continue;
    drives.push({ letter: l, label: "Dev drive", removable: false, size: 0, free: 0, volSerial: await volumeSerial(l), hasKey: !!(await readKey(l)) });
  }
  return drives;
}

// Writes the key to the stick: X:\.deadbolt\key.json, plus a note saying what it is. The folder is hidden.
export async function writeKey(letter: string, key: KeyFile) {
  const dir = join(`${letter}:\\`, KEY_DIR);
  await fs.mkdir(dir, { recursive: true });
  const tmp = join(dir, `${KEY_NAME}.tmp`);
  await fs.writeFile(tmp, JSON.stringify(key));
  await fs.rename(tmp, keyPath(letter));
  await fs.writeFile(
    join(dir, "README.txt"),
    "This folder is your Deadbolt key. Deadbolt needs it, plus your password, to sign.\r\nDon't delete or edit it. Formatting this drive removes the key.\r\nCopying it to another drive won't work: it's tied to this drive.\r\n",
  );
  await run("attrib.exe", ["+h", dir]).catch(() => {});
}

export async function eraseKey(letter: string) {
  await fs.rm(join(`${letter}:\\`, KEY_DIR), { recursive: true, force: true });
}

// Is this exact key still on its drive right now? Used right before every signature.
export function stillPresent(p: Present): boolean {
  if (!p) return false;
  try {
    return existsSync(keyPath(p.letter));
  } catch {
    return false;
  }
}

export class UsbWatcher extends EventEmitter {
  private timer: NodeJS.Timeout | null = null;
  private present: Present = null;
  private serials = new Map<string, string>();

  // accept(key): does this key belong to the wallet (right vault and a slot that still exists)?
  constructor(private accept: (key: KeyFile) => boolean) {
    super();
  }

  get current() {
    return this.present;
  }

  start() {
    if (this.timer) return;
    void this.scan();
    this.timer = setInterval(() => void this.scan(), POLL_MS);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  // called on WM_DEVICECHANGE too. A scan asked for while one runs waits for it and then runs again, so callers
  // that just wrote a key (setup) always see the result.
  private inflight: Promise<void> | null = null;
  private again = false;
  scan(): Promise<void> {
    if (this.inflight) {
      this.again = true;
      return this.inflight;
    }
    this.inflight = (async () => {
      do {
        this.again = false;
        await this.scanOnce();
      } while (this.again);
    })().finally(() => (this.inflight = null));
    return this.inflight;
  }

  private async scanOnce() {
    let found: Present = null;
    // the drive we already know first, so a present key costs one file read
    const order = this.present ? [this.present.letter, ...LETTERS.filter((l) => l !== this.present!.letter)] : LETTERS;
    for (const l of order) {
      if (!existsSync(`${l}:\\`)) {
        this.serials.delete(l);
        continue;
      }
      const key = await readKey(l);
      if (!key || !this.accept(key)) continue;
      let serial = this.serials.get(l);
      if (serial === undefined) {
        serial = await volumeSerial(l);
        this.serials.set(l, serial);
      }
      found = { letter: l, volSerial: serial, key };
      break;
    }
    const before = this.present;
    const changed = (before?.key.usbId ?? null) !== (found?.key.usbId ?? null) || before?.letter !== found?.letter;
    this.present = found;
    if (changed) this.emit("change", found, before);
  }
}
