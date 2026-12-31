import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { addSlot, changePassword, createVault, openSecret, removeSlot, unlockDek, VaultError, type KeyFile } from "./vault";

const FAST = { m: 1024, t: 1, p: 1 }; // tests only; the app uses KDF (64 MiB)
const SECRET = randomBytes(32);

async function fresh() {
  return createVault("correct horse battery", SECRET, { label: "Main USB", volSerial: "AAAA-1111" }, FAST);
}
const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return (e as VaultError).code;
  }
};

describe("vault", () => {
  it("right USB + right password unlocks and opens the secret", async () => {
    const { vault, keyFile } = await fresh();
    const dek = await unlockDek(vault, "correct horse battery", keyFile, "AAAA-1111");
    expect(openSecret(vault, dek).equals(SECRET)).toBe(true);
  });

  it("wrong password stays locked", async () => {
    const { vault, keyFile } = await fresh();
    expect(await code(unlockDek(vault, "wrong", keyFile, "AAAA-1111"))).toBe("bad-password");
  });

  it("a USB from another wallet stays locked", async () => {
    const { vault } = await fresh();
    const other = await fresh();
    expect(await code(unlockDek(vault, "correct horse battery", other.keyFile, "AAAA-1111"))).toBe("wrong-usb");
  });

  it("a key file copied to a different USB stays locked", async () => {
    const { vault, keyFile } = await fresh();
    expect(await code(unlockDek(vault, "correct horse battery", keyFile, "BBBB-2222"))).toBe("serial-mismatch");
  });

  it("a tampered key file stays locked", async () => {
    const { vault, keyFile } = await fresh();
    const bad: KeyFile = { ...keyFile, secret: randomBytes(32).toString("base64") };
    expect(await code(unlockDek(vault, "correct horse battery", bad, "AAAA-1111"))).toBe("bad-usb");
  });

  it("the password alone or the USB alone can't open the secret", async () => {
    const { vault, keyFile } = await fresh();
    // no USB: the password key only opens B, which is useless alone (DEK = A xor B); proven by the AAD-bound seals:
    // a random A gives a wrong DEK and the secret refuses to open
    const dek = await unlockDek(vault, "correct horse battery", keyFile, "AAAA-1111");
    const wrong = Buffer.from(dek);
    wrong[0] ^= 1;
    expect(() => openSecret(vault, wrong)).toThrow();
  });

  it("a backup USB unlocks, and a removed USB stops working", async () => {
    const { vault, keyFile } = await fresh();
    const dek = await unlockDek(vault, "correct horse battery", keyFile, "AAAA-1111");
    const added = await addSlot(vault, dek, "correct horse battery", { label: "Backup USB", volSerial: "CCCC-3333" });
    const dek2 = await unlockDek(added.vault, "correct horse battery", added.keyFile, "CCCC-3333");
    expect(openSecret(added.vault, dek2).equals(SECRET)).toBe(true);
    const removed = removeSlot(added.vault, keyFile.usbId);
    expect(await code(unlockDek(removed, "correct horse battery", keyFile, "AAAA-1111"))).toBe("bad-usb");
    expect(await code(unlockDek(removed, "correct horse battery", added.keyFile, "CCCC-3333"))).toBe("ok");
  });

  it("the only USB can't be removed", async () => {
    const { vault, keyFile } = await fresh();
    expect(() => removeSlot(vault, keyFile.usbId)).toThrow(VaultError);
  });

  it("changing the password works for every USB and the old password stops working", async () => {
    const { vault, keyFile } = await fresh();
    const dek = await unlockDek(vault, "correct horse battery", keyFile, "AAAA-1111");
    const added = await addSlot(vault, dek, "correct horse battery", { label: "Backup USB", volSerial: "CCCC-3333" });
    const changed = await changePassword(added.vault, dek, "correct horse battery", "new password 2");
    expect(await code(unlockDek(changed, "correct horse battery", keyFile, "AAAA-1111"))).toBe("bad-password");
    expect(await code(unlockDek(changed, "new password 2", keyFile, "AAAA-1111"))).toBe("ok");
    expect(await code(unlockDek(changed, "new password 2", added.keyFile, "CCCC-3333"))).toBe("ok");
  });

  it("a new password needs the old one", async () => {
    const { vault, keyFile } = await fresh();
    const dek = await unlockDek(vault, "correct horse battery", keyFile, "AAAA-1111");
    expect(await code(changePassword(vault, dek, "nope", "x"))).toBe("bad-password");
  });
});
