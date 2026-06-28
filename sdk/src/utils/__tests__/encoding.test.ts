import { describe, it, expect } from "vitest";
import {
  encodeUint256,
  encodeAddress,
  encodeBytes32,
  encodeBool,
  encodeString,
  encodeBytes,
  encodeParams,
  decodeUint256,
  decodeAddress,
  decodeBool,
  decodeHex,
  decodeParameter,
  decodeParameters,
  functionSelector,
  packCalldata,
} from "../src/utils/encoding";

// ─── Encoding ───────────────────────────────────────────────

describe("encodeUint256", () => {
  it("encodes zero", () => {
    expect(encodeUint256(0n)).toBe("0".repeat(64));
  });

  it("encodes 1", () => {
    expect(encodeUint256(1n)).toBe("0".repeat(63) + "1");
  });

  it("encodes max uint256", () => {
    const max = (1n << 256n) - 1n;
    expect(encodeUint256(max)).toBe("f".repeat(64));
  });

  it("throws on overflow", () => {
    expect(() => encodeUint256(1n << 256n)).toThrow("out of uint256 range");
  });

  it("throws on negative", () => {
    expect(() => encodeUint256(-1n)).toThrow("out of uint256 range");
  });
});

describe("encodeAddress", () => {
  it("encodes address with 0x prefix", () => {
    const addr = "0x" + "ab".repeat(20);
    const result = encodeAddress(addr);
    expect(result).toBe("0".repeat(24) + "ab".repeat(20));
  });

  it("throws on invalid length", () => {
    expect(() => encodeAddress("0x1234")).toThrow("invalid address length");
  });
});

describe("encodeBool", () => {
  it("encodes true", () => {
    expect(encodeBool(true)).toBe("0".repeat(63) + "1");
  });

  it("encodes false", () => {
    expect(encodeBool(false)).toBe("0".repeat(64));
  });
});

// ─── Decoding ───────────────────────────────────────────────

describe("decodeUint256", () => {
  it("decodes zero", () => {
    expect(decodeUint256("0".repeat(64))).toBe(0n);
  });

  it("decodes value", () => {
    expect(decodeUint256("0".repeat(63) + "ff")).toBe(255n);
  });

  it("handles short values with padding", () => {
    expect(decodeUint256("ff")).toBe(255n);
  });
});

describe("decodeAddress", () => {
  it("decodes address from slot", () => {
    const slot = "0".repeat(24) + "ab".repeat(20);
    expect(decodeAddress(slot)).toBe("0x" + "ab".repeat(20));
  });
});

describe("decodeBool", () => {
  it("decodes true", () => {
    expect(decodeBool("0".repeat(63) + "1")).toBe(true);
  });

  it("decodes false", () => {
    expect(decodeBool("0".repeat(64))).toBe(false);
  });
});

describe("decodeHex", () => {
  it("decodes hex with 0x prefix", () => {
    expect(decodeHex("0xff")).toBe(255n);
  });

  it("decodes hex without prefix", () => {
    expect(decodeHex("ff")).toBe(255n);
  });

  it("throws on invalid hex", () => {
    expect(() => decodeHex("0xzz")).toThrow("invalid hex");
  });
});

// ─── decodeParameter — dynamic types ────────────────────────

describe("decodeParameter", () => {
  it("decodes uint256", () => {
    const data = "0x" + "0".repeat(63) + "2a"; // 42
    const result = decodeParameter("uint256", data);
    expect(result.value).toBe(42n);
    expect(result.consumed).toBe(32);
  });

  it("decodes address", () => {
    const addr = "abcd" + "0".repeat(36) + "ef00" + "0".repeat(4);
    const data = "0x" + "0".repeat(24) + addr.slice(0, 40);
    const result = decodeParameter("address", data);
    expect(result.value).toBe("0x" + addr.slice(0, 40).toLowerCase());
  });

  it("decodes bool true", () => {
    const data = "0x" + "0".repeat(63) + "1";
    const result = decodeParameter("bool", data);
    expect(result.value).toBe(true);
  });

  it("decodes string (dynamic)", () => {
    // ABI encode "hello"
    // Head: offset (32 bytes) = 0x20 (32)
    // Tail: length (32 bytes) = 5, data = "hello" + padding
    const str = "hello";
    const strBytes = Buffer.from(str, "utf-8");
    const lenHex = strBytes.length.toString(16).padStart(64, "0");
    const dataHex = strBytes.toString("hex").padEnd(64, "0");
    const offsetHex = "20".padStart(64, "0"); // offset = 32

    const encoded = "0x" + offsetHex + lenHex + dataHex;
    const result = decodeParameter("string", encoded);
    expect(result.value).toBe("hello");
  });

  it("decodes bytes (dynamic)", () => {
    const data = Buffer.from([0xde, 0xad, 0xbe, 0xef]);
    const lenHex = data.length.toString(16).padStart(64, "0");
    const dataHex = data.toString("hex").padEnd(64, "0");
    const offsetHex = "20".padStart(64, "0");

    const encoded = "0x" + offsetHex + lenHex + dataHex;
    const result = decodeParameter("bytes", encoded);
    expect(result.value).toEqual(new Uint8Array([0xde, 0xad, 0xbe, 0xef]));
  });

  it("decodes uint256[] (dynamic array)", () => {
    // Array [1, 2, 3]
    // Head: offset = 0x20 (32)
    // Tail: length = 3, elements = [1, 2, 3]
    const offsetHex = "20".padStart(64, "0");
    const lenHex = "03".padStart(64, "0");
    const e1 = "01".padStart(64, "0");
    const e2 = "02".padStart(64, "0");
    const e3 = "03".padStart(64, "0");

    const encoded = "0x" + offsetHex + lenHex + e1 + e2 + e3;
    const result = decodeParameter("uint256[]", encoded);
    expect(result.value).toEqual([1n, 2n, 3n]);
  });

  it("decodes address[] (dynamic array)", () => {
    const addr1 = "aa".repeat(20);
    const addr2 = "bb".repeat(20);
    const offsetHex = "20".padStart(64, "0");
    const lenHex = "02".padStart(64, "0");
    const a1 = "0".repeat(24) + addr1;
    const a2 = "0".repeat(24) + addr2;

    const encoded = "0x" + offsetHex + lenHex + a1 + a2;
    const result = decodeParameter("address[]", encoded);
    expect(result.value).toEqual(["0x" + addr1, "0x" + addr2]);
  });

  it("decodes complex return: string + uint256[] + uint256", () => {
    // Tuple: ("hello", [10, 20], 42)
    // This tests nested dynamic types
    const str = "hello";
    const strBytes = Buffer.from(str, "utf-8");

    // Head for tuple: 3 offsets for 3 fields
    // Field 0 (string): offset to field 0 data
    // Field 1 (uint256[]): offset to field 1 data
    // Field 2 (uint256): direct value (static)

    // Let's encode step by step
    // Head: 3 * 32 = 96 bytes
    // field0 offset = 96 (points to string data in tail)
    // field1 offset = 96 + 32 + ceil(5/32)*32 = 96 + 32 + 32 = 160
    // field2 value = 42 (direct)

    // Tail:
    // String: length=5, data="hello" + padding (32 bytes)
    // Array: length=2, [10, 20] (3 * 32 = 96 bytes)

    const field0Offset = (3 * 32).toString(16).padStart(64, "0"); // 96
    const field1Offset = (3 * 32 + 32 + 32).toString(16).padStart(64, "0"); // 160
    const field2Value = "2a".padStart(64, "0"); // 42

    const strLen = "05".padStart(64, "0");
    const strData = strBytes.toString("hex").padEnd(64, "0");

    const arrLen = "02".padStart(64, "0");
    const arrE1 = "0a".padStart(64, "0"); // 10
    const arrE2 = "14".padStart(64, "0"); // 20

    const encoded =
      "0x" +
      field0Offset +
      field1Offset +
      field2Value +
      strLen +
      strData +
      arrLen +
      arrE1 +
      arrE2;

    // Decode as 3 separate params
    const results = decodeParameters(
      ["string", "uint256[]", "uint256"],
      encoded
    );
    expect(results[0]).toBe("hello");
    expect(results[1]).toEqual([10n, 20n]);
    expect(results[2]).toBe(42n);
  });
});

// ─── functionSelector ───────────────────────────────────────

describe("functionSelector", () => {
  it("computes correct selector for transfer(address,uint256)", () => {
    const sel = functionSelector("transfer(address,uint256)");
    expect(sel).toMatch(/^0x[0-9a-f]{8}$/);
    // Known selector for transfer
    expect(sel).toBe("0xa9059cbb");
  });
});
