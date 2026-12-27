/**
 * The friend ID: a short fingerprint of a person's root key, which vouches for all
 * their other keys.
 *
 * Two slow hashes, for two different attackers:
 *  1. root key + salt -> ID. Stops anyone finding another key that produces your ID.
 *  2. ID -> tag + request key. The server routes by the tag and never sees the
 *     ID, so it cannot list IDs, send requests, or read who is asking whom.
 */
import { concat, sha256, toBase64Url, utf8, type Bytes } from "./bytes";
import { encodeCode, parseCode } from "./crockford";
import { ID_ROUNDS } from "./limits";

export const FRIEND_ID_CHARS = 15;
export const SALT_BYTES = 16;

export function parseFriendId(input: string): string | null {
  return parseCode(input, FRIEND_ID_CHARS);
}

async function stretch(secret: Bytes, salt: Bytes): Promise<Bytes> {
  const key = await crypto.subtle.importKey("raw", secret, "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: ID_ROUNDS },
    key,
    256,
  );
  return new Uint8Array(bits);
}

export async function friendIdFor(rootPub: Bytes, salt: Bytes): Promise<string> {
  const keys = await sha256(concat(utf8("doms-friends/v1/keys"), rootPub));
  return encodeCode(await stretch(keys, concat(utf8("doms-friends/v1/id"), salt)), FRIEND_ID_CHARS);
}

export interface IdSecrets {
  /** What the server routes by. */
  tag: string;
  /** Encrypts a friend request, so only someone who knows the ID can read it. */
  requestKey: CryptoKey;
}

/** `friendId` must already be canonical, i.e. come out of parseFriendId. */
export async function idSecrets(friendId: string): Promise<IdSecrets> {
  const master = await stretch(utf8(friendId), utf8("doms-friends/v1/route"));
  const key = await crypto.subtle.importKey("raw", master, "HKDF", false, ["deriveBits", "deriveKey"]);
  const derive = (use: string): HkdfParams => ({
    name: "HKDF",
    hash: "SHA-256",
    salt: utf8("doms-friends/v1/friend-id"),
    info: utf8(`doms-friends/v1/${use}`),
  });
  const tag = await crypto.subtle.deriveBits(derive("tag"), key, 256);
  const requestKey = await crypto.subtle.deriveKey(
    derive("request"),
    key,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  return { tag: toBase64Url(new Uint8Array(tag)), requestKey };
}

/**
 * What an `obsidian://doms?...&id=...` link may do: hand back an ID to put in the
 * add box. It has no way to reach the network, on purpose. Opening a link must
 * never send anything. An invite is recognised by its id alone, because Obsidian
 * overwrites `action` with the name of the plugin's own handler.
 */
export function friendIdFromLink(params: Readonly<Record<string, unknown>>): string | null {
  return typeof params.id === "string" ? parseFriendId(params.id) : null;
}

export function inviteLink(friendId: string): string {
  return `https://doms.fans/add#${friendId}`;
}
