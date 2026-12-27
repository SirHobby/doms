/**
 * What the server keeps for the owner and cannot read.
 *
 * The backup: the root key, the epochs and the list of devices. Only the recovery
 * code opens it, and the code is the same for the life of the account. A new one
 * would not help: whoever saw the old one may already have the root key.
 * Shared: who the owner's friends are, and one entry per post. Every device of
 * theirs opens it, with a key that changes when the other devices are signed out.
 */
import type { Epoch, RawEpoch } from "./account";
import { concat, fromBase64Url, randomBytes, toBase64Url, utf8, type Bytes } from "./bytes";
import { placeOf, type DeviceList } from "./documents";
import { pad, unpad } from "./envelope";
import { DEVICE_CAP, MAX_EPOCH } from "./limits";
import { int, list, parseJson, token } from "./shape";
import { IV_BYTES, NAME_CHARS, TAG_BYTES, VAULT_BYTES } from "./sizes";

async function lock(key: CryptoKey, about: string, text: string, size: number): Promise<string> {
  const iv = randomBytes(IV_BYTES);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: utf8(about) }, key, pad(text, size));
  return toBase64Url(concat(iv, new Uint8Array(ct)));
}

async function unlock(key: CryptoKey, about: string, blob: string, size: number): Promise<string | null> {
  const bytes: Bytes | null = fromBase64Url(blob, IV_BYTES + size + TAG_BYTES);
  if (bytes === null) return null;
  try {
    const params = { name: "AES-GCM", iv: bytes.slice(0, IV_BYTES), additionalData: utf8(about) };
    return unpad(new Uint8Array(await crypto.subtle.decrypt(params, key, bytes.slice(IV_BYTES))));
  } catch {
    return null;
  }
}

// --- the backup -------------------------------------------------------------------------

export interface CodeSecrets {
  /** Shown to the server to fetch the backup. Only ever sent then, and never stored. */
  opener: string;
  /** Where the backup is: a hash of the opener. This one is on the disk while an account is made. Nobody can fetch anything with it. */
  place: string;
  key: CryptoKey;
}

/** `code` must be canonical, i.e. from newRecoveryCode or parseRecoveryCode. 135 random bits, so no stretching. */
export async function codeSecrets(code: string): Promise<CodeSecrets> {
  const master = await crypto.subtle.importKey("raw", utf8(code), "HKDF", false, ["deriveBits"]);
  const bits = async (use: string): Promise<Bytes> => {
    const params = { name: "HKDF", hash: "SHA-256", salt: utf8("doms-friends/v1/recovery"), info: utf8(use) };
    return new Uint8Array(await crypto.subtle.deriveBits(params, master, 256));
  };
  const opener = toBase64Url(await bits("locator"));
  return {
    opener,
    place: await placeOf(opener),
    key: await crypto.subtle.importKey("raw", await bits("vault"), "AES-GCM", false, ["encrypt", "decrypt"]),
  };
}

/** Newest first. Older ones read what was sealed before a change. */
export const KEPT_EPOCHS = 6;

export interface Backup {
  root: JsonWebKey;
  epochs: RawEpoch[];
  devices: DeviceList;
  /** What the owner was called then. Only used if nothing is left of the list of friends. */
  name: string;
}

export function sealBackup(secrets: CodeSecrets, { root, epochs, devices, name }: Backup): Promise<string> {
  const pick = ({ x, y, d }: JsonWebKey): unknown => [x, y, d];
  const text = JSON.stringify({
    v: 1,
    min: 1,
    r: pick(root),
    e: epochs.slice(0, KEPT_EPOCHS).map((epoch) => [epoch.epoch, epoch.before, epoch.day, pick(epoch.sign), pick(epoch.box), epoch.state]),
    d: [devices.version, devices.devices],
    a: name,
  });
  return lock(secrets.key, "backup", text, VAULT_BYTES);
}

function readJwk(value: unknown): JsonWebKey | null {
  const [x, y, d] = list(value, 3) ?? [];
  if (typeof x !== "string" || typeof y !== "string" || typeof d !== "string") return null;
  return { kty: "EC", crv: "P-256", x, y, d };
}

/** "newer" if a later version of the app wrote something this one must not touch. */
export async function openBackup(secrets: CodeSecrets, blob: string): Promise<Backup | "newer" | null> {
  const text = await unlock(secrets.key, "backup", blob, VAULT_BYTES);
  const value = text === null ? null : parseJson(text, VAULT_BYTES);
  if (typeof value !== "object" || value === null) return null;
  const map = new Map<string, unknown>(Object.entries(value));
  if (map.get("min") !== 1) return "newer";
  const root = readJwk(map.get("r"));
  const epochs: RawEpoch[] = [];
  for (const entry of list(map.get("e"), 20) ?? []) {
    const [number, rawBefore, from, signRaw, boxRaw, state] = list(entry, 10) ?? [];
    const signJwk = readJwk(signRaw);
    const boxJwk = readJwk(boxRaw);
    const epoch = int(number, 1, MAX_EPOCH);
    const before = int(rawBefore, 0, MAX_EPOCH);
    const day = int(from, 0, 1_000_000);
    if (signJwk === null || boxJwk === null || epoch === null || before === null || day === null || typeof state !== "string") return null;
    epochs.push({ epoch, before, day, sign: signJwk, box: boxJwk, state });
  }
  const [rawVersion, rawDevices] = list(map.get("d"), 2) ?? [];
  const version = int(rawVersion, 1, 1_000_000);
  const devices = (list(rawDevices, DEVICE_CAP) ?? []).flatMap((id) => token(id, NAME_CHARS) ?? []);
  const name = map.get("a");
  if (root === null || version === null || epochs.length === 0 || typeof name !== "string") return null;
  return { root, epochs, devices: { version, devices }, name };
}

// --- shared between the owner's devices ---------------------------------------------------

const about = (uid: string, epoch: number, name: string): string => `shared\n${uid}\n${epoch}\n${name}`;

/** `name` says which thing it is, so the server cannot hand back one in place of another. */
export function sealShared(epoch: Epoch, uid: string, name: string, content: unknown, size: number): Promise<string> {
  return lock(epoch.stateKey, about(uid, epoch.epoch, name), JSON.stringify(content), size);
}

export async function openShared(epochs: readonly Epoch[], uid: string, name: string, blob: string, size: number): Promise<unknown> {
  for (const epoch of epochs) {
    const text = await unlock(epoch.stateKey, about(uid, epoch.epoch, name), blob, size);
    if (text !== null) return parseJson(text, size);
  }
  return null;
}
