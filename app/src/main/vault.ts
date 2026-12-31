import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { argon2id } from "hash-wasm";

// The vault: how the recovery phrase is kept on this PC so that it can only be opened with a paired USB *and* the
// password, never with either alone.
//
//   DEK (32 random bytes) encrypts the wallet secret (the BIP39 entropy) with AES-256-GCM.
//   DEK is split in two: DEK = A xor B.
//     B is sealed with the password key  KP = Argon2id(password, salt)            -> stored once in the vault
//     A is sealed once per USB with       KU = HKDF(usb secret, vault id, "usb") -> one "slot" per paired USB
//   The USB holds only its own random secret (in X:\.deadbolt\key.json). The slots live on the PC.
//
// So: password alone opens B only, a USB alone opens A only; you need both. Changing the password re-seals B and
// touches no USB. A backup USB is just a second slot. Removing a USB deletes its slot, so that stick stops working.
// Pure Node, no Electron, so it's unit-tested directly (vault.test.ts).

export const KDF = { m: 65536, t: 3, p: 1 }; // Argon2id: 64 MiB, 3 passes (OWASP's first recommended set is 19 MiB / 2)

export type Sealed = { iv: string; ct: string; tag: string };
export type Slot = {
  usbId: string; // random id, also written in the key file
  label: string; // "Main USB", "Backup USB"
  volSerial: string; // the USB's volume serial when paired (checked on unlock)
  added: number;
  a: Sealed;
};
export type VaultFile = {
  v: 1;
  vaultId: string;
  kdf: { salt: string; m: number; t: number; p: number };
  b: Sealed;
  slots: Slot[];
  secret: Sealed; // the wallet secret (BIP39 entropy), sealed with DEK
  createdAt: number;
};
export type KeyFile = { v: 1; app: "deadbolt"; vaultId: string; usbId: string; secret: string };

const b64 = (b: Buffer) => b.toString("base64");
const unb64 = (s: string) => Buffer.from(s, "base64");

export function seal(key: Buffer, data: Buffer, aad: string): Sealed {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(data), c.final()]);
  return { iv: b64(iv), ct: b64(ct), tag: b64(c.getAuthTag()) };
}

export function open(key: Buffer, s: Sealed, aad: string): Buffer {
  const d = createDecipheriv("aes-256-gcm", key, unb64(s.iv));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(unb64(s.tag));
  return Buffer.concat([d.update(unb64(s.ct)), d.final()]);
}

const xor = (a: Buffer, b: Buffer) => {
  const o = Buffer.alloc(a.length);
  for (let i = 0; i < a.length; i++) o[i] = a[i] ^ b[i];
  return o;
};

export async function passwordKey(password: string, kdf: VaultFile["kdf"]): Promise<Buffer> {
  const out = await argon2id({
    password: password.normalize("NFKC"),
    salt: unb64(kdf.salt),
    parallelism: kdf.p,
    iterations: kdf.t,
    memorySize: kdf.m,
    hashLength: 32,
    outputType: "binary",
  });
  return Buffer.from(out);
}

export function usbKey(usbSecret: Buffer, vaultId: string): Buffer {
  return Buffer.from(hkdfSync("sha256", usbSecret, Buffer.from(vaultId), Buffer.from("deadbolt usb slot v1"), 32));
}

export class VaultError extends Error {
  constructor(
    public code: "bad-password" | "bad-usb" | "wrong-usb" | "serial-mismatch" | "last-slot" | "corrupt",
    message: string,
  ) {
    super(message);
  }
}

// ---------- create ----------

export type NewUsb = { label: string; volSerial: string };
export async function createVault(password: string, walletSecret: Buffer, usb: NewUsb, kdf = KDF): Promise<{ vault: VaultFile; keyFile: KeyFile }> {
  const vaultId = randomBytes(16).toString("hex");
  const salt = randomBytes(16);
  const k = { salt: b64(salt), ...kdf };
  const dek = randomBytes(32);
  const A = randomBytes(32);
  const B = xor(dek, A);
  const kp = await passwordKey(password, k);
  const usbId = randomBytes(8).toString("hex");
  const usbSecret = randomBytes(32);
  const vault: VaultFile = {
    v: 1,
    vaultId,
    kdf: k,
    b: seal(kp, B, `${vaultId}:b`),
    slots: [{ usbId, label: usb.label, volSerial: usb.volSerial, added: Date.now(), a: seal(usbKey(usbSecret, vaultId), A, `${vaultId}:a:${usbId}`) }],
    secret: seal(dek, walletSecret, `${vaultId}:secret`),
    createdAt: Date.now(),
  };
  const keyFile: KeyFile = { v: 1, app: "deadbolt", vaultId, usbId, secret: b64(usbSecret) };
  [dek, A, B, kp, usbSecret].forEach((x) => x.fill(0));
  return { vault, keyFile };
}

// ---------- unlock ----------

// Returns the DEK (the caller wipes it on lock). Checks the key file belongs to this vault, matches a slot, and
// that the USB's volume serial is the one it was paired with (stops a copied key file on another stick).
function slotFor(vault: VaultFile, key: KeyFile, volSerial: string): Slot {
  if (key.app !== "deadbolt" || key.vaultId !== vault.vaultId) throw new VaultError("wrong-usb", "This USB belongs to a different Deadbolt wallet.");
  const slot = vault.slots.find((s) => s.usbId === key.usbId);
  if (!slot) throw new VaultError("bad-usb", "This USB was removed from the wallet.");
  if (slot.volSerial && volSerial && slot.volSerial !== volSerial) throw new VaultError("serial-mismatch", "This key file was copied to a different USB.");
  return slot;
}

export async function unlockDek(vault: VaultFile, password: string, key: KeyFile, volSerial: string): Promise<Buffer> {
  const slot = slotFor(vault, key, volSerial);
  let A: Buffer;
  try {
    A = open(usbKey(unb64(key.secret), vault.vaultId), slot.a, `${vault.vaultId}:a:${slot.usbId}`);
  } catch {
    throw new VaultError("bad-usb", "The key on this USB is damaged.");
  }
  const kp = await passwordKey(password, vault.kdf);
  let B: Buffer;
  try {
    B = open(kp, vault.b, `${vault.vaultId}:b`);
  } catch {
    A.fill(0);
    kp.fill(0);
    throw new VaultError("bad-password", "Wrong password.");
  }
  const dek = xor(A, B);
  [A, B, kp].forEach((x) => x.fill(0));
  return dek;
}

export function openSecret(vault: VaultFile, dek: Buffer): Buffer {
  try {
    return open(dek, vault.secret, `${vault.vaultId}:secret`);
  } catch {
    throw new VaultError("corrupt", "The wallet file is damaged.");
  }
}

// ---------- changes (all need the wallet unlocked, i.e. the DEK) ----------

// a new slot for a backup USB: A = DEK xor B, so it needs the password's B, i.e. the password again
export async function addSlot(vault: VaultFile, dek: Buffer, password: string, usb: NewUsb): Promise<{ vault: VaultFile; keyFile: KeyFile }> {
  const kp = await passwordKey(password, vault.kdf);
  let B: Buffer;
  try {
    B = open(kp, vault.b, `${vault.vaultId}:b`);
  } catch {
    throw new VaultError("bad-password", "Wrong password.");
  } finally {
    kp.fill(0);
  }
  const A = xor(dek, B);
  const usbId = randomBytes(8).toString("hex");
  const usbSecret = randomBytes(32);
  const slot: Slot = { usbId, label: usb.label, volSerial: usb.volSerial, added: Date.now(), a: seal(usbKey(usbSecret, vault.vaultId), A, `${vault.vaultId}:a:${usbId}`) };
  const keyFile: KeyFile = { v: 1, app: "deadbolt", vaultId: vault.vaultId, usbId, secret: b64(usbSecret) };
  [A, B, usbSecret].forEach((x) => x.fill(0));
  return { vault: { ...vault, slots: [...vault.slots, slot] }, keyFile };
}

export function removeSlot(vault: VaultFile, usbId: string): VaultFile {
  if (vault.slots.length <= 1) throw new VaultError("last-slot", "You can't remove your only USB. Pair a backup first.");
  return { ...vault, slots: vault.slots.filter((s) => s.usbId !== usbId) };
}

// New password: re-seal B = DEK xor A under the new password. A is the same for every slot, so no USB is touched.
export async function changePassword(vault: VaultFile, dek: Buffer, oldPassword: string, newPassword: string): Promise<VaultFile> {
  const kp = await passwordKey(oldPassword, vault.kdf);
  let B: Buffer;
  try {
    B = open(kp, vault.b, `${vault.vaultId}:b`);
  } catch {
    throw new VaultError("bad-password", "Wrong password.");
  } finally {
    kp.fill(0);
  }
  const salt = randomBytes(16);
  const kdf = { ...vault.kdf, salt: b64(salt) };
  const kp2 = await passwordKey(newPassword, kdf);
  const b = seal(kp2, B, `${vault.vaultId}:b`);
  [B, kp2].forEach((x) => x.fill(0));
  void dek;
  return { ...vault, kdf, b };
}

export function sameBytes(a: Buffer, b: Buffer) {
  return a.length === b.length && timingSafeEqual(a, b);
}
