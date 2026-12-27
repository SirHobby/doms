/**
 * RFC 9180 HPKE, base and pre-shared key modes, one message per key:
 * DHKEM(P-256, HKDF-SHA256), HKDF-SHA256, AES-256-GCM.
 *
 * Pre-shared key mode (section 5.1.2) needs the recipient's private key *and* a
 * second secret to open a message. That is exactly the rule for replies: be a
 * friend of the writer, and have been shown the post.
 *
 * Nothing here is our own idea. It is the RFC line by line and the attack suite
 * holds it to the RFC's official test vectors.
 */
import { concat, utf8, type Bytes } from "./bytes";

const KEM_ID = 0x0010;
const KDF_ID = 0x0001;
const AEAD_ID = 0x0002;
const HASH_BYTES = 32;
const KEY_BYTES = 32;
const NONCE_BYTES = 12;

export const ECDH: EcKeyImportParams = { name: "ECDH", namedCurve: "P-256" };

const EMPTY: Bytes = new Uint8Array(0);

function i2osp(value: number, length: number): Bytes {
  const out = new Uint8Array(length);
  for (let i = length - 1, rest = value; i >= 0; i--, rest = Math.floor(rest / 256)) out[i] = rest % 256;
  return out;
}

const KEM_SUITE = concat(utf8("KEM"), i2osp(KEM_ID, 2));
const HPKE_SUITE = concat(utf8("HPKE"), i2osp(KEM_ID, 2), i2osp(KDF_ID, 2), i2osp(AEAD_ID, 2));

async function hmac(key: Bytes, data: Bytes): Promise<Bytes> {
  // WebCrypto refuses a zero length HMAC key. HMAC pads keys with zeros, so one
  // zero block is the same key.
  const raw = key.length === 0 ? new Uint8Array(HASH_BYTES) : key;
  const imported = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", imported, data));
}

function labeledExtract(suite: Bytes, salt: Bytes, label: string, ikm: Bytes): Promise<Bytes> {
  return hmac(salt, concat(utf8("HPKE-v1"), suite, utf8(label), ikm));
}

async function labeledExpand(suite: Bytes, prk: Bytes, label: string, info: Bytes, length: number): Promise<Bytes> {
  const labeled = concat(i2osp(length, 2), utf8("HPKE-v1"), suite, utf8(label), info);
  // One round of HKDF-Expand. Every length used here fits in a single hash.
  return (await hmac(prk, concat(labeled, i2osp(1, 1)))).slice(0, length);
}

async function sharedSecret(priv: CryptoKey, pub: Bytes, enc: Bytes, recipient: Bytes): Promise<Bytes> {
  // importKey rejects points that are not on the curve, which is the check the
  // RFC requires for this KEM.
  const peer = await crypto.subtle.importKey("raw", pub, ECDH, false, []);
  const dh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: peer }, priv, 256));
  const eaePrk = await labeledExtract(KEM_SUITE, EMPTY, "eae_prk", dh);
  return labeledExpand(KEM_SUITE, eaePrk, "shared_secret", concat(enc, recipient), HASH_BYTES);
}

interface Schedule {
  key: CryptoKey;
  nonce: Bytes;
}

/** A second secret both sides must hold, and its public name. */
export interface PreShared {
  /** At least 32 bytes of real randomness, as the RFC requires. */
  key: Bytes;
  id: Bytes;
}

const NO_PSK: PreShared = { key: EMPTY, id: EMPTY };

async function schedule(shared: Bytes, info: Bytes, psk: PreShared, use: "encrypt" | "decrypt"): Promise<Schedule> {
  // The RFC forbids half a pre-shared key: that would quietly fall back to one lock.
  if ((psk.key.length === 0) !== (psk.id.length === 0) || (psk.key.length > 0 && psk.key.length < 32)) throw new Error("bad psk");
  const mode = psk.key.length === 0 ? 0 : 1;
  const pskIdHash = await labeledExtract(HPKE_SUITE, EMPTY, "psk_id_hash", psk.id);
  const infoHash = await labeledExtract(HPKE_SUITE, EMPTY, "info_hash", info);
  const context = concat(i2osp(mode, 1), pskIdHash, infoHash);
  const secret = await labeledExtract(HPKE_SUITE, shared, "secret", psk.key);
  const key = await labeledExpand(HPKE_SUITE, secret, "key", context, KEY_BYTES);
  const nonce = await labeledExpand(HPKE_SUITE, secret, "base_nonce", context, NONCE_BYTES);
  return { key: await crypto.subtle.importKey("raw", key, "AES-GCM", false, [use]), nonce };
}

export async function publicBytes(key: CryptoKey): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.exportKey("raw", key));
}

export interface Sealed {
  enc: Bytes;
  ct: Bytes;
}

/** `ephemeral` exists for the RFC test vectors. Everything else leaves it out. */
export async function hpkeSeal(
  recipient: Bytes,
  info: Bytes,
  aad: Bytes,
  plaintext: Bytes,
  psk: PreShared = NO_PSK,
  ephemeral?: CryptoKeyPair,
): Promise<Sealed> {
  const pair = ephemeral ?? (await crypto.subtle.generateKey(ECDH, false, ["deriveBits"]));
  const enc = await publicBytes(pair.publicKey);
  const { key, nonce } = await schedule(await sharedSecret(pair.privateKey, recipient, enc, recipient), info, psk, "encrypt");
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, additionalData: aad }, key, plaintext);
  return { enc, ct: new Uint8Array(ct) };
}

/** Rejects if anything at all was changed. */
export async function hpkeOpen(
  priv: CryptoKey,
  ownPublic: Bytes,
  info: Bytes,
  aad: Bytes,
  sealed: Sealed,
  psk: PreShared = NO_PSK,
): Promise<Bytes> {
  const { key, nonce } = await schedule(await sharedSecret(priv, sealed.enc, sealed.enc, ownPublic), info, psk, "decrypt");
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce, additionalData: aad }, key, sealed.ct));
}
