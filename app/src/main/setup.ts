import { randomBytes, randomInt } from "node:crypto";
import { entropyToMnemonic, mnemonicToEntropy, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import type { Lock } from "./lock";
import { listDrives, writeKey, eraseKey, readKey, type Drive } from "./usb";
import { addSlot, changePassword, createVault, openSecret, removeSlot, unlockDek, VaultError, type VaultFile } from "./vault";
import { dataDir, exists, writeJson } from "./store";
import { rmSync } from "node:fs";
import { join } from "node:path";

// Setup, recovery and the USB / password changes in Settings. The wallet secret is the BIP39 entropy (16 bytes = 12
// words). New phrases are made here; the screen gets the words once, to show them, and only quiz answers come back.

let pending: Buffer | null = null; // entropy waiting for the wallet to be created
let quiz: number[] = [];

export function wipePending() {
  pending?.fill(0);
  pending = null;
  quiz = [];
}

export function newPhrase(): { words: string[] } {
  wipePending();
  pending = randomBytes(16);
  return { words: entropyToMnemonic(pending, wordlist).split(" ") };
}

// three random positions to check, in order
export function makeQuiz(): { positions: number[] } {
  if (!pending) throw new VaultError("corrupt", "Start again: there's no phrase to check.");
  const set = new Set<number>();
  while (set.size < 3) set.add(randomInt(0, 12));
  quiz = [...set].sort((a, b) => a - b);
  return { positions: quiz.map((i) => i + 1) };
}

export function checkQuiz(answers: string[]): boolean {
  if (!pending || answers.length !== quiz.length) return false;
  const words = entropyToMnemonic(pending, wordlist).split(" ");
  return quiz.every((pos, i) => words[pos] === answers[i]?.trim().toLowerCase());
}

export function importPhrase(phrase: string): { ok: true; words: number } | { ok: false; message: string } {
  const clean = phrase.trim().toLowerCase().split(/\s+/).join(" ");
  const n = clean.split(" ").length;
  if (![12, 15, 18, 21, 24].includes(n)) return { ok: false, message: `A recovery phrase has 12 or 24 words. This one has ${n}.` };
  if (!validateMnemonic(clean, wordlist)) return { ok: false, message: "That phrase isn't valid. Check each word and the order." };
  wipePending();
  pending = Buffer.from(mnemonicToEntropy(clean, wordlist));
  return { ok: true, words: n };
}

async function driveFor(letter: string, isPackaged: boolean): Promise<Drive> {
  const d = (await listDrives(isPackaged)).find((x) => x.letter === letter);
  if (!d) throw new VaultError("bad-usb", "That USB isn't plugged in any more.");
  if (d.free > 0 && d.free < 64 * 1024) throw new VaultError("bad-usb", "That USB is full.");
  return d;
}

export const passwordProblem = (pw: string) => (pw.length < 10 ? "Use at least 10 characters." : null);

// Creates the wallet (new or imported, or recovery that replaces the old one), writes the key to the USB, and
// leaves it unlocked so the next step can show the wallet.
export async function createWallet(lock: Lock, a: { letter: string; password: string; isPackaged: boolean; replace?: boolean }) {
  if (!pending) throw new VaultError("corrupt", "Start again: there's no phrase.");
  if (lock.hasVault && !a.replace) throw new VaultError("corrupt", "There's already a wallet on this PC.");
  const bad = passwordProblem(a.password);
  if (bad) throw new VaultError("bad-password", bad);
  const d = await driveFor(a.letter, a.isPackaged);
  const { vault, keyFile } = await createVault(a.password, pending, { label: "Main USB", volSerial: d.volSerial });
  await writeKey(a.letter, keyFile);
  // read it back: if the stick didn't keep it, stop here instead of leaving a wallet nobody can open
  const back = await readKey(a.letter);
  if (!back || back.usbId !== keyFile.usbId) throw new VaultError("bad-usb", "Couldn't write to that USB. Try another one.");
  lock.setVault(vault);
  wipePending();
  await lock.usb.scan();
  await lock.unlock(a.password);
}

export async function pairBackup(lock: Lock, a: { letter: string; password: string; isPackaged: boolean }) {
  const vault = lock.vaultFile!;
  const d = await driveFor(a.letter, a.isPackaged);
  if (lock.usb.current?.letter === a.letter) throw new VaultError("bad-usb", "That's the USB you're using now. Plug in a second one.");
  const existing = await readKey(a.letter);
  if (existing?.vaultId === vault.vaultId) throw new VaultError("bad-usb", "That USB is already paired with this wallet.");
  // needs the DEK: unlock again with the current USB + password (also proves the password)
  const cur = lock.usb.current;
  if (!cur) throw new VaultError("bad-usb", "Plug in your main USB too.");
  const dek = await unlockDek(vault, a.password, cur.key, cur.volSerial);
  try {
    const n = vault.slots.length;
    const r = await addSlot(vault, dek, a.password, { label: n === 1 ? "Backup USB" : `USB ${n + 1}`, volSerial: d.volSerial });
    await writeKey(a.letter, r.keyFile);
    lock.setVault(r.vault);
  } finally {
    dek.fill(0);
  }
}

export async function removeUsb(lock: Lock, a: { usbId: string; eraseLetter?: string }) {
  const v = removeSlot(lock.vaultFile!, a.usbId);
  if (a.eraseLetter) await eraseKey(a.eraseLetter).catch(() => {});
  lock.setVault(v);
}

export async function changePw(lock: Lock, a: { oldPassword: string; newPassword: string }) {
  const bad = passwordProblem(a.newPassword);
  if (bad) throw new VaultError("bad-password", bad);
  const cur = lock.usb.current;
  if (!cur) throw new VaultError("bad-usb", "Plug in your USB.");
  const vault = lock.vaultFile!;
  const dek = await unlockDek(vault, a.oldPassword, cur.key, cur.volSerial);
  try {
    lock.setVault(await changePassword(vault, dek, a.oldPassword, a.newPassword));
  } finally {
    dek.fill(0);
  }
}

// Show the phrase again: needs the USB and the password typed again, even when unlocked.
export async function revealPhrase(lock: Lock, password: string): Promise<{ words: string[] }> {
  const cur = lock.usb.current;
  if (!cur) throw new VaultError("bad-usb", "Plug in your USB.");
  const vault = lock.vaultFile!;
  const dek = await unlockDek(vault, password, cur.key, cur.volSerial);
  try {
    const s = openSecret(vault, dek);
    const words = entropyToMnemonic(s, wordlist).split(" ");
    s.fill(0);
    return { words };
  } finally {
    dek.fill(0);
  }
}

// Removes the wallet from this PC (the coins stay on chain; the phrase brings it back).
export async function resetWallet(lock: Lock, a: { eraseLetter?: string }) {
  lock.lockNow();
  if (a.eraseLetter) await eraseKey(a.eraseLetter).catch(() => {});
  for (const f of ["vault.json", "public.json"]) if (exists(f)) rmSync(join(dataDir(), f), { force: true });
  lock.clearVault();
}

export type { VaultFile };
export const writeVault = (v: VaultFile) => writeJson("vault.json", v);
