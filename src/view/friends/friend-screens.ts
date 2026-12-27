/** One friend, the list of them, and everything that ends a friendship. */
import { Component } from "obsidian";
import type { Friend, FriendId, FriendsError } from "../../friends/client";
import { civilDate, liveStats, nameTags, weeks } from "../../friends/feed";
import { displayName, setFriendText } from "../../friends/safe-text";
import { renderIcon } from "../../ui/icon";
import { MetricCards } from "../stats/metric-cards";
import { Ask } from "./ask";
import { everyone, feedCard } from "./feed-card";
import { Screen, type FriendsPage, type Route } from "./page";
import { avatar, button, personName, ProblemSlot, screenHeader, screenTitle } from "./parts";

type OnProblem = (error: FriendsError, retry: () => Promise<void>) => void;

/** Letting somebody go, with what that does and does not undo. */
export function askToPart(
  page: FriendsPage,
  friend: Friend,
  onProblem: OnProblem,
  onDone: () => void,
): void {
  const unfriend = async () => {
    const result = await page.friends.client.unfriend(friend.id);
    if (!result.ok) {
      onProblem(result.error, unfriend);
      return;
    }
    onDone();
    // Not while a list that came back is being gone through. There can be several
    // to let go, and the account is not in use yet.
    if (page.friends.client.snapshot().account === "ready") offerNewId(page, friend);
  };
  new Ask(page, {
    title: displayName(friend.name),
    body: [
      "You leave each other's lists and see nothing new from each other. They keep what you already shared.",
    ],
    choices: [{ label: "Unfriend", danger: true, act: unfriend }],
  }).open();
}

/** An ID is all it takes to ask, and they have yours. Most people can skip this. */
function offerNewId(page: FriendsPage, { name }: Friend): void {
  new Ask(page, {
    title: "Get a new ID too?",
    body: [
      `${displayName(name)} still has your ID and could ask again. A new one stops that. Your other friends keep you either way.`,
    ],
    cancel: "Keep my ID",
    choices: [{ label: "Get a new ID", act: () => getNewId(page) }],
  }).open();
}

/** Then shows it, or what went wrong with a way to try again beside it. */
export async function getNewId(page: FriendsPage): Promise<void> {
  const replaced = await page.friends.client.replaceId();
  page.go({
    screen: "me",
    ...(replaced.ok ? {} : { edit: true, problem: replaced.error }),
  });
}

/**
 * One row that opens the number in place. Everything else about who somebody is
 * comes through the server. This does not, if it is read out in person.
 */
export function numberRow(
  owner: Component,
  parent: HTMLElement,
  page: FriendsPage,
  { id, label, means }: { id: FriendId; label: string; means: string },
): void {
  const row = button(parent, label);
  row.setAttribute("aria-expanded", "false");
  const place = parent.createDiv({ cls: "doms-number" });
  const slot = new ProblemSlot(owner, page, parent.createDiv());
  const toggle = async () => {
    slot.show(null);
    if (place.childElementCount > 0) {
      place.empty();
      row.setAttribute("aria-expanded", "false");
      return;
    }
    const result = await page.friends.client.safetyNumber(id);
    if (!result.ok) {
      slot.show(result.error, toggle);
      return;
    }
    const digits = place.createDiv({ cls: "doms-number-groups" });
    for (const group of result.value.match(/\d{5}/g) ?? []) {
      digits.createSpan({ text: group });
    }
    place.createDiv({ cls: "doms-number-means", text: means });
    row.setAttribute("aria-expanded", "true");
  };
  page.taps.on(owner, row, toggle);
}

/** What to ask them, when a name is not enough to go by. */
export function howToTell(check: string): string {
  return check === ""
    ? "Ask them if it's really them."
    : `Ask them for “My number” on their profile. It should end in ${check}.`;
}

/** Why somebody's name should be looked at twice. */
export function lookalikeNote(parent: HTMLElement, text: string): void {
  const note = parent.createDiv({ cls: "doms-lookalike" });
  renderIcon(note, "notice");
  note.createSpan({ text });
}

/**
 * Everybody, longest streak first.
 *
 * Editing turns the way to somebody's profile into the way to let them go, so
 * that nothing on the list ends a friendship until it has been asked to.
 */
export function friendList(
  owner: Component,
  list: HTMLElement,
  page: FriendsPage,
  /** "review" says Unfriend beside each, for a list you have not seen before. */
  mode: "open" | "edit" | "review",
  onProblem: OnProblem,
): void {
  const editing = mode !== "open";
  const snapshot = page.friends.client.snapshot();
  const today = civilDate(Date.now());
  const tags = nameTags(everyone(snapshot));
  const rows = snapshot.friends
    .map((friend) => ({
      friend,
      streak: liveStats(friend.stats, today, page.plugin.settings.weekStart).weekStreak,
    }))
    .sort((a, b) => b.streak - a.streak);

  for (const { friend, streak } of rows) {
    const row = list.createEl("button", { cls: "doms-friends-row" });
    row.type = "button";
    row.dataset.person = friend.id;
    avatar(owner, row, friend);
    const words = row.createSpan({ cls: "doms-friends-row-text" });
    personName(words, friend, tags.get(friend.id));
    if (friend.unreachable) {
      words.createSpan({ cls: "doms-friends-row-note", text: "Can't be reached right now" });
    } else if (streak > 0 && mode !== "review") {
      const run = row.createSpan({ cls: "doms-friend-streak" });
      renderIcon(run, "streak");
      run.createSpan({ text: weeks(streak) });
    }
    if (mode === "review") {
      row.createSpan({ cls: "doms-friends-row-action", text: "Unfriend" });
    } else renderIcon(row, editing ? "remove" : "expand");
    if (editing) {
      row.setAttribute("aria-label", `Unfriend ${displayName(friend.name)}`);
    }
    page.taps.on(owner, row, () => {
      if (editing) askToPart(page, friend, onProblem, () => undefined);
      else page.go({ screen: "friend", id: friend.id });
    });
  }
}

/** One friend: how they are doing, and what they have shared. */
export class FriendScreen extends Screen {
  private content: Component | null = null;
  private body: HTMLElement | null = null;

  constructor(
    page: FriendsPage,
    host: HTMLElement,
    private readonly id: string,
  ) {
    super(page, host);
  }

  override onload(): void {
    const root = this.host.createDiv({ cls: "doms-friends-screen" });
    this.register(() => {
      root.detach();
    });
    screenHeader(this, root, this.page, "Friend");
    this.body = root.createDiv({ cls: "doms-friends-screen" });
    this.update();
  }

  override update(): void {
    const { body } = this;
    if (!body) return;
    if (this.content) this.removeChild(this.content);
    const owner = this.addChild(new Component());
    this.content = owner;
    body.empty();

    const snapshot = this.page.friends.client.snapshot();
    const friend = snapshot.friends.find((other) => other.id === this.id);
    if (!friend) {
      body.createDiv({ cls: "doms-empty", text: "This person isn't in your friends any more." });
      return;
    }
    this.renderWho(owner, body, friend, nameTags(everyone(snapshot)).get(friend.id));

    if (friend.unreachable) {
      body.createDiv({
        cls: "doms-friends-text",
        text: "They can't be reached right now. It may sort itself out when they next open D.O.M.S.",
      });
    } else {
      const { weekStart } = this.page.plugin.settings;
      const stats = liveStats(friend.stats, civilDate(Date.now()), weekStart);
      owner.addChild(
        new MetricCards(body.createDiv({ cls: "doms-friend-stats" }), [
          { label: "Week streak", value: stats.weekStreak },
          { label: "Best streak", value: stats.bestStreak },
          { label: "This month", value: stats.monthWorkouts },
        ]),
      );
    }

    const posts = snapshot.posts.filter(
      (post) => post.author === friend.id && post.body.kind !== "removed",
    );
    for (const post of posts.slice(0, 10)) {
      feedCard(owner, body, this.page, post, { linkAuthor: false });
    }

    numberRow(owner, body, this.page, {
      id: friend.id,
      label: "Check it's really them",
      means: "If your friend sees the same number under “My number”, it's really them.",
    });
    const slot = new ProblemSlot(owner, this.page, body.createDiv());
    const part = button(body, "Unfriend");
    this.page.taps.on(owner, part, () => {
      askToPart(
        this.page,
        friend,
        (error, retry) => {
          slot.show(error, retry);
        },
        () => {
          this.page.back();
        },
      );
    });
  }

  private renderWho(
    owner: Component,
    body: HTMLElement,
    friend: Friend,
    tag: string | undefined,
  ): void {
    const head = body.createDiv({ cls: "doms-profile" });
    avatar(owner, head, friend, "doms-avatar-large");
    const words = head.createDiv({ cls: "doms-profile-words" });
    personName(words, friend, tag, "doms-profile-name");
    if (friend.rename) {
      const was = words.createDiv({ cls: "doms-friends-text" });
      was.createSpan({ text: "Was " });
      setFriendText(was.createSpan(), displayName(friend.rename.from));
    }
    if (friend.lookalike) {
      lookalikeNote(
        body,
        `Somebody else you know has a name like this. ${howToTell(friend.check)}`,
      );
    }
  }
}

/**
 * Are these really your friends?
 *
 * Asked after an account came back, when an older list could have somebody on it
 * who was let go since. And after other devices were signed out, when whoever had
 * one could have added somebody. Nothing is shared until it has been answered.
 */
export class ReviewScreen extends Screen {
  private list: HTMLElement | null = null;
  private rows: Component | null = null;
  private slot: ProblemSlot | null = null;

  constructor(
    page: FriendsPage,
    host: HTMLElement,
    /** Friends was off here before, so that is how it is if this is a mistake. */
    private readonly wasOff: boolean,
  ) {
    super(page, host);
  }

  override onload(): void {
    const root = this.host.createDiv({ cls: "doms-friends-screen" });
    this.register(() => {
      root.detach();
    });
    // No way back from here: the account is not in use until it is answered.
    screenTitle(root, "Are these all yours?");
    this.renderMe(root);
    root.createDiv({
      cls: "doms-friends-text",
      text: "Unfriend anybody you don't know. Nothing is shared until you go on.",
    });
    this.list = root.createDiv({ cls: "doms-friends-list" });
    this.slot = new ProblemSlot(this, this.page, root.createDiv());
    this.update();
    const right = button(root, "Go on", "primary");
    const go = async () => {
      const result = await this.page.friends.client.confirmFriends();
      this.slot?.show(result.ok ? null : result.error, go);
      if (result.ok) this.page.restart({ screen: "home" });
    };
    this.page.taps.on(this, right, go);
    const wrong = button(root, "This isn't me");
    const letGo = async () => {
      const { friends, plugin } = this.page;
      const result = await friends.client.forget();
      this.slot?.show(result.ok ? null : result.error, letGo);
      if (!result.ok) return;
      const hello: Route = { screen: "welcome", isSomebodyElse: true };
      if (!this.wasOff) {
        this.page.restart(hello);
        return;
      }
      // Turning it off closes this page, so it is opened again at the beginning.
      await friends.turnOff();
      await plugin.openFriends(hello);
    };
    this.page.taps.on(this, wrong, letGo);
  }

  /**
   * Who this device is now, as the account says and not the note the key came from.
   * Anybody who can write in the vault can put another name in that.
   */
  private renderMe(root: HTMLElement): void {
    const { me } = this.page.friends.client.snapshot();
    if (!me) return;
    const head = root.createDiv({ cls: "doms-profile" });
    avatar(this, head, me, "doms-avatar-large");
    personName(head, me, undefined, "doms-profile-name");
  }

  override update(): void {
    const { list } = this;
    if (!list) return;
    if (this.rows) this.removeChild(this.rows);
    this.rows = this.addChild(new Component());
    list.empty();
    friendList(this.rows, list, this.page, "review", (error, retry) => {
      this.slot?.show(error, retry);
    });
    if (this.page.friends.client.snapshot().friends.length === 0) {
      list.createDiv({ cls: "doms-empty", text: "Nobody is on your list." });
    }
  }
}
