/**
 * What all of one person's devices agree on: who they are, who their friends are
 * and whom they asked. One encrypted document. The server swaps it only for one that
 * was made from the version it has, so two devices never overwrite each other.
 *
 * How it is written, compared and taken over is in list.ts, and nowhere else.
 */
import { uidOf } from "./auth";
import { fromBase64Url } from "./bytes";
import { parseFriendId, SALT_BYTES } from "./friend-id";
import { DEVICE_CAP, FRIEND_CAP } from "./limits";
import { readPictureRef, type PictureRef } from "./profile";
import { int, list, oneOf, token } from "./shape";
import { NAME_CHARS, PUBLIC_KEY_BYTES, TOKEN_CHARS } from "./sizes";
import { cleanName, type DisplayName } from "./text";

type Loose = Readonly<Record<string, unknown>>;

export interface Friend {
  uid: string;
  root: string;
  /** The request that made you friends. Meeting again gives a new one, which is how an old "unfriend" is told apart. */
  via: string;
  /** What they were called when you connected. Never changes. */
  firstName: DisplayName;
  /** What *you* call them. When set, show this and nothing of theirs. */
  label: DisplayName | null;
  /** The day you connected, since 1970. */
  since: number;
  /** Where their requests arrive, if you typed their ID. Empty if they asked you: nobody can check what they would say. */
  tag: string;
}

export interface Outgoing {
  requestId: string;
  friendId: string;
  tag: string;
  day: number;
  /** The number of the list it was written on. Says what came first. */
  at: number;
}

export const DEVICE_KINDS = ["computer", "phone", "tablet"] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];

/**
 * Something the user ended. `id` is the friendship's `via` or the number of a request
 * that was taken back, and never lives again. Empty if there was none. `uid` is who
 * it was with, empty if that is not known. `at` is the number of the list it was
 * written on: an answer from them to something asked before that comes too late.
 */
export interface Over {
  uid: string;
  id: string;
  at: number;
}

/** With 15 friends, 15 requests, 5 devices and the longest names, a list with this many still fits. */
export const MAX_OVER = 70;

export interface People {
  n: number;
  name: DisplayName;
  friendId: string;
  salt: string;
  picture: PictureRef | null;
  /** 0 until the name or picture is first changed. Friends already know the first name. */
  profile: number;
  friends: Friend[];
  outgoing: Outgoing[];
  devices: { id: string; kind: DeviceKind }[];
  /** The account has shared a workout before, so the next one is not its first. */
  shared: boolean;
  /** What the user ended. Only Unfriend, Decline and Cancel write here, never a failure and never the server. Starts empty with new keys. */
  over: Over[];
  /** Fields from a newer version, carried along for it. */
  extra: Loose;
}

/** A copy to change, so a change the server refuses never happened here. */
export const copyPeople = (people: People): People => ({
  ...people,
  friends: people.friends.map((friend) => ({ ...friend })),
  outgoing: [...people.outgoing],
  devices: [...people.devices],
});

const KNOWN_FIELDS = ["v", "min", "n", "a", "i", "s", "p", "pv", "f", "o", "d", "w", "e"];

export function writePeople(people: People): Loose {
  return {
    ...people.extra,
    v: 1,
    min: 1,
    n: people.n,
    a: people.name,
    i: people.friendId,
    s: people.salt,
    p: people.picture === null ? null : { k: people.picture.key, h: people.picture.hash },
    pv: people.profile,
    f: people.friends.map((friend) => [friend.root, friend.via, friend.firstName, friend.label, friend.since, friend.tag]),
    o: people.outgoing.map((item) => [item.requestId, item.friendId, item.tag, item.day, item.at]),
    d: people.devices.map((device) => [device.id, device.kind]),
    w: people.shared,
    e: people.over.map((item) => [item.uid, item.id, item.at]),
  };
}

const nameOf = (value: unknown): DisplayName | null => (typeof value === "string" ? cleanName(value) : null);

async function readFriend([root, rawVia, rawName, rawLabel, rawSince, rawTag]: readonly unknown[]): Promise<Friend | null> {
  const rootPub = typeof root === "string" ? fromBase64Url(root, PUBLIC_KEY_BYTES) : null;
  const via = token(rawVia, TOKEN_CHARS);
  const firstName = nameOf(rawName);
  const since = int(rawSince, 0, 1_000_000);
  const tag = rawTag === "" ? "" : token(rawTag, NAME_CHARS);
  if (typeof root !== "string" || rootPub === null || via === null || firstName === null || since === null || tag === null) return null;
  const label = nameOf(rawLabel);
  return label === null && rawLabel !== null ? null : { uid: await uidOf(rootPub), root, via, firstName, label, since, tag };
}

/** Null if any one of them cannot be read. */
async function readAll<T>(value: unknown, max: number, read: (entry: readonly unknown[]) => T | null | Promise<T | null>): Promise<T[] | null> {
  const entries = list(value, max);
  if (entries === null) return null;
  const out: T[] = [];
  for (const entry of entries) {
    const parts = list(entry, 20);
    const item = parts === null ? null : await read(parts);
    if (item === null) return null;
    out.push(item);
  }
  return out;
}

function readOutgoing([rawRequest, rawFriend, rawTag, rawDay, rawAt]: readonly unknown[]): Outgoing | null {
  const requestId = token(rawRequest, TOKEN_CHARS);
  const friendId = typeof rawFriend === "string" ? parseFriendId(rawFriend) : null;
  const tag = token(rawTag, NAME_CHARS);
  const day = int(rawDay, 0, 1_000_000);
  const at = int(rawAt, 0, Number.MAX_SAFE_INTEGER);
  return requestId === null || friendId === null || tag === null || day === null || at === null ? null : { requestId, friendId, tag, day, at };
}

function readOver([rawUid, rawId, rawAt]: readonly unknown[]): Over | null {
  const uid = rawUid === "" ? "" : token(rawUid, NAME_CHARS);
  const id = rawId === "" ? "" : token(rawId, TOKEN_CHARS);
  const at = int(rawAt, 0, Number.MAX_SAFE_INTEGER);
  return uid === null || id === null || at === null ? null : { uid, id, at };
}

function readDevice([rawId, rawKind]: readonly unknown[]): People["devices"][number] | null {
  const id = token(rawId, NAME_CHARS);
  const kind = oneOf(rawKind, DEVICE_KINDS);
  return id === null || kind === null ? null : { id, kind };
}

/**
 * Only our own devices can have written this, so anything in it that makes no sense
 * comes from a later version: "newer". Leaving out just the odd entry would be
 * worse. The next change would then delete that friend for good, without a word.
 */
export async function readPeople(value: unknown): Promise<People | "newer" | null> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const map = new Map<string, unknown>(Object.entries(value));
  const n = int(map.get("n"), 1, 2 ** 40);
  const name = nameOf(map.get("a"));
  const rawId = map.get("i");
  const friendId = typeof rawId === "string" ? parseFriendId(rawId) : null;
  const salt = map.get("s");
  const profile = int(map.get("pv"), 0, Number.MAX_SAFE_INTEGER);
  const picture = readPictureRef(map.get("p"));
  const friends = await readAll(map.get("f"), FRIEND_CAP, readFriend);
  const outgoing = await readAll(map.get("o"), FRIEND_CAP, readOutgoing);
  const devices = await readAll(map.get("d"), DEVICE_CAP, readDevice);
  const over = await readAll(map.get("e"), MAX_OVER, readOver);
  if (map.get("min") !== 1) return "newer";
  // No honest device counts that far, and nobody could count on from there.
  if (n === null) return null;
  if (name === null || friendId === null || profile === null) return "newer";
  if (typeof salt !== "string" || fromBase64Url(salt, SALT_BYTES) === null || (picture === null && map.get("p") !== null)) return "newer";
  if (friends === null || outgoing === null || devices === null || over === null) return "newer";
  return {
    n,
    name,
    friendId,
    salt,
    picture,
    // Leaves room to count on from.
    profile: Math.min(profile, 2 ** 50),
    friends,
    outgoing,
    devices,
    shared: map.get("w") === true,
    over,
    extra: Object.fromEntries([...map].filter(([key]) => !KNOWN_FIELDS.includes(key))),
  };
}
