// Dev only: makes a wallet in DEADBOLT_DATA_DIR paired with a (fake) USB drive letter, so the lock can be tested
// without going through setup. Usage: DEADBOLT_DATA_DIR=... npx tsx scripts/dev-seed.mts X "password"
import { randomBytes } from "node:crypto";
import { createVault } from "../src/main/vault";
import { volumeSerial, writeKey } from "../src/main/usb";
import { setDataDir, writeJson } from "../src/main/store";

const [letter = "X", password = "dev password 1"] = process.argv.slice(2);
setDataDir(process.env.DEADBOLT_DATA_DIR!);
const serial = await volumeSerial(letter);
const { vault, keyFile } = await createVault(password, randomBytes(16), { label: "Main USB", volSerial: serial });
await writeKey(letter, keyFile);
writeJson("vault.json", vault);
console.log(`vault ${vault.vaultId} paired with ${letter}: (serial ${serial})`);
