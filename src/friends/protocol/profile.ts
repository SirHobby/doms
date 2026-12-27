/**
 * Name and picture, changeable at any time, newest wins.
 *
 * The picture is too big to seal 15 times, so it is encrypted once under its own
 * random key. The key and the hash of the encrypted bytes travel inside each
 * friend's sealed, signed profile. The hash makes the signature cover the picture.
 */
import { concat, fromBase64Url, randomBytes, sha256, toBase64Url, type Bytes } from "./bytes";
import { padBytes, unpadBytes } from "./envelope";
import { isPlainJpeg } from "./jpeg";
import { fields, int, token, type Fields } from "./shape";
import { IV_BYTES, NAME_CHARS, PICTURE_BLOB_BYTES, PICTURE_PADDED_BYTES } from "./sizes";
import { cleanName, type DisplayName } from "./text";

const KEY_BYTES = 32;

export interface PictureRef {
  key: string;
  hash: string;
}

async function pictureKey(key: Bytes, use: "encrypt" | "decrypt"): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", key, "AES-GCM", false, [use]);
}

export async function sealPicture(jpeg: Bytes): Promise<{ ref: PictureRef; blob: string }> {
  const key = randomBytes(KEY_BYTES);
  const iv = randomBytes(IV_BYTES);
  const padded = padBytes(jpeg, PICTURE_PADDED_BYTES);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await pictureKey(key, "encrypt"), padded);
  const bytes = concat(iv, new Uint8Array(ct));
  return { ref: { key: toBase64Url(key), hash: toBase64Url(await sha256(bytes)) }, blob: toBase64Url(bytes) };
}

/** Null unless these are the very bytes the friend signed for, and a plain JPEG. */
export async function openPicture(ref: PictureRef, blob: string): Promise<Bytes | null> {
  const bytes = fromBase64Url(blob, PICTURE_BLOB_BYTES);
  const key = fromBase64Url(ref.key, KEY_BYTES);
  if (bytes === null || key === null || toBase64Url(await sha256(bytes)) !== ref.hash) return null;
  try {
    const params = { name: "AES-GCM", iv: bytes.slice(0, IV_BYTES) };
    const padded = await crypto.subtle.decrypt(params, await pictureKey(key, "decrypt"), bytes.slice(IV_BYTES));
    const jpeg = unpadBytes(new Uint8Array(padded));
    return isPlainJpeg(jpeg) ? jpeg : null;
  } catch {
    return null;
  }
}

/**
 * The next number after `last`, for things where the newest wins. Holds the day and
 * a count. Not a time: a friend's app could read to the second when you changed
 * something, and not a plain count, which would say how often you ever did.
 */
export function versionAfter(last: number, today: number): number {
  return Math.max(last + 1, today * 1000);
}

/**
 * The newest number taken, and the keys that signed it. Numbers start over with every
 * set of keys. Otherwise whoever had the old ones, perhaps with a stolen phone, could
 * leave a number behind that nothing of the owner's ever gets past.
 */
export interface Newest {
  epoch: number;
  version: number;
}

export const isNewer = (known: Newest, epoch: number, version: number): boolean => epoch !== known.epoch || version > known.version;

export interface Profile {
  /** Always going up. A lower one is a replay. See versionAfter. */
  version: number;
  name: DisplayName;
  picture: PictureRef | null;
}

export function readPictureRef(value: unknown): PictureRef | null {
  const map: Fields | null = fields(value, ["k", "h"]);
  const key = token(map?.get("k"), NAME_CHARS);
  const hash = token(map?.get("h"), NAME_CHARS);
  return key === null || hash === null ? null : { key, hash };
}

export function encodeProfile(profile: Profile): unknown {
  const { version, name, picture } = profile;
  return { n: version, name, ...(picture === null ? {} : { pic: { k: picture.key, h: picture.hash } }) };
}

export function readProfile(value: unknown): Profile | "name_rejected" | null {
  const map = fields(value, ["n", "name"], ["pic"]);
  const version = int(map?.get("n"), 1, Number.MAX_SAFE_INTEGER);
  const raw = map?.get("name");
  if (map === null || version === null || typeof raw !== "string") return null;
  const picture = map.has("pic") ? readPictureRef(map.get("pic")) : null;
  if (map.has("pic") && picture === null) return null;
  const name = cleanName(raw);
  return name === null ? "name_rejected" : { version, name, picture };
}
