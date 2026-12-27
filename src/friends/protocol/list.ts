/**
 * The list of friends, on its way out of this device and back in.
 *
 * Every signed-in device can write it, also one that was stolen, and the server can
 * hand back any version it ever had. So there are four rules. Each has one place,
 * in this file, and every path goes through it.
 *
 *  1. One way out: writeList. Every field has a cap, and the largest list there can
 *     be fits. Only fields we do not know are ever left out.
 *  2. One order: the keys it was sealed with, then `n`. Signing the others out makes
 *     new keys and starts at n = 1, so nothing written before that matters any more.
 *     Which keys is known from the key that opened it, never from what it says.
 *  3. Taking a list in never fails because of what is on it: takeIn. What was ended
 *     on either side is put together first, and then left out. An old or unreadable
 *     list changes nothing here, and ours is written back over it.
 *  4. Only the newest key opens a list: openList.
 */
import type { Epoch } from "./account";
import { fromBase64Url, utf8, type Bytes } from "./bytes";
import { friendIdFor, SALT_BYTES } from "./friend-id";
import { MAX_OVER, readPeople, writePeople, type Over, type People } from "./people";
import { PEOPLE_BYTES } from "./sizes";
import { openShared, sealShared } from "./vault";

/** Nobody makes more changes than this between two looks at the list. */
const MAX_JUMP = 1_000_000;

const fits = (people: People): boolean => utf8(JSON.stringify(writePeople(people))).length < PEOPLE_BYTES;

/** Gives back what was really written, which is what this device has to go on with. */
export async function writeList(epoch: Epoch, uid: string, people: People): Promise<{ people: People; blob: string }> {
  const out = fits(people) ? people : { ...people, extra: {} };
  return { people: out, blob: await sealShared(epoch, uid, "people", writePeople(out), PEOPLE_BYTES) };
}

/** `newest`: a phone that was signed out still has the keys before it. */
export async function openList(newest: Epoch, uid: string, blob: string): Promise<People | "newer" | null> {
  return readPeople(await openShared([newest], uid, "people", blob, PEOPLE_BYTES));
}

/** An ID is made from the root key and the salt. One that is not would be dead, or somebody else's. */
export async function idFits(rootPub: Bytes, people: People): Promise<boolean> {
  const salt = fromBase64Url(people.salt, SALT_BYTES);
  return salt !== null && (await friendIdFor(rootPub, salt)) === people.friendId;
}

/** What two copies of the same list have in common. */
const gist = (people: People): string => JSON.stringify(writePeople({ ...people, devices: [], over: [], extra: {} }));

/** Ours last, so ours stay when there is no room for all. */
export function addOver(theirs: readonly Over[], ours: readonly Over[]): Over[] {
  const same = (one: Over, other: Over): boolean => one.uid === other.uid && one.id === other.id;
  return [...theirs.filter((item) => !ours.some((own) => same(own, item))), ...ours].slice(-MAX_OVER);
}

export interface Taken {
  people: People;
  /** What the server has is not this. It has to be written back. */
  differs: boolean;
}

/**
 * `next` came from the server, null if it made no sense. `keys` says whether it was
 * sealed with newer keys than `mine`, which decides alone. With the same keys the
 * higher number wins.
 */
export async function takeIn(mine: People, next: People | null, keys: "same" | "newer" | "older", rootPub: Bytes): Promise<Taken> {
  if (next === null || keys === "older") return { people: mine, differs: true };
  const over = addOver(next.over, mine.over);
  const ended = new Set(over.map((item) => item.id));
  /** Before the choice, because it holds for whichever list wins. */
  const without = (people: People): People => ({
    ...people,
    friends: people.friends.filter((friend) => !ended.has(friend.via)),
    outgoing: people.outgoing.filter((item) => !ended.has(item.requestId)),
    over,
  });
  // The same number with something else on it: the server kept a change back, or led two devices different ways.
  const isOld = next.n < mine.n || next.n > mine.n + MAX_JUMP || (next.n === mine.n && gist(next) !== gist(mine));
  // Every change counts one further, writing it back as well. So two devices never go on replacing each other's list.
  if (keys === "same" && isOld) return { people: without(mine), differs: true };
  // The same friendship with other keys behind it would be somebody else under that name.
  const friends = next.friends.map((friend) => mine.friends.find((known) => known.via === friend.via && known.root !== friend.root) ?? friend);
  const sameId = next.friendId === mine.friendId && next.salt === mine.salt;
  const id = sameId || (await idFits(rootPub, next)) ? {} : { friendId: mine.friendId, salt: mine.salt };
  const people = without({ ...next, ...id, friends });
  return { people, differs: gist(people) !== gist(next) };
}

/** Did somebody the user turned away afterwards answer something asked before? Then it is too late. */
export const cameTooLate = (people: People, uid: string, askedAt: number): boolean => people.over.some((item) => item.uid === uid && item.at >= askedAt);
