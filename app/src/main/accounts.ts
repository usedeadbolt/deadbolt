import type { Lock } from "./lock";
import { accountAddresses } from "./keys";
import { readJson, writeJson } from "./store";

// Accounts: named, numbered from one recovery phrase. Their addresses are public and saved in public.json, so they
// show (with balances) while signing is locked. New accounts need the wallet unlocked (to derive the address).

export type Account = { index: number; name: string; evm: string; sol: string };
type Public = { accounts: Account[]; vaultId?: string };

const load = (): Public => readJson<Public>("public.json", { accounts: [] });
const save = (p: Public) => writeJson("public.json", p);

export const listAccounts = () => load().accounts;

// first unlock after setup (or after recovery): derive account 0 if this vault has none yet
export function ensureFirst(lock: Lock) {
  const p = load();
  const vid = lock.vaultFile?.vaultId;
  if (p.accounts.length && p.vaultId === vid) return;
  const a = lock.withSecret((s) => accountAddresses(s, 0));
  save({ vaultId: vid, accounts: [{ ...a, name: "Main" }] });
}

export function addAccount(lock: Lock, name: string): Account {
  const p = load();
  const index = p.accounts.reduce((m, a) => Math.max(m, a.index), -1) + 1;
  const a = lock.withSecret((s) => accountAddresses(s, index));
  const acc = { ...a, name: name.trim().slice(0, 32) || `Account ${index + 1}` };
  save({ ...p, accounts: [...p.accounts, acc] });
  return acc;
}

export function renameAccount(index: number, name: string) {
  const p = load();
  save({ ...p, accounts: p.accounts.map((a) => (a.index === index ? { ...a, name: name.trim().slice(0, 32) || a.name } : a)) });
}

export function hideAccount(index: number) {
  const p = load();
  if (p.accounts.length <= 1) return;
  save({ ...p, accounts: p.accounts.filter((a) => a.index !== index) });
}
