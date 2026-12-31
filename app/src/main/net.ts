import { randomUUID } from "node:crypto";
import { app, net } from "electron";
import { chainById, type Chain } from "../shared/chains";
import { readJson, writeJson } from "./store";

// All network traffic goes through here, in the back half (the screen's CSP blocks it from calling out at all).
// Calls go to Deadbolt's backend (server/), which holds the API keys. If it's down or slow, RPC calls fall back to
// each chain's public endpoints so the wallet keeps working.

// the backend (server/), deployed on Vercel at launch (phase 16)
export const PROD_API = "https://api.usedeadbolt.org";
export const API = app.isPackaged ? PROD_API : process.env.DEADBOLT_API || "http://127.0.0.1:3132";

let install = "";
const installId = () => {
  if (install) return install;
  const p = readJson<{ installId?: string }>("install.json", {});
  install = p.installId ?? randomUUID();
  if (!p.installId) writeJson("install.json", { installId: install });
  return install;
};

async function fetchJson<T>(url: string, init: RequestInit = {}, timeoutMs = 12_000, tries = 3): Promise<T> {
  const r = await net.fetch(url, {
    ...init,
    headers: { "content-type": "application/json", "x-deadbolt-install": installId(), ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(timeoutMs),
  });
  // busy: wait a moment and try again (backend and aggregator limits)
  if (r.status === 429 && tries > 1) {
    await new Promise((res) => setTimeout(res, 700 * (4 - tries)));
    return fetchJson<T>(url, init, timeoutMs, tries - 1);
  }
  if (!r.ok) throw new NetError(r.status, `${r.status} ${(await r.text()).slice(0, 200)}`);
  return (await r.json()) as T;
}

export class NetError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export class RpcError extends Error {
  constructor(
    public code: number,
    message: string,
    public data?: unknown,
  ) {
    super(message);
  }
}

let rpcId = 1;
type RpcReply<T> = { result?: T; error?: { code: number; message: string; data?: unknown } };

// One JSON-RPC call on a chain. Backend first, then public endpoints in order.
export async function rpc<T = unknown>(chain: Chain | string, method: string, params: unknown[] | object = []): Promise<T> {
  const c = typeof chain === "string" ? chainById(chain)! : chain;
  const body = JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method, params });
  const fork = !app.isPackaged ? process.env.DEADBOLT_FORK_RPC?.split(",").map((x) => x.split("=")).find(([id]) => id === c.id)?.[1] : undefined;
  const targets = fork ? [fork] : [`${API}/v1/rpc/${c.alchemy}`, ...c.rpcs];
  let last: unknown;
  for (const url of targets) {
    try {
      // the local chain copy used in dev fetches real state on the fly and can be slow; real nodes get 8-10 s
      const reply = await fetchJson<RpcReply<T>>(url, { method: "POST", body }, fork ? 90_000 : url.startsWith(API) ? 10_000 : 8_000);
      if (reply.error) throw new RpcError(reply.error.code, reply.error.message, reply.error.data);
      return reply.result as T;
    } catch (e) {
      // a real answer from the chain (like "execution reverted") is final; only network trouble tries the next one
      if (e instanceof RpcError) throw e;
      last = e;
    }
  }
  throw last instanceof Error ? last : new Error("Network unavailable.");
}

export const api = <T>(path: string, init?: RequestInit) => fetchJson<T>(`${API}/v1${path}`, init);

export async function backendUp(): Promise<boolean> {
  try {
    await fetchJson(`${API}/v1/health`, {}, 3000);
    return true;
  } catch {
    return false;
  }
}
