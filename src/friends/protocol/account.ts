/**
 * Whose keys are whose.
 *
 * Root      signs, and nothing else. Exists only inside the backup that the
 *           recovery code opens. No device keeps it, so whoever holds a stolen
 *           phone cannot act as the root. The friend ID is a fingerprint of it.
 * Epoch     one key to sign with, one to receive with and one for shared notes,
 *           the same on all the owner's devices. Friends know these, vouched for
 *           by the root. Signing the other devices out starts a new epoch.
 * Device    proves to the server which device is calling. Friends never see it.
 *
 * What the root signs is in documents.ts.
 */
import { deviceOf, ECDSA, uidOf } from "./auth";
import { fromBase64Url, randomBytes, toBase64Url, type Bytes } from "./bytes";
import type { PublicEpoch } from "./documents";
import { ECDH, publicBytes } from "./hpke";

export interface Epoch extends PublicEpoch {
  signKey: CryptoKey;
  boxKey: CryptoKey;
  /** For what the owner's devices share with each other. */
  stateKey: CryptoKey;
}

/** Private keys in the clear. Exists only while an account is made, or its code typed. */
export interface RawEpoch {
  epoch: number;
  before: number;
  day: number;
  sign: JsonWebKey;
  box: JsonWebKey;
  state: string;
}

// --- making and loading keys -----------------------------------------------------------

async function makePair(algorithm: EcKeyGenParams, usages: KeyUsage[]): Promise<JsonWebKey> {
  const pair = (await crypto.subtle.generateKey(algorithm, true, usages));
  return crypto.subtle.exportKey("jwk", pair.privateKey);
}

/** Only what a P-256 key is made of, whatever else the browser put in. */
function plain({ x, y, d }: JsonWebKey, withPrivate: boolean): JsonWebKey {
  if (x === undefined || y === undefined || d === undefined) throw new Error("bad key");
  return { kty: "EC", crv: "P-256", x, y, ...(withPrivate ? { d } : {}) };
}

async function publicOf(jwk: JsonWebKey, algorithm: EcKeyImportParams, usages: KeyUsage[]): Promise<Bytes> {
  return publicBytes(await crypto.subtle.importKey("jwk", plain(jwk, false), algorithm, true, usages));
}

export function makeRoot(): Promise<JsonWebKey> {
  return makePair(ECDSA, ["sign", "verify"]);
}

export async function makeEpoch(epoch: number, before: number, day: number): Promise<RawEpoch> {
  return {
    epoch,
    before,
    day,
    sign: await makePair(ECDSA, ["sign", "verify"]),
    box: await makePair(ECDH, ["deriveBits"]),
    state: toBase64Url(randomBytes(32)),
  };
}

export interface Root {
  uid: string;
  pub: Bytes;
  key: CryptoKey;
}

/** Every private key comes back marked non-extractable: usable from now on, never copyable. */
export async function loadRoot(raw: JsonWebKey): Promise<Root> {
  const pub = await publicOf(raw, ECDSA, ["verify"]);
  return { uid: await uidOf(pub), pub, key: await crypto.subtle.importKey("jwk", plain(raw, true), ECDSA, false, ["sign"]) };
}

export async function loadEpoch(raw: RawEpoch): Promise<Epoch> {
  const state = fromBase64Url(raw.state, 32);
  if (state === null) throw new Error("bad key");
  return {
    epoch: raw.epoch,
    before: raw.before,
    day: raw.day,
    signPub: await publicOf(raw.sign, ECDSA, ["verify"]),
    boxPub: await publicOf(raw.box, ECDH, []),
    signKey: await crypto.subtle.importKey("jwk", plain(raw.sign, true), ECDSA, false, ["sign"]),
    boxKey: await crypto.subtle.importKey("jwk", plain(raw.box, true), ECDH, false, ["deriveBits"]),
    stateKey: await crypto.subtle.importKey("raw", state, "AES-GCM", false, ["encrypt", "decrypt"]),
  };
}

export interface Device {
  /** Its name in the devices document. */
  id: string;
  pub: Bytes;
  key: CryptoKey;
}

/** Made unextractable from the start: this one is never backed up or moved. */
export async function makeDevice(): Promise<Device> {
  const pair = (await crypto.subtle.generateKey(ECDSA, false, ["sign", "verify"]));
  const pub = await publicBytes(pair.publicKey);
  return { id: await deviceOf(pub), pub, key: pair.privateKey };
}
