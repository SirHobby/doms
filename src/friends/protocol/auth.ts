/**
 * What makes a request believable. Shared by the app and the server, so the two
 * can never disagree about what was signed.
 */
import { concat, fromBase64Url, sha256, toBase64Url, utf8, type Bytes } from "./bytes";
import { DAY_MS } from "./limits";
import { PUBLIC_KEY_BYTES, SIGNATURE_BYTES } from "./sizes";

export const ECDSA = { name: "ECDSA", namedCurve: "P-256" };
const ECDSA_SHA256 = { name: "ECDSA", hash: "SHA-256" };

const NONCE_BYTES = 16;

/** Never put any of these in a URL: platforms log URLs. */
export const HEADER = {
  version: "x-doms-v",
  /** Whose account, and which of its devices is asking. */
  account: "x-doms-acct",
  key: "x-doms-key",
  time: "x-doms-ts",
  nonce: "x-doms-nonce",
  signature: "x-doms-sig",
} as const;

/** Every signature names what it is for, so one can never stand in for another. */
export async function sign(key: CryptoKey, purpose: string, data: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.sign(ECDSA_SHA256, key, concat(utf8(`${purpose}\n`), data)));
}

export async function verify(signPub: Bytes, purpose: string, data: Bytes, signature: Bytes): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey("raw", signPub, ECDSA, false, ["verify"]);
    return await crypto.subtle.verify(ECDSA_SHA256, key, signature, concat(utf8(`${purpose}\n`), data));
  } catch {
    // Not a point on the curve. That is just another bad signature.
    return false;
  }
}

/** The account name: a full SHA-256 of the root key, so it cannot be claimed without it. */
export async function uidOf(rootPub: Bytes): Promise<string> {
  return toBase64Url(await sha256(concat(utf8("doms-friends/v1/uid"), rootPub)));
}

/** One device's name in the account's signed list. */
export async function deviceOf(devicePub: Bytes): Promise<string> {
  return toBase64Url(await sha256(concat(utf8("doms-friends/v1/device"), devicePub)));
}

/**
 * 30 digits two people can read to each other. The full fingerprint of one
 * person's identity, unlike an ID it never changes.
 */
export async function safetyNumber(uid: string): Promise<string> {
  const hash = await sha256(utf8(`doms-friends/v1/safety\n${uid}`));
  const groups: string[] = [];
  for (let i = 0; i < 6; i++) {
    let value = 0;
    for (const byte of hash.slice(i * 5, i * 5 + 5)) value = value * 256 + byte;
    groups.push(String(value % 100_000).padStart(5, "0"));
  }
  return groups.join(" ");
}

export interface SignedParts {
  /** The sender's version, not ours: a newer app must still verify on an older server. */
  version: number;
  method: string;
  /** Scheme, host and port. Stops a request captured by one server working on another. */
  origin: string;
  path: string;
  time: number;
  nonce: string;
  account: string;
  key: string;
}

export async function requestBytes(parts: SignedParts, body: Bytes): Promise<Bytes> {
  return utf8(
    [
      parts.method,
      parts.origin,
      parts.path,
      String(parts.version),
      String(parts.time),
      parts.nonce,
      parts.account,
      parts.key,
      toBase64Url(await sha256(body)),
    ].join("\n"),
  );
}

export const REQUEST_PURPOSE = "doms-friends/v1/http";

export interface ParsedHeaders {
  version: number;
  time: number;
  nonce: string;
  account: string;
  key: string;
  signPub: Bytes;
  signature: Bytes;
}

/** Fixed lengths and alphabets only. Anything else is not from our app. */
export function parseHeaders(get: (name: string) => string | null): ParsedHeaders | null {
  const version = get(HEADER.version) ?? "";
  const time = get(HEADER.time) ?? "";
  const nonce = get(HEADER.nonce) ?? "";
  const key = get(HEADER.key) ?? "";
  const account = get(HEADER.account) ?? "";
  if (!/^[1-9][0-9]{0,3}$/.test(version) || !/^[1-9][0-9]{12}$/.test(time)) return null;
  if (fromBase64Url(nonce, NONCE_BYTES) === null || fromBase64Url(account, 32) === null) return null;
  const signPub = fromBase64Url(key, PUBLIC_KEY_BYTES);
  const signature = fromBase64Url(get(HEADER.signature) ?? "", SIGNATURE_BYTES);
  if (signPub === null || signature === null) return null;
  return { version: Number(version), time: Number(time), nonce, account, key, signPub, signature };
}

// --- proof of work on sign-up -------------------------------------------------

export function dayOf(ms: number): number {
  return Math.floor(ms / DAY_MS);
}

/** Bound to the key and the day, so work cannot be reused or stockpiled. */
async function workBits(key: string, day: number, answer: number): Promise<number> {
  const hash = await sha256(utf8(`doms-friends/v1/work\n${key}\n${day}\n${answer}`));
  let bits = 0;
  for (const byte of hash) {
    if (byte === 0) {
      bits += 8;
      continue;
    }
    return bits + Math.clz32(byte) - 24;
  }
  return bits;
}

export async function checkWork(key: string, day: number, answer: number, bits: number): Promise<boolean> {
  return (await workBits(key, day, answer)) >= bits;
}

export async function doWork(key: string, day: number, bits: number): Promise<number> {
  const batch = 256;
  for (let start = 0; ; start += batch) {
    const tries = Array.from({ length: batch }, (_, i) => start + i);
    const found = await Promise.all(tries.map((answer) => workBits(key, day, answer)));
    const hit = found.findIndex((value) => value >= bits);
    if (hit !== -1) return start + hit;
  }
}
