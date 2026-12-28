/**
 * Friends, as the rest of the plugin sees it.
 *
 * Everything outside src/friends and src/view/friends talks to this object, and
 * nothing here can hold up or break the workout side: `logged` and `undone` are
 * called after the note is written, return nothing, and never throw.
 */
import { Notice, type Component } from "obsidian";
import { VIEW_TYPE_DOMS } from "../constants";
import { daysBetween, formatIsoDate, today } from "../data/dates";
import type { SessionRecord } from "../data/types";
import type DomsPlugin from "../main";
import type { FriendsPage } from "../view/friends/page";
import type {
  FriendId,
  FeedPost,
  FriendsClient,
  Highlight,
  Result,
  SharedWorkout,
  ShareInput,
  Sharing,
  TrainingStats,
} from "./client";
import { errorCopy } from "./error-copy";
import { first, last } from "./feed";
import { GuardedClient } from "./guard";
import { KeyNotes, type FoundKey, type KeyOwner, type MyKeyNote } from "./key-note";
import { namesFrom } from "./names";
import {
  milestoneReached,
  namesRehab,
  newRecord,
  toSharedWorkout,
  typedNames,
  type SharingRules,
} from "./share";

export type { FoundKey, MyKeyNote };

/** Something a build can add to the top of the Friends page. */
export type PageExtra = (host: HTMLElement, page: FriendsPage) => Component;

/** Opening Friends asks for news, though not at every press of its tab. */
const NEWS_AGE_OPENED = 60_000;
/** Coming back to the feed from a post. Reading five of them would ask five times. */
const NEWS_AGE_BACK = 15 * 60_000;
/** Filling in last month's workouts today is not news. */
const NEWS_DAYS = 7;
/** A little longer than the undo button stays up. */
const HOLD_MS = 9_000;

export class Friends {
  /** Guarded, so no screen has to defend itself against the client. */
  readonly client: GuardedClient;
  /** Which post each note became, until it can no longer be undone. */
  private readonly postOf = new Map<string, Promise<string | null>>();
  /** The recovery key, in its note. */
  readonly keys: KeyNotes;
  /** Who the note was last known to be about. */
  private me: KeyOwner | null = null;
  private isWatching = false;
  /** For the key of an account from before there were fingerprints. Once is enough. */
  private hasLooked = false;
  private looking: Promise<void> | null = null;
  /** The account whose note has been seen to have its ID. */
  private finished: FriendId | null = null;
  /** Every open D.O.M.S, though maybe in a tab behind another one. */
  private readonly views = new Set<HTMLElement>();
  /** Whether the client was last told to run, which the setting can get ahead of. */
  private running = false;
  private starting: Promise<unknown> | null = null;
  private readonly leaving = new Set<() => void>();

  constructor(
    readonly plugin: DomsPlugin,
    client: FriendsClient,
    readonly pageExtra: PageExtra | null = null,
    answerWithinMs?: number,
  ) {
    this.client = new GuardedClient(client, answerWithinMs);
    this.keys = new KeyNotes(plugin.app, () => plugin.settings.rootFolder, {
      read: () => plugin.settings.friendsKeys,
      write: (marks) => {
        plugin.settings.friendsKeys = marks;
        return plugin.persistSettings();
      },
    });
  }

  get on(): boolean {
    return this.plugin.settings.friendsEnabled;
  }

  /** Called when the plugin loads. Does nothing at all while Friends is off. */
  begin(): void {
    if (this.on) this.run();
  }

  /**
   * Keeps the note about the right person. A new name or a new ID can come from
   * here or from another device, and the note is only known as yours by what it says.
   */
  private watchMe(): void {
    if (this.isWatching) return;
    this.isWatching = true;
    this.client.subscribe(() => {
      const { account, me } = this.client.snapshot();
      // Deleted here, and maybe only now it is known that it worked. The note stays then,
      // but nobody should be welcomed back to an account they have deleted.
      const gone = this.client.goneMark();
      if (gone !== null) void this.keys.note(gone, false).catch(() => undefined);
      // Not before they have said that these are all their friends. Until then it may
      // be somebody else's account, and its key one that was put into the vault.
      if (account === "ready" && me) void this.knowKey(me.id).catch(() => undefined);
      const before = this.me;
      this.me = me && account !== "none" ? { name: me.name, id: me.id } : null;
      const now = this.me;
      if (!before || !now || (before.name === now.name && before.id === now.id)) return;
      // Both at once would be somebody else, whose key is in a note of its own.
      if (before.name !== now.name && before.id !== now.id) return;
      // Theirs to change or throw away, so it does not matter if it can't be written.
      const mark = this.client.keyMark();
      if (mark !== null) void this.keys.follow(mark, now).catch(() => undefined);
    });
  }

  /** The key of this account is a real one, and the other devices may know that. */
  private async knowKey(id: FriendId, isAsked = false): Promise<void> {
    if (this.client.keyMark() === null && (isAsked || !this.hasLooked)) {
      this.hasLooked = true;
      // Two can ask at once, and the second must not get its answer before the first
      // has read the note: it would say that their own key isn't theirs.
      this.looking ??= this.learnFromNote(id).finally(() => {
        this.looking = null;
      });
      await this.looking;
    }
    const mark = this.client.keyMark();
    if (mark === null) return;
    await this.keys.note(mark, true);
    const { me } = this.client.snapshot();
    if (me === null || this.finished === id) return;
    this.finished = id;
    await this.keys.finish(mark, me);
  }

  private async learnFromNote(id: FriendId): Promise<void> {
    const claimed = await this.keys.claimed(id);
    if (claimed !== null && this.client.keyMark() === null) this.client.learnKey(claimed);
  }

  /**
   * The keys somebody has been asked about: "is this you?". A no is a no for as long
   * as the plugin runs, also on the pages after it. Nothing of this is written down.
   */
  readonly askedAbout = new Set<string>();

  /** Every key in the vault, for a device without an account. */
  foundKeys(): Promise<FoundKey[]> {
    return this.keys.found();
  }

  /** The note with the key of the account that is here. */
  async myKeyNote(): Promise<MyKeyNote> {
    const { me, account } = this.client.snapshot();
    if (!me) return { is: "none" };
    // Again when somebody asks, as the note may have come by sync since the last look.
    if (account === "ready") await this.knowKey(me.id, true).catch(() => undefined);
    return this.keys.mine(me, this.client.keyMark());
  }

  /**
   * The account is gone for good, and the note with its key along with it. Only on a
   * yes that comes back right here. With the answer lost the note stays, also when it
   * turns out later that the account did go.
   */
  async deleteEverything(): Promise<Result<null>> {
    const { me } = this.client.snapshot();
    const mark = this.client.keyMark();
    const result = await this.client.deleteEverything();
    // Left behind it is a key that opens nothing, so it does not matter if this fails.
    if (result.ok && me && mark !== null) {
      await this.keys.discardDeleted(me.id, mark).catch(() => undefined);
      await this.keys.note(mark, false).catch(() => undefined);
    }
    return result;
  }

  private run(): void {
    this.running = true;
    this.watchMe();
    if (this.starting) return;
    const start = this.client.start().finally(() => {
      if (this.starting === start) this.starting = null;
      this.refreshIfOld();
    });
    this.starting = start;
  }

  async turnOn(): Promise<void> {
    this.running = true;
    this.plugin.settings.friendsEnabled = true;
    await this.plugin.persistSettings();
    this.run();
    this.plugin.friendsSwitched();
  }

  private halt(): void {
    this.running = false;
    // Turned on again before it answered, it has to be started again.
    this.starting = null;
    void this.client.stop();
  }

  /** Stops everything first, so nothing in flight can land after this. */
  async turnOff(): Promise<void> {
    this.halt();
    this.plugin.settings.friendsEnabled = false;
    await this.plugin.persistSettings();
    this.takeLeave();
    this.plugin.friendsSwitched();
  }

  /** The pages of Friends go, and nothing else: a workout that is being logged stays open. */
  private takeLeave(): void {
    for (const leave of [...this.leaving]) leave();
  }

  /**
   * Another device saved its settings, and Friends may have been turned on or off
   * in them. The key is not in there, so a device where it was turned on this way
   * asks for the recovery key.
   */
  settingsArrived(): void {
    // Somebody may have said no to sharing in them. Being asked is when it is heard.
    this.client.snapshot();
    if (this.on === this.running) return;
    if (this.on) {
      this.run();
      return;
    }
    this.halt();
    this.takeLeave();
  }

  /** `leave` is called when Friends is turned off, here or on another device. */
  whenTurnedOff(leave: () => void): () => void {
    this.leaving.add(leave);
    return () => this.leaving.delete(leave);
  }

  /**
   * Somebody is looking at the app again. News is only asked for if there is some to
   * be seen. A start that failed while offline is tried again on any page, since
   * what is waiting to be sent waits for that.
   */
  cameBack(): void {
    if (!this.on || this.plugin.app.workspace.getLeavesOfType(VIEW_TYPE_DOMS).length === 0) return;
    if (this.client.snapshot().account === "unknown") this.run();
    else this.refreshIfOld();
  }

  /**
   * `el` is a D.O.M.S for as long as `owner` lives. Coming to the front of Obsidian's
   * own tabs counts as being looked at again.
   */
  showsNews(owner: Component, el: HTMLElement): void {
    this.views.add(el);
    owner.register(() => {
      this.views.delete(el);
    });
    owner.registerEvent(
      this.plugin.app.workspace.on("active-leaf-change", () => {
        this.refreshIfOld();
      }),
    );
    this.refreshIfOld();
  }

  /** Whether somebody who opens the feed, or comes back to it from a post, should wait for news. */
  isDue(isBack: boolean): boolean {
    const { updatedAt } = this.client.snapshot();
    return Date.now() - (updatedAt ?? 0) >= (isBack ? NEWS_AGE_BACK : NEWS_AGE_OPENED);
  }

  /**
   * D.O.M.S came into view, or somebody went to another tab in it. Never by a clock
   * while nobody does anything. Whether it is time to look is up to the client, which
   * knows what the day has left. See looks.ts.
   */
  refreshIfOld(): void {
    if (!this.on || this.client.snapshot().account !== "ready") return;
    if ([...this.views].some((el) => el.isShown())) void this.client.refresh(true);
  }

  /**
   * Shares a workout that has already been saved, if its switch was on.
   * `before` is how the streak and the week stood before it was logged.
   */
  logged(session: SessionRecord, before: { streak: number; weekDone: boolean }): void {
    if (!this.on || !this.client.snapshot().sharing.workouts) return;
    // Not set up, or brought back and not looked over yet. The switch was not
    // there either.
    if (this.client.snapshot().account !== "ready") return;
    this.postOf.set(
      session.file.path,
      new Promise((resolve) => {
        // Reading every workout again takes a moment, which nobody who pressed Log
        // should be kept waiting for.
        window.setTimeout(() => {
          resolve(this.shareWorkout(session, before));
        }, 0);
      }),
    );
  }

  /** The new post, or null when there is nothing to share or it could not be made. */
  private async shareWorkout(
    session: SessionRecord,
    before: { streak: number; weekDone: boolean },
  ): Promise<string | null> {
    try {
      const workout = toSharedWorkout(session, this.rules);
      // Nothing at all, not even a streak that was reached: by itself, that could
      // only mean a day with nothing to show for it, and so rehab.
      if (!workout) return null;
      const highlight = this.highlight(session, workout, before);
      const result = await this.send({ kind: "workout", workout, highlight }, HOLD_MS);
      if (result.ok) return result.value;
    } catch {
      // Said below, like any other reason.
    }
    // The switch said it would be. Having no connection is not one of these: then
    // it waits, and goes later.
    new Notice("Your workout is saved, but it couldn't be shared with friends.");
    return null;
  }

  private highlight(
    session: SessionRecord,
    workout: SharedWorkout,
    before: { streak: number; weekDone: boolean },
  ): Highlight | null {
    const { data } = this.plugin;
    if (daysBetween(session.date, today()) >= NEWS_DAYS) return null;
    const weeks = milestoneReached(before.streak, data.streaks().current);
    if (weeks !== null) return { kind: "streak", weeks };
    if (workout.lifts.some((lift) => lift.weights !== null)) {
      const record = newRecord(session, data.sessions());
      if (record) return record;
    }
    const week = data.weekState();
    return week.complete && !before.weekDone
      ? { kind: "week", days: week.requiredTotal }
      : null;
  }

  /** From any of the switches. A no that could not be kept has to be heard of. */
  async setSharing(change: Partial<Sharing>): Promise<void> {
    const result = await this.client.setSharing(change);
    if (!result.ok) new Notice(errorCopy(result.error).title);
  }

  shareQuote(text: string, by: string | null): Promise<Result<string>> {
    return this.send({ kind: "quote", text, by }, 0);
  }

  private send(body: ShareInput["body"], holdMs: number): Promise<Result<string>> {
    return this.client.share({
      body,
      stats: this.myStats(),
      notBefore: Date.now() + holdMs,
    });
  }

  /** Takes back what `logged` shared, wherever it has got to. */
  undone(session: SessionRecord): void {
    const post = this.postOf.get(session.file.path);
    if (!post) return;
    this.postOf.delete(session.file.path);
    void post.then(async (id) => {
      if (id === null) return;
      const result = await this.client.removePost(id);
      if (result.ok) return;
      new Notice(
        "The workout is gone from your log, but friends may still see it. You can delete the post in Friends.",
      );
    });
  }

  private get rules(): SharingRules {
    const { data } = this.plugin;
    return {
      weights: this.client.snapshot().sharing.weights,
      names: namesFrom(data.templates),
    };
  }

  /**
   * What friends see on your profile. Every workout is counted, private ones too,
   * as a bare number: leaving them out would make a rehab week look like a week
   * off, and the turning on screen says that it works this way.
   */
  myStats(): TrainingStats {
    const { data } = this.plugin;
    const now = today();
    const { current, best } = data.streaks();
    const dates = data.sessions().map((session) => session.date);
    const thisMonth = dates.filter(
      (date) => date.year === now.year && date.month === now.month,
    );
    return {
      weekStreak: current,
      bestStreak: best,
      monthWorkouts: thisMonth.length,
      // Sessions come oldest first.
      asOf: formatIsoDate(last(dates) ?? now),
    };
  }

  /**
   * One of your workouts as a post, made exactly the way a real one is.
   *
   * The last one, unless there is an earlier one with a name you typed. That is
   * the thing most likely to come as a surprise, so it is the one worth seeing.
   */
  preview(): { post: FeedPost; isLast: boolean } | null {
    const shared = this.plugin.data
      .sessions()
      .reverse()
      .flatMap((session) => toSharedWorkout(session, this.rules) ?? []);
    const latest = first(shared);
    if (!latest) return null;
    const workout = shared.find((one) => typedNames(one).length > 0) ?? latest;
    return {
      isLast: workout === latest,
      post: {
        id: "preview",
        author: "",
        at: Date.now(),
        isNew: false,
        delivery: null,
        body: { kind: "workout", workout, highlight: null },
        reactions: [],
        replies: [],
        repliesClosed: false,
      },
    };
  }

  /** A name you really typed: on a workout, or on a day you saved for later. */
  typedName(): string | null {
    const body = this.preview()?.post.body;
    const used = body?.kind === "workout" ? first(typedNames(body.workout)) : undefined;
    const days = this.plugin.data.customDays.map((day) => day.name);
    return used ?? days.find((name) => !namesRehab(name, true)) ?? null;
  }
}
