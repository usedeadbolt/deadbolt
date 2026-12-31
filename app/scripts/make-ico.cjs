// Writes build/icon.ico (PNG inside ICO, 16..256 px) from build/icon.png. Run: npx electron scripts/make-ico.cjs
const { app, nativeImage } = require("electron");
const fs = require("fs");
const path = require("path");
app.whenReady().then(() => {
  const src = nativeImage.createFromPath(path.join(__dirname, "../build/icon.png"));
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const pngs = sizes.map((s) => src.resize({ width: s, height: s, quality: "best" }).toPNG());
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
  let off = head.length;
  sizes.forEach((s, i) => {
    const e = 6 + i * 16;
    head.writeUInt8(s >= 256 ? 0 : s, e); head.writeUInt8(s >= 256 ? 0 : s, e + 1);
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(pngs[i].length, e + 8); head.writeUInt32LE(off, e + 12);
    off += pngs[i].length;
  });
  fs.writeFileSync(path.join(__dirname, "../build/icon.ico"), Buffer.concat([head, ...pngs]));
  console.log("build/icon.ico written");
  app.quit();
});
