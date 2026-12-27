/**
 * Keeps a broken client away from everything else.
 *
 * Friends runs inside a workout tracker, and the tracker comes first. Whatever
 * the client does, throws, rejects or never answers, the screens get one of
 * their own error codes back within a set time. Nothing else calls the client.
 */
import {
  EMPTY_SNAPSHOT,
  type FeedPost,
  type Friend,
  type FriendId,
  type FriendsClient,
  type FriendsSnapshot,
  type NewAccount,
  type Outcome,
  type Person,
  type Result,
  type ShareInput,
  type Sharing,
} from "./client";
import { headline } from "./feed";

/** Longer than a client's own timeout, so this only fires when that one failed. */
const ANSWER_WITHIN_MS = 25_000;
/** Bringing an account back is several calls in a row, each with its own timeout. */
const RESTORE_TIMES = 4;

const UNEXPECTED: Result<never> = { ok: false, error: { code: "unexpected" } };
const NO_ANSWER: Result<never> = { ok: false, error: { code: "timeout" } };

function isResult(value: unknown): boolean {
  return typeof value === "object" && value !== null && "ok" in value;
}

const isText = (value: unknown): boolean => typeof value === "string";

/** What a client handed over, without believing what it says it is. */
function fieldsOf(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? { ...value } : {};
}

/** Only a plain yes is a yes. */
function withSharing(value: unknown): Sharing {
  const { workouts, weights } = fieldsOf(value);
  return { workouts: workouts === true, weights: weights === true };
}

/** Digits to compare are no use unless they are digits. */
function withCheck<T extends Person>(person: T): T {
  return /^\d{5}$/.test(String(fieldsOf(person).check))
    ? person
    : { ...person, check: "" };
}

/** Is everything there that the screens are about to draw? */
function canDraw(friend: Friend): boolean {
  const { name, stats, rename } = fieldsOf(friend);
  return (
    isText(name) &&
    (stats === null || isText(fieldsOf(stats).asOf)) &&
    (rename === null || rename === undefined || isText(fieldsOf(rename).from))
  );
}

/**
 * One friend whose details make no sense is shown as out of reach. Without an ID
 * there is nobody to show, or to let go. Everybody else is passed on as they are.
 */
function contain(friend: Friend): Friend[] {
  const { id, name } = fieldsOf(friend);
  if (typeof id !== "string") return [];
  if (canDraw(friend)) return [withCheck(friend)];
  return [
    {
      id,
      name: typeof name === "string" ? name : "",
      picture: null,
      check: "",
      stats: null,
      rename: null,
      lookalike: false,
      unreachable: true,
    },
  ];
}

/** A post that cannot be made sense of says so, in its place. */
function containPost(post: FeedPost): FeedPost[] {
  const { id, author, at } = fieldsOf(post);
  if (typeof id !== "string" || typeof author !== "string" || !Number.isFinite(at)) {
    return [];
  }
  try {
    headline(post);
    return [
      {
        ...post,
        reactions: post.reactions.filter(({ emoji, by }) => isText(emoji) && isText(by)),
        replies: post.replies.filter(({ id: reply, text }) => isText(reply) && (text === null || isText(text))),
      },
    ];
  } catch {
    return [
      { ...post, body: { kind: "unreadable" }, reactions: [], replies: [], repliesClosed: true },
    ];
  }
}

/**
 * Leaves out every post, reply and reaction by somebody who is not a friend.
 *
 * With one post by A, this is the whole of the rule. B gets here only as A's
 * friend, and sees C's reply only as C's friend too. A sees every reply, because
 * only A's friends can write one. Nothing is counted before it is left out, so
 * nothing on a screen can hint that there was more. The one thing the owner of a
 * post is told is that a reply on it could not be opened, since only they can
 * take it down.
 */
export function onlyPeopleYouKnow(snapshot: FriendsSnapshot): FriendsSnapshot {
  const friends = snapshot.friends.flatMap(contain);
  const known = new Set(friends.map((friend) => friend.id));
  const myId = snapshot.me?.id;
  if (myId !== undefined) known.add(myId);
  // One that makes no sense is counted with the others that could not be read.
  const incoming = snapshot.incoming
    .filter((request) => {
      const { id, name } = fieldsOf(request);
      return isText(id) && isText(name);
    })
    .map(withCheck);
  return {
    ...snapshot,
    pending: { ...EMPTY_SNAPSHOT.pending, ...fieldsOf(snapshot.pending) },
    sharing: withSharing(snapshot.sharing),
    me: snapshot.me && withCheck(snapshot.me),
    friends,
    incoming,
    unreadableRequests:
      snapshot.unreadableRequests + snapshot.incoming.length - incoming.length,
    posts: snapshot.posts
      .flatMap(containPost)
      .filter((post) => known.has(post.author))
      .map((post) => ({
        ...post,
        reactions: post.reactions.filter((reaction) => known.has(reaction.by)),
        replies: post.replies.filter(({ author, text }) =>
          text === null
            ? post.author === myId
            : author !== null && known.has(author),
        ),
      })),
  };
}

export class GuardedClient implements FriendsClient {
  private lastSnapshot: FriendsSnapshot = EMPTY_SNAPSHOT;
  /** What the last one was made from, so an unchanged one is the same object. */
  private lastInner: FriendsSnapshot | null = null;
  /** What went wrong last, for "Copy details". Type and message, never data. */
  private lastFault = "none";

  constructor(
    private readonly inner: FriendsClient,
    private readonly answerWithin = ANSWER_WITHIN_MS,
  ) {}

  /** Remembers a fault for "Copy details". The screens report theirs here too. */
  note(where: string, fault: unknown): void {
    this.lastFault = `${where}: ${
      fault instanceof Error ? `${fault.name} ${fault.message}` : "unknown"
    }`.slice(0, 200);
  }

  private ask<T>(
    where: string,
    call: () => Promise<Result<T>>,
    answerWithin = this.answerWithin,
  ): Promise<Result<T>> {
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        this.lastFault = `${where}: no answer`;
        resolve(NO_ANSWER);
      }, answerWithin);
      const answer = (result: Result<T>) => {
        window.clearTimeout(timer);
        resolve(result);
      };
      const failed = (fault: unknown) => {
        this.note(where, fault);
        answer(UNEXPECTED);
      };
      try {
        Promise.resolve(call()).then((result) => {
          if (isResult(result)) answer(result);
          else failed(new TypeError("not a result"));
        }, failed);
      } catch (fault) {
        failed(fault);
      }
    });
  }

  private quietly<T>(where: string, call: () => T, otherwise: T): T {
    try {
      const value: unknown = call();
      if (!(value instanceof Promise)) return value as T;
      // Should have answered on the spot. Left alone, a rejection inside it would
      // surface as an error of the whole app.
      value.catch((fault: unknown) => {
        this.note(where, fault);
      });
      return otherwise;
    } catch (fault) {
      this.note(where, fault);
      return otherwise;
    }
  }

  snapshot(): FriendsSnapshot {
    this.quietly(
      "snapshot",
      () => {
        const inner = this.quietly(
          "snapshot",
          () => this.inner.snapshot(),
          this.lastInner,
        );
        if (inner === null || inner === this.lastInner) return;
        this.lastSnapshot = onlyPeopleYouKnow(inner);
        this.lastInner = inner;
      },
      undefined,
    );
    return this.lastSnapshot;
  }

  subscribe(listener: () => void): () => void {
    // A screen that throws while redrawing must not stop the client either.
    const safely = () => {
      this.quietly("listener", listener, undefined);
    };
    const stop = this.quietly(
      "subscribe",
      () => this.inner.subscribe(safely),
      () => undefined,
    );
    return () => {
      this.quietly("unsubscribe", stop, undefined);
    };
  }

  diagnostics(): string {
    // Read first: asking may fail too, and that is not the fault worth knowing.
    const { lastFault } = this;
    const inner = this.quietly(
      "diagnostics",
      () => this.inner.diagnostics(),
      "client gave no details",
    );
    return `${inner}\nlast fault: ${lastFault}`;
  }

  stop(): Outcome {
    return this.ask("stop", () => this.inner.stop());
  }
  markSeen(): Outcome {
    return this.ask("markSeen", () => this.inner.markSeen());
  }
  checkDevice(): Outcome {
    return this.ask("checkDevice", () => this.inner.checkDevice());
  }
  start(): Outcome {
    return this.ask("start", () => this.inner.start());
  }
  refresh(): Outcome {
    return this.ask("refresh", () => this.inner.refresh());
  }
  signUp(account: NewAccount): Outcome {
    return this.ask("signUp", () => this.inner.signUp(account));
  }
  async newRecoveryCode(): Promise<Result<string>> {
    const result = await this.ask("newRecoveryCode", () => this.inner.newRecoveryCode());
    // Somebody is about to write this down as the only way back in.
    return result.ok && !/^[0-9A-Z]{4}(-[0-9A-Z]{4})+$/.test(result.value) ? UNEXPECTED : result;
  }
  restore(recoveryCode: string, how: { alone: boolean }): Outcome {
    return this.ask(
      "restore",
      () => this.inner.restore(recoveryCode, how),
      this.answerWithin * RESTORE_TIMES,
    );
  }
  forget(): Outcome {
    return this.ask("forget", () => this.inner.forget());
  }
  keyMark(): string | null {
    return this.quietly("keyMark", () => this.inner.keyMark(), null);
  }
  learnKey(mark: string | null): void {
    // If it can't, nothing here knows the key, and the note says so.
    this.quietly("learnKey", () => {
      this.inner.learnKey(mark);
    }, undefined);
  }
  confirmFriends(): Outcome {
    return this.ask("confirmFriends", () => this.inner.confirmFriends());
  }
  signOutOthers(recoveryCode: string): Outcome {
    return this.ask("signOutOthers", () => this.inner.signOutOthers(recoveryCode));
  }
  deleteEverything(): Outcome {
    return this.ask("deleteEverything", () => this.inner.deleteEverything());
  }
  setName(name: string): Outcome {
    return this.ask("setName", () => this.inner.setName(name));
  }
  setPicture(picture: Uint8Array | null): Outcome {
    return this.ask("setPicture", () => this.inner.setPicture(picture));
  }
  replaceId(): Outcome {
    return this.ask("replaceId", () => this.inner.replaceId());
  }
  requestFriend(id: FriendId): Outcome {
    return this.ask("requestFriend", () => this.inner.requestFriend(id));
  }
  cancelRequest(id: FriendId): Outcome {
    return this.ask("cancelRequest", () => this.inner.cancelRequest(id));
  }
  acceptRequest(id: FriendId): Promise<Result<"friends" | "expired">> {
    return this.ask("acceptRequest", () => this.inner.acceptRequest(id));
  }
  declineRequest(id: FriendId): Outcome {
    return this.ask("declineRequest", () => this.inner.declineRequest(id));
  }
  clearUnreadableRequests(): Outcome {
    return this.ask("clearUnreadableRequests", () => this.inner.clearUnreadableRequests());
  }
  setSharing(change: Partial<Sharing>): Outcome {
    return this.ask("setSharing", () => this.inner.setSharing(change));
  }

  async safetyNumber(id: FriendId): Promise<Result<string>> {
    const result = await this.ask("safetyNumber", () => this.inner.safetyNumber(id));
    // Half a number would look like the wrong one, and that would be an accusation.
    return result.ok && !/^\d{30}$/.test(result.value) ? UNEXPECTED : result;
  }
  seeRename(id: FriendId): Outcome {
    return this.ask("seeRename", () => this.inner.seeRename(id));
  }
  unfriend(id: FriendId): Outcome {
    return this.ask("unfriend", () => this.inner.unfriend(id));
  }
  share(input: ShareInput): Promise<Result<string>> {
    return this.ask("share", () => this.inner.share(input));
  }
  removePost(postId: string): Outcome {
    return this.ask("removePost", () => this.inner.removePost(postId));
  }
  react(postId: string, emoji: string | null): Outcome {
    return this.ask("react", () => this.inner.react(postId, emoji));
  }
  reply(postId: string, text: string): Outcome {
    return this.ask("reply", () => this.inner.reply(postId, text));
  }
  retryReply(postId: string, replyId: string): Outcome {
    return this.ask("retryReply", () => this.inner.retryReply(postId, replyId));
  }
  removeReply(postId: string, replyId: string): Outcome {
    return this.ask("removeReply", () => this.inner.removeReply(postId, replyId));
  }
  closeReplies(postId: string, closed: boolean): Outcome {
    return this.ask("closeReplies", () => this.inner.closeReplies(postId, closed));
  }
}
