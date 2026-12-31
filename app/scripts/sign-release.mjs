// Signs a built release so installed apps will accept it as an update (see src/main/updater.ts).
// Adds "deadboltSignature" to release/<version>/latest.yml, signed with ../release-key/deadbolt-release.key.
// Usage (after `npm run dist`): node scripts/sign-release.mjs [releaseDir]
import { createPrivateKey, sign, createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const dir = process.argv[2] ?? join("release", pkg.version);
const ymlPath = join(dir, "latest.yml");
let yml = readFileSync(ymlPath, "utf8").replace(/\ndeadboltSignature:.*\n?/, "\n");
const version = yml.match(/^version: (.+)$/m)[1].trim();
const url = yml.match(/^\s+- url: (.+)$/m)[1].trim();
const sha512 = yml.match(/^\s+sha512: (.+)$/m)[1].trim();

// make sure the metadata matches the file on disk before vouching for it
const onDisk = createHash("sha512").update(readFileSync(join(dir, url))).digest("base64");
if (onDisk !== sha512) throw new Error(`latest.yml hash doesn't match ${url}`);

const key = createPrivateKey(readFileSync("../release-key/deadbolt-release.key"));
const sig = sign(null, Buffer.from(`deadbolt-update|${version}|${url}|${sha512}`), key).toString("base64");
writeFileSync(ymlPath, yml.trimEnd() + `\ndeadboltSignature: ${sig}\n`);
console.log(`signed ${url} (v${version})`);
