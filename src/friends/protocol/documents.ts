/**
 * The two short documents that carry the root key's word: KeysDoc, for friends, and
 * DevicesDoc, for the server. Both are plain text with one legal spelling.
 *
 * Shared with the server, so nothing in here can encrypt, decrypt or make a key.
 */
import { ECDSA, sign, uidOf, verify } from "./auth";
import { fromBase64Url, sha256, toBase64Url, utf8, type Bytes } from "./bytes";
import { DEVICE_CAP } from "./limits";
import { NAME_CHARS, PUBLIC_KEY_BYTES, PUBLIC_KEY_CHARS, SIGNATURE_BYTES, SIGNATURE_CHARS } from "./sizes";

const KEYS_PURPOSE = "doms-friends/v1/keys-doc";
const DEVICES_PURPOSE = "doms-friends/v1/devices-doc";

/** What friends know about someone's keys at one point in time. */
export interface PublicEpoch {
  /** Higher is newer. See nextEpoch. */
  epoch: number;
  /** The one it replaced, 0 for the first. Numbers have gaps, and one of them may have been kept from us. */
  before: number;
  /** The day it began. Older keys are not believed about anything later. */
  day: number;
  signPub: Bytes;
  boxPub: Bytes;
}

/**
 * The number of new keys. It has the day in it, so keys made from an old backup are
 * still newer than any that friends have seen, unless that was on the same day. Not
 * the minute: friends would see when somebody signed a phone out.
 */
export const nextEpoch = (today: number, known: number): number => Math.max(today * 100, known + 1);

/** Rejects bytes that are the right length but not a point on the curve. */
export async function isPublicKey(bytes: Bytes, kind: "sign" | "box"): Promise<boolean> {
  try {
    await (kind === "sign"
      ? crypto.subtle.importKey("raw", bytes, ECDSA, false, ["verify"])
      : crypto.subtle.importKey("raw", bytes, { name: "ECDH", namedCurve: "P-256" }, false, []));
    return true;
  } catch {
    return false;
  }
}

const NUMBER = "(0|[1-9][0-9]{0,6})";
const KEYS_SHAPE = new RegExp(`^${NUMBER}\\.${NUMBER}\\.${NUMBER}\\.([\\w-]{${PUBLIC_KEY_CHARS}})\\.([\\w-]{${PUBLIC_KEY_CHARS}})\\.([\\w-]{${SIGNATURE_CHARS}})$`);
const DEVICES_SHAPE = new RegExp(`^${NUMBER}\\.([\\w-]{${NAME_CHARS}}(?:,[\\w-]{${NAME_CHARS}}){0,${DEVICE_CAP - 1}})\\.([\\w-]{${SIGNATURE_CHARS}})$`);

async function vouch(rootKey: CryptoKey, uid: string, purpose: string, text: string): Promise<string> {
  return `${text}.${toBase64Url(await sign(rootKey, purpose, utf8(`${uid}\n${text}`)))}`;
}

async function vouched(rootPub: Bytes, purpose: string, text: string, signature: string): Promise<boolean> {
  const bytes = fromBase64Url(signature, SIGNATURE_BYTES);
  return bytes !== null && (await verify(rootPub, purpose, utf8(`${await uidOf(rootPub)}\n${text}`), bytes));
}

export function writeKeysDoc(rootKey: CryptoKey, uid: string, keys: PublicEpoch): Promise<string> {
  return vouch(rootKey, uid, KEYS_PURPOSE, `${keys.epoch}.${keys.before}.${keys.day}.${toBase64Url(keys.signPub)}.${toBase64Url(keys.boxPub)}`);
}

/** Null unless this root signed it and both keys are real ones. */
export async function readKeysDoc(rootPub: Bytes, doc: string): Promise<PublicEpoch | null> {
  const parts = KEYS_SHAPE.exec(doc);
  if (parts === null) return null;
  const [, epoch = "", before = "", day = "", signText = "", boxText = "", signature = ""] = parts;
  const signPub = fromBase64Url(signText, PUBLIC_KEY_BYTES);
  const boxPub = fromBase64Url(boxText, PUBLIC_KEY_BYTES);
  if (signPub === null || boxPub === null) return null;
  if (!(await vouched(rootPub, KEYS_PURPOSE, doc.slice(0, -signature.length - 1), signature))) return null;
  if (!(await isPublicKey(signPub, "sign")) || !(await isPublicKey(boxPub, "box"))) return null;
  return { epoch: Number(epoch), before: Number(before), day: Number(day), signPub, boxPub };
}

export interface DeviceList {
  version: number;
  devices: string[];
}

export function writeDevicesDoc(rootKey: CryptoKey, uid: string, { version, devices }: DeviceList): Promise<string> {
  return vouch(rootKey, uid, DEVICES_PURPOSE, `${version}.${devices.join(",")}`);
}

export async function readDevicesDoc(rootPub: Bytes, doc: string): Promise<DeviceList | null> {
  const parts = DEVICES_SHAPE.exec(doc);
  if (parts === null) return null;
  const [, version = "", names = "", signature = ""] = parts;
  if (!(await vouched(rootPub, DEVICES_PURPOSE, doc.slice(0, -signature.length - 1), signature))) return null;
  const devices = names.split(",");
  return new Set(devices).size === devices.length ? { version: Number(version), devices } : null;
}

/**
 * Where the server keeps a backup: a hash of what the recovery code gives to fetch it.
 * The server works it out as well. So anyone who only knows the place asks for something
 * that is not there, and uses up none of the owner's fetches.
 */
export async function placeOf(opener: string): Promise<string> {
  return toBase64Url(await sha256(utf8(`doms-friends/v1/place\n${opener}`)));
}
