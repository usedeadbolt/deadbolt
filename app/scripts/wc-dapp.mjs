// Dev test: a pretend dapp. Connects to Deadbolt over WalletConnect (real relay), prints the pairing URI to a file,
// waits for the session, then sends requests given as JSON lines on stdin-less schedule. Results go to stdout.
import { SignClient } from "@walletconnect/sign-client";
import { writeFileSync } from "node:fs";
import { verifyMessage, verifyTypedData } from "viem";

const client = await SignClient.init({ projectId: "6e992d5f7cd637d96b4469a0bfd6b512", metadata: { name: "Test Dapp", description: "dev test", url: "https://example.org", icons: [] } });
const { uri, approval } = await client.connect({ optionalNamespaces: { eip155: { chains: ["eip155:8453"], methods: ["personal_sign", "eth_signTypedData_v4", "eth_sendTransaction"], events: ["chainChanged"] }, solana: { chains: ["solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp"], methods: ["solana_signMessage"], events: [] } } });
writeFileSync(process.argv[2], uri);
console.log("URI written");
const session = await approval();
const evm = session.namespaces.eip155.accounts[0].split(":")[2];
const sol = session.namespaces.solana?.accounts[0]?.split(":")[2];
console.log("SESSION ok evm", evm, "sol", sol);
const req = (method, params, chainId = "eip155:8453") => client.request({ topic: session.topic, chainId, request: { method, params } });

const msg = "Sign in to Test Dapp: nonce 42";
const sig = await req("personal_sign", ["0x" + Buffer.from(msg).toString("hex"), evm]);
console.log("personal_sign valid:", await verifyMessage({ address: evm, message: msg, signature: sig }));

const typed = { domain: { name: "USD Coin", version: "2", chainId: 8453, verifyingContract: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" }, types: { EIP712Domain: [{ name: "name", type: "string" }, { name: "version", type: "string" }, { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" }], Permit: [{ name: "owner", type: "address" }, { name: "spender", type: "address" }, { name: "value", type: "uint256" }, { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" }] }, primaryType: "Permit", message: { owner: evm, spender: "0x000000000022D473030F116dDEE9F6B43aC78BA3", value: "1000000", nonce: "0", deadline: "1999999999" } };
const tsig = await req("eth_signTypedData_v4", [evm, JSON.stringify(typed)]);
const { EIP712Domain, ...types } = typed.types;
console.log("typed permit valid:", await verifyTypedData({ address: evm, domain: typed.domain, types, primaryType: "Permit", message: typed.message, signature: tsig }));

const hash = await req("eth_sendTransaction", [{ from: evm, to: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8", value: "0x2386f26fc10000", data: "0x" }]);
console.log("tx hash:", hash);

if (sol) {
  try {
    await req("solana_signMessage", { message: "3yZe7d", pubkey: sol }, "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp").then((r) => console.log("sol signMessage:", JSON.stringify(r)));
  } catch (e) {
    console.log("sol signMessage error:", e.message);
  }
}
try {
  await req("personal_sign", ["0x" + Buffer.from("this one gets rejected").toString("hex"), evm]);
} catch (e) {
  console.log("rejected request ->", e.message);
}
await client.disconnect({ topic: session.topic, reason: { code: 6000, message: "done" } });
console.log("DONE");
process.exit(0);
