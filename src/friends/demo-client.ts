/**
 * A Friends service that lives in memory, for walking through the screens.
 *
 * It behaves the way a real one should: it takes a moment, it can fail in every
 * way there is a code for, and it hands over more than it ought to when asked
 * to, so that the screens' own rules are what is being looked at.
 */
import type {
  FeedPost,
  Friend,
  FriendId,
  FriendsClient,
  FriendsError,
  FriendsSnapshot,
  NewAccount,
  Outcome,
  Person,
  Reply,
  RestoreStep,
  Result,
  ShareInput,
  Sharing,
} from "./client";
import { EMPTY_SNAPSHOT, MAX_FRIENDS, RESTORE_STEPS } from "./client";
import {
  demoDevices,
  demoFriend,
  demoFriends,
  demoId,
  isoDay,
  ME,
  SAMPLE_WORKOUTS,
  stranger,
  workoutPost,
} from "./demo-people";
import { canSendLater } from "./error-copy";
import { canonical, checkCharacter, formatFriendId } from "./friend-id";
import { markOf } from "./key-mark";
import { isTimeToLook, looksFor } from "./looks";
import { readMessage } from "./safe-text";

export type Method = Exclude<
  keyof FriendsClient,
  "snapshot" | "subscribe" | "diagnostics"
>;

const OK: Result<null> = { ok: true, value: null };
const GONE: Result<never> = { ok: false, error: { code: "offline" } };
/** 27 characters and a check character, as the real ones are. */
const RECOVERY_BODY = "K7QM2XHD9FTRWB4N3ZPC6VJ8QTE";
export const RECOVERY_CODE = formatFriendId(
  RECOVERY_BODY + (checkCharacter(RECOVERY_BODY) ?? ""),
);
/** Of somebody else who uses the same vault. */
export const OTHER_KEY = "B4RB-E11S-G00D-F0RY-0VR5-TR0N-GJ7K";
/** One letter wrong, as if somebody had typed in the note. */
export const BROKEN_KEY = "K7QM-2XHD-9FTR-WB4N-3ZPC-6VJ8-QTE1";

/** The three people in the owner's example. */
export type Player = "A" | "B" | "C";
export interface Friendships {
  ab: boolean;
  ac: boolean;
  bc: boolean;
}
export const PLAYERS: Record<Player, Person> = {
  A: { id: demoId(701), name: "Player A", picture: null },
  B: { id: demoId(702), name: "Player B", picture: null },
  C: { id: demoId(703), name: "Player C", picture: null },
};

export class DemoClient implements FriendsClient {
  /** Everything called, in order. What a double tap is checked against. */
  readonly calls: string[] = [];
  /** How many scenarios have been set up, for a check that has to wait for one. */
  shown = 0;
  /** Milliseconds a call takes, and what a new scenario puts it back to. */
  usualWait = 350;
  wait = this.usualWait;
  /** Whether people do things of their own accord a few seconds later. */
  lively = true;
  players: { me: Player; who: Friendships } | null = null;

  /** Drawn once, then worn by whoever they belong to. */
  private faces = new Map<FriendId, Uint8Array>();
  private state: FriendsSnapshot = EMPTY_SNAPSHOT;
  private readonly listeners = new Set<() => void>();
  private readonly failures = new Map<Method, FriendsError[]>();
  private readonly timers = new Set<number>();
  /** Goes up when Friends is turned off, so late answers are ignored. */
  private turn = 0;
  private offline = false;
  private ids = 0;
  /** Accepted by the "server", which then never got to say so. */
  private readonly acceptedUnheard = new Set<FriendId>();
  private loseAccept = false;
  /** Where bringing an account back drops out, once each. */
  private readonly dropsAt = new Map<RestoreStep, FriendsError>();
  private anyCode = false;
  /** No connection until told otherwise. What can be done here still is. */
  private isCut = false;
  private fullOfDevices = false;
  /** The list the devices share can't be read, so none may join them. */
  hasBadList = false;

  // --- for the demo bar and the checks --------------------------------------

  get listenerCount(): number {
    return this.listeners.size;
  }

  set pictures(pictures: Map<FriendId, Uint8Array>) {
    this.faces = pictures;
    this.set(this.state);
  }

  /** Starts a scenario from a clean, set up account. */
  reset(over: Partial<FriendsSnapshot> = {}): void {
    this.turn++;
    this.looks = { used: 0, last: 0 };
    this.clearTimers();
    this.failures.clear();
    this.wait = this.usualWait;
    this.offline = false;
    this.players = null;
    this.acceptedUnheard.clear();
    this.loseAccept = false;
    this.dropsAt.clear();
    this.anyCode = false;
    this.isCut = false;
    this.fullOfDevices = false;
    this.hasBadList = false;
    this.set({
      ...EMPTY_SNAPSHOT,
      account: "ready",
      me: ME,
      updatedAt: Date.now() - 12 * 60_000,
      ...over,
    });
  }

  /** The next call to `method` fails this way, and the one after works. */
  fail(method: Method, ...errors: FriendsError[]): void {
    this.failures.set(method, errors);
  }

  /** No connection, for longer than one try. */
  cut(isCut = true): void {
    this.isCut = isCut;
  }

  goOffline(): void {
    this.offline = true;
  }

  /** The next Accept works, and the answer gets lost on the way back. */
  loseNextAccept(): void {
    this.loseAccept = true;
  }

  /** Any code will do. `full` leaves no room for another device. */
  takeAnyCode(full = false): void {
    this.anyCode = true;
    this.fullOfDevices = full;
  }

  /** Any code will do, and the connection drops at two of the steps. */
  restoreBadly(): void {
    this.anyCode = true;
    this.dropsAt.set("friends", { code: "timeout" });
    this.dropsAt.set("device", { code: "offline" });
  }

  play(me: Player, who: Friendships, posts = this.state.posts): void {
    const pairs: [Player, Player, boolean][] = [
      ["A", "B", who.ab],
      ["A", "C", who.ac],
      ["B", "C", who.bc],
    ];
    const friends: Friend[] = pairs
      .filter(([one, two, linked]) => linked && (one === me || two === me))
      .map(([one, two]) => ({
        ...demoFriend(0),
        ...PLAYERS[one === me ? two : one],
        stats: { weekStreak: 6, bestStreak: 9, monthWorkouts: 11, asOf: isoDay(0) },
      }));
    this.players = { me, who };
    this.set({
      ...this.state,
      me: PLAYERS[me],
      friends,
      posts: posts.map((post) => ({
        ...post,
        delivery: post.author === PLAYERS[me].id ? "sent" : null,
      })),
    });
  }

  set(state: FriendsSnapshot): void {
    this.state = {
      ...state,
      friends: state.friends.map((friend) => ({
        ...friend,
        picture: friend.picture ?? this.faces.get(friend.id) ?? null,
      })),
    };
    for (const listener of [...this.listeners]) listener();
  }

  change(over: Partial<FriendsSnapshot>): void {
    this.set({ ...this.state, ...over });
  }

  private changePost(id: string, change: (post: FeedPost) => FeedPost): void {
    this.change({
      posts: this.state.posts.map((post) => (post.id === id ? change(post) : post)),
    });
  }

  private changeReply(postId: string, replyId: string, state: Reply["state"]): void {
    this.changePost(postId, (post) => ({
      ...post,
      replies: post.replies.map((reply) =>
        reply.id === replyId ? { ...reply, state } : reply,
      ),
    }));
  }

  /** Not once another example is open: it would happen to that one. */
  later(ms: number, what: () => void): void {
    const timer = window.setTimeout(() => {
      this.timers.delete(timer);
      what();
    }, ms);
    this.timers.add(timer);
  }

  private clearTimers(): void {
    for (const timer of this.timers) window.clearTimeout(timer);
    this.timers.clear();
  }

  // --- one call to the "server" ---------------------------------------------

  private async call<T>(
    method: Method,
    work: () => Result<T>,
  ): Promise<Result<T>> {
    this.calls.push(method);
    const { turn } = this;
    await new Promise((resolve) => window.setTimeout(resolve, this.wait));
    if (turn !== this.turn) return GONE;
    const error = this.failures.get(method)?.shift();
    if (error) return { ok: false, error };
    if (this.offline && method !== "refresh") return GONE;
    return work();
  }

  private get myId(): FriendId {
    return this.state.me?.id ?? "";
  }

  // --- FriendsClient --------------------------------------------------------

  snapshot(): FriendsSnapshot {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  diagnostics(): string {
    return "D.O.M.S Friends (demo)\nself-check: storage ok, keys ok, signing failed";
  }

  checkDevice(): Outcome {
    return this.call("checkDevice", () => OK);
  }

  start(): Outcome {
    return this.call("start", () => {
      if (this.state.account === "unknown") this.change({ account: "none" });
      return OK;
    });
  }

  stop(): Outcome {
    this.calls.push("stop");
    this.turn++;
    this.clearTimers();
    return Promise.resolve(OK);
  }

  /** How often it looked by itself today, and when last. The tests set these. */
  looks = { used: 0, last: 0 };

  refresh(byItself = false): Outcome {
    if (byItself) {
      const { looks, state } = this;
      const age = Date.now() - Math.max(state.updatedAt ?? 0, looks.last);
      if (!isTimeToLook(age, looks.used, looksFor(state.friends.length, 1))) return Promise.resolve(OK);
      this.looks = { used: looks.used + 1, last: Date.now() };
    }
    // Offline for one try. Trying again finds the connection back.
    if (this.offline) {
      this.offline = false;
      this.failures.set("refresh", [{ code: "offline" }]);
    }
    return this.call("refresh", () => {
      if (this.isCut) return { ok: false, error: { code: "offline" } };
      if (this.state.pending.account) {
        this.set({ ...EMPTY_SNAPSHOT, account: "none" });
        return OK;
      }
      this.change({
        updatedAt: Date.now(),
        problem: null,
        pending: EMPTY_SNAPSHOT.pending,
      });
      for (const id of [...this.acceptedUnheard]) this.befriend(id);
      this.sendWaiting();
      return OK;
    });
  }

  newRecoveryCode(): Promise<Result<string>> {
    return this.call<string>("newRecoveryCode", () => ({ ok: true, value: RECOVERY_CODE }));
  }

  async signUp({ name, picture, recoveryCode }: NewAccount): Outcome {
    const mark = await markOf(recoveryCode);
    return this.call("signUp", () => {
      if (this.isCut) return { ok: false, error: { code: "offline" } };
      this.mark = mark;
      this.set({
        ...EMPTY_SNAPSHOT,
        account: "ready",
        sharing: this.state.sharing,
        me: { ...ME, name, picture },
        updatedAt: Date.now(),
      });
      if (this.lively) {
        this.later(6_000, () => {
          this.change({ incoming: [stranger(0)] });
        });
      }
      return OK;
    });
  }

  forget(): Outcome {
    return this.call("forget", () => {
      this.set({ ...EMPTY_SNAPSHOT, account: "none" });
      return OK;
    });
  }

  private mark: string | null = null;

  /** Learned from a note, like for an account from before there were fingerprints, or given by an example. */
  keyMark(): string | null {
    const { account } = this.state;
    return account === "ready" || account === "restored" ? this.mark : null;
  }

  learnKey(mark: string | null): void {
    this.mark = mark;
  }

  /** Here an answer never gets lost, so there is nothing to find out later. */
  goneMark(): string | null {
    return null;
  }

  /** Null when it is this account's code, or when the demo takes any. */
  private wrongCode(code: string): FriendsError | null {
    const typed = canonical(code);
    if (this.anyCode || typed === canonical(RECOVERY_CODE)) return null;
    const adds = typed.length === 28 && checkCharacter(typed.slice(0, -1)) === typed.slice(-1);
    return { code: adds ? "recovery_not_found" : "recovery_mistyped" };
  }

  async restore(code: string, { alone }: { alone: boolean }): Outcome {
    const checked = await this.call<null>("restore", () => {
      const error = this.wrongCode(code);
      if (error) return { ok: false, error };
      if (alone) return OK;
      if (this.hasBadList) return { ok: false, error: { code: "keys_damaged" } };
      return this.fullOfDevices
        ? { ok: false, error: { code: "too_many_devices" } }
        : OK;
    });
    if (!checked.ok) return checked;
    this.mark = await markOf(code);

    // Carries on from the step that failed the last time.
    const { turn } = this;
    const from = Math.max(0, RESTORE_STEPS.findIndex((step) => step === this.state.restoring));
    for (const step of RESTORE_STEPS.slice(from)) {
      this.change({ restoring: step });
      await new Promise((resolve) => window.setTimeout(resolve, this.wait * 2));
      if (turn !== this.turn) return GONE;
      const dropped = this.dropsAt.get(step);
      if (!dropped) continue;
      this.dropsAt.delete(step);
      return { ok: false, error: dropped };
    }
    this.failures.clear();
    this.change({
      account: "restored",
      restoring: null,
      me: ME,
      problem: null,
      friends: demoFriends(3),
      devices: demoDevices().filter((device) => device.isThis || !alone),
      updatedAt: Date.now(),
    });
    return OK;
  }

  confirmFriends(): Outcome {
    return this.call("confirmFriends", () => {
      this.change({ account: "ready" });
      return OK;
    });
  }

  signOutOthers(code: string): Outcome {
    return this.call("signOutOthers", () => {
      const error = this.wrongCode(code);
      if (error) return { ok: false, error };
      // Whoever had the other one could have added somebody.
      this.change({
        account: "restored",
        devices: this.state.devices.filter((device) => device.isThis),
      });
      return OK;
    });
  }

  clearUnreadableRequests(): Outcome {
    return this.call("clearUnreadableRequests", () => {
      this.change({ unreadableRequests: 0 });
      return OK;
    });
  }

  setSharing(change: Partial<Sharing>): Outcome {
    this.change({ sharing: { ...this.state.sharing, ...change } });
    return this.call("setSharing", () => OK);
  }

  seeRename(id: FriendId): Outcome {
    return this.call("seeRename", () => {
      this.change({
        friends: this.state.friends.map((friend) =>
          friend.id === id && friend.rename
            ? { ...friend, rename: { ...friend.rename, seen: true } }
            : friend,
        ),
      });
      return OK;
    });
  }

  deleteEverything(): Outcome {
    return this.call("deleteEverything", () => {
      if (this.isCut) return { ok: false, error: { code: "offline" } };
      this.clearTimers();
      this.set({ ...EMPTY_SNAPSHOT, account: "none" });
      return OK;
    });
  }

  setName(name: string): Outcome {
    return this.call("setName", () => {
      if (this.state.me) this.change({ me: { ...this.state.me, name } });
      return OK;
    });
  }

  setPicture(picture: Uint8Array | null): Outcome {
    return this.call("setPicture", () => {
      if (this.state.me) this.change({ me: { ...this.state.me, picture } });
      return OK;
    });
  }

  replaceId(): Outcome {
    return this.call("replaceId", () => {
      const { me, posts } = this.state;
      if (!me) return OK;
      const id = demoId(901 + this.ids++);
      this.change({
        me: { ...me, id },
        posts: posts.map((post) =>
          post.author === me.id ? { ...post, author: id } : post,
        ),
      });
      return OK;
    });
  }

  requestFriend(id: FriendId): Outcome {
    return this.call("requestFriend", () => {
      const { outgoing } = this.state;
      if (!outgoing.some((request) => request.id === id)) {
        this.change({ outgoing: [...outgoing, { id, expired: false, isRecent: true }] });
      }
      // Whether anybody has this ID is never said. Here, somebody always does.
      if (this.lively) {
        this.later(5_000, () => {
          this.accepted(id);
        });
      }
      return OK;
    });
  }

  private accepted(id: FriendId): void {
    const { outgoing, friends, posts } = this.state;
    if (!outgoing.some((request) => request.id === id)) return;
    const friend: Friend = {
      ...demoFriend(0),
      name: stranger(2).name,
      id,
      stats: { weekStreak: 1, bestStreak: 1, monthWorkouts: 1, asOf: isoDay(0) },
    };
    const hello = workoutPost(
      id,
      SAMPLE_WORKOUTS.plan,
      { at: Date.now(), isNew: true },
      { kind: "first" },
    );
    this.change({
      outgoing: outgoing.filter((request) => request.id !== id),
      friends: [...friends, friend],
      posts: [hello, ...posts],
    });
  }

  cancelRequest(id: FriendId): Outcome {
    return this.call("cancelRequest", () => {
      this.change({
        outgoing: this.state.outgoing.filter((request) => request.id !== id),
      });
      return OK;
    });
  }

  acceptRequest(id: FriendId): Promise<Result<"friends" | "expired">> {
    return this.call<"friends" | "expired">("acceptRequest", () => {
      const { incoming, friends } = this.state;
      if (!incoming.some((person) => person.id === id)) {
        return { ok: true, value: "expired" };
      }
      if (friends.length >= MAX_FRIENDS) {
        return { ok: false, error: { code: "my_list_full" } };
      }
      if (this.loseAccept) {
        this.loseAccept = false;
        this.acceptedUnheard.add(id);
        this.change({
          incoming: incoming.map((person) =>
            person.id === id ? { ...person, state: "checking" } : person,
          ),
        });
        return { ok: false, error: { code: "timeout" } };
      }
      this.befriend(id);
      return { ok: true, value: "friends" };
    });
  }

  private befriend(id: FriendId): void {
    this.acceptedUnheard.delete(id);
    const { incoming, friends } = this.state;
    const request = incoming.find((person) => person.id === id);
    if (!request) return;
    const { name, picture, lookalike } = request;
    const friend: Friend = {
      ...demoFriend(0),
      id,
      name,
      picture,
      lookalike,
      stats: { weekStreak: 2, bestStreak: 5, monthWorkouts: 7, asOf: isoDay(1) },
    };
    this.change({
      incoming: incoming.filter((other) => other.id !== id),
      friends: [...friends, friend],
    });
  }

  /** After an accept nobody heard back from, this is what undoes it. */
  declineRequest(id: FriendId): Outcome {
    return this.call("declineRequest", () => {
      this.acceptedUnheard.delete(id);
      this.remove(id);
      return OK;
    });
  }

  private remove(id: FriendId): void {
    this.change({
      friends: this.state.friends.filter((friend) => friend.id !== id),
      incoming: this.state.incoming.filter((person) => person.id !== id),
    });
  }

  unfriend(id: FriendId): Outcome {
    return this.call("unfriend", () => {
      this.remove(id);
      if (this.isCut) {
        const { pending } = this.state;
        this.change({ pending: { ...pending, goodbyes: pending.goodbyes + 1 } });
      }
      return OK;
    });
  }

  share({ body, notBefore }: ShareInput): Promise<Result<string>> {
    this.calls.push("share");
    const error = this.failures.get("share")?.shift();
    if (error) return Promise.resolve({ ok: false, error });
    const first = !this.state.posts.some(
      (post) => post.author === this.myId && post.body.kind === "workout",
    );
    const post: FeedPost = {
      id: `mine-${++this.ids}`,
      author: this.myId,
      at: Date.now(),
      isNew: false,
      delivery: "waiting",
      body:
        body.kind === "workout" && first
          ? { ...body, highlight: { kind: "first" } }
          : body,
      reactions: [],
      replies: [],
      repliesClosed: false,
    };
    this.change({ posts: [post, ...this.state.posts] });
    this.later(Math.max(this.wait, notBefore - Date.now()), () => {
      if (!this.offline && !this.state.closed.includes("posting")) this.sent(post.id);
    });
    return Promise.resolve({ ok: true, value: post.id });
  }

  private sent(id: string): void {
    this.changePost(id, (post) => ({ ...post, delivery: "sent" }));
  }

  private sendWaiting(): void {
    if (this.state.closed.includes("posting")) return;
    for (const post of this.state.posts) {
      if (post.delivery === "waiting" && post.at < Date.now() - 10_000) {
        this.sent(post.id);
      }
    }
  }

  removePost(postId: string): Outcome {
    return this.call("removePost", () => {
      this.change({ posts: this.state.posts.filter((post) => post.id !== postId) });
      if (this.isCut) {
        const { pending } = this.state;
        this.change({ pending: { ...pending, deletions: pending.deletions + 1 } });
      }
      return OK;
    });
  }

  markSeen(posts: readonly FeedPost[]): Outcome {
    this.calls.push("markSeen");
    this.change({
      posts: this.state.posts.map((post) => {
        const seen = posts.find(({ id }) => id === post.id);
        if (!seen) return post;
        const replies = new Set(seen.replies.map(({ id }) => id));
        const by = new Set(seen.reactions.map((reaction) => reaction.by));
        return {
          ...post,
          isNew: false,
          replies: post.replies.map((one) => (replies.has(one.id) ? { ...one, isNew: false } : one)),
          reactions: post.reactions.map((one) => (by.has(one.by) ? { ...one, isNew: false } : one)),
        };
      }),
    });
    return Promise.resolve(OK);
  }

  react(postId: string, emoji: string | null): Outcome {
    return this.call("react", () => {
      this.changePost(postId, (post) => {
        const others = post.reactions.filter(
          (reaction) => reaction.by !== this.myId,
        );
        return {
          ...post,
          reactions: emoji === null ? others : [...others, { emoji, by: this.myId }],
        };
      });
      return OK;
    });
  }

  reply(postId: string, text: string): Outcome {
    const reply: Reply = {
      id: `my-reply-${++this.ids}`,
      author: this.myId,
      at: Date.now(),
      text,
      state: "sending",
    };
    this.changePost(postId, (post) => ({
      ...post,
      replies: [...post.replies, reply],
    }));
    return this.sendReply("reply", postId, reply);
  }

  retryReply(postId: string, replyId: string): Outcome {
    const reply = this.state.posts
      .find((post) => post.id === postId)
      ?.replies.find((other) => other.id === replyId);
    if (!reply) return Promise.resolve(OK);
    this.changeReply(postId, replyId, "sending");
    return this.sendReply("retryReply", postId, reply);
  }

  private async sendReply(
    method: "reply" | "retryReply",
    postId: string,
    reply: Reply,
  ): Outcome {
    const result = await this.call<null>(method, () =>
      readMessage(reply.text ?? "").left < 0
        ? { ok: false, error: { code: "reply_too_long" } }
        : OK,
    );
    if (result.ok) this.changeReply(postId, reply.id, "sent");
    else if (canSendLater(result.error)) {
      this.changeReply(postId, reply.id, "failed");
    } else {
      this.dropReply(postId, reply.id);
      if (result.error.code === "replies_closed") {
        this.changePost(postId, (post) => ({ ...post, repliesClosed: true }));
      }
    }
    return result;
  }

  private dropReply(postId: string, replyId: string): void {
    this.changePost(postId, (post) => ({
      ...post,
      replies: post.replies.filter((reply) => reply.id !== replyId),
    }));
  }

  removeReply(postId: string, replyId: string): Outcome {
    return this.call("removeReply", () => {
      this.dropReply(postId, replyId);
      return OK;
    });
  }

  closeReplies(postId: string, closed: boolean): Outcome {
    return this.call("closeReplies", () => {
      this.changePost(postId, (post) => ({ ...post, repliesClosed: closed }));
      return OK;
    });
  }
}
