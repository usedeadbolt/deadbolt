// dev check: screenshot the app window at given routes. node scripts/shot.mjs <outdir> route1 route2 ... (port 9333)
import { writeFileSync, mkdirSync } from "node:fs";
const [, , out, ...routes] = process.argv;
mkdirSync(out, { recursive: true });
const port = process.env.PORT || "9333";
const list = await (await fetch(`http://localhost:${port}/json`)).json();
const page = list.find((p) => p.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0;
const call = (method, params = {}) => new Promise((res) => {
  const my = ++id;
  const on = (m) => { const d = JSON.parse(m.data); if (d.id === my) { ws.removeEventListener("message", on); res(d.result); } };
  ws.addEventListener("message", on);
  ws.send(JSON.stringify({ id: my, method, params }));
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
for (const r of routes) {
  const [route, js] = r.split("|");
  await call("Runtime.evaluate", { expression: `location.hash='/${route}'` });
  await wait(1600);
  if (js) { await call("Runtime.evaluate", { expression: js, awaitPromise: true }); await wait(700); }
  const s = await call("Page.captureScreenshot", { format: "jpeg", quality: 85 });
  writeFileSync(`${out}/${route}${js ? "-x" : ""}.jpg`, Buffer.from(s.data, "base64"));
  console.log("shot", route);
}
ws.close();
setTimeout(() => process.exit(0), 50);
