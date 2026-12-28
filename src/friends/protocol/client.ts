/**
 * The Friends client: everything the plugin needs, with the network, the clock
 * and storage passed in.
 *
 * Trusts the server for delivery and nothing else. Who is a friend is decided by
 * `people`, which only this account's own devices can write. The server can take
 * someone off it, never put someone on.
 *
 * Two habits run through all of it. Whatever the user did is written down here
 * before the server hears of it, so a lost answer loses nothing. And whatever goes
 * to friends names the version of `people` it was made from, so a device that was
 * away is told to read first, and cannot write to someone who is no longer there.
 */
import {
  loadEpoch,
  loadRoot,
  makeDevice,
  makeEpoch,
  makeRoot,
  type Epoch,
} from "./account";
import { dayOf, deviceOf, doWork, safetyNumber, sign, uidOf, verify } from "./auth";
import { fromBase64Url, randomBytes, sha256, toBase64Url, utf8, type Bytes } from "./bytes";
import type { Cabinet, KeyRing } from "./cabinet";
import { parseRecoveryCode } from "./crockford";
import { readKeysDoc, writeDevicesDoc, writeKeysDoc, type DeviceList, type PublicEpoch, nextEpoch } from "./documents";
import { fits, open, seal, type Known, type Purpose, type Reader, type Thread, type Writer } from "./envelope";
import { FriendsError, isCode, type Code } from "./errors";
import { friendIdFor, idSecrets, parseFriendId, SALT_BYTES, type IdSecrets } from "./friend-id";
import { openAcceptance, openRequest, sealAcceptance, sealRequest, type FriendRequest, type Introducer } from "./handshake";
import { isPlainJpeg } from "./jpeg";
import { DEVICE_CAP, FRIEND_CAP, MAX_ITEMS, MAX_POW_BITS, MINUTE_MS, PLAINTEXT_BYTES, POST_TTL_DAYS, REQUEST_TTL_DAYS, STALE_DAYS, MAX_EPOCH } from "./limits";
import { checkServer, Link, WireFailure, type CallOptions, type LinkOptions } from "./link";
import { newKnowledge, newLocal, newStream, readLocal, writeLocal, type Ended, type GivenUp, type Knowledge, type Local, type Note, type OwnPost } from "./local";
import { keysCover, noteFits, openNote, sealNote, type NoteContent, type NoteKind } from "./notes";
import { buildQuote, encodePayload, MAX_COUNTER, privateNames, readPayload, sendable, type BodyPart, type CardPayload, type Highlight, type IsPrivate, type LiftSets, type PostPayload, type QuotePayload, type SharedSets, type SharedTemplate, type StreakPayload, type Unit, type WorkoutPayload } from "./payload";
import { addOver, cameTooLate, idFits, openList, takeIn, writeList } from "./list";
import { copyPeople, readPeople, writePeople, type DeviceKind, type Friend, type Outgoing, type People } from "./people";
import { encodeProfile, isNewer, openPicture, readProfile, sealPicture, versionAfter } from "./profile";
import { admit, excuse, MAX_STREAM, missingCount } from "./replay";
import { selfCheck } from "./selfcheck";
import { fields, int, list, parseJson, token, type Fields } from "./shape";
import { ENVELOPE_CHARS, NAME_CHARS, PEOPLE_BYTES, PEOPLE_CHARS, PICTURE_CHARS, PUBLIC_KEY_BYTES, RECORD_BYTES, RECORD_CHARS, REQUEST_CHARS, SMALL_ENVELOPE_CHARS, TOKEN_CHARS, VAULT_CHARS } from "./sizes";
import { cleanName, cleanText, FriendText, isEmoji, nameSkeleton, REPLY_LIMITS, type DisplayName } from "./text";
import { codeSecrets, KEPT_EPOCHS, openBackup, openShared, sealBackup, sealShared, type Backup, type CodeSecrets } from "./vault";
import { PARTS, type Ending, type Op, type Part } from "./wire";

const MAX_LATER = 50;
const MAX_WAITING = 20;
const MAX_REFUSED = 100;
const MAX_PAGES = 12;
const MAX_CLEARED = 20;
/** Enough of an account name to tell 15 friends apart, and short enough to fit 15 in a record. */
const SHORT_UID = 10;

export interface ClientOptions extends LinkOptions {
  cabinet: Cabinet;
  /** Shown in your own list of devices. */
  kind: DeviceKind;
  /** The plugin's whole list of body parts. Its rehab section is what publish() holds back. */
  bodyParts: readonly BodyPart[];
}

/** One friend, as a screen should show them. */
export interface Person {
  uid: string;
  /** Your own label if you set one, otherwise their name. */
  shown: DisplayName;
  /** Set when it differs from `shown`. */
  callsThemselves: DisplayName | null;
  /** Their name on the day you connected, if they have changed it since. */
  wasCalled: DisplayName | null;
  /** The name you last saw, until sawRename(). */
  renamedFrom: DisplayName | null;
  since: number;
  /** Someone else on your list, or you, has a name that looks the same. Say so. */
  lookalike: boolean;
  /** Nothing can be sealed to them. They can only be let go. Nobody else is affected. */
  unreachable: boolean;
}

/** Someone in the feed: a friend, or you. Never a stranger, because strangers' words are never shown. */
export type Author = Person | "me";

export interface ReplyView {
  id: string;
  by: Author;
  /** Milliseconds, to the minute. 0 when it could not be read. */
  at: number;
  /** Null when it could not be opened. Only on your own posts, because only you can remove it there. */
  text: FriendText | null;
  /** Yours, or on your post. */
  canRemove: boolean;
}

/** A workout with everything a person may have typed wrapped, so it can only be shown as text. */
export interface WorkoutView {
  kind: "workout";
  date: string;
  template: SharedTemplate;
  name: FriendText | null;
  sets: SharedSets;
  own: { name: FriendText; sets: number }[];
  activities: { name: FriendText; minutes: number | null }[];
  lifts: readonly LiftSets[];
  unit: Unit;
  minutes: number | null;
  highlight: Highlight | null;
}

export interface PostView {
  id: string;
  /** Account name of whoever posted it, for reply() and react(). */
  owner: string;
  by: Author;
  /** Milliseconds, to the minute. When it was posted. */
  at: number;
  post: WorkoutView | StreakPayload | { kind: "quote"; text: FriendText; credit: FriendText | null };
  /** Yours, and the server has not confirmed it. */
  waiting: boolean;
  repliesOpen: boolean;
  replies: ReplyView[];
  reactions: { id: string; by: Author; emoji: string }[];
}

export interface Problem {
  code: Extract<Code, "post_unreadable" | "picture_rejected" | "name_rejected" | "reply_rejected">;
  uid: string;
}

export interface SyncReport {
  newPosts: number;
  newFriends: DisplayName[];
  /** Friends who left, or who the server says left. */
  removed: DisplayName[];
  /** Always tell the user about these. A changed name is how someone poses as someone else. */
  renamed: { uid: string; from: DisplayName; to: DisplayName }[];
  waiting: number;
  /** New requests that made no sense. They are declined at once, so they do not take up room. See unreadableRequests(). */
  unreadable: number;
  /** Posts that should exist but never came: expired, or withheld. */
  missing: number;
  /** Pictures that could not be fetched. They are asked for again next time. */
  missingPictures: number;
  /** Things from friends that were refused, and why. */
  problems: Problem[];
  /** Entries from the server that made no sense or claimed a friendship that is not real. */
  rejected: number;
  /** Things done on this device that were given up on: too old, or refused. Tell the user. */
  givenUp: GivenUp[];
  /** Still to be sent after this, and why. Null when everything went out. */
  unsent: Code | null;
}

export interface Me {
  uid: string;
  name: DisplayName;
  friendId: string;
  picture: Bytes | null;
  /** The user asked to delete the account and the server has not heard yet. The next call or refresh does it, unless keepAccount() comes first. */
  leaving: boolean;
  /** The list of friends came from the server's copy. Show it and ask, then confirmFriends(). */
  checkFriends: boolean;
  /** After a restore: the list was damaged, so this is an older copy, or empty. Whoever is missing has to be added again. */
  friendsLost: boolean;
  /** False while the server has not confirmed that the account exists. sync() asks again. */
  joined: boolean;
  /** Has shared a workout before, from any device. */
  hasShared: boolean;
}

export interface DeviceView {
  id: string;
  kind: DeviceKind | null;
  /** Day since 1970, as the server saw it. */
  lastDay: number;
  isThis: boolean;
}

// --- making, opening and restoring an account ------------------------------------------

async function store<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch {
    throw new FriendsError("storage_unavailable");
  }
}

/** The server said no and will keep saying no, unlike the same code from a bad connection. */
class Refused extends FriendsError {}

const newToken = (): string => toBase64Url(randomBytes(16));

const callerOf = (keys: KeyRing): { account: string; pub: Bytes; key: CryptoKey } => ({ account: keys.uid, pub: keys.device.pub, key: keys.device.key });

/** Stored keys that do not work, or do not belong together, must not come back as somebody else. */
async function isWhole(keys: KeyRing): Promise<boolean> {
  try {
    if ((await uidOf(keys.rootPub)) !== keys.uid || (await deviceOf(keys.device.pub)) !== keys.device.id || keys.epochs.length === 0) return false;
    for (const [pub, key] of [[keys.device.pub, keys.device.key] as const, ...keys.epochs.map((epoch) => [epoch.signPub, epoch.signKey] as const)]) {
      if (!(await verify(pub, "check", utf8("hello"), await sign(key, "check", utf8("hello"))))) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Can this device do all that is needed? Ask before showing anyone a recovery code.
 * Tries out the storage with a key that is thrown away. Stores nothing of the user's.
 */
export function checkDevice(options: ClientOptions): Promise<void> {
  return selfCheck(options.cabinet);
}

/**
 * Makes the account that belongs to a code from newRecoveryCode(), once the user says
 * it is written down. The code opens everything, for good, so it is never stored: the
 * database of a computer can be read by any program, and keeps what was deleted.
 *
 * The keys of this device are stored first, with the call to the server, sealed with
 * the code. The server does it completely or not at all. If the answer is lost, the
 * same code carries on with the same account, and so does openAccount(). Another code
 * starts over: whatever came of the first try, nobody uses it.
 */
export async function createAccount(options: ClientOptions, typedName: string, recoveryCode: string): Promise<FriendsClient> {
  checkServer(options.server);
  const name = cleanName(typedName);
  if (name === null) throw new FriendsError("name_rejected");
  const code = parseRecoveryCode(recoveryCode);
  if (code === null) throw new FriendsError("recovery_mistyped");
  const secrets = await codeSecrets(code);
  const owner = newToken();
  const { cabinet } = options;
  const stored = await store(() => cabinet.take(owner));
  if (stored !== null) {
    const local = await readLocal(stored.state);
    if (local === null || local === "newer" || local.joining?.op !== "register") throw new FriendsError("account_exists");
    if (local.joining.body.loc === secrets.place) {
      const again = new FriendsClient(options, owner, stored.keys, local);
      await again.finishJoining();
      if (again.me().name !== name) await again.setName(name);
      return again;
    }
  }
  await selfCheck(cabinet);

  const today = dayOf(options.now());
  const rawRoot = await makeRoot();
  const root = await loadRoot(rawRoot);
  const rawEpoch = await makeEpoch(nextEpoch(today, 0), 0, today);
  const epoch = await loadEpoch(rawEpoch);
  const device = await makeDevice();
  const salt = randomBytes(SALT_BYTES);
  const friendId = await friendIdFor(root.pub, salt);
  const people: People = {
    n: 1,
    name,
    friendId,
    salt: toBase64Url(salt),
    picture: null,
    profile: 0,
    friends: [],
    outgoing: [],
    devices: [{ id: device.id, kind: options.kind }],
    shared: false,
    over: [],
    extra: {},
  };
  const devices: DeviceList = { version: 1, devices: [device.id] };
  const keysDoc = await writeKeysDoc(root.key, root.uid, epoch);
  const local = newLocal(people);
  local.joining = {
    op: "register",
    adds: null,
    fresh: true,
    before: null,
    body: {
      root: toBase64Url(root.pub),
      keys: keysDoc,
      devices: await writeDevicesDoc(root.key, root.uid, devices),
      tag: (await idSecrets(friendId)).tag,
      loc: secrets.place,
      vault: await sealBackup(secrets, { root: rawRoot, epochs: [rawEpoch], devices, name }),
      blob: (await writeList(epoch, root.uid, people)).blob,
    },
  };
  const keys: KeyRing = { uid: root.uid, rootPub: root.pub, device, epochs: [epoch], keysDoc };
  if (!(await store(() => cabinet.save(owner, { keys, state: writeLocal(local) })))) throw new FriendsError("opened_elsewhere");
  const client = new FriendsClient(options, owner, keys, local);
  await client.finishJoining();
  return client;
}

/**
 * Every normal start. Local, no network, unless this device lost its notes and has
 * to ask for the shared ones. "keys_missing" means there is no account here.
 */
export async function openAccount(options: ClientOptions): Promise<FriendsClient> {
  const owner = newToken();
  const stored = await store(() => options.cabinet.take(owner));
  if (stored === null) throw new FriendsError("keys_missing");
  if (!(await isWhole(stored.keys))) throw new FriendsError("keys_damaged");
  const local = await readLocal(stored.state);
  if (local === "newer") throw new FriendsError("update_required");
  if (local !== null) return new FriendsClient(options, owner, stored.keys, local);
  const people = await fetchPeople(options, stored.keys);
  const rebuilt: Local = { ...fromShared(people.people), rev: people.rev };
  const client = new FriendsClient(options, owner, stored.keys, rebuilt);
  await client.saveNow();
  return client;
}

/**
 * Everyone on the list counts as a friend until the server has been asked, so there
 * is something to show and check. Nothing is sent to anyone before that is done.
 */
function fromShared(people: People): Local {
  const known = people.friends.map((friend): [string, Knowledge] => [friend.uid, newKnowledge(friend.via, friend.firstName, [], false)]);
  return { ...newLocal(people), rebuilt: true, edges: people.friends.map((friend) => friend.uid), known: Object.fromEntries(known) };
}

/** Only when the notes on this device are gone. The usual sync carries the same thing. */
async function fetchPeople(options: ClientOptions, keys: KeyRing): Promise<{ people: People; rev: number }> {
  const link = new Link(options, callerOf(keys), { retryAt: 0, failures: 0, code: "offline" });
  try {
    // Made from version -1, which no server has, so the answer is what it does have.
    await link.call("put", { base: 0, blob: await sealShared(newest(keys), keys.uid, "people", {}, PEOPLE_BYTES) }, ["rev"]);
  } catch (error) {
    if (!(error instanceof WireFailure) || error.rev === null || error.blob === null) throw error instanceof WireFailure ? new FriendsError("server_down") : error;
    if ((error.epoch ?? 0) > newest(keys).epoch) throw new FriendsError("signed_out");
    const people = await openList(newest(keys), keys.uid, error.blob);
    if (people === "newer") throw new FriendsError("update_required");
    if (people === null || !(await idFits(keys.rootPub, people))) throw new FriendsError("keys_damaged");
    return { people, rev: error.rev };
  }
  throw new FriendsError("server_down");
}

async function newId(rootPub: Bytes): Promise<{ friendId: string; salt: string; tag: string }> {
  const salt = randomBytes(SALT_BYTES);
  const friendId = await friendIdFor(rootPub, salt);
  return { friendId, salt: toBase64Url(salt), tag: (await idSecrets(friendId)).tag };
}

function newest(keys: KeyRing): Epoch {
  const [epoch] = keys.epochs;
  if (epoch === undefined) throw new FriendsError("keys_damaged");
  return epoch;
}

interface Recovered {
  uid: string;
  secrets: CodeSecrets;
  backup: Backup;
  rev: number;
  /** Any signed-in device can write this, a stolen one too. So it is never a reason to refuse the code. */
  people: People | "newer" | null;
  /** The list as it was before, the newest that makes sense. */
  older: People | null;
  epochs: Epoch[];
  /** The day, by the server's clock if ours was off. */
  today: number;
}

/** What a device that is asking already has of this account. */
interface Memory {
  uid: string;
  epoch: Epoch;
  people: People;
}

/**
 * Asked while another device was changing the keys, the backup and the list may not
 * belong together. The next answer does. So a list that makes no sense is asked for
 * once more before anything is concluded from it.
 */
async function recover(options: ClientOptions, device: KeyRing["device"], code: string, memory: Memory | null): Promise<Recovered> {
  const found = await recoverOnce(options, device, code, memory);
  return found.people === null ? recoverOnce(options, device, code, memory) : found;
}

/** Everything a recovery code opens. Signed by a device nobody knows, because that is what it is so far. */
async function recoverOnce(options: ClientOptions, device: KeyRing["device"], code: string, memory: Memory | null): Promise<Recovered> {
  const secrets = await codeSecrets(code);
  const link = new Link(options, { account: device.id, pub: device.pub, key: device.key }, { retryAt: 0, failures: 0, code: "offline" });
  let reply: Fields;
  try {
    reply = await link.call("recover", { loc: secrets.opener }, ["vault", "rev", "blob", "older"]);
  } catch (error) {
    if (error instanceof WireFailure) throw new FriendsError("server_down");
    throw isCode(error, "request_gone") ? new FriendsError("recovery_not_found") : error;
  }
  const vault = token(reply.get("vault"), VAULT_CHARS);
  const blob = token(reply.get("blob"), PEOPLE_CHARS);
  const rev = int(reply.get("rev"), 1, Number.MAX_SAFE_INTEGER);
  const backup = vault === null ? null : await openBackup(secrets, vault);
  if (backup === "newer") throw new FriendsError("update_required");
  if (backup === null || blob === null || rev === null) throw new FriendsError("recovery_not_found");
  try {
    const root = await loadRoot(backup.root);
    const epochs = await Promise.all(backup.epochs.map(loadEpoch));
    const [first] = epochs;
    if (first === undefined) throw new FriendsError("keys_damaged");
    const mine = memory?.uid === root.uid ? memory.epoch : null;
    const same = epochs.find((epoch) => epoch.epoch === mine?.epoch);
    // Older than what this device has, or another history: an old backup. Going on from there would lose the keys in between.
    if (mine !== null && (first.epoch < mine.epoch || (same !== undefined && toBase64Url(same.signPub) !== toBase64Url(mine.signPub)))) throw new FriendsError("server_down");
    const people = await openList(first, root.uid, blob);
    let older: People | null = null;
    for (const entry of list(reply.get("older"), 5) ?? []) {
      const copy = token(entry, PEOPLE_CHARS);
      const read = copy === null ? null : await openList(first, root.uid, copy);
      if (read !== null && read !== "newer") older ??= read;
    }
    return { uid: root.uid, secrets, backup, rev, people, older, epochs, today: dayOf(link.time()) };
  } catch (error) {
    throw error instanceof FriendsError ? error : new FriendsError("keys_damaged");
  }
}

/** What the vault, the server and this device must agree on after a change of keys. */
async function planRekey(
  options: ClientOptions,
  found: Recovered,
  device: KeyRing["device"],
  plan: { alone: boolean; fresh: boolean; replaces: string | null; before: NonNullable<Local["joining"]>["before"] },
  memory: Memory | null,
): Promise<{ keys: KeyRing; joining: Local["joining"]; people: People; friendsLost: boolean }> {
  const { backup, today, secrets } = found;
  const { alone } = plan;
  const others = alone ? [] : backup.devices.devices.filter((id) => id !== device.id && id !== plan.replaces);
  if (others.length >= DEVICE_CAP) throw new FriendsError("too_many_devices");
  const devices: DeviceList = { version: backup.devices.version + 1, devices: [...others, device.id] };
  const kept = backup.epochs.flatMap((raw, at) => {
    const loaded = found.epochs[at];
    return loaded === undefined ? [] : [{ raw, loaded }];
  });
  let adds: number | null = null;
  if (alone) {
    const last = Math.max(...backup.epochs.map((epoch) => epoch.epoch));
    const number = nextEpoch(today, Math.max(last, memory?.epoch.epoch ?? 0));
    const raw = await makeEpoch(number, last, today);
    adds = number;
    kept.unshift({ raw, loaded: await loadEpoch(raw) });
  }
  const epochs = kept.slice(0, KEPT_EPOCHS);
  const root = await loadRoot(backup.root);
  const loaded = epochs.map((epoch) => epoch.loaded);
  const [first] = loaded;
  if (first === undefined) throw new FriendsError("keys_damaged");
  const { list, friendsLost } = await chooseList(found, root.pub, alone, memory);
  const written = await writeList(first, root.uid, {
    ...list,
    n: alone ? 1 : list.n + 1,
    devices: [...list.devices.filter((item) => others.includes(item.id)), { id: device.id, kind: options.kind }],
    // With new keys everything starts over. Nothing from before can be opened with them, so there is nothing to keep out.
    // Whoever is left out may have asked people nobody here knows about, who would become friends without a question.
    ...(alone ? { outgoing: [], over: [], extra: {}, profile: today * 1000 } : {}),
  });
  const keys: KeyRing = { uid: root.uid, rootPub: root.pub, device, epochs: loaded, keysDoc: await writeKeysDoc(root.key, root.uid, first) };
  // The one call that changes which devices and keys an account has. Only the root key can sign it.
  const body = {
    root: toBase64Url(root.pub),
    keys: keys.keysDoc,
    devices: await writeDevicesDoc(root.key, root.uid, devices),
    loc: secrets.place,
    vault: await sealBackup(secrets, { root: backup.root, epochs: epochs.map((epoch) => epoch.raw), devices, name: list.name }),
    // From nothing, when the others lose their access: then none of them can be in the way by changing the list again and again.
    base: alone ? 0 : found.rev,
    // And with the ID the list names, in case one of them left another.
    ...(alone ? { tag: (await idSecrets(written.people.friendId)).tag } : {}),
    blob: written.blob,
  };
  return { keys, joining: { op: "rekey", adds, fresh: plan.fresh, before: plan.before, body }, people: written.people, friendsLost };
}

/** Two reasons, and a different way out of each: letting a friend go, or taking a request back. */
const noRoom = (people: People): FriendsError => new FriendsError(people.friends.length >= FRIEND_CAP ? "my_list_full" : "requests_full");

/**
 * The list to go on with. The server's, put together with what this device knows. If
 * that makes no sense, this device's own. If there is none either, the server's older
 * copy or an empty one, but only when everyone else is signed out: joining the others
 * must never replace what one of them still has.
 *
 * An older copy can name people the owner has let go since. An honest server has no
 * friendship with them any more, so the first sync takes them off. For a dishonest
 * one there is the screen that asks to look the list over.
 */
async function chooseList(found: Recovered, rootPub: Bytes, alone: boolean, memory: Memory | null): Promise<{ list: People; friendsLost: boolean }> {
  if (found.people === "newer" && !alone) throw new FriendsError("update_required");
  const present = found.people === "newer" ? null : found.people;
  const next = present ?? (alone ? found.older : null);
  if (memory !== null) {
    const keys = found.epochs[0]?.epoch === memory.epoch.epoch ? "same" : "newer";
    if (next === null && keys === "newer" && !alone) throw new FriendsError("keys_damaged");
    const { people } = await takeIn(memory.people, next, keys, rootPub);
    return { list: people, friendsLost: present === null && keys === "newer" };
  }
  if (next !== null && (await idFits(rootPub, next))) return { list: next, friendsLost: present === null };
  if (!alone) throw new FriendsError("keys_damaged");
  const { friendId, salt } = await newId(rootPub);
  if (next !== null) return { list: { ...next, friendId, salt }, friendsLost: present === null };
  const name = cleanName(found.backup.name);
  if (name === null) throw new FriendsError("recovery_not_found");
  return { list: { n: 1, name, friendId, salt, picture: null, profile: 0, friends: [], outgoing: [], devices: [], shared: false, over: [], extra: {} }, friendsLost: true };
}

/**
 * For a new phone, a second device, or a device that was signed out. The code stays
 * the same. With `signOutOthers`, every other device loses its access in the same
 * step: that is the one to use when a phone was lost.
 *
 * Afterwards the screen must show the list of friends and ask the user to check it:
 * a dishonest server could have returned an older one.
 */
export async function restoreAccount(options: ClientOptions, typedCode: string, plan: { signOutOthers?: boolean } = {}): Promise<FriendsClient> {
  checkServer(options.server);
  const code = parseRecoveryCode(typedCode);
  if (code === null) throw new FriendsError("recovery_mistyped");
  const { cabinet } = options;
  const owner = newToken();
  const stored = await store(() => cabinet.take(owner));
  await selfCheck(cabinet);
  const local = stored === null ? null : await readLocal(stored.state);
  // Keys the server has not agreed to yet prove nothing about it, nor does the list made with them. Damaged ones are what the code is here to repair.
  const isUsable = stored !== null && (await isWhole(stored.keys));
  const memory = !isUsable || local === null || local === "newer" || local.joining !== null ? null : { uid: stored.keys.uid, epoch: newest(stored.keys), people: local.people };
  for (let attempt = 0; ; attempt++) {
    const device = await makeDevice();
    const found = await recover(options, device, code, memory);
    // Somebody else's account is never overwritten. The same one may be: it holds nothing the code does not bring back.
    if (stored !== null && stored.keys.uid !== found.uid) throw new FriendsError("account_exists");
    const next = await planRekey(options, found, device, { alone: plan.signOutOthers === true, fresh: true, replaces: stored?.keys.device.id ?? null, before: null }, memory);
    // Whom the server lets in until the first sync says more. From the backup: a stolen phone can write the list of friends.
    const devices = [...found.backup.devices.devices.filter((id) => id !== stored?.keys.device.id), device.id].map((id) => ({ id, day: found.today }));
    const local: Local = { ...fromShared(next.people), devices, rev: found.rev, joining: next.joining, profileDirty: next.people.profile > 0, friendsLost: next.friendsLost };
    if (!(await store(() => cabinet.save(owner, { keys: next.keys, state: writeLocal(local) })))) throw new FriendsError("opened_elsewhere");
    const client = new FriendsClient(options, owner, next.keys, local);
    try {
      await client.finishJoining();
      return client;
    } catch (error) {
      // Another device joined in the same minute. Read again and stand in line.
      if (!(error instanceof Refused) || attempt >= 2) throw error;
    }
  }
}

// --- the client ------------------------------------------------------------------------

/** What an action on `people` does, given how things stand right now. */
interface Change {
  /** Fields of the call besides the version. */
  body: Record<string, unknown>;
  /** False when `people` itself stays the same. */
  edited: boolean;
}

interface Target {
  friend: Friend;
  known: Knowledge;
  keys: PublicEpoch;
}

export class FriendsClient {
  readonly #options: ClientOptions;
  readonly #owner: string;
  readonly #link: Link;
  readonly #isPrivate: IsPrivate;
  #keys: KeyRing;
  /** Private on purpose: friends' words are in it as plain strings. */
  #state: Local;
  #ended: Code | null = null;
  #tail: Promise<unknown> = Promise.resolve();
  #secrets: { id: string; value: Promise<IdSecrets> } | null = null;
  /** Filled by every read, also the ones in the middle of something else. Handed over by the next sync. */
  #report: SyncReport = newReport();
  /** Checked requests by sender and box, null for the ones that make no sense. */
  readonly #opened = new Map<string, FriendRequest | null>();
  /** Checked key documents, so each signature is checked once. */
  readonly #docs = new Map<string, PublicEpoch | null>();

  constructor(options: ClientOptions, owner: string, keys: KeyRing, state: Local) {
    this.#options = options;
    this.#owner = owner;
    this.#keys = keys;
    this.#state = state;
    this.#link = new Link(options, callerOf(keys), state.backoff);
    this.#isPrivate = privateNames(options.bodyParts);
  }

  get uid(): string {
    return this.#keys.uid;
  }

  #today(): number {
    return dayOf(this.#link.time());
  }

  #minute(): number {
    return Math.floor(this.#link.time() / MINUTE_MS);
  }

  /** One thing at a time, so two taps cannot use the same number twice. */
  #queue<T>(work: () => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      if (this.#ended !== null) throw new FriendsError(this.#ended);
      return work();
    };
    const result = this.#tail.then(run, run);
    this.#tail = result.catch(() => undefined);
    return result;
  }

  /** Once this fails, another window has the account and this one must not touch it again. */
  async #save(change: { keys?: KeyRing } = {}): Promise<void> {
    if (await store(() => this.#options.cabinet.save(this.#owner, { ...change, state: writeLocal(this.#state) }))) return;
    this.#ended = "opened_elsewhere";
    throw new FriendsError("opened_elsewhere");
  }

  saveNow(): Promise<void> {
    return this.#queue(() => this.#save());
  }

  // who this is

  me(): Me {
    const { people, deleting, rebuilt, friendsLost, joining, pictures, waiting } = this.#state;
    // What was asked for, even while it is still on its way.
    const wanted = waiting.profile?.picture;
    const picture = wanted === undefined ? people.picture : (wanted?.ref ?? null);
    const own = pictures[this.uid];
    return {
      uid: this.uid,
      name: (waiting.profile?.name === undefined ? null : cleanName(waiting.profile.name)) ?? people.name,
      friendId: people.friendId,
      picture: own === undefined || picture === null || own.hash !== picture.hash ? null : readJpeg(own.jpeg),
      leaving: deleting,
      checkFriends: rebuilt,
      friendsLost,
      joined: joining === null,
      hasShared: people.shared,
    };
  }

  devices(): DeviceView[] {
    const kinds = new Map(this.#state.people.devices.map((device) => [device.id, device.kind]));
    return this.#state.devices.map(({ id, day }) => ({ id, kind: kinds.get(id) ?? null, lastDay: day, isThis: id === this.#keys.device.id }));
  }

  /** 30 digits to read to a friend. The same on both phones, or someone is in between. */
  safetyNumber(uid: string = this.uid): Promise<string> {
    return safetyNumber(uid);
  }

  /** The user looked the list over, after a restore or after signing the others out. Until then nothing is sent to anyone on it. */
  confirmFriends(): Promise<void> {
    return this.#queue(async () => {
      this.#state.rebuilt = false;
      this.#state.friendsLost = false;
      await this.#save();
    });
  }

  // joining, and which keys are current

  finishJoining(): Promise<void> {
    return this.#queue(() => this.#settle({}));
  }

  /**
   * Sends the call that made or changed this account until the server has
   * answered it. Before that, nothing else can be right, so everything waits.
   */
  async #settle(options: CallOptions): Promise<void> {
    const { joining } = this.#state;
    if (joining === null) return;
    try {
      if (joining.op === "register") await this.#register(joining.body);
      else await this.#rekey(joining, options);
    } catch (error) {
      if (willRetry(error) && !(error instanceof Refused)) throw error;
      await this.#undoJoining(joining);
      throw error;
    }
    this.#state.joining = null;
    // New keys sign everybody else out, whether or not a sync gets through today to say so.
    if (joining.adds !== null) this.#state.devices = [{ id: this.#keys.device.id, day: this.#today() }];
    // The answer may be to a second try, with changes from another device in between.
    // So this device claims no version, and the server sends what it has.
    this.#state.rev = 0;
    await this.#save();
  }

  /** The server said no, for good. Nothing half made stays behind. */
  async #undoJoining({ adds, fresh, before }: NonNullable<Local["joining"]>): Promise<void> {
    if (fresh) {
      await this.#empty("keys_missing");
      return;
    }
    // This device was fine before it asked for new keys, and still is.
    this.#state.joining = null;
    const people = await readPeople(before?.people);
    if (people !== null && people !== "newer") this.#state.people = people;
    this.#state.rebuilt = before?.rebuilt === true;
    this.#state.rev = 0;
    this.#keys = { ...this.#keys, epochs: this.#keys.epochs.filter((epoch) => epoch.epoch !== adds), keysDoc: this.#state.oldKeysDoc };
    await this.#save({ keys: this.#keys });
  }

  async #register(body: Record<string, unknown>): Promise<void> {
    const key = toBase64Url(this.#keys.device.pub);
    let bits = 0;
    for (let attempt = 0; ; attempt++) {
      // The day comes from the corrected clock, so it is read again each time.
      const day = this.#today();
      const answer = bits === 0 ? 0 : await doWork(key, day, bits);
      try {
        readRev(await this.#link.call("register", { ...body, day, answer }, ["rev"]));
        return;
      } catch (error) {
        if (!(error instanceof WireFailure)) throw error;
        // A server cannot make a phone grind for hours by asking for the impossible.
        // "taken" is someone holding this exact ID: one chance in 10^22, or an attack.
        if (error.bits === null || error.bits < 1 || error.bits > MAX_POW_BITS || attempt > 2) throw new Refused("server_down");
        bits = error.bits;
      }
    }
  }

  async #rekey({ adds, body }: NonNullable<Local["joining"]>, options: CallOptions): Promise<void> {
    let sent = body;
    for (let attempt = 0; ; attempt++) {
      try {
        readRev(await this.#link.call("rekey", sent, ["rev"], options));
        return;
      } catch (error) {
        if (!(error instanceof WireFailure)) throw error;
        const draft = this.#state.people;
        let next: People;
        let change: Record<string, unknown>;
        if (error.error === "taken" && attempt <= 3) {
          // The ID on the list was given up at some point, and those never come back.
          const { friendId, salt, tag } = await newId(this.#keys.rootPub);
          next = { ...draft, friendId, salt };
          change = { tag };
        } else {
          const theirs = adds === null && error.blob !== null && error.rev !== null && attempt <= 3 ? await openList(newest(this.#keys), this.uid, error.blob) : null;
          // It is the devices that moved on: start over.
          if (theirs === null || theirs === "newer") throw new Refused("server_down");
          next = { ...(await takeIn({ ...draft, n: 0 }, theirs, "same", this.#keys.rootPub)).people, devices: draft.devices };
          change = { base: error.rev };
        }
        // Higher than the first try, in case that one did arrive.
        const { people, blob } = await writeList(newest(this.#keys), this.uid, { ...next, n: Math.max(next.n, draft.n) + 1 });
        this.#state.people = people;
        sent = { ...sent, ...change, blob };
      }
    }
  }

  /**
   * For a lost or stolen phone. Every other device loses its access at once and
   * this one gets new keys, which friends pick up by themselves. It takes the
   * recovery code, because anything a device could do alone a thief could do too.
   *
   * Afterwards the screen must show the list of friends, as after a restore: whoever
   * had that phone could add people to it. Nothing is sent before confirmFriends().
   */
  signOutOthers(typedCode: string): Promise<void> {
    return this.#queue(async () => {
      const code = parseRecoveryCode(typedCode);
      if (code === null) throw new FriendsError("recovery_mistyped");
      // An earlier try that was cut off. If it came to nothing, this one starts from the beginning.
      await this.#settle({ urgent: true }).catch((error: unknown) => {
        if (!(error instanceof Refused)) throw error;
      });
      for (let attempt = 0; ; attempt++) {
        const { people: own, rebuilt } = this.#state;
        const memory: Memory = { uid: this.uid, epoch: newest(this.#keys), people: own };
        const found = await recover(this.#options, this.#keys.device, code, memory);
        if (found.uid !== this.uid) throw new FriendsError("wrong_account");
        const next = await planRekey(this.#options, found, this.#keys.device, { alone: true, fresh: false, replaces: null, before: { people: writePeople(own), rebuilt } }, memory);
        this.#state.oldKeysDoc = this.#keys.keysDoc;
        this.#keys = next.keys;
        this.#state.people = next.people;
        this.#state.rev = found.rev;
        this.#state.joining = next.joining;
        this.#state.profileDirty = true;
        this.#state.rebuilt = true;
        this.#state.cardVersion = 0;
        await this.#save({ keys: this.#keys });
        try {
          await this.#settle({ urgent: true });
          break;
        } catch (error) {
          if (!(error instanceof Refused) || attempt >= 2) throw error;
        }
      }
      this.#prune();
      await this.#save();
      await this.#quietly(() => this.#flushProfile({}));
    });
  }

  // the shared document

  /** What the server has now, put together with what this device knows. See list.ts for the rules. */
  async #adopt(rev: number, blob: string, epoch: number | null): Promise<void> {
    this.#checkEpoch(epoch);
    if (rev === this.#state.rev) return;
    const next = await openList(newest(this.#keys), this.uid, blob);
    // Written by a later version of the app. Ours would undo what that one knows.
    if (next === "newer") throw new FriendsError("update_required");
    const { people, differs } = await takeIn(this.#state.people, next, "same", this.#keys.rootPub);
    this.#state.people = people;
    this.#state.rev = rev;
    this.#state.unwritten = differs;
    this.#prune();
  }

  /**
   * Before believing anything: do we have the newest keys? If the account has newer
   * ones, this device was left out on purpose, and a list it cannot open is not
   * rubbish. If the server has older ones, it has gone back in time and may know
   * devices again that were signed out. Then nothing is written to it.
   */
  #checkEpoch(epoch: number | null): void {
    const mine = newest(this.#keys).epoch;
    if (epoch !== mine) throw new FriendsError(epoch !== null && epoch > mine ? "signed_out" : "server_down");
  }

  /**
   * One change, made from what is true on the server at that moment. `make` may
   * run more than once, so it works out everything again from the `people` it gets.
   * Null means there is nothing left to do.
   */
  async #change(op: Op, make: (people: People) => Promise<Change | null> | Change | null, options: { auto?: boolean } = {}, extra: readonly string[] = []): Promise<Fields | null> {
    for (let attempt = 0; ; attempt++) {
      let people: People = copyPeople(this.#state.people);
      people.outgoing = people.outgoing.filter((item) => item.day >= this.#today() - REQUEST_TTL_DAYS - 2);
      const change = await make(people);
      if (change === null) return null;
      const { rev } = this.#state;
      let body: Record<string, unknown> = { ...change.body, rev };
      if (change.edited) {
        const written = await writeList(newest(this.#keys), this.uid, { ...people, n: people.n + 1 });
        people = written.people;
        body = { ...change.body, base: rev, blob: written.blob };
      }
      try {
        const reply = await this.#link.call(op, body, ["rev", ...extra], options);
        const next = readRev(reply);
        if (change.edited) {
          this.#state.people = people;
          this.#state.rev = next;
          this.#state.unwritten = false;
          this.#prune();
        }
        return reply;
      } catch (error) {
        if (!(error instanceof WireFailure)) throw isCode(error, "my_list_full") ? noRoom(this.#state.people) : error;
        if (error.rev === null || error.blob === null || attempt >= 4) throw new FriendsError("server_down");
        await this.#adopt(error.rev, error.blob, error.epoch);
        // There may be a friend this device has never heard of. Their keys are in
        // their mailbox, and without them they would quietly miss what is sent now.
        if (SEALING.includes(op) && this.#state.people.friends.some((friend) => !this.#knows(friend))) await this.#readPage(options);
        await this.#save();
      }
    }
  }

  #knows(friend: Friend): boolean {
    return this.#state.edges.includes(friend.uid) && (this.#state.known[friend.uid]?.keys.length ?? 0) > 0;
  }

  /** Whatever is stored about people who are no longer friends goes. */
  #prune(): void {
    const { people, known } = this.#state;
    const stays = new Set(people.friends.filter((friend) => known[friend.uid] === undefined || known[friend.uid]?.via === friend.via).map((friend) => friend.uid));
    for (const uid of Object.keys(known)) if (!stays.has(uid)) this.#forget(uid);
    for (const friend of people.friends) {
      if (this.#state.known[friend.uid] !== undefined) continue;
      // From another of our devices. Their keys come with their mailbox.
      this.#state.known = { ...this.#state.known, [friend.uid]: newKnowledge(friend.via, friend.firstName, [], false) };
    }
  }

  #forget(uid: string): void {
    const state = this.#state;
    state.known = without(state.known, uid);
    state.edges = state.edges.filter((item) => item !== uid);
    state.feed = state.feed.filter((item) => item.from !== uid);
    state.later = state.later.filter((item) => item.from !== uid);
    // What they wrote anywhere, and everything written on their posts.
    state.notes = state.notes.filter((note) => note.writer !== uid && note.owner !== uid);
    state.cards = without(state.cards, uid);
    state.pictures = without(state.pictures, uid);
    for (const post of state.own) post.counters = without(post.counters, uid);
  }

  /** Friends as of now: both sides agree, and nobody has said goodbye. */
  #friends(): Friend[] {
    const { people, edges, waiting } = this.#state;
    return people.friends.filter((friend) => edges.includes(friend.uid) && !waiting.endings.some((end) => end.uid === friend.uid && end.via === friend.via));
  }

  async #keysOf(friend: Friend): Promise<PublicEpoch[]> {
    const root = fromBase64Url(friend.root, PUBLIC_KEY_BYTES);
    const out: PublicEpoch[] = [];
    for (const doc of this.#state.known[friend.uid]?.keys ?? []) {
      let keys = this.#docs.get(friend.uid + doc);
      if (keys === undefined) {
        keys = root === null ? null : await readKeysDoc(root, doc);
        this.#docs.set(friend.uid + doc, keys);
      }
      if (keys !== null) out.push(keys);
    }
    return out;
  }

  get #writer(): Writer {
    return { uid: this.uid, epoch: newest(this.#keys) };
  }

  get #reader(): Reader {
    return { uid: this.uid, epochs: this.#keys.epochs };
  }

  /** Everyone something can be sealed to. */
  async #targets(): Promise<Target[]> {
    const out: Target[] = [];
    for (const friend of this.#friends().slice(0, FRIEND_CAP)) {
      const known = this.#state.known[friend.uid];
      const [keys] = await this.#keysOf(friend);
      if (known !== undefined && keys !== undefined) out.push({ friend, known, keys });
    }
    return out;
  }

  /** One copy per friend. One friend's broken key must never stop the others from getting theirs. */
  async #sealAll(make: (target: Target) => Promise<string | null>): Promise<Record<string, string>> {
    const boxes: [string, string][] = [];
    for (const target of await this.#targets()) {
      try {
        const box = await make(target);
        if (box !== null) boxes.push([target.friend.uid, box]);
        target.known.unreachable = false;
      } catch {
        target.known.unreachable = true;
      }
    }
    return Object.fromEntries(boxes);
  }

  #sealTo(purpose: Purpose, text: (target: Target) => string | null): Promise<Record<string, string>> {
    return this.#sealAll(async (target) => {
      const plain = text(target);
      return plain === null ? null : seal(purpose, this.#writer, { uid: target.friend.uid, boxPub: target.keys.boxPub }, plain);
    });
  }

  // who is who

  people(): Person[] {
    const mine = nameSkeleton(this.#state.people.name);
    return this.#friends().map((friend) => {
      const known = this.#state.known[friend.uid];
      const name = known?.name ?? friend.firstName;
      const shown = friend.label ?? name;
      return {
        uid: friend.uid,
        shown,
        callsThemselves: name === shown ? null : name,
        wasCalled: friend.firstName === name ? null : friend.firstName,
        renamedFrom: known?.renamedFrom ?? null,
        since: friend.since,
        lookalike: [shown, name].some((item) => [mine, APP_NAME].includes(nameSkeleton(item))) || this.lookalikes(name, friend.uid).length > 0,
        unreachable: known?.unreachable === true,
      };
    });
  }

  /** Friends whose name, old name or label looks like `name`. For requests: "you already have an Alex". */
  lookalikes(name: DisplayName, exceptUid = ""): string[] {
    const wanted = nameSkeleton(name);
    return this.#friends()
      .filter((friend) => friend.uid !== exceptUid)
      .filter((friend) => [friend.firstName, friend.label, this.#state.known[friend.uid]?.name].some((other) => typeof other === "string" && nameSkeleton(other) === wanted))
      .map((friend) => friend.uid);
  }

  /** The user has been told that this friend goes by another name now. */
  sawRename(uid: string): Promise<void> {
    return this.#queue(async () => {
      const known = this.#state.known[uid];
      if (known === undefined) return;
      known.renamedFrom = null;
      await this.#save();
    });
  }

  /** Your own name for a friend. Only your devices ever see it. */
  setLabel(uid: string, typed: string | null): Promise<void> {
    return this.#queue(async () => {
      const label = typed === null ? null : cleanName(typed);
      if (typed !== null && label === null) throw new FriendsError("name_rejected");
      await this.#ready();
      await this.#change("put", (people) => {
        const friend = people.friends.find((item) => item.uid === uid);
        if (friend === undefined || friend.label === label) return null;
        friend.label = label;
        return { body: {}, edited: true };
      });
      await this.#save();
    });
  }

  /** Every call starts here: first the account itself has to be settled. */
  async #ready(options: { auto?: boolean } = {}): Promise<void> {
    if (this.#state.deleting) {
      await this.#finishDeleting(options);
      throw new FriendsError("account_gone");
    }
    await this.#settle(options);
  }

  // friends

  #mySecrets(): Promise<IdSecrets> {
    const id = this.#state.people.friendId;
    if (this.#secrets?.id !== id) this.#secrets = { id, value: idSecrets(id) };
    return this.#secrets.value;
  }

  #salt(): Bytes {
    const salt = fromBase64Url(this.#state.people.salt, SALT_BYTES);
    if (salt === null) throw new FriendsError("keys_damaged");
    return salt;
  }

  #introduction(people: People): Introducer {
    const { rootPub, keysDoc } = this.#keys;
    return { uid: this.uid, rootPub, keysDoc, epoch: newest(this.#keys), name: people.name };
  }

  outgoing(): Outgoing[] {
    return this.#state.people.outgoing.filter((item) => item.day >= this.#today() - REQUEST_TTL_DAYS - 2).map((item) => ({ ...item }));
  }

  /** "Sent" is all anyone learns, whether or not that ID exists. */
  addFriend(typedId: string): Promise<void> {
    return this.#queue(async () => {
      const friendId = parseFriendId(typedId);
      if (friendId === null) throw new FriendsError("id_mistyped");
      await this.#ready();
      const target = await idSecrets(friendId);
      const requestId = newToken();
      await this.#change("request", async (people) => {
        if (friendId === people.friendId) throw new FriendsError("id_is_mine");
        if (people.friends.some((friend) => friend.tag === target.tag)) throw new FriendsError("already_friends");
        // Asking again must reuse the first number: that one may have arrived.
        const earlier = people.outgoing.find((item) => item.tag === target.tag);
        if (earlier === undefined && people.friends.length + people.outgoing.length >= FRIEND_CAP) throw noRoom(people);
        const id = earlier?.requestId ?? requestId;
        const box = await sealRequest(this.#introduction(people), target, id, this.#today());
        people.outgoing = [...people.outgoing.filter((item) => item !== earlier), { requestId: id, friendId, tag: target.tag, day: this.#today(), at: people.n + 1 }];
        return { body: { to: target.tag, id, box }, edited: true };
      });
      await this.#save();
    });
  }

  cancelRequest(requestId: string): Promise<void> {
    return this.#queue(async () => {
      await this.#ready();
      await this.#change("cancel", (people) => {
        const item = people.outgoing.find((entry) => entry.requestId === requestId);
        if (item === undefined) return null;
        people.outgoing = people.outgoing.filter((entry) => entry !== item);
        people.over = addOver(people.over, [{ uid: "", id: item.requestId, at: people.n + 1 }]);
        return { body: { to: item.tag }, edited: true };
      });
      await this.#save();
    });
  }

  /** People waiting for an answer, each checked to be who they say. Friends you already have are not among them. */
  requests(): Promise<FriendRequest[]> {
    return this.#queue(() => this.#requests());
  }

  /**
   * The answer belongs to a box *from* somebody. The same box under another name is another question.
   * With another number inside than the one it goes by, no answer could ever reach them: that makes no sense either.
   */
  async #openRequest(mine: IdSecrets, { uid, id, box }: Local["incoming"][number]): Promise<FriendRequest | null> {
    const known = this.#opened.get(uid + id + box);
    if (known !== undefined) return known;
    const opened = await openRequest(mine, uid, box, this.#today());
    const request = opened?.requestId === id ? opened : null;
    this.#opened.set(uid + id + box, request);
    return request;
  }

  async #requests(): Promise<FriendRequest[]> {
    const mine = await this.#mySecrets();
    const { people, waiting } = this.#state;
    const out: FriendRequest[] = [];
    for (const item of this.#state.incoming) {
      const { uid } = item;
      const request = await this.#openRequest(mine, item);
      if (request === null || waiting.endings.some((end) => end.uid === uid)) continue;
      // Already a friend, so this is an old one played back. Accepting it would start that friendship over.
      if (!people.friends.some((friend) => friend.uid === uid)) out.push(request);
    }
    return out;
  }

  /** Requests that make no sense and are still there. Every sync declines them, so this is 0 unless that failed. */
  unreadableRequests(): number {
    return this.#state.incoming.filter((item) => item.unreadable === true).length;
  }

  /** The same, asked for by hand. */
  clearUnreadableRequests(): Promise<void> {
    return this.#queue(async () => {
      await this.#ready();
      await this.#declineUnreadable({});
    });
  }

  accept(uid: string): Promise<void> {
    return this.#queue(async () => {
      await this.#ready();
      const request = (await this.#requests()).find((item) => item.uid === uid);
      if (request === undefined) throw new FriendsError("request_gone");
      // Never the number they chose. It could be one that was used before, or that a device of ours knows to be over.
      const via = newToken();
      try {
        await this.#change("accept", async (people) => {
          // If we asked somebody ourselves, that stays open. Whether it was this person, only their answer to it can prove.
          const already = people.friends.find((friend) => friend.uid === uid);
          // Whether a request of ours was to this very person, and keeps a place for them, only the server can tell.
          if (already === undefined && people.friends.length >= FRIEND_CAP) throw noRoom(people);
          const box = await sealAcceptance(this.#introduction(people), this.#salt(), request, this.#today());
          people.friends = [...people.friends.filter((friend) => friend.uid !== uid), this.#newFriend(request, via, "")];
          // Whatever was before, this counts.
          people.over = people.over.map((item) => (item.uid === uid ? { ...item, at: 0 } : item));
          return { body: { from: uid, id: request.requestId, box }, edited: true };
        });
      } catch (error) {
        if (isCode(error, "request_gone")) this.#dropRequest(uid);
        await this.#save();
        throw error;
      }
      this.#meet(request, via);
      this.#dropRequest(uid);
      await this.#save();
      await this.#quietly(() => this.#flushProfile({}));
    });
  }

  #newFriend(about: { uid: string; name: DisplayName; rootPub: Bytes }, via: string, tag: string): Friend {
    return { uid: about.uid, root: toBase64Url(about.rootPub), via, firstName: about.name, label: null, since: this.#today(), tag };
  }

  /** Someone became a friend on this device, so it knows everything from the start. */
  #meet(about: { uid: string; name: DisplayName; keysDoc: string }, via: string): void {
    const state = this.#state;
    state.known = { ...state.known, [about.uid]: newKnowledge(via, about.name, [about.keysDoc], true) };
    state.edges = [...state.edges.filter((uid) => uid !== about.uid), about.uid];
    // They know the first name only, not a picture or a later name.
    if (state.people.profile > 0) state.profileDirty = true;
  }

  #dropRequest(uid: string): void {
    this.#state.incoming = this.#state.incoming.filter((item) => item.uid !== uid);
  }

  /** Says nothing to them. If an earlier accept went through after all, that ends too. */
  decline(uid: string): Promise<void> {
    return this.#end(uid, "decline");
  }

  /** They may ask again. replaceId() is what stops somebody for good, and no friend notices it. */
  unfriend(uid: string): Promise<void> {
    return this.#end(uid, "unfriend");
  }

  /**
   * Here at once: from this moment nothing is sealed to them, server or no server.
   * There as soon as it can be, which still counts as done.
   */
  #end(uid: string, how: Ending): Promise<void> {
    return this.#queue(async () => {
      const friend = this.#state.people.friends.find((item) => item.uid === uid);
      const via = friend?.via ?? null;
      const { waiting } = this.#state;
      waiting.endings = [...waiting.endings.filter((item) => item.uid !== uid), { uid, how, via }];
      this.#dropRequest(uid);
      this.#forget(uid);
      await this.#save();
      try {
        await this.#ready();
        await this.#flushEndings({});
      } catch (error) {
        if (!willRetry(error)) throw error;
      }
    });
  }

  async #flushEndings(options: { auto?: boolean }): Promise<void> {
    for (const end of [...this.#state.waiting.endings]) {
      await this.#sendEnding(end, options);
      this.#state.waiting.endings = this.#state.waiting.endings.filter((item) => item !== end);
      await this.#save();
    }
  }

  async #sendEnding({ uid, how, via }: Ended, options: { auto?: boolean }): Promise<void> {
    const sent = await this.#change(
      "drop",
      (people) => {
        const friend = people.friends.find((item) => item.uid === uid);
        // They were let go and came back since, on another device. That is newer than this.
        if (friend !== undefined && via !== null && friend.via !== via) return null;
        people.friends = people.friends.filter((item) => item !== friend);
        // One of the requests that are open may have been to them. We cannot tell which. But an answer to it now comes too late.
        const edited = friend !== undefined || people.outgoing.length > 0;
        if (edited) people.over = addOver(people.over, [{ uid, id: friend?.via ?? "", at: people.n + 1 }]);
        return { body: { uids: [uid], how }, edited };
      },
      options,
    );
    // The server has let go of their request too, but the page read before this still had it.
    if (sent !== null) this.#dropRequest(uid);
  }

  /**
   * A new ID for the same person. The old one stops working and waiting requests
   * are dropped. If the answer is lost, the next sync brings whichever ID counts.
   */
  replaceId(): Promise<string> {
    return this.#queue(async () => {
      await this.#ready();
      const { friendId, salt, tag } = await newId(this.#keys.rootPub);
      await this.#change("claim", (people) => {
        people.friendId = friendId;
        people.salt = salt;
        return { body: { tag }, edited: true };
      });
      this.#state.incoming = [];
      this.#opened.clear();
      await this.#save();
      return friendId;
    });
  }

  // name and picture

  setName(typed: string): Promise<void> {
    return this.#queue(async () => {
      const name = cleanName(typed);
      if (name === null) throw new FriendsError("name_rejected");
      await this.#setProfile({ name });
    });
  }

  /** `jpeg` comes from preparePicture. Null removes the picture. */
  setPicture(jpeg: Bytes | null): Promise<void> {
    return this.#queue(async () => {
      if (jpeg !== null && !isPlainJpeg(jpeg)) throw new FriendsError("picture_rejected");
      const sealed = jpeg === null ? null : await sealPicture(jpeg);
      if (jpeg !== null && sealed !== null) {
        this.#state.pictures = { ...this.#state.pictures, [this.uid]: { hash: sealed.ref.hash, jpeg: toBase64Url(jpeg) } };
      }
      await this.#setProfile({ picture: sealed });
    });
  }

  async #setProfile(change: { name?: DisplayName; picture?: { ref: { key: string; hash: string }; blob: string } | null }): Promise<void> {
    const { waiting, people } = this.#state;
    waiting.profile = { ...waiting.profile, base: people.profile, ...change };
    await this.#save();
    try {
      await this.#ready();
      await this.#flushProfile({ fresh: true, picture: change.picture !== undefined });
    } catch (error) {
      // No answer: it stays written down and goes with the next sync. A picture that
      // is refused does not wait, or it would hold up the next change of name.
      const { profile } = this.#state.waiting;
      if (!willRetry(error)) this.#state.waiting.profile = null;
      else if (profile?.picture && isCode(error, "service_closed")) this.#state.waiting.profile = profile.name === undefined ? null : { base: profile.base, name: profile.name };
      await this.#save();
      throw error;
    }
  }

  /** New friends, new keys, or a change that did not go out. `fresh` when the user is changing it right now, `picture` when that is what they change. */
  async #flushProfile(options: { auto?: boolean; fresh?: boolean; picture?: boolean }): Promise<void> {
    if (this.#state.rebuilt) return;
    const wanted = this.#state.waiting.profile;
    // One chosen without a network, while uploads are switched off: the name goes, the picture waits.
    const held = wanted?.picture && options.picture !== true && this.#state.paused.includes("pictures") ? wanted.picture : undefined;
    const nothingNew = wanted === null || (held !== undefined && wanted.name === undefined);
    if (nothingNew && (!this.#state.profileDirty || this.#state.people.profile === 0)) return;
    const outcome = { superseded: false };
    await this.#change(
      "profile",
      async (people) => {
        // Changed on another device since this was written down. The newer one stands.
        const superseded = wanted !== null && options.fresh !== true && people.profile !== wanted.base;
        outcome.superseded = superseded;
        const change = superseded ? null : wanted;
        people.name = (change?.name === undefined ? null : cleanName(change.name)) ?? people.name;
        const picture = held === undefined ? change?.picture : undefined;
        if (picture !== undefined) people.picture = picture?.ref ?? null;
        people.profile = versionAfter(people.profile, this.#today());
        const inner = JSON.stringify(encodeProfile({ version: people.profile, name: people.name, picture: people.picture }));
        const boxes = await this.#sealTo("profile", () => inner);
        return { body: { boxes, ...(picture === undefined ? {} : { pic: picture?.blob ?? null }) }, edited: true };
      },
      options,
    );
    this.#state.profileDirty = false;
    if (this.#state.waiting.profile === wanted) this.#state.waiting.profile = held !== undefined && !outcome.superseded ? { base: this.#state.people.profile, picture: held } : null;
    if (outcome.superseded) this.#giveUp({ what: "profile", id: null, why: "superseded" });
    await this.#save();
  }

  #giveUp(about: GivenUp): void {
    this.#state.givenUp = [...this.#state.givenUp, about].slice(-MAX_WAITING);
  }

  /** For things done on the side. Whatever was asked for has already worked, and this is tried again later. */
  async #quietly(work: () => Promise<void>): Promise<Code | null> {
    try {
      await work();
      return null;
    } catch (error) {
      if (error instanceof FriendsError && error.code !== "opened_elsewhere") return error.code;
      throw error;
    }
  }

  // posting

  /**
   * Writes a post down and sends it. Returns its id, for taking it back. Never
   * fails for lack of a network: it goes out with the next sync instead.
   *
   * Whatever is passed in is checked here once more. Names from the rehab list are
   * taken out. A rehab part among the body parts, a workout with nothing else on it,
   * or anything a friend's app would refuse throws "nothing_to_share" and goes nowhere.
   * `notBefore` holds it back, so that undoing a workout means nobody ever saw it;
   * then call sendWaiting() when it is time.
   */
  publish(payload: WorkoutPayload | QuotePayload, options: { notBefore?: number } = {}): Promise<string> {
    return this.#queue(async () => {
      const checked = sendable(payload, this.#today(), this.#isPrivate);
      if (checked === null || (checked.payload.kind !== "workout" && checked.payload.kind !== "quote")) throw new FriendsError("nothing_to_share");
      const post: OwnPost = {
        id: newToken(),
        at: this.#minute(),
        payload: checked.payload,
        thread: toBase64Url(randomBytes(32)),
        open: true,
        stream: this.#state.stream,
        counters: {},
      };
      // Measured with the largest numbers it could get, before anything waits to be sent.
      if (!fits("post", postText(post, MAX_STREAM, MAX_COUNTER, checked.wire))) throw new FriendsError("reply_too_long");
      this.#expire();
      const { own, waiting } = this.#state;
      if (waiting.posts.length >= MAX_WAITING) throw new FriendsError("rate_limited");
      own.push(post);
      waiting.posts.push({ id: post.id, day: this.#today(), notBefore: options.notBefore ?? 0 });
      await this.#save();
      try {
        await this.#ready();
        await this.#flushPosts({});
      } catch (error) {
        if (willRetry(error)) return post.id;
        // Said here and now, so not once more after the next sync.
        this.#state.givenUp = this.#state.givenUp.filter((item) => item.id !== post.id);
        throw error;
      }
      return post.id;
    });
  }

  /** Words of your own or someone else's, with who said it. */
  publishQuote(text: string, credit: string | null): Promise<string> {
    const quote = buildQuote(text, credit);
    if (typeof quote !== "string") return this.publish(quote);
    return Promise.reject(new FriendsError(quote === "too_long" ? "reply_too_long" : "reply_rejected"));
  }

  /** Sends whatever is due, without reading anything. */
  sendWaiting(): Promise<void> {
    return this.#queue(async () => {
      await this.#ready();
      await this.#flushPosts({});
    });
  }

  async #flushPosts(options: { auto?: boolean }): Promise<void> {
    if (this.#state.rebuilt) return;
    const now = this.#link.time();
    for (const item of [...this.#state.waiting.posts]) {
      const post = this.#state.own.find((own) => own.id === item.id);
      if (post !== undefined && item.notBefore > now) continue;
      if (post !== undefined) {
        try {
          await this.#sendPost(post, options);
        } catch (error) {
          if (willRetry(error)) throw error;
          // Refused for good. It must not hold up the ones behind it.
          this.#dropWaiting(item.id);
          this.#state.own = this.#state.own.filter((own) => own !== post);
          this.#giveUp({ what: "post", id: item.id, why: error instanceof FriendsError ? error.code : "server_down" });
          await this.#save();
          throw error;
        }
      }
      this.#dropWaiting(item.id);
      await this.#save();
    }
  }

  #dropWaiting(id: string): void {
    this.#state.waiting.posts = this.#state.waiting.posts.filter((item) => item.id !== id);
  }

  async #sendPost(post: OwnPost, options: { auto?: boolean }): Promise<void> {
    await this.#change(
      "post",
      async (people) => {
        // Each friend's number is settled once. A second try carries the same one,
        // so a copy that did arrive is recognised.
        for (const { friend, known } of await this.#targets()) post.counters[friend.uid] ??= ++known.sent;
        await this.#save();
        const wire = encodePayload(post.payload);
        const boxes = await this.#sealTo("post", ({ friend }) => {
          const counter = new Map(Object.entries(post.counters)).get(friend.uid);
          return counter === undefined ? null : postText(post, post.stream, counter, wire);
        });
        const first = post.payload.kind === "workout" && !people.shared;
        people.shared ||= first;
        return { body: { pid: post.id, rec: await this.#sealRecord(post), boxes }, edited: first };
      },
      options,
    );
  }

  #sealRecord(post: OwnPost): Promise<string> {
    const counters = Object.entries(post.counters).map(([uid, counter]) => [uid.slice(0, SHORT_UID), counter]);
    return sealShared(newest(this.#keys), this.uid, `post\n${post.id}`, [post.at, encodePayload(post.payload), post.thread, post.stream, counters], RECORD_BYTES);
  }

  /** Takes a post back, sent or not, from any of your devices. Without a network it is gone here now and there later. */
  retract(id: string): Promise<void> {
    return this.#queue(async () => {
      const post = this.#state.own.find((item) => item.id === id);
      if (post === undefined) throw new FriendsError("post_gone");
      const { waiting } = this.#state;
      const neverSent = waiting.posts.some((item) => item.id === id) && Object.keys(post.counters).length === 0;
      this.#dropWaiting(id);
      this.#state.own = this.#state.own.filter((item) => item !== post);
      this.#dropNotes((note) => note.owner === this.uid && note.post === id);
      if (!neverSent) waiting.retractions.push({ id, stream: post.stream, counters: { ...post.counters } });
      await this.#save();
      try {
        await this.#ready();
        await this.#flushRetractions({});
      } catch (error) {
        if (!willRetry(error)) throw error;
      }
    });
  }

  async #flushRetractions(options: { auto?: boolean }): Promise<void> {
    for (const item of [...this.#state.waiting.retractions]) {
      const original = new Map(Object.entries(item.counters));
      const numbers = new Map<string, number>();
      await this.#change(
        "retract",
        async () => {
          for (const { friend, known } of await this.#targets()) if (!numbers.has(friend.uid)) numbers.set(friend.uid, ++known.sent);
          await this.#save();
          const boxes = await this.#sealTo("post", ({ friend }) => {
            const counter = original.get(friend.uid);
            const number = numbers.get(friend.uid);
            if (counter === undefined || number === undefined) return null;
            const wire = encodePayload({ kind: "delete", id: item.id, stream: item.stream, counter });
            return JSON.stringify({ v: 1, i: item.id, s: this.#state.stream, n: number, a: this.#minute(), p: wire });
          });
          return { body: { pid: item.id, boxes }, edited: false };
        },
        options,
      );
      this.#state.waiting.retractions = this.#state.waiting.retractions.filter((other) => other !== item);
      await this.#save();
    }
  }

  /** Everyone's stats. Checked like a post. The newest one wins, whichever device sent it. */
  publishCard(card: CardPayload): Promise<void> {
    return this.#queue(async () => {
      const checked = sendable(card, this.#today(), this.#isPrivate);
      if (checked?.payload.kind !== "card") throw new FriendsError("nothing_to_share");
      this.#state.waiting.card = { day: this.#today(), wire: checked.wire };
      await this.#save();
      try {
        await this.#ready();
        await this.#flushCard({});
      } catch (error) {
        if (!willRetry(error)) throw error;
      }
    });
  }

  async #flushCard(options: { auto?: boolean }): Promise<void> {
    const { card } = this.#state.waiting;
    if (card === null || this.#state.rebuilt) return;
    for (let attempt = 0; card.day >= this.#today() - 1; attempt++) {
      const version = versionAfter(this.#state.cardVersion, this.#today());
      const inner = JSON.stringify({ v: 1, n: version, p: card.wire });
      const reply = await this.#change("card", async () => ({ body: { ver: version, boxes: await this.#sealTo("card", () => inner) }, edited: false }), options, ["ver"]);
      // A server cannot push the number so high that nothing is ever newer.
      const latest = int(reply?.get("ver"), 0, (this.#today() + 4) * 1000) ?? version;
      this.#state.cardVersion = Math.max(version, latest);
      // Another of our devices was ahead. Go again with a higher number.
      if (latest <= version || attempt >= 2) break;
    }
    // From an earlier day, the other devices have said something newer since.
    if (this.#state.waiting.card === card) this.#state.waiting.card = null;
    await this.#save();
  }

  // replies and reactions

  /** What the feed shows, newest first: friends' posts and your own, with what you may see on them. */
  feed(): PostView[] {
    const { own, feed, notes, paused, waiting } = this.#state;
    const people = new Map(this.people().map((person) => [person.uid, person]));
    const author = (uid: string): Author | undefined => (uid === this.uid ? "me" : people.get(uid));
    const visible = paused.includes("replies") ? [] : [...notes].sort((a, b) => a.at - b.at);
    const unsent = new Set(waiting.posts.map((item) => item.id));
    const views: PostView[] = [];
    const add = (owner: string, item: { id: string; at: number; payload: PostPayload; open: boolean }): void => {
      const by = author(owner);
      if (by === undefined) return;
      const view: PostView = { id: item.id, owner, by, at: item.at * MINUTE_MS, post: showPayload(item.payload), waiting: by === "me" && unsent.has(item.id), repliesOpen: item.open, replies: [], reactions: [] };
      for (const note of visible) {
        // Friends only, checked again here, however the note got into the list.
        const writer = note.owner === owner && note.post === item.id ? author(note.writer) : undefined;
        if (writer === undefined) continue;
        if (note.kind === "reaction" && !note.unreadable) view.reactions.push({ id: note.id, by: writer, emoji: note.text });
        else view.replies.push({ id: note.id, by: writer, at: note.at * MINUTE_MS, text: note.unreadable ? null : new FriendText(note.text), canRemove: writer === "me" || by === "me" });
      }
      views.push(view);
    };
    for (const item of own) add(this.uid, item);
    for (const item of feed) add(item.from, item);
    // Times are to the minute. Within one, whichever was written later goes first.
    const order = new Map(views.map((view, index) => [view, index]));
    return views.sort((a, b) => b.at - a.at || (order.get(b) ?? 0) - (order.get(a) ?? 0));
  }

  #threadOf(owner: string, post: string): Thread | null {
    const item =
      owner === this.uid
        ? this.#state.own.find((sent) => sent.id === post)
        : this.#state.feed.find((received) => received.from === owner && received.id === post);
    const key = item === undefined ? null : fromBase64Url(item.thread, 32);
    return key === null ? null : { owner, post, key };
  }

  /**
   * Seen by the post's owner and by friends you both have. You are not told who that
   * is, or how many. To try one again after a lost answer, pass the id you got from
   * newReplyId() the first time: then it is never there twice.
   */
  reply(owner: string, post: string, typed: string, id: string = newToken()): Promise<string> {
    const clean = cleanText(typed, REPLY_LIMITS);
    if (typeof clean === "string") return Promise.reject(new FriendsError(clean === "too_long" ? "reply_too_long" : "reply_rejected"));
    return this.#sendNote("reply", owner, post, clean.text, id);
  }

  /** One emoji. Replaces the one you had on that post. */
  react(owner: string, post: string, typed: string): Promise<string> {
    const clean = cleanText(typed, REPLY_LIMITS);
    if (typeof clean === "string" || !isEmoji(clean.text)) return Promise.reject(new FriendsError("reply_rejected"));
    return this.#sendNote("reaction", owner, post, clean.text, newToken());
  }

  #sendNote(kind: NoteKind, owner: string, post: string, text: string, id: string): Promise<string> {
    return this.#queue(async () => {
      // Sealed to everyone on the list, so not before the list was looked over. See confirmFriends.
      if (token(id, TOKEN_CHARS) === null || this.#state.rebuilt) throw new FriendsError("reply_rejected");
      await this.#ready();
      const thread = this.#threadOf(owner, post);
      if (thread === null) throw new FriendsError("reply_rejected");
      const mine = this.#state.notes.filter((item) => item.writer === this.uid && item.post === post && item.owner === owner);
      const now = this.#minute();
      let version = Math.max(now, ...mine.map((item) => item.version + 1));
      let note: NoteContent = { id, kind, text, at: now, version };
      if (!noteFits(note)) throw new FriendsError("reply_too_long");
      for (let attempt = 0; ; attempt++) {
        note = { ...note, version };
        const latest = await this.#writeNote(thread, note);
        // Another of our devices was ahead. Go again with a higher number.
        if (latest <= version) break;
        if (attempt >= 2) throw new FriendsError("server_down");
        version = latest + 1;
      }
      this.#keepNote({ ...note, owner, post, writer: this.uid, unreadable: false });
      await this.#save();
      return id;
    });
  }

  /** Gives back the newest version there is, which is higher than ours if this one was not taken. */
  async #writeNote(thread: Thread, note: NoteContent): Promise<number> {
    const { owner, post } = thread;
    try {
      const reply = await this.#change(
        note.kind === "reply" ? "reply" : "react",
        async () => {
          // One for every friend of ours, whether or not they can see the post. We do
          // not know which can, and the server does not say. And one for our other devices.
          const boxes = await this.#sealAll(({ friend, keys }) => sealNote(this.#writer, { uid: friend.uid, boxPub: keys.boxPub }, thread, note));
          boxes[this.uid] = await sealNote(this.#writer, { uid: this.uid, boxPub: newest(this.#keys).boxPub }, thread, note);
          return { body: { to: owner, pid: post, id: note.id, ver: note.version, boxes }, edited: false };
        },
        {},
        ["ver"],
      );
      return int(reply?.get("ver"), 1, note.version + 1_000_000) ?? note.version;
    } catch (error) {
      throw isCode(error, "request_gone") ? new FriendsError("reply_rejected") : error;
    }
  }

  /** One note is one owner's mailbox and one id. The id alone could be used twice, on two people's posts. */
  #keepNote(note: Note): void {
    const same = (other: Note): boolean =>
      other.owner === note.owner &&
      (other.id === note.id || (note.kind === "reaction" && other.kind === "reaction" && other.writer === note.writer && other.post === note.post));
    // An older reaction played back does not replace a newer one.
    if (this.#state.notes.some((other) => same(other) && other.version >= note.version && !other.unreadable)) return;
    this.#dropNotes(same);
    this.#state.notes = [...this.#state.notes, note];
  }

  #dropNotes(gone: (note: Note) => boolean): void {
    this.#state.notes = this.#state.notes.filter((note) => !gone(note));
  }

  /** Your own reply or reaction anywhere, or anyone's on a post of yours, readable or not. */
  removeNote(owner: string, id: string): Promise<void> {
    return this.#queue(async () => {
      const note = this.#state.notes.find((item) => item.owner === owner && item.id === id);
      if (note === undefined || (owner !== this.uid && note.writer !== this.uid)) throw new FriendsError("post_gone");
      await this.#ready();
      await this.#change(owner === this.uid ? "moderate" : "unreply", () => ({ body: owner === this.uid ? { id } : { to: owner, id }, edited: false }));
      this.#dropNotes((item) => item.owner === owner && item.id === id);
      await this.#save();
    });
  }

  /** On your own post. Replies already there stay. */
  setReplies(post: string, isOpen: boolean): Promise<void> {
    return this.#queue(async () => {
      if (!this.#state.own.some((sent) => sent.id === post)) throw new FriendsError("post_gone");
      await this.#ready();
      await this.#change("replies", () => ({ body: { pid: post, open: isOpen }, edited: false }));
      for (const item of this.#state.own) if (item.id === post) item.open = isOpen;
      await this.#save();
    });
  }

  // reading

  /**
   * Reads first, then sends what was waiting: a device that was away for a month must
   * hear who is still a friend before it says anything. `auto` is for the app's own
   * refreshes, which back off after failures. A tap does not.
   */
  sync(options: { auto?: boolean } = {}): Promise<SyncReport> {
    return this.#queue(async () => {
      await this.#ready(options);
      const report = this.#report;
      report.unsent = null;
      this.#expire();
      await this.#readLater(report);
      for (let page = 0, more = true; more && page < MAX_PAGES; page++) {
        more = await this.#readPage(options);
        await this.#save();
      }
      this.#state.updatedAt = this.#options.now();
      await this.#findUnreadable(report);
      report.unsent ??= await this.#quietly(() => this.#declineUnreadable(options));
      await this.#sendAll(report, options);
      await this.#fetchPictures(report);
      report.waiting = (await this.#requests()).length;
      report.givenUp = this.#state.givenUp;
      this.#state.givenUp = [];
      report.missing = Object.values(this.#state.known).reduce((sum, known) => sum + missingCount(known.replay), 0);
      await this.#save();
      this.#report = newReport();
      return report;
    });
  }

  /** One thing failing does not stop the others, and every failure ends up in the report. */
  async #sendAll(report: SyncReport, options: { auto?: boolean }): Promise<void> {
    for (const work of [
      () => this.#writeBack(options),
      () => this.#flushEndings(options),
      () => this.#answerFriends(options),
      () => this.#flushRetractions(options),
      () => this.#flushProfile(options),
      () => this.#flushPosts(options),
      () => this.#flushCard(options),
    ]) {
      const code = await this.#quietly(work);
      report.unsent ??= code;
    }
  }

  /** The server has an old or damaged list, whoever put it there. Our other devices need a good one. */
  async #writeBack(options: { auto?: boolean }): Promise<void> {
    if (!this.#state.unwritten) return;
    await this.#change("put", () => ({ body: {}, edited: true }), options);
    await this.#save();
  }

  async #readPage(options: { auto?: boolean }): Promise<boolean> {
    const state = this.#state;
    const report = this.#report;
    const since: Record<string, unknown> = {};
    for (const friend of state.people.friends) {
      const known = state.known[friend.uid];
      if (known === undefined) continue;
      const { post, card, profile, note } = known.places;
      const [keys] = await this.#keysOf(friend);
      since[friend.uid] = [post, card, profile, note, keys?.epoch ?? 0];
    }
    const { post, note } = state.ownPlaces;
    const reply = await this.#link.call("sync", { rev: state.rev, own: [post, note], since }, SYNC_REPLY, options);
    state.paused = PARTS.filter((part) => list(reply.get("paused"), PARTS.length)?.includes(part) === true);
    const epoch = int(reply.get("epoch"), 1, MAX_EPOCH);
    this.#checkEpoch(epoch);
    state.devices = (list(reply.get("devices"), DEVICE_CAP) ?? []).flatMap((entry) => {
      const [rawId, rawDay] = list(entry, 2) ?? [];
      const id = token(rawId, NAME_CHARS);
      const day = int(rawDay, 0, 1_000_000);
      return id === null || day === null ? [] : [{ id, day }];
    });
    await this.#readPeople(reply.get("people"));
    await this.#readFriends(reply.get("friends"), report);
    this.#readIncoming(reply.get("incoming"), report);
    await this.#readKeys(reply.get("keys"), report);
    // Whoever was added in the middle of a lost call has not been told what we are called now.
    const owed = list(reply.get("owed"), FRIEND_CAP) ?? [];
    if (this.#friends().some((friend) => owed.includes(friend.uid) && this.#knows(friend) && state.known[friend.uid]?.unreachable !== true)) state.profileDirty = true;
    await this.#readOwn(reply.get("own"), reply.get("live"), report);
    await this.#readPosts(reply.get("posts"), report);
    await this.#readCards(reply.get("cards"), report);
    await this.#readProfiles(reply.get("profiles"), report);
    await this.#readNotes(reply.get("notes"), report);
    return reply.get("more") === true;
  }

  async #readPeople(value: unknown): Promise<void> {
    if (value === null) return;
    const map = fields(value, ["rev", "blob"]);
    const rev = int(map?.get("rev"), 1, Number.MAX_SAFE_INTEGER);
    const blob = token(map?.get("blob"), PEOPLE_CHARS);
    if (rev === null || blob === null) throw new FriendsError("server_down");
    await this.#adopt(rev, blob, newest(this.#keys).epoch);
  }

  async #readFriends(value: unknown, report: SyncReport): Promise<void> {
    const entries = list(value, FRIEND_CAP * 2);
    if (entries === null) throw new FriendsError("server_down");
    const state = this.#state;
    const before = new Set(state.edges);
    const present: string[] = [];
    const undecided = new Set<string>();
    const met: { found: NonNullable<Awaited<ReturnType<typeof openAcceptance>>>; asked: Outgoing }[] = [];
    const strangers: string[] = [];
    for (const entry of entries) {
      const map = fields(entry, ["uid"], ["box", "wait"]);
      const uid = token(map?.get("uid"), NAME_CHARS);
      if (uid === null) continue;
      if (map?.has("wait") === true) undecided.add(uid);
      else if (state.people.friends.some((friend) => friend.uid === uid)) {
        present.push(uid);
        await this.#noteAnswer(uid, token(map?.get("box"), ENVELOPE_CHARS));
      } else {
        // The server says this is a friend. It counts only if they accepted a
        // request of ours with the root key behind the ID we typed.
        const box = token(map?.get("box"), ENVELOPE_CHARS);
        const asked = (requestId: string): Outgoing | undefined => state.people.outgoing.find((item) => item.requestId === requestId);
        const found = box === null ? null : await openAcceptance(this.#reader, uid, box, (id) => asked(id)?.friendId, this.#today());
        const request = found === null ? undefined : asked(found.requestId);
        const wasRefused = state.waiting.endings.some((end) => end.uid === uid) || (request !== undefined && cameTooLate(state.people, uid, request.at));
        if (found !== null && request !== undefined && !wasRefused) met.push({ found, asked: request });
        else strangers.push(uid);
      }
    }
    state.edges = present;
    for (const { found, asked } of met) {
      await this.#change("put", (people) => {
        if (people.friends.some((friend) => friend.uid === found.uid) || people.friends.length >= FRIEND_CAP) return null;
        // Taken back on another device in the meantime.
        if (!people.outgoing.some((item) => item.requestId === asked.requestId)) return null;
        people.outgoing = people.outgoing.filter((item) => item.requestId !== asked.requestId);
        people.friends = [...people.friends, this.#newFriend(found, asked.requestId, asked.tag)];
        return { body: {}, edited: true };
      });
      if (state.people.friends.some((friend) => friend.uid === found.uid && friend.via === asked.requestId)) this.#meet(found, asked.requestId);
    }
    for (const uid of strangers) {
      // Not from any list or request of ours. Say so to the server, which frees the place.
      report.rejected++;
      if (state.waiting.endings.some((end) => end.uid === uid)) continue;
      await this.#change("drop", (people) => (people.friends.some((friend) => friend.uid === uid) ? null : { body: { uids: [uid], how: "unfriend" }, edited: false }));
    }
    const left = state.people.friends.filter((friend) => !state.edges.includes(friend.uid) && !undecided.has(friend.uid) && !state.waiting.endings.some((end) => end.uid === friend.uid));
    if (left.length > 0) {
      const names = left.map((friend) => friend.label ?? state.known[friend.uid]?.name ?? friend.firstName);
      await this.#change("put", (people) => {
        people.friends = people.friends.filter((friend) => !left.some((gone) => gone.uid === friend.uid && gone.via === friend.via));
        return { body: {}, edited: true };
      });
      // An accept that never went through is not somebody leaving.
      report.removed.push(...names.filter((_, at) => before.has(left[at]?.uid ?? "")));
    }
    this.#prune();
    if (!state.rebuilt) for (const friend of this.#friends()) if (!before.has(friend.uid)) report.newFriends.push(friend.firstName);
  }

  /**
   * You asked each other, and one of you said yes. Their app answers the other request
   * by itself, which proves that the ID you typed is theirs. So it is not waiting any
   * more. The server gives the same answer for two weeks: after the first time there is
   * nothing left to do.
   */
  async #noteAnswer(uid: string, box: string | null): Promise<void> {
    const { outgoing } = this.#state.people;
    if (box === null || outgoing.length === 0) return;
    const found = await openAcceptance(this.#reader, uid, box, (id) => outgoing.find((item) => item.requestId === id)?.friendId, this.#today());
    if (found === null) return;
    await this.#change("put", (people) => {
      const asked = people.outgoing.find((item) => item.requestId === found.requestId);
      const friend = people.friends.find((item) => item.uid === uid);
      if (asked === undefined || friend === undefined) return null;
      people.outgoing = people.outgoing.filter((item) => item !== asked);
      friend.tag = asked.tag;
      return { body: {}, edited: true };
    });
  }

  /** The other side of it. Changes nothing here, and nothing between the two of you. */
  async #answerFriends(options: { auto?: boolean }): Promise<void> {
    if (this.#state.rebuilt) return;
    const mine = await this.#mySecrets();
    for (const item of [...this.#state.incoming]) {
      const { uid } = item;
      if (!this.#friends().some((friend) => friend.uid === uid)) continue;
      const request = await this.#openRequest(mine, item);
      if (request === null) continue;
      const answer = await sealAcceptance(this.#introduction(this.#state.people), this.#salt(), request, this.#today());
      await this.#change("accept", () => ({ body: { from: uid, id: request.requestId, box: answer }, edited: false }), options);
      this.#dropRequest(uid);
      await this.#save();
    }
  }

  #readIncoming(value: unknown, report: SyncReport): void {
    const entries = list(value, 100);
    if (entries === null) throw new FriendsError("server_down");
    const next: Local["incoming"] = [];
    for (const entry of entries) {
      const map = fields(entry, ["uid", "id", "box"]);
      const uid = token(map?.get("uid"), NAME_CHARS);
      const id = token(map?.get("id"), TOKEN_CHARS);
      const box = token(map?.get("box"), REQUEST_CHARS);
      if (uid === null || id === null || box === null) report.rejected++;
      else next.push({ uid, id, box });
    }
    this.#state.incoming = next;
  }

  async #findUnreadable(report: SyncReport): Promise<void> {
    const mine = await this.#mySecrets();
    for (const item of this.#state.incoming) {
      // One from a friend may be from a later version of the app. Declining it would end the friendship.
      if (this.#state.people.friends.some((friend) => friend.uid === item.uid)) continue;
      const request = await this.#openRequest(mine, item);
      if (request !== null) continue;
      item.unreadable = true;
      // Counted once, however often clearing them fails.
      const short = toBase64Url((await sha256(utf8(item.uid + item.box))).slice(0, 9));
      if (this.#state.refused.includes(short)) continue;
      this.#state.refused = [...this.#state.refused, short].slice(-MAX_REFUSED);
      report.unreadable++;
    }
  }

  /** Left alone they would sit there unseen and take up the room of real ones. */
  async #declineUnreadable(options: { auto?: boolean }): Promise<void> {
    const { friends } = this.#state.people;
    const uids = this.#state.incoming.filter((item) => item.unreadable === true && !friends.some((friend) => friend.uid === item.uid)).map((item) => item.uid).slice(0, MAX_CLEARED);
    if (uids.length === 0) return;
    await this.#change("drop", () => ({ body: { uids, how: "decline" }, edited: false }), options);
    this.#state.incoming = this.#state.incoming.filter((item) => !uids.includes(item.uid));
    await this.#save();
  }

  /**
   * Keys of a friend's, vouched for by the root key their ID stands for. Older ones
   * are welcome: a new device needs them for older posts. The newest is what counts.
   */
  async #readKeys(value: unknown, report: SyncReport): Promise<void> {
    for (const entry of list(value, FRIEND_CAP * KEPT_EPOCHS) ?? []) {
      const map = fields(entry, ["uid", "doc"]);
      const doc = map?.get("doc");
      const friend = this.#state.people.friends.find((item) => item.uid === map?.get("uid"));
      const known = friend === undefined ? undefined : this.#state.known[friend.uid];
      const root = friend === undefined ? null : fromBase64Url(friend.root, PUBLIC_KEY_BYTES);
      if (friend === undefined || known === undefined || root === null || typeof doc !== "string") {
        report.rejected++;
        continue;
      }
      const current = await this.#keysOf(friend);
      const keys = await readKeysDoc(root, doc);
      if (keys === null) {
        known.unreachable = current.length === 0;
        report.rejected++;
      } else if (!current.some((other) => other.epoch === keys.epoch)) {
        const newer = current.filter((other) => other.epoch > keys.epoch).length;
        known.keys = [...known.keys.slice(0, newer), doc, ...known.keys.slice(newer)].slice(0, KEPT_EPOCHS);
        known.unreachable = false;
      }
    }
  }

  /** Posts from our other devices, and what became of the ones from this one. */
  async #readOwn(value: unknown, rawLive: unknown, report: SyncReport): Promise<void> {
    const entries = list(value, MAX_ITEMS);
    const live = list(rawLive, 1000);
    if (entries === null || live === null) throw new FriendsError("server_down");
    const state = this.#state;
    const twins: OwnPost[] = [];
    for (const entry of entries) {
      const map = fields(entry, ["pid", "place", "rec"]);
      const id = token(map?.get("pid"), TOKEN_CHARS);
      const place = token(map?.get("place"), TOKEN_CHARS);
      const rec = token(map?.get("rec"), RECORD_CHARS);
      if (id === null || place === null || rec === null) {
        report.rejected++;
        continue;
      }
      state.ownPlaces.post = place;
      if (state.own.some((post) => post.id === id)) continue;
      const post = await this.#openRecord(id, rec);
      if (post === null) report.rejected++;
      else if (!state.waiting.retractions.some((item) => item.id === id)) {
        if (post.stream === state.stream) twins.push(post);
        state.own.push(post);
      }
    }
    if (twins.length > 0) this.#partFromTwin(twins);
    const waiting = new Set(state.waiting.posts.map((item) => item.id));
    state.own = state.own.filter((post) => live.includes(post.id) || waiting.has(post.id));
  }

  /**
   * A post numbered by this device that this device never made: it was copied to
   * another computer, keys and all. Friends take the second post with a number for a
   * repeat, and drop it without a word. So this one starts numbering afresh, and
   * whatever shared a number goes out again. A friend who has it already sees no change.
   */
  #partFromTwin(twins: readonly OwnPost[]): void {
    const state = this.#state;
    const made = state.own.filter((post) => post.stream === state.stream);
    const numbers = (post: OwnPost): string[] => Object.entries(post.counters).map(([uid, counter]) => `${uid} ${counter}`);
    const clash = (one: OwnPost, other: OwnPost): boolean => twins.includes(one) !== twins.includes(other) && numbers(one).some((number) => numbers(other).includes(number));
    const isWaiting = (post: OwnPost): boolean => state.waiting.posts.some((item) => item.id === post.id);
    const again = made.filter((post) => isWaiting(post) || made.some((other) => clash(post, other)));
    state.stream = newStream();
    for (const known of Object.values(state.known)) known.sent = 0;
    for (const post of again) {
      post.stream = state.stream;
      post.counters = {};
      if (!isWaiting(post)) state.waiting.posts.push({ id: post.id, day: this.#today(), notBefore: 0 });
    }
  }

  /** With an older key, only as far as that key was still in use. */
  async #openRecord(id: string, rec: string): Promise<OwnPost | null> {
    const { epochs } = this.#keys;
    for (const epoch of epochs) {
      const value = await openShared([epoch], this.uid, `post\n${id}`, rec, RECORD_BYTES);
      if (value === null) continue;
      const post = this.#readRecord(id, value);
      return post !== null && keysCover({ uid: this.uid, keys: epochs }, epoch, Math.floor(post.at / 1440)) ? post : null;
    }
    return null;
  }

  #readRecord(id: string, value: unknown): OwnPost | null {
    const [rawAt, rawPayload, rawThread, rawStream, rawCounters] = list(value, 5) ?? [];
    const at = int(rawAt, 0, Number.MAX_SAFE_INTEGER);
    const thread = token(rawThread, NAME_CHARS);
    const stream = int(rawStream, 1, MAX_STREAM);
    // Judged as of the day it was made. It was fine then.
    const payload = at === null ? null : readPayload(rawPayload, Math.floor(at / 1440));
    if (at === null || thread === null || stream === null || payload === null || payload === "unknown" || payload.kind === "card" || payload.kind === "delete") return null;
    const counters: Record<string, number> = {};
    for (const entry of list(rawCounters, FRIEND_CAP) ?? []) {
      const [short, rawCounter] = list(entry, 2) ?? [];
      const friend = this.#state.people.friends.find((item) => item.uid.slice(0, SHORT_UID) === short);
      const counter = int(rawCounter, 1, MAX_COUNTER);
      if (friend !== undefined && counter !== null) counters[friend.uid] = counter;
    }
    return { id, at, payload, thread, open: true, stream, counters };
  }

  /** From a server entry to signed, decrypted text. The part every message shares. */
  async #openEntry(purpose: Purpose, entry: unknown, report: SyncReport): Promise<{ friend: Friend; known: Knowledge; text: string; keys: PublicEpoch; writer: Known } | null> {
    const map = fields(entry, ["uid", "place", "box"]);
    const box = token(map?.get("box"), ENVELOPE_CHARS);
    const place = token(map?.get("place"), TOKEN_CHARS);
    const friend = this.#friends().find((item) => item.uid === map?.get("uid"));
    const known = friend === undefined ? undefined : this.#state.known[friend.uid];
    if (friend === undefined || known === undefined || box === null || place === null) {
      report.rejected++;
      return null;
    }
    if (purpose === "post" || purpose === "card" || purpose === "profile") known.places[purpose] = place;
    const writer = { uid: friend.uid, keys: await this.#keysOf(friend) };
    const opened = await open(purpose, this.#reader, writer, box);
    if (opened === null) {
      report.problems.push({ code: "post_unreadable", uid: friend.uid });
      return null;
    }
    return { friend, known, writer, ...opened };
  }

  async #readPosts(value: unknown, report: SyncReport): Promise<void> {
    const entries = list(value, MAX_ITEMS);
    if (entries === null) throw new FriendsError("server_down");
    const opened: { from: string; text: string; epoch: number }[] = [];
    for (const entry of entries) {
      const post = await this.#openEntry("post", entry, report);
      if (post !== null) opened.push({ from: post.friend.uid, text: post.text, epoch: post.keys.epoch });
    }
    await this.#takePosts(opened, report);
  }

  /** Posts kept from before an update. Whatever still means nothing to us goes back. */
  async #readLater(report: SyncReport): Promise<void> {
    const waiting = this.#state.later;
    this.#state.later = [];
    await this.#takePosts(waiting, report);
  }

  async #takePosts(opened: Local["later"], report: SyncReport): Promise<void> {
    const state = this.#state;
    const posts: { item: Local["later"][number]; known: Knowledge; post: PostFields }[] = [];
    for (const item of opened) {
      const friend = this.#friends().find((other) => other.uid === item.from);
      const known = friend === undefined ? undefined : state.known[friend.uid];
      if (friend === undefined || known === undefined) continue;
      const inner = parseJson(item.text, PLAINTEXT_BYTES);
      const version = typeof inner === "object" && inner !== null ? new Map<string, unknown>(Object.entries(inner)).get("v") : null;
      if (typeof version === "number" && version > 1) {
        this.#keepForLater(item);
        continue;
      }
      const post = readPost(fields(inner, ["v", "i", "s", "n", "a", "p"], ["t"]), this.#today());
      const keys = await this.#keysOf(friend);
      const used = keys.find((other) => other.epoch === item.epoch);
      // Keys that were replaced, perhaps because they were stolen, are not believed about later days.
      if (post === null || used === undefined || !keysCover({ uid: friend.uid, keys }, used, Math.floor(post.at / 1440))) {
        report.problems.push({ code: "post_unreadable", uid: item.from });
      } else posts.push({ item, known, post });
    }
    // The author's order, whatever order the server chose.
    posts.sort((a, b) => a.post.stream - b.post.stream || a.post.counter - b.post.counter);
    for (const { item, known, post } of posts) {
      const { id, stream, counter, at, payload, thread } = post;
      const read = readPayload(payload, this.#today());
      if (read === "unknown") {
        this.#keepForLater(item);
        continue;
      }
      if (!admit(known.replay, stream, counter, { firstSeenIsStart: !known.fromStart })) continue;
      if (read === null || read.kind === "card" || (read.kind !== "delete" && thread === null)) {
        report.problems.push({ code: "post_unreadable", uid: item.from });
      } else if (read.kind === "delete") {
        excuse(known.replay, read.stream, read.counter);
        state.feed = state.feed.filter((other) => !(other.from === item.from && other.id === read.id));
        this.#dropNotes((note) => note.owner === item.from && note.post === read.id);
      } else if (!state.feed.some((other) => other.from === item.from && other.id === id)) {
        state.feed.push({ from: item.from, id, stream, counter, at: Math.min(at, this.#minute() + AHEAD_MINUTES), payload: read, thread: thread ?? "", open: true });
        report.newPosts++;
      }
    }
  }

  #keepForLater(item: Local["later"][number]): void {
    if (this.#state.later.some((other) => other.from === item.from && other.text === item.text)) return;
    this.#state.later = [...this.#state.later, item].slice(-MAX_LATER);
  }

  /** Cards and profiles replace each other, so only a friend's newest keys may sign one. */
  async #openCurrent(purpose: "card" | "profile", entry: unknown, report: SyncReport): Promise<{ friend: Friend; known: Knowledge; text: string; epoch: number } | null> {
    const opened = await this.#openEntry(purpose, entry, report);
    return opened === null || opened.keys.epoch !== opened.writer.keys[0]?.epoch ? null : { ...opened, epoch: opened.keys.epoch };
  }

  async #readCards(value: unknown, report: SyncReport): Promise<void> {
    const entries = list(value, FRIEND_CAP);
    if (entries === null) throw new FriendsError("server_down");
    for (const entry of entries) {
      const opened = await this.#openCurrent("card", entry, report);
      if (opened === null) continue;
      const map = fields(parseJson(opened.text, PLAINTEXT_BYTES), ["v", "n", "p"]);
      const version = int(map?.get("n"), 1, Number.MAX_SAFE_INTEGER);
      const read = readPayload(map?.get("p"), this.#today());
      if (map?.get("v") !== 1 || version === null || read === null || read === "unknown" || read.kind !== "card") {
        report.problems.push({ code: "post_unreadable", uid: opened.friend.uid });
      } else if (isNewer(opened.known.card, opened.epoch, version)) {
        opened.known.card = { epoch: opened.epoch, version };
        this.#state.cards = { ...this.#state.cards, [opened.friend.uid]: read };
      }
    }
  }

  /** A friend's stats, or null when none have come yet. */
  cardOf(uid: string): CardPayload | null {
    return this.#friends().some((friend) => friend.uid === uid) ? (this.#state.cards[uid] ?? null) : null;
  }

  async #readProfiles(value: unknown, report: SyncReport): Promise<void> {
    const entries = list(value, FRIEND_CAP);
    if (entries === null) throw new FriendsError("server_down");
    for (const entry of entries) {
      const opened = await this.#openCurrent("profile", entry, report);
      if (opened === null) continue;
      const { friend, known, text } = opened;
      const profile = readProfile(parseJson(text, PLAINTEXT_BYTES));
      if (profile === null || profile === "name_rejected") {
        report.problems.push({ code: profile ?? "post_unreadable", uid: friend.uid });
        continue;
      }
      // Newest wins, so an older one played back changes nothing.
      if (!isNewer(known.profile, opened.epoch, profile.version)) continue;
      known.profile = { epoch: opened.epoch, version: profile.version };
      if (profile.name !== known.name) {
        report.renamed.push({ uid: friend.uid, from: known.name, to: profile.name });
        known.renamedFrom ??= known.name;
        known.name = profile.name;
      }
      known.picture = profile.picture;
      if (profile.picture === null) this.#state.pictures = without(this.#state.pictures, friend.uid);
    }
  }

  async #readNotes(value: unknown, report: SyncReport): Promise<void> {
    const threads = list(value, FRIEND_CAP + 1);
    if (threads === null) throw new FriendsError("server_down");
    for (const entry of threads) {
      const map = fields(entry, ["uid", "have", "items", "shut"]);
      const owner = token(map?.get("uid"), NAME_CHARS);
      const have = list(map?.get("have"), 5000);
      const items = list(map?.get("items"), MAX_ITEMS);
      const shut = list(map?.get("shut"), 200);
      const known = owner === null ? undefined : this.#state.known[owner];
      if (owner === null || have === null || items === null || shut === null || (known === undefined && owner !== this.uid)) {
        report.rejected++;
        continue;
      }
      for (const item of items) await this.#readNote(owner, known?.places ?? this.#state.ownPlaces, item, report);
      // Taken back, removed by the owner, or by someone who is no longer around.
      this.#dropNotes((note) => note.owner === owner && !have.includes(note.id));
      const posts = owner === this.uid ? this.#state.own : this.#state.feed.filter((item) => item.from === owner);
      for (const post of posts) post.open = !shut.includes(post.id);
    }
  }

  async #readNote(owner: string, places: { note: string }, entry: unknown, report: SyncReport): Promise<void> {
    const map = fields(entry, ["id", "pid", "uid", "kind", "box"]);
    const id = token(map?.get("id"), TOKEN_CHARS);
    const post = token(map?.get("pid"), TOKEN_CHARS);
    const writer = token(map?.get("uid"), NAME_CHARS);
    const kind: NoteKind = map?.get("kind") === "reaction" ? "reaction" : "reply";
    const box = token(map?.get("box"), kind === "reaction" ? SMALL_ENVELOPE_CHARS : ENVELOPE_CHARS);
    if (id === null || post === null || writer === null) {
      report.rejected++;
      return;
    }
    places.note = id;
    if (this.#state.notes.some((note) => note.owner === owner && note.id === id)) return;
    const friend = this.#friends().find((item) => item.uid === writer);
    const from: Known | null = writer === this.uid ? { uid: this.uid, keys: this.#keys.epochs } : friend === undefined ? null : { uid: writer, keys: await this.#keysOf(friend) };
    const thread = this.#threadOf(owner, post);
    // Not a friend, or a post we do not have: not ours to see, so it is not mentioned.
    if (from === null || thread === null) return;
    const note = box === null ? null : await openNote(this.#reader, from, thread, kind, box, this.#today());
    if (note?.id === id) {
      this.#keepNote({ ...note, owner, post, writer, unreadable: false });
      return;
    }
    report.problems.push({ code: "reply_rejected", uid: writer });
    // On our own post others may be able to read what we cannot, so it must stay removable.
    if (owner === this.uid) this.#keepNote({ id, kind, at: 0, version: 0, text: "", owner, post, writer, unreadable: true });
  }

  async #fetchPictures(report: SyncReport): Promise<void> {
    if (this.#state.paused.includes("pictures")) return;
    const wanted = [
      ...this.#friends().map((friend) => ({ uid: friend.uid, ref: this.#state.known[friend.uid]?.picture ?? null })),
      // Our own, set on another device. Not while a new one is on its way.
      { uid: this.uid, ref: this.#state.waiting.profile === null ? this.#state.people.picture : null },
    ];
    for (const { uid, ref } of wanted) {
      if (ref === null || this.#state.pictures[uid]?.hash === ref.hash) continue;
      let blob: string | null;
      try {
        blob = token((await this.#link.call("picture", { uid }, ["pic"], { auto: true })).get("pic"), PICTURE_CHARS);
      } catch (error) {
        // A missing picture is not worth failing a sync over. It is asked for again next time.
        if (!(error instanceof FriendsError)) throw error;
        report.missingPictures++;
        continue;
      }
      const jpeg = blob === null ? null : await openPicture(ref, blob);
      if (jpeg === null) {
        report.problems.push({ code: "picture_rejected", uid });
        this.#state.pictures = without(this.#state.pictures, uid);
        // Do not fetch the same bad one again. A new version brings a new hash.
        const known = this.#state.known[uid];
        if (known !== undefined) known.picture = null;
      } else this.#state.pictures = { ...this.#state.pictures, [uid]: { hash: ref.hash, jpeg: toBase64Url(jpeg) } };
      await this.#save();
    }
  }

  /** A friend's checked picture for showPicture(), or null for initials. Null for everyone while pictures are switched off. */
  pictureOf(uid: string): Bytes | null {
    const stored = this.#state.pictures[uid];
    if (stored === undefined || this.#state.paused.includes("pictures")) return null;
    return uid === this.uid || this.#friends().some((friend) => friend.uid === uid) ? readJpeg(stored.jpeg) : null;
  }

  /** Parts the owner of the service has switched off, as of the last sync. */
  paused(): readonly Part[] {
    return [...this.#state.paused];
  }

  /** When the server last answered a sync, in milliseconds, or 0. */
  get updatedAt(): number {
    return this.#state.updatedAt;
  }

  // housekeeping

  /** Our copies go when the server's do, and things that waited too long are given up on, out loud. */
  #expire(): void {
    const state = this.#state;
    const today = this.#today();
    const oldest = (today - POST_TTL_DAYS) * 1440;
    state.feed = state.feed.filter((item) => item.at >= oldest);
    state.own = state.own.filter((item) => item.at >= oldest);
    const late = state.waiting.posts.filter((item) => item.day < today - STALE_DAYS || !state.own.some((post) => post.id === item.id));
    for (const { id } of late) {
      this.#dropWaiting(id);
      state.own = state.own.filter((post) => post.id !== id);
      this.#giveUp({ what: "post", id, why: "too_old" });
    }
    this.#dropNotes((note) => this.#threadOf(note.owner, note.post) === null);
  }

  /**
   * Removes the account from the server and everything from this device. If the
   * answer is lost the wish is kept, and the next call finishes it.
   */
  deleteAccount(): Promise<void> {
    return this.#queue(async () => {
      this.#state.deleting = true;
      await this.#save();
      await this.#finishDeleting({ urgent: true });
    });
  }

  /** Calls it off, as long as the server has not heard of it. If it has, the next sync says "account_gone". */
  keepAccount(): Promise<void> {
    return this.#queue(async () => {
      this.#state.deleting = false;
      await this.#save();
    });
  }

  async #finishDeleting(options: CallOptions): Promise<void> {
    const { joining } = this.#state;
    // Until the server has let this device in, it says "no such account" to it, and that would pass for "deleted".
    // The same words may come back here, when the network delivers a call twice. Only what "delete" is told counts.
    if (joining?.op === "rekey" && joining.fresh) {
      await this.#settle(options).catch((error: unknown) => {
        if (!isCode(error, "account_gone")) throw error;
      });
    }
    try {
      await this.#link.call("delete", {}, ["rev"], options);
    } catch (error) {
      // Gone already, or never there: an earlier answer got lost.
      if (!isCode(error, "account_gone")) throw error;
    }
    await this.#empty("account_gone");
  }

  /** Takes Friends off this device only. The account stays, for its other devices or its recovery code. */
  forgetDevice(): Promise<void> {
    return this.#queue(() => this.#empty("keys_missing"));
  }

  async #empty(ended: Code): Promise<void> {
    await store(() => this.#options.cabinet.save(this.#owner, null));
    this.#ended = ended;
  }
}

/** Clocks differ a little. A post dated further ahead would sit on top of the feed until that time had passed. */
const AHEAD_MINUTES = 5;

/** A friend by that name could be taken for the app speaking. */
const APP_NAME = nameSkeleton("doms");

/** Calls that carry a copy for every friend. */
const SEALING: readonly Op[] = ["post", "card", "profile", "reply", "react"];

const SYNC_REPLY = ["people", "epoch", "devices", "friends", "incoming", "keys", "own", "live", "owed", "posts", "cards", "profiles", "notes", "more", "paused"] as const;

interface PostFields {
  id: string;
  stream: number;
  counter: number;
  at: number;
  payload: unknown;
  thread: string | null;
}

function postText(post: OwnPost, stream: number, counter: number, wire: unknown): string {
  return JSON.stringify({ v: 1, i: post.id, s: stream, n: counter, a: post.at, p: wire, t: post.thread });
}

function readPost(map: Fields | null, today: number): PostFields | null {
  const id = token(map?.get("i"), TOKEN_CHARS);
  const stream = int(map?.get("s"), 1, MAX_STREAM);
  const counter = int(map?.get("n"), 1, MAX_COUNTER);
  const at = int(map?.get("a"), 0, 1_000_000 * 1440);
  if (map === null || map.get("v") !== 1 || id === null || stream === null || counter === null || at === null) return null;
  const day = Math.floor(at / 1440);
  if (day > today + 1 || day < today - POST_TTL_DAYS - 2) return null;
  return { id, stream, counter, at, payload: map.get("p"), thread: token(map.get("t"), NAME_CHARS) };
}

const newReport = (): SyncReport => ({ newPosts: 0, newFriends: [], removed: [], renamed: [], waiting: 0, unreadable: 0, missing: 0, missingPictures: 0, problems: [], rejected: 0, givenUp: [], unsent: null });

/** Everything a person may have typed goes into FriendText, so a view cannot use it any other way. */
function showPayload(payload: PostPayload): PostView["post"] {
  const words = (text: string | null): FriendText | null => (text === null ? null : new FriendText(text));
  if (payload.kind === "streak") return payload;
  if (payload.kind === "quote") return { kind: "quote", text: new FriendText(payload.text), credit: words(payload.credit) };
  return {
    ...payload,
    name: words(payload.name),
    own: payload.own.map((part) => ({ name: new FriendText(part.name), sets: part.sets })),
    activities: payload.activities.map((activity) => ({ name: new FriendText(activity.name), minutes: activity.minutes })),
  };
}

function readJpeg(text: string): Bytes | null {
  const bytes = fromBase64Url(text, Math.floor((text.length * 3) / 4));
  return bytes !== null && isPlainJpeg(bytes) ? bytes : null;
}

function readRev(reply: Fields): number {
  const rev = int(reply.get("rev"), 1, Number.MAX_SAFE_INTEGER);
  if (rev === null) throw new FriendsError("server_down");
  return rev;
}

function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([item]) => item !== key));
}

/** No clear answer, or not now. The server may or may not have done it. */
const WILL_RETRY: readonly Code[] = ["offline", "timeout", "server_down", "daily_limit", "rate_limited", "service_closed", "clock_wrong", "update_required"];

function willRetry(error: unknown): boolean {
  return isCode(error, ...WILL_RETRY);
}

export const newReplyId = newToken;
