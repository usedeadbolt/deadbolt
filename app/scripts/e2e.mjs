// Deadbolt end-to-end check (dev only). Drives the running app over CDP and checks every money path without real
// money: fake USB drives (subst X:, Y:), the local Base copy (hardhat fork on 8545), and mainnet reads/simulations.
//
// Before running:  FAKE_USB1=<the folder behind X:>, server on 3132, fork on 8545, `subst X:` + `subst Y:`, and the app started with
//   DEADBOLT_DATA_DIR=<a scratch folder> DEADBOLT_DEV_DRIVES=X,Y DEADBOLT_FORK_RPC=base=http://127.0.0.1:8545
//   npx electron . --remote-debugging-port=9333
// The test wallet is the public test phrase ("test test ... junk"), password "main password 1", paired with X:.
import { execSync, spawn } from "node:child_process";
import { readFileSync, rmSync, existsSync } from "node:fs";

const PW = "main password 1";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const ETH = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE";
const ACC1 = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

const list = await (await fetch("http://localhost:9333/json")).json();
const ws = new WebSocket(list.find((p) => p.type === "page").webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0;
const ev = (expression) =>
  new Promise((res) => {
    const my = ++id;
    const on = (m) => {
      const d = JSON.parse(m.data);
      if (d.id !== my) return;
      ws.removeEventListener("message", on);
      res(d.result.result?.value ?? d.result);
    };
    ws.addEventListener("message", on);
    ws.send(JSON.stringify({ id: my, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
  });
// run an async body in the page with I = invoke and W(hash) = wait for that tx's status
const page = (body) => ev(`(async()=>{const I=(c,a)=>window.deadbolt.invoke(c,a);const W=(h)=>new Promise(r=>{const off=window.deadbolt.on('tx:status',x=>{if(x.hash!==h)return;off();r(x.status)});setTimeout(()=>r('timeout'),25000)});try{${body}}catch(e){return 'THREW '+e.message}})()`);
const fork = (method, params) => fetch("http://127.0.0.1:8545", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then((r) => r.json()).then((j) => j.result);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => {
  ok ? pass++ : fail++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};

// ---------- lock ----------
await page("await I('lock:lock');return 1");
check("starts locked with the USB in", (await page("return (await I('lock:info')).state")) === "locked");
check("wrong password refused", (await page("return (await I('lock:unlock',{password:'nope'})).code")) === "bad-password");
check("right password unlocks", (await page(`return (await I('lock:unlock',{password:'${PW}'})).ok`)) === true);
await page("window.__ev=[];window.deadbolt.on('lock:state',i=>window.__ev.push(i.state));return 1");
execSync("cmd /c subst X: /d");
await wait(1500);
check("pulling the USB locks", (await page("return window.__ev.at(-1)")) === "no-usb");
check("signing refused with the USB out", String(await page("const p=await I('tx:prepare',{accountIndex:0,chain:'base',to:'" + ACC1 + "',asset:null,amount:'0.001'});return p.ok?(await I('tx:sign',{id:p.tx.id})).message:p.message")).includes("locked"));
execSync(`cmd /c subst X: ${process.env.FAKE_USB1}`);
await wait(1500);
check("plugging back in asks for the password", (await page("return (await I('lock:info')).state")) === "locked");
await page(`await I('lock:unlock',{password:'${PW}'});return 1`);

// ---------- send (local Base copy) ----------
const before = BigInt(await fork("eth_getBalance", [ACC1, "latest"]));
const send = await page(`const p=await I('tx:prepare',{accountIndex:0,chain:'base',to:'${ACC1}',asset:null,amount:'0.5'});if(!p.ok)return p.message;const s=await I('tx:sign',{id:p.tx.id});return s.ok?await W(s.hash):s.message`);
const after = BigInt(await fork("eth_getBalance", [ACC1, "latest"]));
check("ETH send confirms and arrives", send === "confirmed" && after - before === 500000000000000000n, String(send));
check("burn address flagged critical", String(await page("const p=await I('tx:prepare',{accountIndex:0,chain:'base',to:'0x000000000000000000000000000000000000dEaD',asset:null,amount:'0.001'});return p.ok&&p.tx.checks.some(c=>c.level==='critical')")) === "true");
check("checksum typo refused", String(await page("const p=await I('tx:prepare',{accountIndex:0,chain:'base',to:'0x70997970c51812dc3A010C7d01b50e0d17dc79C8',asset:null,amount:'0.001'});return p.message")).includes("typo"));

// ---------- token + swap ----------
const slot = execSync(`node -e "const {keccak256,encodeAbiParameters}=require('viem');console.log(keccak256(encodeAbiParameters([{type:'address'},{type:'uint256'}],['0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',9n])))"`).toString().trim();
await fork("hardhat_setStorageAt", [USDC, slot, "0x" + (1000n * 10n ** 6n).toString(16).padStart(64, "0")]);
check("USDC send confirms", (await page(`const p=await I('tx:prepare',{accountIndex:0,chain:'base',to:'${ACC1}',asset:'${USDC.toLowerCase()}',amount:'10'});if(!p.ok)return p.message;const s=await I('tx:sign',{id:p.tx.id});return await W(s.hash)`)) === "confirmed");
const feeBefore = BigInt(await fork("eth_call", [{ to: USDC, data: "0x70a08231000000000000000000000000e3079b3085cd243a43c72d5f9b34f1245a1a4e3f" }, "latest"]));
const swap = await page(`const q=await I('swap:quote',{accountIndex:0,chain:'base',sell:'${USDC}',buy:'${ETH}',amount:'100',slippageBps:100});if(!q.ok)return 'quote '+q.message;if(q.quote.needsApproval){const a=await I('swap:prepareApproval',{accountIndex:0,chain:'base',sell:'${USDC}',amount:'100'});const s=await I('tx:sign',{id:a.tx.id});if(await W(s.hash)!=='confirmed')return 'approve failed'}const p=await I('swap:prepare',{accountIndex:0,chain:'base',sell:'${USDC}',buy:'${ETH}',amount:'100',slippageBps:100});if(!p.ok)return 'prep '+p.message;const s=await I('tx:sign',{id:p.tx.id});return await W(s.hash)`);
const feeAfter = BigInt(await fork("eth_call", [{ to: USDC, data: "0x70a08231000000000000000000000000e3079b3085cd243a43c72d5f9b34f1245a1a4e3f" }, "latest"]));
check("0x swap confirms and the 0.5% fee arrives", swap === "confirmed" && feeAfter - feeBefore === 500000n, `${swap}, fee +${feeAfter - feeBefore}`);

// ---------- approvals + revoke ----------
await fork("eth_sendTransaction", [{ from: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", to: USDC, data: "0x095ea7b3000000000000000000000000000000000022d473030f116ddee9f6b43ac78ba3" + "f".repeat(64) }]);
const rev = await page(`const acc=(await I('accounts:list'))[0];await I('balances:refresh',{evm:acc.evm,sol:acc.sol});const r=await I('approvals:list',{evm:acc.evm,sol:acc.sol});const a=r.items.find(x=>x.chain==='base'&&x.unlimited);if(!a)return 'not found';const p=await I('approvals:prepareRevoke',{accountIndex:0,approval:a});if(!p.ok)return 'prep '+p.message;const s=await I('tx:sign',{id:p.tx.id});return await W(s.hash)`);
check("unlimited approval found and revoked", rev === "confirmed", String(rev));

// ---------- Solana, perps, P&L (mainnet reads and simulations) ----------
check("Solana send simulates from a funded address", String(await page("const p=await I('dev:prepareFrom',{from:'86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY',chain:'solana',to:'9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM',asset:null,amount:'0.01'});return p.ok")) === "true");
check("Jupiter swap builds and simulates", String(await page("const p=await I('dev:swapFrom',{from:'86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY',chain:'solana',sell:'So11111111111111111111111111111111111111112',buy:'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',amount:'0.05',slippageBps:100});return p.ok?'ok':p.message")) === "ok");
check("Hyperliquid markets load", Number(await page("const m=await I('perps:markets');return m.ok?m.markets.length:0")) > 50);
check("perps order refused when locked", String(await page("await I('lock:lock');const r=await I('perps:order',{accountIndex:0,coin:'ETH',side:'long',size:0.01,kind:'market',leverage:5,cross:true});return r.message")).includes("locked"));
await page(`await I('lock:unlock',{password:'${PW}'});return 1`);
check("P&L report builds", String(await page("const r=await I('pnl:get',{accountIndex:0,range:'1w'});return r.ok&&r.report.series.length>1")) === "true");

// ---------- WalletConnect (real relay) with the pretend dapp ----------
if (existsSync("../.wc-uri.txt")) rmSync("../.wc-uri.txt");
await page("window.__wc=[];window.__offs=[window.deadbolt.on('wc:proposal',async p=>{await I('wc:approve',{id:p.id,accountIndex:0})}),window.deadbolt.on('wc:request',async q=>{if((q.message||'').includes('rejected'))await I('wc:rejectRequest',{id:q.id});else window.__wc.push(await I('wc:approveRequest',{id:q.id}))})];return 1");
const dapp = spawn("node", ["scripts/wc-dapp.mjs", "../.wc-uri.txt"], { stdio: ["ignore", "pipe", "pipe"] });
let out = "";
dapp.stdout.on("data", (d) => (out += d));
for (let i = 0; i < 60 && !existsSync("../.wc-uri.txt"); i++) await wait(500);
await page(`return (await I('wc:pair',{uri:'${readFileSync("../.wc-uri.txt", "utf8").trim()}'})).ok`);
for (let i = 0; i < 120 && !out.includes("DONE"); i++) await wait(500);
dapp.kill();
if (!out.includes("DONE")) console.log("dapp output: " + out.slice(0, 1500));
await page("window.__offs.forEach(f=>f());return 1");
check("WalletConnect: message signature valid", out.includes("personal_sign valid: true"));
check("WalletConnect: permit signature valid", out.includes("typed permit valid: true"));
check("WalletConnect: transaction sent", /tx hash: 0x[0-9a-f]{64}/.test(out));
check("WalletConnect: Solana message signed", out.includes("sol signMessage: {"));
check("WalletConnect: reject reaches the app", out.includes("rejected request -> User rejected"));

ws.close();
console.log(`\n${pass} passed, ${fail} failed`);
setTimeout(() => process.exit(fail ? 1 : 0), 50);
