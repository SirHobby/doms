/**
 * A sealed message from one person to one other person.
 *
 *   version (1) | HPKE public value (65) | ciphertext | signature (64)
 *
 * One size for everything except reactions, which have a smaller one. Sealed
 * first, then signed, so a reader checks who wrote it before decrypting or parsing
 * anything. Both names are inside the encryption context *and* the signature, so a
 * message cannot be re-addressed, re-attributed, or used as another kind.
 */
import type { Epoch } from "./account";
import { sign, verify } from "./auth";
import { concat, fromBase64Url, fromUtf8, toBase64Url, utf8, type Bytes } from "./bytes";
import type { PublicEpoch } from "./documents";
import { hpkeOpen, hpkeSeal, type PreShared } from "./hpke";
import { PLAINTEXT_BYTES, SMALL_PLAINTEXT_BYTES } from "./limits";
import { envelopeBytes, PUBLIC_KEY_BYTES, SIGNATURE_BYTES } from "./sizes";

const VERSION = 1;

/** What a message is for. Part of what is encrypted and signed. */
export type Purpose = "post" | "card" | "profile" | "accept" | "reply" | "reaction";

/**
 * Where a reply or reaction belongs. The post and its owner go into both the
 * encryption and the signature, so it cannot be moved. The thread key is the
 * second lock.
 */
export interface Thread {
  owner: string;
  post: string;
  key: Bytes;
}

/** The writer: an account, speaking with its newest keys. */
export interface Writer {
  uid: string;
  epoch: Pick<Epoch, "signKey">;
}

/** The reader. Older epochs stay useful for what was sealed before a change. */
export interface Reader {
  uid: string;
  epochs: readonly Pick<Epoch, "boxKey" | "boxPub">[];
}

export interface Known {
  uid: string;
  /** Newest first. */
  keys: readonly PublicEpoch[];
}

/** ISO/IEC 7816-4: a 0x80 byte, then zeros. */
export function padBytes(bytes: Bytes, size: number): Bytes {
  if (bytes.length >= size) throw new Error("message too long");
  const out = new Uint8Array(size);
  out.set(bytes);
  out[bytes.length] = 0x80;
  return out;
}

export function unpadBytes(padded: Bytes): Bytes {
  const end = padded.lastIndexOf(0x80);
  if (end === -1 || padded.slice(end + 1).some((byte) => byte !== 0)) throw new Error("bad padding");
  return padded.slice(0, end);
}

export const pad = (text: string, size: number): Bytes => padBytes(utf8(text), size);
export const unpad = (padded: Bytes): string => fromUtf8(unpadBytes(padded));

export const plainSize = (purpose: Purpose): number => (purpose === "reaction" ? SMALL_PLAINTEXT_BYTES : PLAINTEXT_BYTES);
/** Asked before anything is queued, so that nothing unsendable ever waits to be sent. */
export const fits = (purpose: Purpose, text: string): boolean => utf8(text).length < plainSize(purpose);

function context(purpose: Purpose, from: string, to: string, thread: Thread | undefined): Bytes {
  const place = thread === undefined ? "" : `\n${thread.owner}\n${thread.post}`;
  return utf8(`doms-friends/v${VERSION}/${purpose}\n${from}\n${to}${place}`);
}

function signedPart(purpose: Purpose, from: string, to: string, thread: Thread | undefined, body: Bytes): Bytes {
  return concat(context(purpose, from, to, thread), utf8("\n"), body);
}

function lockOf(thread: Thread | undefined): PreShared | undefined {
  return thread === undefined ? undefined : { key: thread.key, id: utf8(`doms-friends/v${VERSION}/thread\n${thread.post}`) };
}

const SIGN_PURPOSE = "doms-friends/v1/envelope";

export async function seal(purpose: Purpose, from: Writer, to: { uid: string; boxPub: Bytes }, text: string, thread?: Thread): Promise<string> {
  const { enc, ct } = await hpkeSeal(
    to.boxPub,
    context(purpose, from.uid, to.uid, thread),
    new Uint8Array([VERSION]),
    pad(text, plainSize(purpose)),
    lockOf(thread),
  );
  const body = concat(new Uint8Array([VERSION]), enc, ct);
  const signature = await sign(from.epoch.signKey, SIGN_PURPOSE, signedPart(purpose, from.uid, to.uid, thread, body));
  return toBase64Url(concat(body, signature));
}

interface Parts {
  body: Bytes;
  enc: Bytes;
  ct: Bytes;
  signature: Bytes;
}

function split(purpose: Purpose, envelope: string): Parts | null {
  const size = envelopeBytes(plainSize(purpose));
  const bytes = fromBase64Url(envelope, size);
  if (bytes === null || bytes[0] !== VERSION) return null;
  const bodyEnd = size - SIGNATURE_BYTES;
  return {
    body: bytes.slice(0, bodyEnd),
    enc: bytes.slice(1, 1 + PUBLIC_KEY_BYTES),
    ct: bytes.slice(1 + PUBLIC_KEY_BYTES, bodyEnd),
    signature: bytes.slice(bodyEnd),
  };
}

async function decrypt(purpose: Purpose, me: Reader, from: string, parts: Parts, thread?: Thread): Promise<string | null> {
  for (const { boxKey, boxPub } of me.epochs) {
    try {
      const info = context(purpose, from, me.uid, thread);
      return unpad(await hpkeOpen(boxKey, boxPub, info, new Uint8Array([VERSION]), parts, lockOf(thread)));
    } catch {
      // Sealed to other keys of ours, or not to us at all.
    }
  }
  return null;
}

/** The text inside and the keys it was signed with, or null if it is not exactly what `from` sealed for `me`. */
export async function open(purpose: Purpose, me: Reader, from: Known, envelope: string, thread?: Thread): Promise<{ text: string; keys: PublicEpoch } | null> {
  const parts = split(purpose, envelope);
  if (parts === null) return null;
  const signed = signedPart(purpose, from.uid, me.uid, thread, parts.body);
  for (const keys of from.keys) {
    if (!(await verify(keys.signPub, SIGN_PURPOSE, signed, parts.signature))) continue;
    const text = await decrypt(purpose, me, from.uid, parts, thread);
    return text === null ? null : { text, keys };
  }
  return null;
}

/**
 * For an acceptance only: we do not have the sender's keys yet, they are inside.
 * `read` pulls them out of the decrypted text and proves they belong to `from`.
 * The signature is then checked against them.
 */
export async function openIntroduction<T extends { keys: PublicEpoch }>(
  me: Reader,
  from: string,
  envelope: string,
  read: (text: string) => Promise<T | null>,
): Promise<T | null> {
  const parts = split("accept", envelope);
  const text = parts === null ? null : await decrypt("accept", me, from, parts);
  const found = text === null ? null : await read(text);
  if (parts === null || found === null) return null;
  const signed = signedPart("accept", from, me.uid, undefined, parts.body);
  return (await verify(found.keys.signPub, SIGN_PURPOSE, signed, parts.signature)) ? found : null;
}
