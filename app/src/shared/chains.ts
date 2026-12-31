// Every network Deadbolt supports, in one list. `alchemy` is the network slug on Alchemy (through the backend);
// `rpcs` are public fallbacks used when the backend is down. `llama` is the chain name DefiLlama prices use.
// Blast is left out: it no longer answers anywhere (checked 2026-12-31).

export type ChainKind = "evm" | "solana";
export type Chain = {
  id: string;
  name: string;
  kind: ChainKind;
  chainId?: number; // EVM only
  symbol: string; // native coin
  decimals: number;
  alchemy: string;
  rpcs: string[];
  explorer: string; // base URL, + /tx/<hash> or /address/<addr>
  llama: string;
  coingecko: string; // native coin id for prices
  testnet?: boolean;
};

export const CHAINS: Chain[] = [
  { id: "ethereum", name: "Ethereum", kind: "evm", chainId: 1, symbol: "ETH", decimals: 18, alchemy: "eth-mainnet", rpcs: ["https://ethereum-rpc.publicnode.com", "https://eth.llamarpc.com"], explorer: "https://etherscan.io", llama: "ethereum", coingecko: "ethereum" },
  { id: "base", name: "Base", kind: "evm", chainId: 8453, symbol: "ETH", decimals: 18, alchemy: "base-mainnet", rpcs: ["https://mainnet.base.org", "https://base-rpc.publicnode.com"], explorer: "https://basescan.org", llama: "base", coingecko: "ethereum" },
  { id: "arbitrum", name: "Arbitrum One", kind: "evm", chainId: 42161, symbol: "ETH", decimals: 18, alchemy: "arb-mainnet", rpcs: ["https://arb1.arbitrum.io/rpc", "https://arbitrum-one-rpc.publicnode.com"], explorer: "https://arbiscan.io", llama: "arbitrum", coingecko: "ethereum" },
  { id: "optimism", name: "OP Mainnet", kind: "evm", chainId: 10, symbol: "ETH", decimals: 18, alchemy: "opt-mainnet", rpcs: ["https://mainnet.optimism.io", "https://optimism-rpc.publicnode.com"], explorer: "https://optimistic.etherscan.io", llama: "optimism", coingecko: "ethereum" },
  { id: "polygon", name: "Polygon", kind: "evm", chainId: 137, symbol: "POL", decimals: 18, alchemy: "polygon-mainnet", rpcs: ["https://polygon-rpc.com", "https://polygon-bor-rpc.publicnode.com"], explorer: "https://polygonscan.com", llama: "polygon", coingecko: "polygon-ecosystem-token" },
  { id: "bnb", name: "BNB Smart Chain", kind: "evm", chainId: 56, symbol: "BNB", decimals: 18, alchemy: "bnb-mainnet", rpcs: ["https://bsc-dataseed.bnbchain.org", "https://bsc-rpc.publicnode.com"], explorer: "https://bscscan.com", llama: "bsc", coingecko: "binancecoin" },
  { id: "avalanche", name: "Avalanche", kind: "evm", chainId: 43114, symbol: "AVAX", decimals: 18, alchemy: "avax-mainnet", rpcs: ["https://api.avax.network/ext/bc/C/rpc", "https://avalanche-c-chain-rpc.publicnode.com"], explorer: "https://snowtrace.io", llama: "avax", coingecko: "avalanche-2" },
  { id: "linea", name: "Linea", kind: "evm", chainId: 59144, symbol: "ETH", decimals: 18, alchemy: "linea-mainnet", rpcs: ["https://rpc.linea.build", "https://linea-rpc.publicnode.com"], explorer: "https://lineascan.build", llama: "linea", coingecko: "ethereum" },
  { id: "scroll", name: "Scroll", kind: "evm", chainId: 534352, symbol: "ETH", decimals: 18, alchemy: "scroll-mainnet", rpcs: ["https://rpc.scroll.io", "https://scroll-rpc.publicnode.com"], explorer: "https://scrollscan.com", llama: "scroll", coingecko: "ethereum" },
  { id: "gnosis", name: "Gnosis", kind: "evm", chainId: 100, symbol: "XDAI", decimals: 18, alchemy: "gnosis-mainnet", rpcs: ["https://rpc.gnosischain.com", "https://gnosis-rpc.publicnode.com"], explorer: "https://gnosisscan.io", llama: "xdai", coingecko: "xdai" },
  { id: "mantle", name: "Mantle", kind: "evm", chainId: 5000, symbol: "MNT", decimals: 18, alchemy: "mantle-mainnet", rpcs: ["https://rpc.mantle.xyz", "https://mantle-rpc.publicnode.com"], explorer: "https://mantlescan.xyz", llama: "mantle", coingecko: "mantle" },
  { id: "celo", name: "Celo", kind: "evm", chainId: 42220, symbol: "CELO", decimals: 18, alchemy: "celo-mainnet", rpcs: ["https://forno.celo.org", "https://celo-rpc.publicnode.com"], explorer: "https://celoscan.io", llama: "celo", coingecko: "celo" },
  { id: "zksync", name: "zkSync Era", kind: "evm", chainId: 324, symbol: "ETH", decimals: 18, alchemy: "zksync-mainnet", rpcs: ["https://mainnet.era.zksync.io"], explorer: "https://explorer.zksync.io", llama: "era", coingecko: "ethereum" },
  { id: "solana", name: "Solana", kind: "solana", symbol: "SOL", decimals: 9, alchemy: "solana-mainnet", rpcs: ["https://api.mainnet-beta.solana.com"], explorer: "https://solscan.io", llama: "solana", coingecko: "solana" },
  // test networks: only shown with "Show test networks" on in Settings
  { id: "sepolia", name: "Sepolia", kind: "evm", chainId: 11155111, symbol: "ETH", decimals: 18, alchemy: "eth-sepolia", rpcs: ["https://ethereum-sepolia-rpc.publicnode.com"], explorer: "https://sepolia.etherscan.io", llama: "", coingecko: "", testnet: true },
  { id: "base-sepolia", name: "Base Sepolia", kind: "evm", chainId: 84532, symbol: "ETH", decimals: 18, alchemy: "base-sepolia", rpcs: ["https://sepolia.base.org"], explorer: "https://sepolia.basescan.org", llama: "", coingecko: "", testnet: true },
  { id: "solana-devnet", name: "Solana Devnet", kind: "solana", symbol: "SOL", decimals: 9, alchemy: "solana-devnet", rpcs: ["https://api.devnet.solana.com"], explorer: "https://solscan.io", llama: "", coingecko: "", testnet: true },
];

export const MAINNETS = CHAINS.filter((c) => !c.testnet);
export const chainById = (id: string) => CHAINS.find((c) => c.id === id);
export const evmChainById = (chainId: number) => CHAINS.find((c) => c.chainId === chainId);
export const explorerTx = (c: Chain, hash: string) => `${c.explorer}/tx/${hash}${c.id === "solana-devnet" ? "?cluster=devnet" : ""}`;
export const explorerAddr = (c: Chain, a: string) => `${c.explorer}/${c.kind === "solana" ? "account" : "address"}/${a}${c.id === "solana-devnet" ? "?cluster=devnet" : ""}`;
