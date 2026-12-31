// Formatting helpers shared by the screens. (This file held demo data while the screens were being drawn in
// phase 2; every screen now reads real data from the back half, so only the helpers remain.)
import { MAINNETS, chainById } from "@shared/chains";

export type ChainId = string;
export const CHAINS = MAINNETS.map((c) => ({ id: c.id, name: c.name, symbol: c.symbol, kind: c.kind }));

export const usd = (n: number | null, d = 2) => (n === null ? "No price" : n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: d, maximumFractionDigits: d }));
export const chainName = (id: ChainId) => chainById(id)?.name ?? id;
