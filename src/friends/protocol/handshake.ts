/**
 * Becoming friends.
 *
 * Request: encrypted under a key derived from the ID that was typed, so only
 * someone who knows that ID can read or write one. Carries the sender's root key
 * and name. It does not carry the sender's own ID: whoever opens a request, or
 * steals the database and knows one ID, must not learn the next one from it.
 * Acceptance: sealed to the keys in the request. Carries the accepter's root key,
 * which must hash back to the ID that was typed. That check is what defeats a
 * server that swaps keys, and it is made by the client because the server must not
 * be trusted to.
 */
import type { Epoch } from "./account";
import { sign, uidOf, verify } from "./auth";
import { concat, fromBase64Url, randomBytes, toBase64Url, utf8, type Bytes } from "./bytes";
import { readKeysDoc, type PublicEpoch } from "./documents";
import { openIntroduction, pad, seal, unpad, type Reader } from "./envelope";
import { friendIdFor, SALT_BYTES } from "./friend-id";
import { PLAINTEXT_BYTES, REQUEST_TTL_DAYS } from "./limits";
import { fields, int, parseJson, token, type Fields } from "./shape";
import { IV_BYTES, PUBLIC_KEY_BYTES, REQUEST_BYTES, SIGNATURE_BYTES, TOKEN_CHARS } from "./sizes";
import { cleanName, type DisplayName } from "./text";

const REQUEST_PURPOSE = "doms-friends/v1/request";

/** The account speaking, with everything it shows a new friend. */
export interface Introducer {
  uid: string;
  rootPub: Bytes;
  keysDoc: string;
  epoch: Epoch;
  name: DisplayName;
}

/** What one person tells another about themselves, once. Every key here has been checked. */
export interface Introduction {
  uid: string;
  name: DisplayName;
  rootPub: Bytes;
  keysDoc: string;
  keys: PublicEpoch;
}

export interface FriendRequest extends Introduction {
  requestId: string;
}

async function readIntroduction(map: Fields): Promise<Introduction | null> {
  const rawName = map.get("name");
  const rawRoot = map.get("root");
  const keysDoc = map.get("keys");
  if (typeof rawName !== "string" || typeof rawRoot !== "string" || typeof keysDoc !== "string") return null;
  const name = cleanName(rawName);
  const rootPub = fromBase64Url(rawRoot, PUBLIC_KEY_BYTES);
  // Checks the root's signature, and that both keys are real points: a friend with
  // a key nothing can be sealed to would otherwise break sending to everyone.
  const keys = rootPub === null ? null : await readKeysDoc(rootPub, keysDoc);
  return name === null || rootPub === null || keys === null ? null : { uid: await uidOf(rootPub), name, rootPub, keysDoc, keys };
}

/** Requests and acceptances are both stale after the time a request may wait. */
function isFresh(day: number, today: number): boolean {
  return day <= today + 1 && day >= today - REQUEST_TTL_DAYS - 1;
}

function requestContext(tag: string, uid: string): Bytes {
  return utf8(`${REQUEST_PURPOSE}\n${tag}\n${uid}`);
}

export async function sealRequest(me: Introducer, to: { tag: string; requestKey: CryptoKey }, requestId: string, today: number): Promise<string> {
  const card = JSON.stringify({ v: 1, r: requestId, d: today, name: me.name, root: toBase64Url(me.rootPub), keys: me.keysDoc });
  const context = requestContext(to.tag, me.uid);
  // Sign the exact text and carry it as text, so there is nothing to re-encode.
  const signature = await sign(me.epoch.signKey, REQUEST_PURPOSE, concat(context, utf8(`\n${card}`)));
  const iv = randomBytes(IV_BYTES);
  const plain = pad(JSON.stringify([card, toBase64Url(signature)]), PLAINTEXT_BYTES);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: context }, to.requestKey, plain);
  return toBase64Url(concat(iv, new Uint8Array(ct)));
}

/** Null for anything not made by the holder of account `uid` for this ID. */
export async function openRequest(mine: { tag: string; requestKey: CryptoKey }, uid: string, box: string, today: number): Promise<FriendRequest | null> {
  const bytes = fromBase64Url(box, REQUEST_BYTES);
  if (bytes === null) return null;
  const context = requestContext(mine.tag, uid);
  let text: string;
  try {
    const params = { name: "AES-GCM", iv: bytes.slice(0, IV_BYTES), additionalData: context };
    text = unpad(new Uint8Array(await crypto.subtle.decrypt(params, mine.requestKey, bytes.slice(IV_BYTES))));
  } catch {
    return null;
  }
  const outer = parseJson(text, PLAINTEXT_BYTES);
  if (!Array.isArray(outer) || outer.length !== 2) return null;
  const [card, signature] = outer as readonly unknown[];
  if (typeof card !== "string" || typeof signature !== "string") return null;

  const map = fields(parseJson(card, PLAINTEXT_BYTES), ["v", "r", "d", "name", "root", "keys"]);
  if (map === null || map.get("v") !== 1) return null;
  const requestId = token(map.get("r"), TOKEN_CHARS);
  const day = int(map.get("d"), 0, 1_000_000);
  const sig = fromBase64Url(signature, SIGNATURE_BYTES);
  if (requestId === null || day === null || sig === null || !isFresh(day, today)) return null;
  const intro = await readIntroduction(map);
  if (intro === null || intro.uid !== uid) return null;
  if (!(await verify(intro.keys.signPub, REQUEST_PURPOSE, concat(context, utf8(`\n${card}`)), sig))) return null;
  return { ...intro, requestId };
}

export async function sealAcceptance(me: Introducer, salt: Bytes, request: Pick<FriendRequest, "uid" | "keys" | "requestId">, today: number): Promise<string> {
  const text = JSON.stringify({ v: 1, r: request.requestId, d: today, name: me.name, root: toBase64Url(me.rootPub), keys: me.keysDoc, salt: toBase64Url(salt) });
  return seal("accept", me, { uid: request.uid, boxPub: request.keys.boxPub }, text);
}

/**
 * Null unless the root key inside produces the very ID the user typed for this
 * request. `typedId` maps a request we sent to that ID.
 */
export async function openAcceptance(
  me: Reader,
  from: string,
  box: string,
  typedId: (requestId: string) => string | undefined,
  today: number,
): Promise<(Introduction & { requestId: string }) | null> {
  return openIntroduction(me, from, box, async (text) => {
    const map = fields(parseJson(text, PLAINTEXT_BYTES), ["v", "r", "d", "name", "root", "keys", "salt"]);
    if (map === null || map.get("v") !== 1) return null;
    const requestId = token(map.get("r"), TOKEN_CHARS);
    const day = int(map.get("d"), 0, 1_000_000);
    const rawSalt = map.get("salt");
    const salt = typeof rawSalt === "string" ? fromBase64Url(rawSalt, SALT_BYTES) : null;
    // Waiting for us to come online is not staleness, so only the future is refused.
    if (requestId === null || day === null || salt === null || day > today + 1) return null;
    const expected = typedId(requestId);
    const intro = expected === undefined ? null : await readIntroduction(map);
    if (intro === null || intro.uid !== from) return null;
    return (await friendIdFor(intro.rootPub, salt)) === expected ? { ...intro, requestId } : null;
  });
}
