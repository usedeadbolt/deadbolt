// Popular tokens per network for the swap picker (besides what you hold). Each address was checked against the chain's
// own token contract (symbol + decimals) on 2026-12-31. The network coin uses 0xEeee... (EVM) / wrapped SOL (Solana).
export const NATIVE_EVM = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE";
export const WSOL = "So11111111111111111111111111111111111111112";

export const POPULAR: Record<string, { address: string; symbol: string }[]> = {
  ethereum: [{ address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", symbol: "USDC" }, { address: "0xdAC17F958D2ee523a2206206994597C13D831ec7", symbol: "USDT" }, { address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", symbol: "WETH" }, { address: "0x6B175474E89094C44Da98b954EedeAC495271d0F", symbol: "DAI" }],
  base: [{ address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", symbol: "USDC" }, { address: "0x4200000000000000000000000000000000000006", symbol: "WETH" }],
  arbitrum: [{ address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", symbol: "USDC" }, { address: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", symbol: "USDT" }, { address: "0x912CE59144191C1204E64559FE8253a0e49E6548", symbol: "ARB" }],
  optimism: [{ address: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", symbol: "USDC" }, { address: "0x4200000000000000000000000000000000000042", symbol: "OP" }],
  polygon: [{ address: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", symbol: "USDC" }, { address: "0xc2132D05D31c914a87C6611C10748AEb04B58e8F", symbol: "USDT" }],
  bnb: [{ address: "0x55d398326f99059fF775485246999027B3197955", symbol: "USDT" }, { address: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", symbol: "USDC" }],
  avalanche: [{ address: "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E", symbol: "USDC" }],
  linea: [{ address: "0x176211869cA2b568f2A7D4EE941E073a821EE1ff", symbol: "USDC" }],
  scroll: [{ address: "0x06eFdBFf2a14a7c8E15944D1F4A48F9F95F663A4", symbol: "USDC" }],
  mantle: [{ address: "0x09Bc4E0D864854c6aFB6eB9A9cdF58aC190D0dF9", symbol: "USDC" }],
  celo: [{ address: "0xcebA9300f2b948710d2653dD7B07f33A8B32118C", symbol: "USDC" }],
  zksync: [{ address: "0x1d17CBcF0D6D143135aE902365D2E5e2A16538D4", symbol: "USDC" }],
  gnosis: [],
  solana: [{ address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", symbol: "USDC" }, { address: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", symbol: "USDT" }, { address: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", symbol: "JUP" }, { address: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", symbol: "Bonk" }],
};
