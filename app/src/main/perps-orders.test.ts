import { describe, expect, it, vi } from "vitest";

vi.mock("./perps", () => ({ BUILDER: "0x0", BUILDER_F: 50 }));
const { checkTpsl, hlPrice, hlSize } = await import("./perps-orders");

// Hyperliquid's rules: prices at most 5 significant figures and (6 - szDecimals) decimals; sizes to szDecimals
describe("hyperliquid rounding", () => {
  it("prices", () => {
    expect(hlPrice(50922.37, 5)).toBe("50922"); // BTC
    expect(hlPrice(1636.345, 4)).toBe("1636.3"); // ETH
    expect(hlPrice(140.2266, 2)).toBe("140.23"); // SOL
    expect(hlPrice(0.000123456, 0)).toBe("0.000123"); // tiny coin: 6 decimals max
    expect(hlPrice(123456.7, 2)).toBe("123460"); // big price: 5 significant figures, integer
  });
  it("sizes", () => {
    expect(hlSize(0.123456, 4)).toBe("0.1234");
    expect(hlSize(10, 0)).toBe("10");
    expect(hlSize(1.5, 2)).toBe("1.5");
    expect(() => hlSize(0.00001, 2)).toThrow();
  });
  it("take profit and stop loss sides", () => {
    expect(() => checkTpsl(true, 100, 110, 90)).not.toThrow();
    expect(() => checkTpsl(true, 100, 95, null)).toThrow(/above/);
    expect(() => checkTpsl(false, 100, 90, 110)).not.toThrow();
    expect(() => checkTpsl(false, 100, null, 95)).toThrow(/above/);
  });
});
