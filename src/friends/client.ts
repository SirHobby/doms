/**
 * What the Friends screens need from whatever is behind them.
 *
 * The screens are written against this file and nothing else. They cannot tell
 * which client they were given, so swapping one for another changes no screen.
 *
 * Two rules hold everywhere:
 *
 * 1. Problems are codes, never sentences. error-copy.ts owns every word.
 * 2. Nothing here says whether an ID exists, turned you down or is full. Asking to be
 *    friends either fails for a reason on your own side or reads "Request sent".
 */
import type { WeightUnit } from "../settings/units";

/** 16 characters, upper case, no dashes. friend-id.ts reads and writes them. */
export type FriendId = string;

/** Which part of the service is closed. The others keep working. */
export type ClosedPart = "signups" | "posting" | "pictures" | "everything";

/** Codes that say everything on their own. */
export type PlainErrorCode =
  | "offline"
  | "timeout"
  | "server_down"
  | "daily_limit"
  | "clock_wrong"
  | "update_required"
  | "id_mistyped"
  | "id_is_mine"
  | "already_friends"
  | "my_list_full"
  /** The same limit, reached with requests of yours that nobody has answered. */
  | "requests_full"
  /** The device will not keep anything: it is full, or in a private mode. */
  | "storage_unavailable"
  | "keys_missing"
  | "keys_damaged"
  /** Deleted, here or on another device. */
  | "account_gone"
  /** Somebody used "Sign out other devices" on another of yours. */
  | "signed_out"
  /** Its check character does not add up. */
  | "recovery_mistyped"
  /** Well formed, and nobody's. */
  | "recovery_not_found"
  /** The code is good, and belongs to another account than the one on this device. */
  | "wrong_account"
  /** There is one on this device already, and it is somebody else's. */
  | "account_exists"
  | "too_many_devices"
  /** A newer window has taken over. Trying again takes it back. */
  | "opened_elsewhere"
  /** They took their request back, or it ran out. */
  | "request_gone"
  /** Deleted or expired, before what you did to it got there. */
  | "post_gone"
  /** Nothing is left once the private parts are out. */
  | "nothing_to_share"
  | "post_unreadable"
  | "picture_rejected"
  | "name_rejected"
  | "reply_too_long"
  /** The server would not take the words, in a reply or in a quote. */
  | "reply_rejected"
  | "replies_closed"
  /** The setup self-check failed. Nothing was created. */
  | "device_unsupported"
  /** Friends code threw. Made by guard.ts, never by a client. */
  | "unexpected";

export type FriendsError =
  | { code: "rate_limited"; retryAfterSeconds: number }
  | { code: "service_closed"; part: ClosedPart }
  | { code: PlainErrorCode };

export type FriendsErrorCode = FriendsError["code"];

export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; error: FriendsError };

export type Outcome = Promise<Result<null>>;

// --- people -----------------------------------------------------------------

export interface Person {
  id: FriendId;
  /** Typed by a stranger. Only ever shown through safe-text.ts. */
  name: string;
  /**
   * A small square JPEG, or null for initials. Bytes rather than an address, so
   * no friend can make this device fetch something.
   */
  picture: Uint8Array | null;
  /**
   * Five digits that say who this is, for when two names look alike. The same on
   * their own profile as here. Empty while it is not known.
   */
  check: string;
}

export interface TrainingStats {
  weekStreak: number;
  bestStreak: number;
  monthWorkouts: number;
  /** The last day trained, "2026-12-26". A streak nobody is feeding runs out. */
  asOf: string;
}

export interface Friend extends Person {
  stats: TrainingStats | null;
  /** They go by another name than before. `seen` once you have been told. */
  rename: { from: string; seen: boolean } | null;
  /** Their name could be taken for that of somebody else you know, or yours. */
  lookalike: boolean;
  /**
   * What their device sends cannot be read. They are still a friend, and can be
   * let go. Nobody else is affected.
   */
  unreachable: boolean;
}

export interface IncomingRequest extends Person {
  /**
   * "checking" after you accepted and no answer came back, so nobody knows yet.
   * It never goes back to "open". Declining from there still has to end with them
   * not being a friend.
   */
  state: "open" | "checking" | "expired";
  lookalike: boolean;
}

/** Only the ID, because that is all you know until they accept. */
export interface OutgoingRequest {
  id: FriendId;
  expired: boolean;
  /** Sent today or yesterday. Which day is all that is known about it. */
  isRecent?: boolean;
}

// --- posts ------------------------------------------------------------------

export interface SharedLift {
  /** "squat", "bench" or "deadlift". */
  id: string;
  sets: number;
  /** One per set, or null when they keep their weights to themselves. */
  weights: readonly number[] | null;
}

export interface SharedPart {
  id: string;
  /**
   * What the sender calls it. Used for a body part this version does not have,
   * which is one somebody typed, or one from a newer version.
   */
  label: string;
  sets: number;
}

export interface SharedActivity {
  /** One of ours or typed. */
  name: string;
  /** Null when it was not timed, which is not the same as none. */
  minutes: number | null;
}

/**
 * One workout as it leaves a device. share.ts decides what goes in.
 *
 * `name`, the names of activities and the labels of parts can all be somebody's
 * own words, so they are only ever shown through safe-text.ts.
 */
export interface SharedWorkout {
  /** The day trained, "2026-12-26". Not always the day it was posted. */
  day: string;
  /** A workout of ours, such as "push", or "custom". */
  workout: string;
  /** What they called it, when it is a day they saved themselves. */
  name: string | null;
  activities: readonly SharedActivity[];
  /** Sets per body part, without the sets already counted under `lifts`. */
  parts: readonly SharedPart[];
  lifts: readonly SharedLift[];
  unit: WeightUnit;
  /** The whole workout. */
  minutes: number | null;
}

/** The one thing about a workout most worth celebrating. */
export type Highlight =
  | { kind: "first" }
  | { kind: "streak"; weeks: number }
  | { kind: "record"; lift: string; weight: number }
  /** Reached the days their week asks for. */
  | { kind: "week"; days: number };

export type PostBody =
  | { kind: "workout"; workout: SharedWorkout; highlight: Highlight | null }
  /** A streak reached by a workout that was not shared itself. */
  | { kind: "streak"; weeks: number }
  /** `by` is null when the words are their own. */
  | { kind: "quote"; text: string; by: string | null }
  | { kind: "removed" }
  /** Written by a later version of the plugin than this one. */
  | { kind: "newer" }
  | { kind: "unreadable" };

/**
 * Where something of yours is. Null on everybody else's. "nobody" has left, at a time
 * when there was no friend to get it, and nobody can be added to it later.
 */
export type Delivery = "waiting" | "sent" | "nobody";

export interface Reaction {
  emoji: string;
  by: FriendId;
  /** On a post of yours, by somebody else, and not there when you last left the feed. */
  isNew?: boolean;
}

export interface Reply {
  id: string;
  /** Null when even that could not be read. */
  author: FriendId | null;
  at: number;
  /**
   * Null when it could not be opened. Only the owner of the post is told, because
   * only they can do anything about it.
   */
  text: string | null;
  /** "sending" and "failed" only ever happen to your own. */
  state: "sending" | "sent" | "failed";
  /** As on a reaction. */
  isNew?: boolean;
}

/**
 * Whoever posts owns the post, and their friends can see it. A reply or reaction
 * is seen by the post's owner, by whoever wrote it, and by people who are friends
 * with both.
 *
 * A client should leave out everything else. GuardedClient does it again, so that
 * no name, picture or count on any screen comes from somebody you never accepted.
 */
export interface FeedPost {
  id: string;
  author: FriendId;
  /** Milliseconds. When it was posted. */
  at: number;
  isNew: boolean;
  delivery: Delivery | null;
  body: PostBody;
  /** At most one from each person. */
  reactions: readonly Reaction[];
  /** Oldest first. */
  replies: readonly Reply[];
  /** The owner has closed replies. The ones already there stay. */
  repliesClosed: boolean;
}

// --- your account -----------------------------------------------------------

/** One computer, phone or tablet signed in to the account. */
export interface Device {
  id: string;
  /** Null when it has not said what it is. */
  kind: "computer" | "phone" | "tablet" | null;
  /** The day, "2026-12-26". The server keeps no time of day. */
  lastDay: string;
  isThis: boolean;
}

/** How far bringing an account back has got. Each step can be tried again. */
/** Requests that can wait at once, unreadable ones included. More are dropped. */
export const MAX_REQUESTS = 20;

/** The most devices one account can be on. */
export const MAX_DEVICES = 5;

export const RESTORE_STEPS = ["account", "friends", "device"] as const;
export type RestoreStep = (typeof RESTORE_STEPS)[number];

// --- everything a screen can show -------------------------------------------

export interface FriendsSnapshot {
  /**
   * "unknown" until start() has answered, then whether there is an account here.
   * "restored" until
   * the list of friends has been looked over: after it came back, when it could be
   * an old one with somebody on it who was let go since, and after other devices
   * were signed out, when whoever had one could have added somebody. Nothing is
   * shared until it is "ready".
   */
  account: "unknown" | "none" | "restored" | "ready";
  me: Person | null;
  friends: readonly Friend[];
  incoming: readonly IncomingRequest[];
  /** Requests that arrived and make no sense. They count toward the limit. */
  unreadableRequests: number;
  outgoing: readonly OutgoingRequest[];
  /** Newest first. */
  posts: readonly FeedPost[];
  /** When the server last answered, or null if it never has. */
  updatedAt: number | null;
  /** Yours, this one included. */
  devices: readonly Device[];
  /** While an account is being brought back. */
  restoring: RestoreStep | null;
  /**
   * Done here, and not yet anywhere else. Until it has got through, your friends
   * still have what you took away, so none of it may look finished.
   */
  pending: {
    /** Posts of yours that you deleted. */
    deletions: number;
    /** People you unfriended. */
    goodbyes: number;
    /** "Delete everything" was sent, and whether it arrived is not known. */
    account: boolean;
  };
  sharing: Sharing;
  /**
   * The account came back and the list of friends could not be saved with it.
   * True until there is somebody on the list again.
   */
  friendsLost: boolean;
  /** Parts of the service known to be closed right now. */
  closed: readonly ClosedPart[];
  /** Something that stays wrong until the user acts, such as a missing key. */
  problem: FriendsError | null;
}

export const EMPTY_SNAPSHOT: FriendsSnapshot = {
  account: "unknown",
  me: null,
  friends: [],
  incoming: [],
  unreadableRequests: 0,
  outgoing: [],
  posts: [],
  updatedAt: null,
  devices: [],
  restoring: null,
  sharing: { workouts: true, weights: false },
  friendsLost: false,
  pending: { deletions: 0, goodbyes: 0, account: false },
  closed: [],
  problem: null,
};

/**
 * What somebody lets out, on this device. Kept beside the account and never in the
 * vault: whoever else uses that would be answering for them.
 */
export interface Sharing {
  /** Where the "Share with friends" switch starts. It keeps your last choice. */
  workouts: boolean;
  weights: boolean;
}

export interface NewAccount {
  name: string;
  picture: Uint8Array | null;
  /** From newRecoveryCode(), and in a note by now, or shown to be copied. */
  recoveryCode: string;
}

/** What goes out when a workout is logged, or a quote is shared. */
export interface ShareInput {
  body: Extract<PostBody, { kind: "workout" | "streak" | "quote" }>;
  stats: TrainingStats;
  /**
   * Milliseconds. Hold it at least this long, so that undoing a workout while
   * the undo button is up means nobody ever saw it.
   */
  notBefore: number;
}

export interface FriendsClient {
  /** What this device knows now. Never waits, never touches the network. */
  snapshot(): FriendsSnapshot;
  /** Calls back after every change. Returns the way to stop. */
  subscribe(listener: () => void): () => void;

  /**
   * Can this device run Friends? Local, no network, and creates nothing, so it
   * can be asked again after an update.
   */
  checkDevice(): Outcome;
  /** A short string for a bug report. No names, IDs or keys. */
  diagnostics(): string;

  /**
   * Loads the key and the saved posts, so the snapshot says whether there is an
   * account. Called while Friends is on, and when somebody is turning it on.
   * Calling it again once it has worked does nothing.
   */
  start(): Outcome;
  /** Stops everything in flight. The account stays, ready for next time. */
  stop(): Outcome;
  refresh(): Outcome;

  /**
   * A key for an account that does not exist yet. Only made: the client neither
   * stores nor sends it. The note in the vault is where it is kept.
   */
  newRecoveryCode(): Promise<Result<string>>;
  /**
   * Makes the account, once its key has been saved, and is "ready" after
   * it. Trying again with the same code never makes a second one. With another
   * code, whatever was left unfinished is dropped and only the new code counts.
   */
  signUp(account: NewAccount): Outcome;
  /**
   * Also how a second device is added. Can be asked again with the same code
   * after it failed at any point, and carries on from there. The snapshot says
   * how far it has got.
   */
  /**
   * `alone` signs every other device out in the same step, which is the one to use
   * when a phone was lost, or when there is no room for another device.
   */
  restore(recoveryCode: string, how: { alone: boolean }): Outcome;
  /** The list of friends that came back is right. Then the account is ready. */
  confirmFriends(): Outcome;
  /**
   * That was not your account after all. This device lets go of it, and nothing
   * else happens: nothing is sent, and nothing is deleted anywhere. "none" after it.
   */
  forget(): Outcome;
  /**
   * The fingerprint of the key that opens the account here. See key-mark.ts. Null
   * without an account, or when it came to be here before there were fingerprints.
   */
  keyMark(): string | null;
  /** For one of those: which key it is, once that is clear. Null empties it. */
  learnKey(mark: string | null): void;
  /** Every device but this one. Each needs the recovery key to come back. */
  /** Takes the recovery key: what a device can do by itself, so can a thief. */
  signOutOthers(recoveryCode: string): Outcome;
  /** Removes the account from the server and this device. */
  deleteEverything(): Outcome;

  setName(name: string): Outcome;
  setPicture(picture: Uint8Array | null): Outcome;
  /** The old ID stops working for new requests. Friends stay. */
  replaceId(): Outcome;

  requestFriend(id: FriendId): Outcome;
  cancelRequest(id: FriendId): Outcome;
  /**
   * "expired" is an answer, not a failure: there is nothing to retry. When no
   * answer comes the request becomes "checking", and refresh() finds out.
   */
  acceptRequest(id: FriendId): Promise<Result<"friends" | "expired">>;
  /** From "checking" too, and then it undoes the accept if there was one. */
  declineRequest(id: FriendId): Outcome;
  clearUnreadableRequests(): Outcome;
  /**
   * Thirty digits that say who somebody is. The same on both devices, unless
   * somebody else is in between. For yourself, ask with your own `me.id`.
   */
  safetyNumber(id: FriendId): Promise<Result<string>>;
  /**
   * In the snapshot before this returns, so the next workout goes by it, even if it
   * then can't be stored. Works without an account, and stays when one is made.
   */
  setSharing(change: Partial<Sharing>): Outcome;
  /** You have been told that this friend goes by another name now. */
  seeRename(id: FriendId): Outcome;
  /** They still know your ID. A new one is what keeps somebody away for good. */
  unfriend(id: FriendId): Outcome;

  /**
   * Queues a post and resolves with its id once it is safely queued. Sending
   * happens later, offline or not. The very first workout an account shares gets
   * the "first" highlight, whatever it came in with.
   */
  share(input: ShareInput): Promise<Result<string>>;
  /**
   * Takes one of your posts back, sent or not. Offline, it is done here at once
   * and finished later, which still counts as ok.
   */
  removePost(postId: string): Outcome;
  markSeen(): Outcome;

  /** Replaces your reaction to a post, or takes it back with null. */
  react(postId: string, emoji: string | null): Outcome;
  /**
   * Adds a reply. It is in the snapshot as "sending" at once. When it could be
   * sent later it stays there as "failed"; when it never could (too long, not
   * accepted, replies closed) it is taken out again, and the code says why.
   */
  reply(postId: string, text: string): Outcome;
  retryReply(postId: string, replyId: string): Outcome;
  /** Your own reply anywhere, or anybody's on your own post. */
  removeReply(postId: string, replyId: string): Outcome;
  /** Only on your own posts. */
  closeReplies(postId: string, closed: boolean): Outcome;
}

export const MAX_FRIENDS = 15;
