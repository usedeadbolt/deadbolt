// Renders Deadbolt's mark (the same shapes as ui/Brand.tsx) to build/icon.png, 512x512. electron-builder makes the
// Windows .ico from it. Run: npx electron scripts/make-icon.cjs
const { app, BrowserWindow } = require("electron");
const fs = require("fs");
const path = require("path");
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 100 100"><rect width="100" height="100" fill="#0051e0"/><path d="M22 30h36v40H22z" stroke="#fff" stroke-width="8" fill="none"/><rect x="58" y="44" width="20" height="12" fill="#fff"/><rect x="78" y="34" width="6" height="32" fill="#fff"/></svg>`;
app.whenReady().then(async () => {
  const w = new BrowserWindow({ width: 512, height: 512, show: false, frame: false, transparent: true, useContentSize: true, webPreferences: { offscreen: true } });
  await w.loadURL("data:text/html," + encodeURIComponent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`));
  await new Promise((r) => setTimeout(r, 400));
  const img = await w.webContents.capturePage({ x: 0, y: 0, width: 512, height: 512 });
  fs.writeFileSync(path.join(__dirname, "../build/icon.png"), img.resize({ width: 512, height: 512 }).toPNG());
  console.log("build/icon.png written", JSON.stringify(img.getSize()));
  app.quit();
});
