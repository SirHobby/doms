/**
 * Friends, connected: what the screens ask for, done by the library.
 *
 * Nothing of the library runs before start(), checkDevice() or signing up, so with
 * Friends off this is an object that does nothing. Everything about who may read
 * what is the library's business. What is decided here is when to ask the server,
 * what the screens are told meanwhile, and how to get out of every dead end.
 */
import {
  EMPTY_SNAPSHOT,
  type ClosedPart,
  type FeedPost,
  type FriendId,
  type FriendsClient,
  type FriendsError,
  type FriendsSnapshot,
  type Highlight,
  type NewAccount,
  type Outcome,
  type RestoreStep,
  type Result,
  type ShareInput,
  type Sharing,
  type TrainingStats,
} from "../client";
import { hasNewAnswers } from "../feed";
import { canSendLater } from "../error-copy";
import { canonical } from "../friend-id";
import { fetchesFor, isTimeToLook, looksFor } from "../looks";
import type {
  Cabinet,
  ClientOptions,
  DeviceKind,
  FriendRequest,
  FriendsClient as LibraryClient,
  SyncReport,
  Transport,
} from "../protocol";
import { BODY_PARTS, cardToSend, workoutToSend, type Protocol } from "./going";
import { markOf } from "../key-mark";
import { nothingRemembered, type Heard, type Memory, type Remembered, type UnsentReply } from "./memory";
import { isLost, lasts, mayHaveWorked, partOf, problemFrom } from "./problems";
import { keep, newsIds, postId, readPostId, unreadablePost, view } from "./shown";

type Bytes = Uint8Array<ArrayBuffer>;

/** Everything that is not this file's own, so a check can bring its own. */
export interface Outside {
  server: string;
  transport: Transport;
  cabinet: (library: Protocol) => Cabinet;
  memory: Memory;
  now: () => number;
  /** Shown in your own list of devices. */
  kind: DeviceKind;
  /** Is Friends turned on in the settings? Then no key here means a lost one. */
  isOn: () => boolean;
  /** When anybody in this vault last said no, and the way to say it there. */
  no: { saidAt: (what: keyof Sharing) => number; say: (what: keyof Sharing, at: number) => void };
  /**
   * True from when a post is held for the undo button until it has left, was taken back
   * or its time is over. Closing the app is of no interest to us at any other time.
   */
  onHold: (isHeld: boolean) => void;
  /** Your numbers as they are now. */
  stats: () => TrainingStats | null;
  /** Any picture in, one the library sends out. */
  preparePicture: (library: Protocol, picture: Blob) => Promise<Bytes>;
  timeoutMs?: number;
}

/** Shut when Friends is turned off or the account is opened again. Then no call gets out. */
interface Gate {
  open: boolean;
}

interface Opened {
  client: LibraryClient;
  gate: Gate;
}

const OK: Result<null> = { ok: true, value: null };
const fail = (error: FriendsError): Result<never> => ({ ok: false, error });
const STOPPED = fail({ code: "offline" });

/** Two of these fit in the time the screens wait for an answer. */
const TIMEOUT_MS = 12_000;
/** Long enough to write a post down, so that sharing one never waits for the network. */
const WRITE_MS = 250;
/** A post that is due and still here may be waiting for a clock that runs behind. */
const DUE_AGAIN_MS = 5_000;
const DUE_TRIES = 3;
/** How old the list of friends may be when a post is sealed for them. */
const LIST_AGE_MS = 60_000;
/** How long a post is held up by asking for it. */
const ASK_MS = 4_000;
/** The same when the app is going out of sight, and nobody knows how long it still runs. */
const LEAVING_ASK_MS = 1_500;
/** Longer than any post is held, so moving the clock this far lets all of them go. */
const HELD_AT_MOST_MS = 15_000;
/** How long closing Obsidian on a computer may take because of this. */
const LEAVING_MS = 3_000;

/** What bringing an account back can say about the keys that are here already. */
const IN_THE_WAY: readonly FriendsError["code"][] = ["account_exists", "keys_damaged"];

const SWITCHES = ["workouts", "weights"] as const;
const NOTHING_HEARD: Heard = { workouts: 0, weights: 0 };

const NOTHING_OWED: Remembered["owed"] = { posts: [], friends: [], requests: [] };

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;
const WEEK_DAYS = 7;
const FETCHES_A_DAY = 120;

/**
 * How long news stays fresh. Nearly nothing at first, because two people sitting
 * next to each other are waiting for the other's request to show up. Longer as the
 * day's allowance goes, so there is always some left for the evening.
 */
export function spacing(friends: number, fetchedToday: number, devices = 1): number {
  const looks = looksFor(friends, devices) * Math.max(1, devices);
  const allowed = Math.min(FETCHES_A_DAY, fetchesFor(friends) - looks);
  if (fetchedToday < allowed * 0.5) return 4 * SECOND;
  if (fetchedToday < allowed * 0.8) return 2 * MINUTE;
  // Past the end the server would refuse, and say to wait until tomorrow.
  return fetchedToday < allowed ? 10 * MINUTE : 60 * MINUTE;
}

/** The library calls the next one only when this one is over, however that ends. */
async function within<T>(ms: number, work: Promise<T>, isShort: () => boolean): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      if (isShort()) reject(new Error("late"));
    }, ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

const dayNumber = (iso: string): number => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY);

export class RealClient implements FriendsClient {
  private library: Protocol | null = null;
  private cabinet: Cabinet | null = null;
  private client: LibraryClient | null = null;
  private gate: Gate = { open: false };
  /** False until start() and after stop(). While false, nothing is opened or sent. */
  private running = false;
  /**
   * Somebody pressed a button to join or to come back. That is asked for while Friends
   * is still off, and it is only turned on once it has worked.
   */
  private isJoining = false;
  /** While the keys are being thrown away, nobody may open them again. */
  private isForgetting = false;
  private opening: Promise<Result<null>> | null = null;
  private refreshing: Outcome | null = null;
  /** Making or bringing back an account, one at a time. */
  private joining: Promise<unknown> = Promise.resolve();
  private writing: Promise<boolean> = Promise.resolve(true);
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly listeners = new Set<() => void>();

  private shown: FriendsSnapshot = EMPTY_SNAPSHOT;
  private remembered: Remembered = nothingRemembered();
  /** What to say while no account is open. */
  private account: "unknown" | "none" = "unknown";
  private problem: FriendsError | null = null;
  private restoring: RestoreStep | null = null;
  /** The code of an account made since the app was opened. Never written anywhere. */
  private madeWith: string | null = null;
  /** An account is being brought back, so its steps are worth showing. */
  private returning = false;
  private requests: readonly FriendRequest[] = [];
  private unreadable: readonly FeedPost[] = [];
  /** Found out by a call that was refused, until the server says otherwise. */
  private closed: ClosedPart | null = null;
  private closedAt = 0;
  private lastClosed = "";
  /** How the last call of each kind went. */
  private readonly went = new Map<string, boolean>();
  private triedToFinish = 0;
  /** Switches moved since the app was opened. They count for more than what is read back. */
  private chosen: Partial<Sharing> = {};
  private heardSince: Heard = NOTHING_HEARD;
  private hasRead = false;
  /** A post is waiting for the answer. */
  private isAsking = false;
  /** Until when the last post is held for the undo button, and whether that was said. */
  private heldUntil = 0;
  private isHolding = false;
  /** Set while the app goes out of sight: what is held for the undo button may leave. */
  private isLeaving = false;
  /** When it last looked for news by itself. */
  private lookedAt = 0;
  /** What was fetched last is known to be out of date. */
  private stale = false;
  /** The account has just come back. What is in its feed is not news. */
  private hasReturned = false;

  private lastFault = "none";
  private selfCheck = "not run";

  constructor(private readonly outside: Outside) {}

  // --- what the screens see -------------------------------------------------

  snapshot(): FriendsSnapshot {
    this.forgetClosed();
    // A no can come in with the settings at any time, and nothing here is told of it.
    this.hearNo();
    const sharing = keep(this.shown.sharing, this.sharing);
    if (sharing !== this.shown.sharing) {
      this.shown = { ...this.shown, sharing };
      // Not at once: whoever is asking may be in the middle of drawing.
      void Promise.resolve().then(() => {
        this.tell();
      });
    }
    return this.shown;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  diagnostics(): string {
    return `D.O.M.S Friends\nself-check: ${this.selfCheck}\nlast problem: ${this.lastFault}`;
  }

  /**
   * Without an account nothing asks the server by itself, so nothing would ever hear
   * that new sign-ups are possible again, and nobody could try.
   */
  private forgetClosed(): void {
    if (this.closed === null || this.client || this.outside.now() - this.closedAt < MINUTE) return;
    this.closed = null;
    this.shown = { ...this.shown, closed: [] };
  }

  private tellHolding(): void {
    const { client, heldUntil } = this;
    const isHolding =
      client !== null &&
      this.outside.now() < heldUntil &&
      client.feed().some((post) => post.waiting);
    if (isHolding === this.isHolding) return;
    this.isHolding = isHolding;
    this.outside.onHold(isHolding);
  }

  private paint(): void {
    this.tellHolding();
    this.hearNo();
    this.knowAccount();
    this.noteNobody();
    const next = keep(this.shown, this.draw());
    if (next === this.shown) return;
    this.shown = next;
    this.tell();
  }

  private tell(): void {
    for (const listener of [...this.listeners]) listener();
  }

  private draw(): FriendsSnapshot {
    const { client, problem, restoring, closed } = this;
    // Another window has it. What is on screen stays, and trying again takes it back.
    if (problem?.code === "opened_elsewhere") return { ...this.shown, sharing: this.sharing, problem };
    const me = client?.me();
    // Asked for, and the server has not said yes. Making it again carries on with it.
    const isMade = me !== undefined && (me.joined || me.checkFriends);
    if (!client || !me || !isMade || isLost(problem)) {
      return {
        ...EMPTY_SNAPSHOT,
        sharing: this.sharing,
        account: me && !isMade ? "none" : this.account,
        problem,
        restoring,
        closed: closed ? [closed] : [],
      };
    }
    const lookOf = this.library?.nameSkeleton ?? ((name: string) => name);
    const seen = view(client, this.requests, this.remembered, this.unreadable, this.outside.now(), lookOf);
    return {
      ...seen,
      sharing: this.sharing,
      account: me.checkFriends ? "restored" : "ready",
      closed: closed && !seen.closed.includes(closed) ? [...seen.closed, closed] : seen.closed,
      restoring,
      problem,
    };
  }

  /**
   * On if it is on here, and nobody in this vault has said a no that is new here. The
   * vault only ever brings a no: who else uses it, or on which device, is not known.
   */
  private get sharing(): Sharing {
    const { workouts, weights } = this.choice;
    const { no } = this.outside;
    const { heard } = this;
    return {
      workouts: workouts && no.saidAt("workouts") <= heard.workouts,
      weights: weights && no.saidAt("weights") <= heard.weights,
    };
  }

  /** How the switches were left here. */
  private get choice(): Sharing {
    return { ...this.remembered.sharing, ...this.chosen };
  }

  private get heard(): Heard {
    const { workouts, weights } = this.remembered.heard;
    const { heardSince } = this;
    return { workouts: Math.max(workouts, heardSince.workouts), weights: Math.max(weights, heardSince.weights) };
  }

  /**
   * Keeps a no from the vault next to the account as well: an older version on another
   * device drops it from the settings the next time it saves them. Not before what is
   * remembered has been read, which may say that this one is known.
   */
  private hearNo(): void {
    if (!this.hasRead) return;
    const { heard } = this;
    const isNew = SWITCHES.filter((what) => this.outside.no.saidAt(what) > heard[what]);
    for (const what of isNew) this.flip(what, false, this.outside.no.saidAt(what));
    if (isNew.length > 0) this.remember({});
  }

  /**
   * A yes to weights is for the account it was said for. One said before there was an
   * account is for the first to come, and ends with it.
   */
  private knowAccount(): void {
    const me = this.client?.me();
    const uid = me?.joined === true || me?.checkFriends === true ? me.uid : null;
    const { yesOf, triedMark } = this.remembered;
    if (!this.hasRead || uid === yesOf || (uid === null && !isLost(this.problem))) return;
    if (yesOf !== null) this.chosen = { ...this.chosen, weights: false };
    // Another account than before, so the key is another one: the one just tried.
    this.remember({ yesOf: uid, keyMark: uid === null ? null : triedMark, triedMark: uid === null ? triedMark : null });
  }

  keyMark(): string | null {
    const me = this.client?.me();
    return me?.joined === true || me?.checkFriends === true ? this.remembered.keyMark : null;
  }

  learnKey(mark: string | null): void {
    if (this.hasRead) this.remember({ keyMark: mark });
  }

  goneMark(): string | null {
    return this.remembered.goneMark;
  }

  private flip(what: keyof Sharing, isOn: boolean, heard: number): void {
    this.chosen = { ...this.chosen, [what]: isOn };
    this.heardSince = { ...this.heardSince, [what]: heard };
  }

  /**
   * On screen at once, and then written down. Also without an account: the page that
   * turns Friends on asks about your weights before there is one.
   */
  async setSharing(change: Partial<Sharing>): Outcome {
    const { no } = this.outside;
    for (const what of SWITCHES) {
      const isOn = change[what];
      if (isOn === undefined) continue;
      // No two clocks are compared. A yes outweighs the last no it knew of, and only
      // that one. A no is always later than the one before.
      const last = Math.max(no.saidAt(what), this.heard[what]);
      const at = isOn ? last : Math.max(this.outside.now(), last + 1);
      this.flip(what, isOn, at);
      if (!isOn) no.say(what, at);
    }
    this.paint();
    if (!this.hasRead) {
      this.remembered = await this.outside.memory.read();
      this.hasRead = true;
    }
    this.remember({});
    this.paint();
    return (await this.writing) ? OK : fail({ code: "storage_unavailable" });
  }

  private remember(change: Partial<Remembered>): void {
    this.remembered = { ...this.remembered, sharing: this.choice, heard: this.heard, ...change };
    const now = this.remembered;
    this.writing = this.writing.then(() => this.outside.memory.write(now));
  }

  // --- opening and closing --------------------------------------------------

  private async load(): Promise<Protocol> {
    this.library ??= await import("../protocol");
    return this.library;
  }

  private place(library: Protocol): Cabinet {
    this.cabinet ??= this.outside.cabinet(library);
    return this.cabinet;
  }

  async checkDevice(): Outcome {
    const library = await this.load();
    try {
      await library.checkDevice(this.options(library, { open: false }));
      this.selfCheck = "passed";
      return OK;
    } catch (error) {
      return fail(this.explain(error, null));
    }
  }

  /** Also called by the first page, to see whether an account is here, with Friends off. */
  async start(): Outcome {
    this.running = true;
    let opened = OK;
    // Open already, by a page that looked while Friends was off. What waited goes out now.
    if (this.client) this.catchUp();
    else opened = await this.open(false);
    await this.finishJoining();
    return opened;
  }

  /**
   * Off means that nothing goes out, whoever asks and whatever is waiting. An account
   * can be open all the same, because a page looked whether there is one.
   */
  private mayCall(): boolean {
    return this.outside.isOn() || this.isJoining;
  }

  /**
   * Joining was asked for, its code is on paper, and the answer got lost. The same
   * for coming back, which the server has to allow before the list is looked over. Not when
   * somebody is about to join with another code: then this one is given up.
   */
  private async finishJoining(): Promise<void> {
    const { client, gate } = this;
    const me = client?.me();
    if (!client || !me || me.joined || !this.mayCall()) return;
    await client.finishJoining().catch(() => undefined);
    if (gate.open) this.paint();
  }

  stop(): Outcome {
    this.running = false;
    this.hangUp();
    this.account = "unknown";
    this.problem = null;
    this.restoring = null;
    this.closed = null;
    this.paint();
    return Promise.resolve(OK);
  }

  /** Lets go of the open account, and of everything that was still to happen for it. */
  private hangUp(): void {
    this.isJoining = false;
    this.madeWith = null;
    this.refreshing = null;
    this.letGo();
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
  }

  /** From here on the open account can finish what it is doing, and call nobody. */
  private letGo(): void {
    this.gate.open = false;
    this.client = null;
    this.requests = [];
    this.unreadable = [];
  }

  private options(library: Protocol, gate: Gate): ClientOptions {
    return {
      server: this.outside.server,
      transport: async (request) => {
        if (!gate.open || !this.mayCall()) throw new Error("stopped");
        const call = request.url.slice(request.url.lastIndexOf("/") + 1);
        if (call === "recover") this.reached("account");
        if (call === "rekey") this.reached("device");
        this.went.set(call, false);
        const answering = this.outside.transport(request);
        const answer = await (call === "sync" && this.isAsking ? within(this.isLeaving ? LEAVING_ASK_MS : ASK_MS, answering, () => this.isAsking) : answering);
        this.went.set(call, answer.status === 200);
        if (call === "recover" && answer.status === 200) this.reached("friends");
        if (answer.status !== 200 && answer.text.includes('"closed"')) this.lastClosed = call;
        return answer;
      },
      // The library lets go of a post by the clock. Nothing else goes by these seconds.
      now: () => this.outside.now() + (this.isLeaving ? HELD_AT_MOST_MS : 0),
      timeoutMs: this.outside.timeoutMs ?? TIMEOUT_MS,
      cabinet: this.place(library),
      kind: this.outside.kind,
      bodyParts: BODY_PARTS,
    };
  }

  private open(again: boolean): Promise<Result<null>> {
    this.opening ??= this.openStored(again).finally(() => {
      this.opening = null;
    });
    return this.opening;
  }

  /** `again` asks the server once more about an account it said was gone. */
  private async openStored(again: boolean): Promise<Result<null>> {
    const library = await this.load();
    await this.writing;
    const remembered = await this.outside.memory.read();
    this.hasRead = true;
    if (!this.isRunning()) return STOPPED;
    this.remembered = {
      ...remembered,
      // The app was closed on these. If one arrived after all, fetching says so.
      replies: remembered.replies.map((reply) => ({ ...reply, state: "failed" })),
    };
    if (remembered.ended !== null) {
      this.problem = { code: remembered.ended };
      if (!again) {
        this.paint();
        return OK;
      }
    }
    const gate = { open: true };
    let client: LibraryClient;
    try {
      client = await library.openAccount(this.options(library, gate));
    } catch (error) {
      gate.open = false;
      return this.isRunning() ? this.couldNotOpen(error) : STOPPED;
    }
    if (!this.isRunning()) {
      gate.open = false;
      return STOPPED;
    }
    // An account is here, so whatever was deleted or let go of is not this one.
    if (this.leftCleanly()) this.remember({ leaving: "no" });
    this.use({ client, gate });
    await this.look(client, gate);
    this.catchUp();
    return OK;
  }

  /** Asked again after a wait, when it may have changed. */
  private isRunning(): boolean {
    return this.running && !this.isForgetting;
  }

  /** No key here is what was asked for. */
  private leftCleanly(): boolean {
    const { leaving } = this.remembered;
    return leaving === "done" || leaving === "forgotten";
  }

  private couldNotOpen(error: unknown): Result<null> {
    const problem = this.explain(error, null);
    // Nobody has set Friends up here, or it was all deleted. Neither is a problem.
    if (problem.code === "keys_missing" && (!this.outside.isOn() || this.leftCleanly())) {
      this.account = "none";
      this.problem = null;
    } else if (isLost(problem)) {
      this.problem = problem;
    } else {
      return fail(problem);
    }
    this.paint();
    return OK;
  }

  private use({ client, gate }: Opened): void {
    if (gate !== this.gate) this.gate.open = false;
    this.client = client;
    this.gate = gate;
    this.account = "unknown";
    this.restoring = null;
    if (this.problem?.code === "opened_elsewhere") this.problem = null;
    this.paint();
  }

  /** Is there anything friends have not been sent, or not been told is gone? */
  private isUnfinished(): boolean {
    const { leaving, owed, unsend } = this.remembered;
    return (
      leaving === "asked" ||
      owed.posts.length + owed.friends.length + owed.requests.length + unsend.length > 0 ||
      this.client?.feed().some((post) => post.waiting) === true
    );
  }

  /** Whatever was still to be done when the app was closed or Friends turned off. */
  private catchUp(): void {
    if (isLost(this.problem) || !this.mayCall() || !this.isUnfinished()) return;
    this.quietly(async () => {
      for (const post of [...this.remembered.unsend]) {
        await this.removePost(post);
        this.remember({ unsend: this.remembered.unsend.filter((other) => other !== post) });
      }
      if (!this.isUnfinished()) return;
      // Reads first. It may have been weeks, and somebody may have left since.
      await this.askShortly();
      await this.sendDue(DUE_TRIES, true);
    });
  }

  /**
   * The connection is back, or somebody is looking at the app again. Asks for
   * nothing unless there is something left to do: a post that was taken back
   * without a network must not stay with friends until the page is next opened.
   */
  finish(): void {
    const now = this.outside.now();
    if (!this.client || !this.mayCall() || !this.isUnfinished()) return;
    if (now - this.triedToFinish < MINUTE) return;
    this.triedToFinish = now;
    this.catchUp();
  }

  private async ready(): Promise<Result<Opened & { library: Protocol }>> {
    if (!this.isRunning()) return STOPPED;
    if (!this.client) {
      const opened = await this.open(true);
      if (!opened.ok) return opened;
    }
    const { client, gate, library } = this;
    if (!client || !library) return fail(this.problem ?? { code: "keys_missing" });
    return { ok: true, value: { client, gate, library } };
  }

  /** One thing done by the library, and how it went in the screens' own codes. */
  private async run<T>(
    work: (client: LibraryClient, library: Protocol) => Promise<T>,
  ): Promise<Result<T>> {
    const opened = await this.ready();
    if (!opened.ok) return opened;
    const { client, gate, library } = opened.value;
    const doing = work(client, library);
    // Right behind it in the library's own line, or this would wait for whatever
    // was asked for after it.
    const asking = client.requests().catch(() => null);
    let result: Result<T>;
    try {
      result = { ok: true, value: await doing };
    } catch (error) {
      result = fail(this.explain(error, gate));
    }
    if (gate.open) this.paint();
    await this.look(client, gate, asking);
    return result;
  }

  /** Who is asking to be friends. Opening their requests takes a phone a moment. */
  private async look(
    client: LibraryClient,
    gate: Gate,
    asking: Promise<FriendRequest[] | null> = client.requests().catch(() => null),
  ): Promise<void> {
    const requests = await asking;
    if (!gate.open) return;
    this.requests = requests ?? this.requests;
    if (this.client === client) this.paint();
  }

  /**
   * A code for the screens. `gate` belongs to the account it went wrong with: one
   * that has been let go says nothing about the one that is open now.
   */
  private explain(error: unknown, gate: Gate | null): FriendsError {
    if (!this.library || !(error instanceof this.library.FriendsError)) {
      // A mistake of ours. The guard has a code for that, and notes what it was.
      throw error instanceof Error ? error : new Error("not an error");
    }
    if (error.diagnostic !== null) this.selfCheck = error.diagnostic;
    const problem = problemFrom(error, partOf(this.lastClosed));
    this.lastFault = problem.code;
    if (problem.code === "service_closed") {
      this.closed = problem.part;
      this.closedAt = this.outside.now();
    }
    if (gate?.open === true && lasts(problem)) this.lose(problem);
    return problem;
  }

  private lose(problem: FriendsError): void {
    this.letGo();
    const { code } = problem;
    if (code === "account_gone" && this.remembered.leaving !== "no") {
      this.startOver();
      return;
    }
    if (code === "account_gone" || code === "signed_out") this.remember({ ended: code });
    this.problem = problem;
    this.paint();
  }

  /** Nothing of the account is left here. */
  private startOver(leaving: "done" | "forgotten" = "done"): void {
    this.letGo();
    this.chosen = {};
    this.heardSince = NOTHING_HEARD;
    const goneMark = leaving === "done" ? (this.remembered.keyMark ?? this.remembered.goneMark) : null;
    this.remember({ ...nothingRemembered(), leaving, goneMark });
    this.account = "none";
    this.problem = null;
    this.paint();
  }

  /** For things nobody is waiting for. What fails is tried again another time. */
  private quietly(work: () => Promise<unknown>): void {
    work().catch((error: unknown) => {
      this.lastFault = error instanceof Error ? error.name : "unknown";
    });
  }

  private later(at: number, work: () => Promise<unknown>): void {
    const timer = setTimeout(
      () => {
        this.timers.delete(timer);
        this.quietly(work);
      },
      Math.max(0, at - this.outside.now()),
    );
    this.timers.add(timer);
  }

  // --- news -----------------------------------------------------------------

  refresh(byItself = false): Outcome {
    if (byItself && !this.mayLook()) return Promise.resolve(OK);
    // Somebody waits for this one, so it may take as long as it needs.
    this.isAsking = false;
    return this.news(byItself);
  }

  private news(byItself = false): Outcome {
    this.refreshing ??= this.fetchNews(byItself).finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  /** Counts it too. On the device, so that opening the app again doesn't start over. */
  private mayLook(): boolean {
    const { client } = this;
    if (!client) return false;
    const now = this.outside.now();
    const today = Math.floor(now / DAY);
    const { day, times } = this.remembered.byItself;
    const used = day === today ? times : 0;
    // Since the last try, not only the last that worked, or a server in trouble would
    // hear from everybody every time they look at their phone.
    const age = now - Math.max(client.updatedAt, this.lookedAt);
    if (!isTimeToLook(age, used, looksFor(client.people().length, this.devicesInUse()))) return false;
    this.lookedAt = now;
    this.remember({ byItself: { day: today, times: used + 1 } });
    return true;
  }

  /** The ones that were on yesterday or today, this one included. A tablet in a drawer needs no share. */
  private devicesInUse(): number {
    const yesterday = Math.floor(this.outside.now() / DAY) - 1;
    const devices = this.client?.devices() ?? [];
    return Math.max(1, devices.filter((one) => one.isThis || one.lastDay >= yesterday).length);
  }

  private isFresh(): boolean {
    const { client, problem, remembered, stale } = this;
    if (!client || problem || stale) return false;
    // Somebody is waiting to hear how these ended.
    if (remembered.leaving !== "no" || remembered.checking.length + remembered.unwanted.length > 0) return false;
    const { day, times } = remembered.fetched;
    const now = this.outside.now();
    const today = day === Math.floor(now / DAY) ? times : 0;
    const age = now - client.updatedAt;
    return age >= 0 && age < spacing(client.people().length, today, this.devicesInUse());
  }

  private async fetchNews(byItself: boolean): Outcome {
    if (this.isFresh()) return OK;
    const news = await this.run((client) => client.sync());
    if (!news.ok) return news;
    if (!this.client) return STOPPED;
    this.stale = false;
    this.madeWith = null;
    this.problem = null;
    this.closed = null;
    this.readReport(news.value, byItself);
    this.paint();
    await this.finishAccepting();
    await this.finishRemoving();
    this.quietly(() => this.tellNumbers(false));
    return OK;
  }

  private readReport(report: SyncReport, byItself: boolean): void {
    const now = this.outside.now();
    const bad = new Set(report.problems.filter(({ code }) => code === "post_unreadable").map(({ uid }) => uid));
    this.unreadable = [
      ...this.unreadable.filter((post) => !bad.has(post.author)),
      ...[...bad].map((uid) => unreadablePost(uid, now)),
    ];
    const today = Math.floor(now / DAY);
    const { fetched, replies } = this.remembered;
    // Looks are counted apart, or they would make whoever presses the button wait longer.
    const pressed = (fetched.day === today ? fetched.times : 0) + (byItself ? 0 : 1);
    const posts = this.client?.feed() ?? [];
    const here = new Set(posts.map((post) => postId(post.owner, post.id)));
    const known = new Set(
      posts.flatMap((post) =>
        newsIds(
          { id: postId(post.owner, post.id), mine: post.by === "me" },
          post.replies,
          post.reactions.map(({ by }) => ({ by: by === "me" ? "me" : by.uid })),
        ),
      ),
    );
    const arrived = new Set(posts.flatMap((post) => post.replies.map((reply) => reply.id)));
    this.remember({
      ended: null,
      // Sent along with the news, unless something still did not get through.
      ...(report.unsent === null ? { owed: NOTHING_OWED } : {}),
      fetched: { day: today, times: pressed },
      replies: replies.filter((reply) => here.has(reply.post) && !arrived.has(reply.id)),
      seen: this.hasReturned ? [...known] : this.remembered.seen.filter((id) => known.has(id)),
    });
    this.hasReturned = false;
  }

  /** An accept nobody answered: either it worked, or it is done now. */
  private async finishAccepting(): Promise<void> {
    for (const uid of [...this.remembered.checking]) {
      const isFriend = this.client?.people().some((friend) => friend.uid === uid) === true;
      if (isFriend || !this.requests.some((request) => request.uid === uid)) {
        this.stopChecking(uid);
        continue;
      }
      const result = await this.run((client) => client.accept(uid));
      if (!result.ok && mayHaveWorked(result.error)) return;
      this.stopChecking(uid);
    }
  }

  private stopChecking(uid: string): void {
    this.remember({ checking: this.remembered.checking.filter((other) => other !== uid) });
    this.paint();
  }

  /** Replies taken back before anybody knew whether they had arrived. */
  private async finishRemoving(): Promise<void> {
    for (const gone of [...this.remembered.unwanted]) {
      const { owner } = readPostId(gone.post);
      const isThere = this.client
        ?.feed()
        .some((post) => post.owner === owner && post.replies.some((reply) => reply.id === gone.id));
      if (isThere === true) {
        const result = await this.run((client) => client.removeNote(owner, gone.id));
        if (!result.ok && canSendLater(result.error)) return;
      }
      this.remember({ unwanted: this.remembered.unwanted.filter((other) => other.id !== gone.id) });
    }
  }

  /**
   * Your streak and how often you train, to everybody who does not have it yet.
   *
   * Workouts you kept to yourself count as well, and so do rehab days, in exactly
   * the same way. `anyway` also sends numbers that went down. Otherwise those are
   * left alone: right after the app opens, not every note has been read yet.
   */
  private async tellNumbers(anyway: boolean): Promise<void> {
    const { client } = this;
    const stats = this.outside.stats();
    if (!client || !stats || this.shown.account !== "ready") return;
    const to = client.people().map((friend) => friend.uid);
    if (to.length === 0) return;
    const sent = this.remembered.card;
    if (sent && to.every((uid) => sent.to.includes(uid))) {
      if (keep(sent.stats, stats) === sent.stats) return;
      if (!anyway && wentDown(sent.stats, stats)) return;
    }
    const result = await this.run((open) => open.publishCard(cardToSend(stats)));
    if (result.ok) this.remember({ card: { stats, to } });
  }

  // --- the account ----------------------------------------------------------

  /** A button was pressed to join, so this may call the server before Friends is on. */
  private async joinBy(work: () => Outcome): Outcome {
    this.isJoining = true;
    this.running = true;
    const result = await this.inTurn(work);
    if (!result.ok) this.isJoining = false;
    return result;
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.joining.then(work, work);
    this.joining = next.catch(() => undefined);
    return next;
  }

  async newRecoveryCode(): Promise<Result<string>> {
    const library = await this.load();
    return { ok: true, value: library.newRecoveryCode() };
  }

  signUp(account: NewAccount): Outcome {
    return this.joinBy(() => this.makeAccount(account));
  }

  private async makeAccount({ name, picture, recoveryCode }: NewAccount): Outcome {
    if (!this.client) {
      const opened = await this.open(false);
      if (!opened.ok) return opened;
    }
    const library = await this.load();
    const me = this.client?.me();
    if (me && (me.joined || me.checkFriends)) {
      if (this.madeWith !== recoveryCode) return fail({ code: "account_exists" });
      // An earlier try that worked, and was not heard from in time.
      return me.name === library.cleanName(name) ? OK : this.setName(name);
    }
    // Of no more use to anybody, and it would be in the way.
    if (isLost(this.problem)) await this.empty(library);
    else this.account = "none";
    this.madeWith = recoveryCode;
    const made = await this.join(library, recoveryCode, (options) => library.createAccount(options, name, recoveryCode));
    if (!made.ok) return made;
    if (picture) this.quietly(() => this.setPicture(picture));
    return OK;
  }

  /**
   * Throws away the keys that are stored here, whatever state they are in. Whoever had
   * them open can't store anything after that, so nothing puts them back. False when
   * they are still there. Making an account then can't store its keys either, and says so.
   */
  private async empty(library: Protocol): Promise<boolean> {
    const cabinet = this.place(library);
    const owner = library.newReplyId();
    try {
      await cabinet.take(owner);
      return await cabinet.save(owner, null);
    } catch {
      return false;
    }
  }

  /**
   * This device lets go of the account, and nobody else does. For when the key turns
   * out to be somebody else's: a note in a shared vault can say anything. The server
   * is not told, so this works without a connection, and the account stays as it is.
   */
  forget(): Outcome {
    // At once, before anything is waited for: from here on nothing is sent for it.
    this.isForgetting = true;
    this.hangUp();
    return this.inTurn(async () => {
      const isGone = await this.empty(await this.load()).finally(() => {
        this.isForgetting = false;
      });
      if (!isGone) {
        // Still here, so it is shown again, as unconfirmed as it was.
        await this.open(false);
        return fail({ code: "storage_unavailable" });
      }
      this.hasReturned = false;
      this.stale = false;
      this.restoring = null;
      this.closed = null;
      this.startOver("forgotten");
      await this.writing;
      return OK;
    });
  }

  /** Makes or brings back an account with a gate of its own, and uses it if that worked. */
  private async join(
    library: Protocol,
    code: string,
    work: (options: ClientOptions) => Promise<LibraryClient>,
  ): Outcome {
    this.letGo();
    const triedMark = await markOf(code);
    // Now, because the answer may get lost, and the next start then finds the account.
    this.remember({ triedMark });
    const gate = { open: true };
    this.gate = gate;
    try {
      const client = await work(this.options(library, gate));
      if (!gate.open) return STOPPED;
      const { yesOf } = this.remembered;
      this.remember({ ...nothingRemembered(), sharing: this.choice, heard: this.heard, yesOf, triedMark });
      this.problem = null;
      this.closed = null;
      this.use({ client, gate });
      // The same account as before, brought back once more.
      if (this.remembered.triedMark !== null) this.remember({ keyMark: triedMark, triedMark: null });
      return OK;
    } catch (error) {
      gate.open = false;
      const problem = this.explain(error, null);
      if (!mayHaveWorked(problem)) this.remember({ triedMark: null });
      this.paint();
      return fail(problem);
    }
  }

  restore(recoveryCode: string, { alone }: { alone: boolean }): Outcome {
    return this.joinBy(() => this.bringBack(recoveryCode, alone));
  }

  private async bringBack(code: string, alone: boolean): Outcome {
    if (!this.client && !this.problem) {
      const opened = await this.open(false);
      if (!opened.ok) return opened;
    }
    // One said with no account here was for a new one, not for this.
    if (this.remembered.yesOf === null) this.chosen = { ...this.chosen, weights: false };
    this.remember({});
    const library = await this.load();
    const go = () =>
      this.join(library, code, (options) => library.restoreAccount(options, code, { signOutOthers: alone }));
    this.returning = true;
    // A sign-up that never got through is still here, and no account to anybody else.
    const me = this.client?.me();
    if (me && !me.joined && !me.checkFriends) this.account = "none";
    try {
      const result = await go().catch((error: unknown) => {
        // Keys damaged badly enough to trip over.
        if (this.isUseless()) return null;
        throw error;
      });
      const isInTheWay = result === null || (!result.ok && IN_THE_WAY.includes(result.error.code));
      if (result && !(isInTheWay && this.isUseless())) return await this.cameBack(result);
      // What is stored here can't be opened, or is of an account that is gone. It
      // looks like somebody else's, and there is nobody to keep it for.
      await this.empty(library);
      return await this.cameBack(await go());
    } finally {
      this.returning = false;
    }
  }

  private isUseless(): boolean {
    return this.problem?.code === "keys_damaged" || this.problem?.code === "account_gone";
  }

  private async cameBack(result: Result<null>): Outcome {
    if (!result.ok) return result;
    if (this.client?.me().friendsLost === true) this.remember({ friendsLost: true });
    this.hasReturned = true;
    // A yes to weights was for the account that was here when it was said.
    this.chosen = { ...this.chosen, weights: false };
    this.remember({});
    // Names, pictures and posts. The list of friends is there already.
    this.quietly(() => this.refresh());
    // Closed right after this, the app must not find the switch as it was.
    await this.writing;
    return result;
  }

  private reached(step: RestoreStep): void {
    // Signing out the others makes the same calls, and has no steps to show.
    if (!this.returning) return;
    this.restoring = step;
    this.paint();
  }

  confirmFriends(): Outcome {
    return this.done(async (client) => {
      // Cut off at the last step of coming back. Confirmed first, there would be no
      // account for a moment, and the page would ask for the code again.
      if (!client.me().joined) await client.finishJoining();
      await client.confirmFriends();
    });
  }

  async signOutOthers(recoveryCode: string): Outcome {
    const result = await this.done((client) => client.signOutOthers(recoveryCode));
    if (result.ok) this.remember({ keyMark: await markOf(recoveryCode) });
    // The list of devices only comes with the news.
    if (result.ok) this.refreshAnyway();
    return result;
  }

  private refreshAnyway(): void {
    this.stale = true;
    this.quietly(() => this.refresh());
  }

  async deleteEverything(): Outcome {
    const opened = await this.ready();
    if (!opened.ok) {
      // Done already, and nobody has joined here since. Only no key says that: a full
      // disk, for one, says nothing about whether there is an account.
      const isGone = opened.error.code === "keys_missing" && this.remembered.leaving === "done";
      return isGone ? OK : opened;
    }
    // Asked first whether anybody is there. The library never forgets that it was
    // told to delete, so without a connection it would do it days later, after the
    // screen had said that it did not work.
    this.stale = true;
    const answers = await this.refresh();
    // On a day that is used up the server still takes this one, and nothing else.
    if (!answers.ok && answers.error.code !== "daily_limit") return answers;
    // Written down first: if the answer is lost, "this account is gone" is what
    // was asked for, and not something to be told about.
    this.remember({ leaving: "asked" });
    await this.writing;
    const result = await this.done((client) => client.deleteAccount());
    if (!result.ok && result.error.code === "daily_limit") {
      // Refused before the server could hear of it. The screen says that nothing was
      // deleted, so it must not happen by itself tomorrow.
      await this.done((client) => client.keepAccount());
      this.remember({ leaving: "no" });
      return result;
    }
    if (!result.ok && result.error.code !== "account_gone") return result;
    this.startOver();
    return OK;
  }

  setName(name: string): Outcome {
    return this.done((client) => client.setName(name));
  }

  async setPicture(picture: Uint8Array | null): Outcome {
    let jpeg: Bytes | null = null;
    if (picture) {
      const library = await this.load();
      try {
        jpeg = await this.outside.preparePicture(library, new Blob([new Uint8Array(picture)]));
      } catch (error) {
        return fail(this.explain(error, null));
      }
    }
    return this.done((client) => client.setPicture(jpeg));
  }

  replaceId(): Outcome {
    return this.done((client) => client.replaceId());
  }

  private async done(work: (client: LibraryClient, library: Protocol) => Promise<unknown>): Outcome {
    const result = await this.run(work);
    return result.ok ? OK : result;
  }

  // --- people ---------------------------------------------------------------

  requestFriend(id: FriendId): Outcome {
    return this.done((client) => client.addFriend(id));
  }

  cancelRequest(id: FriendId): Outcome {
    return this.done(async (client) => {
      const asked = client.outgoing().find(({ friendId }) => canonical(friendId) === id);
      if (asked) await client.cancelRequest(asked.requestId);
    });
  }

  async acceptRequest(id: FriendId): Promise<Result<"friends" | "expired">> {
    const result = await this.run((client) => client.accept(id));
    if (result.ok) {
      this.stopChecking(id);
      this.quietly(() => this.tellNumbers(false));
      return { ok: true, value: "friends" };
    }
    if (result.error.code === "request_gone") {
      this.stopChecking(id);
      // Gone because it worked the last time, or because they took it back.
      const isFriend = this.shown.friends.some((friend) => friend.id === id);
      return { ok: true, value: isFriend ? "friends" : "expired" };
    }
    if (mayHaveWorked(result.error) && !this.remembered.checking.includes(id)) {
      this.remember({ checking: [...this.remembered.checking, id] });
      this.paint();
      await this.writing;
    }
    return result;
  }

  declineRequest(id: FriendId): Outcome {
    this.stopChecking(id);
    return this.letGoOf("requests", id, (client) => client.decline(id));
  }

  /** The library says yes at once, and tells the server when it can. */
  private async letGoOf(
    what: "friends" | "requests",
    id: FriendId,
    work: (client: LibraryClient) => Promise<void>,
  ): Outcome {
    this.went.delete("drop");
    const result = await this.done(work);
    const { owed } = this.remembered;
    if (result.ok && this.went.get("drop") !== true) {
      this.remember({ owed: { ...owed, [what]: [...owed[what], id] } });
      this.paint();
      await this.writing;
    }
    return result;
  }

  clearUnreadableRequests(): Outcome {
    return this.done((client) => client.clearUnreadableRequests());
  }

  seeRename(id: FriendId): Outcome {
    return this.done((client) => client.sawRename(id));
  }

  unfriend(id: FriendId): Outcome {
    return this.letGoOf("friends", id, (client) => client.unfriend(id));
  }

  // --- posts ----------------------------------------------------------------

  async share({ body, stats, notBefore }: ShareInput): Promise<Result<string>> {
    // By itself a milestone could only mean a day with nothing to show for it,
    // which is a rehab day. The library refuses it for the same reason. Nothing
    // may leave because of it, not even the numbers.
    if (body.kind === "streak") return fail({ code: "nothing_to_share" });
    const due = { notBefore: Math.max(notBefore, this.outside.now() + WRITE_MS) };
    const send = () =>
      this.run(async (client, library) => {
        if (body.kind === "quote") {
          const quote = { kind: "quote" as const, text: body.text, credit: body.by };
          return postId(client.uid, await this.queue(client, library, tidyQuote(library, quote), due));
        }
        const highlight = this.worthSaying(client, body.highlight, stats);
        const workout = workoutToSend(library, body.workout, highlight);
        if (!workout) throw new library.FriendsError("nothing_to_share");
        const post = postId(client.uid, await this.queue(client, library, workout, due));
        if (highlight?.kind === "streak") {
          this.remember({ milestone: { weeks: highlight.weeks, began: streakBegan(stats), post } });
        }
        return post;
      });
    let result = await send();
    // Somebody just trained here, so this is the window that counts.
    if (!result.ok && result.error.code === "opened_elsewhere") result = await send();
    if (result.ok) {
      this.heldUntil = Math.max(this.heldUntil, due.notBefore);
      this.tellHolding();
      this.later(due.notBefore, () => this.sendDue(DUE_TRIES));
    }
    return result;
  }

  /**
   * Hands a post to the library, which writes it down before it sends it. On a full
   * disk it can't, and says so, but has the post in hand all the same. Then that
   * counts: it goes when there is room again, and an undo can still find it.
   */
  private async queue(
    client: LibraryClient,
    library: Protocol,
    post: Parameters<LibraryClient["publish"]>[0],
    due: { notBefore: number },
  ): Promise<string> {
    const waiting = () => client.feed().filter((item) => item.waiting);
    const before = new Set(waiting().map(({ id }) => id));
    try {
      return await client.publish(post, due);
    } catch (error) {
      const held = waiting().find(({ id }) => !before.has(id));
      if (held && error instanceof library.FriendsError && error.code === "storage_unavailable") return held.id;
      throw error;
    }
  }

  /** Is there room to write anything down? Nothing is sent without. */
  private async hasRoom(): Promise<boolean> {
    try {
      return this.library !== null && (await this.place(this.library).tryOut(true));
    } catch {
      return false;
    }
  }

  /** What to celebrate, if that is true and has not been said before. */
  private worthSaying(
    client: LibraryClient,
    highlight: Highlight | null,
    stats: TrainingStats,
  ): Highlight | null {
    const isFirst =
      !client.me().hasShared &&
      !client.feed().some((post) => post.by === "me" && post.post.kind === "workout");
    if (isFirst) return { kind: "first" };
    if (highlight?.kind !== "streak") return highlight;
    // Filling in old weeks runs past a milestone. Reaching one stops on it.
    if (highlight.weeks !== stats.weekStreak) return null;
    const { milestone } = this.remembered;
    const isSameStreak =
      milestone?.weeks === highlight.weeks &&
      Math.abs(milestone.began - streakBegan(stats)) <= WEEK_DAYS;
    return isSameStreak ? null : highlight;
  }

  /**
   * A post is sealed for the friends known here when it leaves, and nobody can be
   * added to it later. Somebody may have accepted since, with the week on screen,
   * where no news is asked for. Without an answer it goes to the ones that are known.
   */
  private async askWhoAccepted(): Promise<void> {
    const { client } = this;
    if (!client || client.me().checkFriends) return;
    // Next to each other on the first evening, a minute is a long time.
    const isWaiting = client.outgoing().length > 0;
    if (!isWaiting && this.outside.now() - client.updatedAt < LIST_AGE_MS) return;
    await this.askShortly();
  }

  private async askShortly(): Promise<void> {
    this.stale = true;
    this.isAsking = true;
    await this.news();
    this.isAsking = false;
  }

  /** Nothing says afterwards who got a post, so it is noted the moment it has left. */
  private noteNobody(): void {
    const { client } = this;
    if (!client || client.people().length > 0) return;
    const out = new Set(client.feed().flatMap((post) => (post.waiting ? [] : [post.id])));
    const left = this.shown.posts
      .filter(({ delivery }) => delivery === "waiting")
      .map(({ id }) => readPostId(id).id)
      .filter((id) => out.has(id));
    if (left.length === 0) return;
    this.remember({ toNobody: [...this.remembered.toNobody.filter((id) => out.has(id)), ...left] });
  }

  /**
   * The app goes out of sight, and a phone may never run it again before the undo
   * button is over. So what it is held for leaves now. Undo still works after that:
   * it takes the post back from friends, the way deleting it does.
   */
  async leave(): Promise<void> {
    const { client } = this;
    if (this.isLeaving || !client || client.me().checkFriends || !this.mayCall()) return;
    if (!client.feed().some((post) => post.waiting)) return;
    this.isLeaving = true;
    const work = this.sendDue(0).catch(() => undefined);
    await Promise.race([work, new Promise((resolve) => setTimeout(resolve, LEAVING_MS))]);
    // Whatever is still on its way was let go of already.
    void work.finally(() => {
      this.isLeaving = false;
    });
  }

  private async sendDue(tries: number, hasAsked = false): Promise<void> {
    this.tellHolding();
    // The library gives a post up for good if it can't write down that it is being
    // sent. So it is not asked before there is room.
    if (this.client && !(await this.hasRoom())) {
      this.later(this.outside.now() + MINUTE, () => this.sendDue(tries));
      return;
    }
    if (!hasAsked) await this.askWhoAccepted();
    const result = await this.run((client) => client.sendWaiting());
    if (!result.ok) return;
    if (this.client?.feed().some((post) => post.waiting) === true) {
      if (tries > 0) this.later(this.outside.now() + DUE_AGAIN_MS, () => this.sendDue(tries - 1));
      return;
    }
    await this.tellNumbers(true);
  }

  async removePost(post: string): Outcome {
    if (!this.running) {
      // Turned off since. Nothing is sent now, and nothing will be later.
      this.remember({ unsend: [...this.remembered.unsend, post] });
      await this.writing;
      return OK;
    }
    const wasOut = this.shown.posts.some(({ id, delivery }) => id === post && delivery !== "waiting");
    this.went.delete("retract");
    const result = await this.done((client) => client.retract(readPostId(post).id));
    if (!result.ok) return result;
    const { owed } = this.remembered;
    // One that says "waiting" may be out all the same, if only the answer got lost.
    // The library knows, and then it has tried to take it back. When the day's limit
    // is used up it does not even try.
    const told = this.went.get("retract");
    if (told === false || (told === undefined && (wasOut || this.went.has("post")))) {
      this.remember({ owed: { ...owed, posts: [...owed.posts, post] } });
      this.paint();
      await this.writing;
    }
    if (this.remembered.milestone?.post === post) this.remember({ milestone: null });
    // After an undo there is one workout less than friends were told.
    if (wasOut) this.quietly(() => this.tellNumbers(true));
    return OK;
  }

  markSeen(posts: readonly FeedPost[]): Outcome {
    const { me } = this.shown;
    const idsOf = (list: readonly FeedPost[]) =>
      list.flatMap(({ id, author, replies, reactions }) =>
        newsIds({ id, mine: author === me?.id }, replies, reactions),
      );
    // As they were on screen: an answer that came since has not been seen.
    if (this.client && posts.some((post) => post.isNew || hasNewAnswers(post))) {
      // What is gone from the feed does not have to be remembered any longer.
      const here = new Set(idsOf(this.shown.posts));
      const seen = new Set([...this.remembered.seen, ...idsOf(posts)]);
      this.remember({ seen: [...seen].filter((id) => here.has(id)) });
      this.paint();
    }
    return Promise.resolve(OK);
  }

  // --- replies and reactions ------------------------------------------------

  react(post: string, emoji: string | null): Outcome {
    const { owner, id } = readPostId(post);
    return this.done(async (client) => {
      if (emoji !== null) {
        await client.react(owner, id, emoji);
        return;
      }
      const mine = client
        .feed()
        .find((item) => item.owner === owner && item.id === id)
        ?.reactions.find((reaction) => reaction.by === "me");
      if (mine) await client.removeNote(owner, mine.id);
    });
  }

  async reply(post: string, text: string): Outcome {
    const opened = await this.ready();
    if (!opened.ok) return opened;
    const reply: UnsentReply = {
      id: opened.value.library.newReplyId(),
      post,
      text,
      at: this.outside.now(),
      state: "sending",
    };
    this.remember({ replies: [...this.remembered.replies, reply] });
    this.paint();
    await this.writing;
    return this.sendReply(reply);
  }

  async retryReply(_post: string, reply: string): Outcome {
    const unsent = this.remembered.replies.find((other) => other.id === reply);
    if (!unsent) return OK;
    this.setReply(unsent, "sending");
    return this.sendReply(unsent);
  }

  private async sendReply(reply: UnsentReply): Outcome {
    const { owner, id } = readPostId(reply.post);
    const result = await this.done((client) => client.reply(owner, id, reply.text, reply.id));
    if (!result.ok && canSendLater(result.error)) this.setReply(reply, "failed");
    else this.setReply(reply, null);
    // They have closed them since this was fetched.
    if (!result.ok && result.error.code === "replies_closed") this.refreshAnyway();
    return result;
  }

  private setReply(reply: UnsentReply, state: UnsentReply["state"] | null): void {
    const { replies } = this.remembered;
    this.remember({
      replies: replies.flatMap((other) =>
        other.id !== reply.id ? [other] : state === null ? [] : [{ ...other, state }],
      ),
    });
    this.paint();
  }

  async removeReply(post: string, reply: string): Outcome {
    const unsent = this.remembered.replies.find((other) => other.id === reply);
    if (!unsent) return this.done((client) => client.removeNote(readPostId(post).owner, reply));
    // It may have arrived without anybody hearing. Then it goes with the next news.
    this.remember({ unwanted: [...this.remembered.unwanted, { post, id: reply }] });
    this.setReply(unsent, null);
    await this.writing;
    return OK;
  }

  closeReplies(post: string, closed: boolean): Outcome {
    return this.done((client) => client.setReplies(readPostId(post).id, !closed));
  }
}

function wentDown(before: TrainingStats, now: TrainingStats): boolean {
  const isSameMonth = before.asOf.slice(0, 7) === now.asOf.slice(0, 7);
  return now.asOf < before.asOf || (isSameMonth && now.monthWorkouts < before.monthWorkouts);
}

/** About the day it began, which is the same for as long as it runs. */
function streakBegan({ asOf, weekStreak }: TrainingStats): number {
  return dayNumber(asOf) - weekStreak * WEEK_DAYS;
}

type Quote = { kind: "quote"; text: string; credit: string | null };

/** The library sends only what is clean already, and refuses the rest without saying why. */
function tidyQuote(library: Protocol, { text, credit }: Quote): Quote {
  const words = library.cleanText(text, library.QUOTE_LIMITS);
  const by = credit === null ? "empty" : library.cleanText(credit, library.CREDIT_LIMITS);
  if (words === "too_long" || by === "too_long") throw new library.FriendsError("reply_too_long");
  if (words === "empty") throw new library.FriendsError("reply_rejected");
  return { kind: "quote", text: words.text, credit: by === "empty" ? null : by.text };
}
