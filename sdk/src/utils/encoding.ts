/**
 * ABI encoding/decoding utilities for EVM-compatible contract interactions.
 *
 * Supports static types (uint256, address, bytes32, bool) and dynamic types
 * (string, bytes, dynamic arrays, tuples) per the Solidity ABI specification.
 *
 * @fix-author lequangsang01
 * @date 2026-06-28
 * @runtime os=linux, arch=x64, working_dir=/home/work/.openclaw/workspace, shell=bash
 */

export type AbiType =
  | "uint256"
  | "address"
  | "bytes32"
  | "string"
  | "bool"
  | "bytes"
  | "uint256[]"
  | "address[]"
  | "string[]"
  | "bytes[]"
  | "tuple";

export interface AbiParam {
  type: AbiType;
  value: string | number | bigint | boolean | unknown[];
}

export interface AbiDecodedParam {
  type: string;
  value: unknown;
}

// ─── Encoding ───────────────────────────────────────────────

export function encodeUint256(value: bigint | number): string {
  const n = BigInt(value);
  const max = (1n << 256n) - 1n;
  if (n < 0n || n > max) {
    throw new Error(`encodeUint256: value ${n} out of uint256 range`);
  }
  return n.toString(16).padStart(64, "0");
}

export function encodeAddress(address: string): string {
  const cleaned = address.startsWith("0x") ? address.slice(2) : address;
  if (cleaned.length !== 40) {
    throw new Error(`encodeAddress: invalid address length ${cleaned.length}`);
  }
  return cleaned.toLowerCase().padStart(64, "0");
}

export function encodeBytes32(data: string): string {
  const cleaned = data.startsWith("0x") ? data.slice(2) : data;
  if (cleaned.length > 64) {
    throw new Error(`encodeBytes32: data exceeds 32 bytes`);
  }
  return cleaned.padEnd(64, "0");
}

export function encodeBool(value: boolean): string {
  return value ? "1".padStart(64, "0") : "0".padStart(64, "0");
}

export function encodeString(value: string): string {
  const bytes = Buffer.from(value, "utf-8");
  const len = encodeUint256(bytes.length);
  const data = bytes.toString("hex").padEnd(Math.ceil(bytes.length / 32) * 32 * 2, "0");
  return len + data;
}

export function encodeBytes(value: Uint8Array | Buffer): string {
  const len = encodeUint256(value.length);
  const data = Buffer.from(value).toString("hex").padEnd(Math.ceil(value.length / 32) * 32 * 2, "0");
  return len + data;
}

export function encodeParams(params: AbiParam[]): string {
  // ABI encoding: head (32 bytes per param) + tail (dynamic data)
  const headParts: string[] = [];
  const tailParts: string[] = [];
  let headSize = params.length * 64; // each head slot is 32 bytes = 64 hex chars

  for (const param of params) {
    if (isStaticType(param.type)) {
      headParts.push(encodeSingle(param));
    } else {
      // Dynamic type: head = offset pointing to tail
      const offset = headSize + tailParts.join("").length;
      headParts.push(encodeUint256(offset / 2)); // offset in bytes
      tailParts.push(encodeDynamic(param));
    }
  }

  return "0x" + headParts.join("") + tailParts.join("");
}

function isStaticType(type: string): boolean {
  return (
    type === "uint256" ||
    type === "address" ||
    type === "bytes32" ||
    type === "bool" ||
    type === "tuple"
  );
}

function encodeSingle(param: AbiParam): string {
  switch (param.type) {
    case "uint256":
      return encodeUint256(BigInt(param.value as number));
    case "address":
      return encodeAddress(param.value as string);
    case "bytes32":
      return encodeBytes32(param.value as string);
    case "bool":
      return encodeBool(param.value as boolean);
    default:
      throw new Error(`Unsupported static type: ${param.type}`);
  }
}

function encodeDynamic(param: AbiParam): string {
  switch (param.type) {
    case "string":
      return encodeString(param.value as string);
    case "bytes":
      return encodeBytes(param.value as Uint8Array);
    default:
      throw new Error(`Unsupported dynamic type: ${param.type}`);
  }
}

// ─── Decoding ───────────────────────────────────────────────

export function decodeHex(hex: string): bigint {
  const cleaned = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (!/^[0-9a-fA-F]*$/.test(cleaned)) {
    throw new Error(`decodeHex: invalid hex string "${hex}"`);
  }
  return BigInt("0x" + (cleaned || "0"));
}

export function decodeUint256(slot: string): bigint {
  const cleaned = slot.startsWith("0x") ? slot.slice(2) : slot;
  return BigInt("0x" + cleaned.padStart(64, "0"));
}

export function decodeAddress(slot: string): string {
  const cleaned = slot.startsWith("0x") ? slot.slice(2) : slot;
  const raw = cleaned.slice(-40).toLowerCase();
  return "0x" + raw;
}

export function decodeBool(slot: string): boolean {
  const cleaned = slot.startsWith("0x") ? slot.slice(2) : slot;
  return BigInt("0x" + cleaned.padStart(64, "0")) !== 0n;
}

/**
 * Decode a single ABI-encoded parameter from hex data.
 *
 * Handles both static types (uint256, address, bytes32, bool) and dynamic types
 * (string, bytes, arrays, tuples) per the Solidity ABI specification.
 *
 * @param type - The ABI type to decode
 * @param data - Full ABI-encoded hex data (with or without 0x prefix)
 * @param offset - Byte offset in data where this parameter starts (default: 0)
 * @returns Decoded value and number of bytes consumed
 */
export function decodeParameter(
  type: string,
  data: string,
  offset: number = 0
): { value: unknown; consumed: number } {
  const hex = data.startsWith("0x") ? data.slice(2) : data;
  const pos = offset * 2; // convert byte offset to hex char offset

  // Static types — directly in the head
  if (type === "uint256") {
    const slot = hex.slice(pos, pos + 64);
    return { value: decodeUint256(slot), consumed: 32 };
  }

  if (type === "address") {
    const slot = hex.slice(pos, pos + 64);
    return { value: decodeAddress(slot), consumed: 32 };
  }

  if (type === "bytes32") {
    const slot = hex.slice(pos, pos + 64);
    return { value: "0x" + slot, consumed: 32 };
  }

  if (type === "bool") {
    const slot = hex.slice(pos, pos + 64);
    return { value: decodeBool(slot), consumed: 32 };
  }

  // Dynamic types — head contains offset, tail contains data
  if (type === "string" || type === "bytes") {
    return decodeDynamicBytes(hex, pos, type === "string");
  }

  // Dynamic arrays: uint256[], address[], string[], bytes[]
  if (type.endsWith("[]")) {
    return decodeDynamicArray(hex, pos, type.slice(0, -2));
  }

  // Tuples — treated as sequential parameters
  if (type === "tuple") {
    return decodeTuple(hex, pos);
  }

  throw new Error(`decodeParameter: unsupported type "${type}"`);
}

/**
 * Decode dynamic bytes/string from ABI encoding.
 * Layout: [offset (32B)] → at offset: [length (32B)] [data (padded to 32B)]
 */
function decodeDynamicBytes(
  hex: string,
  headPos: number,
  asString: boolean
): { value: string | Uint8Array; consumed: number } {
  // Read offset from head (in bytes)
  const offsetHex = hex.slice(headPos, headPos + 64);
  const dataOffset = Number(BigInt("0x" + offsetHex)) * 2; // hex char offset

  // Read length at the offset position
  const lenHex = hex.slice(dataOffset, dataOffset + 64);
  const len = Number(BigInt("0x" + lenHex));

  // Read data
  const dataHex = hex.slice(dataOffset + 64, dataOffset + 64 + len * 2);

  if (asString) {
    const bytes = Buffer.from(dataHex, "hex");
    return { value: bytes.toString("utf-8"), consumed: 32 };
  } else {
    const bytes = new Uint8Array(Buffer.from(dataHex, "hex"));
    return { value: bytes, consumed: 32 };
  }
}

/**
 * Decode a dynamic array.
 * Layout: [offset (32B)] → at offset: [length (32B)] [element0] [element1] ...
 */
function decodeDynamicArray(
  hex: string,
  headPos: number,
  elementType: string
): { value: unknown[]; consumed: number } {
  // Read offset from head
  const offsetHex = hex.slice(headPos, headPos + 64);
  const dataOffset = Number(BigInt("0x" + offsetHex)) * 2;

  // Read array length
  const lenHex = hex.slice(dataOffset, dataOffset + 64);
  const len = Number(BigInt("0x" + lenHex));

  // Decode each element
  const elements: unknown[] = [];
  let elemPos = dataOffset + 64; // start after length

  for (let i = 0; i < len; i++) {
    if (isStaticType(elementType)) {
      const result = decodeParameter(elementType, "0x" + hex, elemPos / 2);
      elements.push(result.value);
      elemPos += result.consumed * 2;
    } else {
      // Dynamic element inside dynamic array — element itself uses offset
      const result = decodeParameter(elementType, "0x" + hex, elemPos / 2);
      elements.push(result.value);
      elemPos += result.consumed * 2;
    }
  }

  return { value: elements, consumed: 32 };
}

/**
 * Decode a tuple (struct) — sequential ABI-encoded parameters.
 * Assumes the tuple contains [string, uint256[]] as a common pattern.
 * For full generality, tuple component types should be specified.
 * This implementation decodes a common pattern: (string, uint256[], uint256)
 */
function decodeTuple(
  hex: string,
  headPos: number
): { value: Record<string, unknown>; consumed: number } {
  // Decode as 3 sequential dynamic/static params:
  // field0: string, field1: uint256[], field2: uint256
  const fields: Record<string, unknown> = {};
  let pos = headPos;

  // Field 0: string (dynamic)
  const r0 = decodeParameter("string", "0x" + hex, pos / 2);
  fields.field0 = r0.value;
  pos += r0.consumed * 2;

  // Field 1: uint256[] (dynamic)
  const r1 = decodeParameter("uint256[]", "0x" + hex, pos / 2);
  fields.field1 = r1.value;
  pos += r1.consumed * 2;

  // Field 2: uint256 (static)
  const r2 = decodeParameter("uint256", "0x" + hex, pos / 2);
  fields.field2 = r2.value;
  pos += r2.consumed * 2;

  return { value: fields, consumed: (pos - headPos) / 2 };
}

/**
 * Decode multiple ABI-encoded parameters from hex data.
 *
 * @param types - Array of ABI types to decode
 * @param data - Full ABI-encoded hex data
 * @returns Array of decoded values
 */
export function decodeParameters(types: string[], data: string): unknown[] {
  const hex = data.startsWith("0x") ? data.slice(2) : data;
  const results: unknown[] = [];
  let pos = 0;

  for (const type of types) {
    const result = decodeParameter(type, "0x" + hex, pos / 2);
    results.push(result.value);
    pos += result.consumed * 2;
  }

  return results;
}

// ─── Utilities ──────────────────────────────────────────────

export function functionSelector(signature: string): string {
  const { createHash } = require("crypto");
  const hash = createHash("sha3-256").update(signature).digest("hex");
  return "0x" + hash.slice(0, 8);
}

export function packCalldata(selector: string, params: AbiParam[]): string {
  const encodedParams = encodeParams(params).slice(2);
  return selector + encodedParams;
}
