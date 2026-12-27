import { Component } from "obsidian";
import { MAX_REQUESTS, type FriendsError, type FriendsSnapshot } from "../../friends/client";
import { blocksPage } from "../../friends/error-copy";
import { groupByDay, updatedLabel } from "../../friends/feed";
import { displayName, setFriendText } from "../../friends/safe-text";
import { iconButton, renderIcon } from "../../ui/icon";
import { feedCard } from "./feed-card";
import { IdCard } from "./id-card";
import { Screen, type FriendsPage, type Route } from "./page";
import { avatar, button, comboButton, Problem, ProblemSlot, screenTitle } from "./parts";
import { friendList, howToTell } from "./friend-screens";
import { unreadableText } from "./people-screens";

const SLOW_AFTER_MS = 4_000;
const CLOCK_MS = 30_000;
/** A month of fifteen friends is hundreds, and an old phone takes seconds over them. */
const POSTS_AT_A_TIME = 20;

/**
 * The feed, and the people in it.
 *
 * On a phone those are two panes behind a switch. On a wide screen there is room
 * for both, and the switch goes away; styles.css decides which it is.
 */
export class HomeScreen extends Screen {
  private root: HTMLElement | null = null;
  private body: HTMLElement | null = null;
  private updatedEl: HTMLElement | null = null;
  private meEl: HTMLElement | null = null;
  private refreshEl: HTMLButtonElement | null = null;
  private content: Component | null = null;
  private error: FriendsError | null = null;
  private loading = false;
  private slow = false;

  constructor(
    page: FriendsPage,
    host: HTMLElement,
    /** Kept up to date, so coming back opens the pane you left. */
    private readonly route: Extract<Route, { screen: "home" }>,
    /** From something that was opened here, and not from somewhere else. */
    private readonly isBack = false,
  ) {
    super(page, host);
  }

  override onload(): void {
    const root = this.host.createDiv({ cls: "doms-friends-screen doms-friends-home" });
    this.root = root;
    this.register(() => {
      root.detach();
      this.root = null;
    });
    this.renderHeader(root);
    this.body = root.createDiv({ cls: "doms-friends-body" });
    this.registerInterval(
      window.setInterval(() => {
        this.paintUpdated();
      }, CLOCK_MS),
    );
    this.update();
    // Opening the page always asks. Back from a post it only does when it is time,
    // or reading five posts would ask five times. What went wrong is asked again.
    const { friends } = this.page;
    if (!this.isBack || this.route.failed === true || friends.isOld()) void this.fetchNews();
  }

  private renderHeader(root: HTMLElement): void {
    const { taps } = this.page;
    const header = root.createDiv({ cls: "doms-sheet-header" });
    const back = iconButton(header, {
      icon: "back",
      label: "Back to Stats",
      cls: "doms-sheet-back",
    });
    taps.on(this, back, () => {
      this.page.leave();
    });
    this.updatedEl = screenTitle(header, "");
    this.updatedEl.addClass("doms-friends-updated");
    this.updatedEl.setAttribute("role", "status");

    const refresh = iconButton(header, { icon: "refresh", label: "Refresh", cls: "doms-friends-control" });
    this.refreshEl = refresh;
    taps.on(this, refresh, () => this.fetchNews());
    const me = header.createEl("button", { cls: "doms-friends-control doms-friends-me" });
    me.type = "button";
    me.setAttribute("aria-label", "Your profile");
    this.meEl = me;
    taps.on(this, me, () => {
      this.page.go({ screen: "me" });
    });
  }

  /** Asks for news. The page stays usable, and shows what it has, meanwhile. */
  private async fetchNews(): Promise<void> {
    if (this.loading) return;
    this.loading = true;
    this.slow = false;
    const slowTimer = window.setTimeout(() => {
      this.slow = true;
      this.update();
    }, SLOW_AFTER_MS);
    this.register(() => {
      window.clearTimeout(slowTimer);
    });
    this.update();

    const { client } = this.page.friends;
    const started =
      client.snapshot().account === "unknown" ? await client.start() : null;
    const result = started?.ok === false ? started : await client.refresh();

    window.clearTimeout(slowTimer);
    this.loading = false;
    this.slow = false;
    this.error = result.ok ? null : result.error;
    this.route.failed = !result.ok;
    // Left, or turned off, while it was on its way.
    if (this.root) this.update();
  }

  private paintUpdated(): void {
    const { updatedAt } = this.page.friends.client.snapshot();
    this.updatedEl?.setText(
      this.loading ? "Updating…" : updatedLabel(updatedAt, Date.now()),
    );
  }

  override update(): void {
    const { body } = this;
    if (!body) return;
    if (this.content) this.removeChild(this.content);
    const owner = this.addChild(new Component());
    this.content = owner;
    body.empty();
    this.paintUpdated();
    this.refreshEl?.toggleClass("is-updating", this.loading);

    const snapshot = this.page.friends.client.snapshot();
    this.meEl?.empty();
    if (this.meEl && snapshot.me) avatar(owner, this.meEl, snapshot.me);

    const problem = snapshot.problem ?? this.error;
    if (problem && blocksPage(problem)) {
      this.root?.addClass("is-blocked");
      owner.addChild(new Problem(this.page, body, { error: problem, retry: () => this.fetchNews(), large: true }));
      return;
    }
    this.root?.removeClass("is-blocked");

    if (snapshot.pending.account) {
      this.root?.addClass("is-blocked");
      this.renderLeaving(owner, body);
      return;
    }
    if (problem) {
      owner.addChild(new Problem(this.page, body, { error: problem, retry: () => this.fetchNews() }));
    } else if (snapshot.closed.includes("posting")) {
      const error = { code: "service_closed", part: "posting" } as const;
      owner.addChild(new Problem(this.page, body, { error, retry: () => this.fetchNews() }));
    }

    if (snapshot.updatedAt === null && snapshot.posts.length === 0) {
      // Never heard from. Nothing here yet is a different thing from nothing.
      if (this.loading) this.renderFirstLoad(body);
      return;
    }
    this.renderPending(body, snapshot);
    this.renderRequests(owner, body, snapshot);
    this.renderRenames(owner, body, snapshot);
    if (snapshot.friends.length === 0) {
      this.renderNobody(owner, body, snapshot);
      return;
    }
    this.renderPanes(owner, body, snapshot);
  }

  private renderFirstLoad(body: HTMLElement): void {
    const wait = body.createDiv({ cls: "doms-skeletons" });
    wait.setAttribute("role", "status");
    wait.setAttribute("aria-label", "Loading");
    for (let i = 0; i < 3; i++) {
      const card = wait.createDiv({ cls: "doms-post doms-skeleton" });
      card.createSpan({ cls: "doms-skeleton-face" });
      card.createSpan({ cls: "doms-skeleton-line" });
      card.createSpan({ cls: "doms-skeleton-block" });
    }
    if (this.slow) {
      body.createDiv({ cls: "doms-friends-text", text: "Still loading. The connection is slow." });
    }
  }

  /** What your friends still have, though it is gone from here. */
  private renderPending(body: HTMLElement, { pending }: FriendsSnapshot): void {
    const { deletions, goodbyes } = pending;
    const say = (text: string) => {
      const row = body.createDiv({ cls: "doms-notice" });
      row.dataset.pending = "";
      renderIcon(row, "waiting");
      row.createDiv({ cls: "doms-notice-words", text });
    };
    if (deletions > 0) {
      const what = deletions === 1 ? "Your post" : `${deletions} posts`;
      say(`${what} will be deleted for your friends when you're connected.`);
    }
    if (goodbyes > 0) {
      const who = goodbyes === 1 ? "The friend" : `The ${goodbyes} friends`;
      say(`${who} you removed will lose your posts when you're connected.`);
    }
  }

  /** Sent, and nobody knows if it arrived. Nothing here can be used meanwhile. */
  private renderLeaving(owner: Component, body: HTMLElement): void {
    const root = body.createDiv({ cls: "doms-problem doms-problem-large" });
    root.dataset.leaving = "";
    root.setAttribute("role", "status");
    renderIcon(root, "problem", "doms-problem-icon");
    const text = root.createDiv({ cls: "doms-problem-text" });
    text.createDiv({ cls: "doms-problem-title", text: "Your account is being deleted" });
    text.createDiv({
      cls: "doms-problem-detail",
      text: "This finishes as soon as you're connected.",
    });
    const actions = root.createDiv({ cls: "doms-problem-actions" });
    const again = button(actions, "Try again");
    again.addClass("doms-problem-button");
    this.page.taps.on(owner, again, () => this.fetchNews());
  }

  /** Whatever needs an answer, before anything that is only news. */
  private renderRequests(
    owner: Component,
    body: HTMLElement,
    { incoming, unreadableRequests }: FriendsSnapshot,
  ): void {
    const waiting = incoming.filter((request) => request.state !== "expired");
    const count = waiting.length;
    if (count + unreadableRequests === 0) return;
    const row = body.createEl("button", { cls: "doms-friends-row doms-requests-row" });
    row.type = "button";
    const faces = row.createSpan({ cls: "doms-faces" });
    for (const person of waiting.slice(0, 3)) avatar(owner, faces, person);
    const text = row.createSpan({ cls: "doms-friends-row-text" });
    if (count > 0) {
      text.createSpan({ text: `${count} friend ${count === 1 ? "request" : "requests"}` });
    }
    if (incoming.length + unreadableRequests >= MAX_REQUESTS) {
      text.createSpan({
        cls: "doms-friends-row-note",
        text: "Your list is full, new requests are turned away",
      });
    }
    if (unreadableRequests > 0) {
      text.createSpan({
        cls: count > 0 ? "doms-friends-row-note" : "",
        text: unreadableText(unreadableRequests),
      });
    }
    renderIcon(row, "expand");
    this.page.taps.on(owner, row, () => {
      this.page.go({ screen: "requests" });
    });
  }

  /**
   * Somebody goes by another name now. Said once and until it has been seen,
   * because a new name is also how one person passes for another.
   */
  private renderRenames(
    owner: Component,
    body: HTMLElement,
    { friends }: FriendsSnapshot,
  ): void {
    for (const friend of friends) {
      if (!friend.rename || friend.rename.seen) continue;
      const row = body.createDiv({ cls: "doms-notice" });
      row.dataset.renamed = friend.id;
      avatar(owner, row, friend);
      const words = row.createDiv({ cls: "doms-notice-words" });
      const line = words.createDiv();
      setFriendText(line.createSpan({ cls: "doms-notice-name" }), displayName(friend.rename.from));
      line.createSpan({ text: " is now called " });
      setFriendText(line.createSpan({ cls: "doms-notice-name" }), displayName(friend.name));
      if (friend.lookalike) {
        words.createDiv({
          cls: "doms-friends-text",
          text: `That looks like somebody else you know. ${howToTell(friend.check)}`,
        });
      }
      const seen = button(row, "OK");
      this.page.taps.on(owner, seen, async () => {
        await this.page.friends.client.seeRename(friend.id);
      });
    }
  }

  private renderNobody(
    owner: Component,
    body: HTMLElement,
    snapshot: FriendsSnapshot,
  ): void {
    const { me, outgoing, posts, friendsLost } = snapshot;
    body.createDiv({
      cls: "doms-friends-text",
      text: friendsLost
        ? "Your account is safe, but your friends have to be added again."
        : "Send your ID to a friend, or add theirs.",
    });
    if (me) owner.addChild(new IdCard(body, this.page.taps, me.id));
    const add = button(body, "Add a friend", "primary");
    this.page.taps.on(owner, add, () => {
      this.page.go({ screen: "add" });
    });
    if (outgoing.length > 0) {
      const sent = button(body, `${outgoing.length} sent, waiting`);
      this.page.taps.on(owner, sent, () => {
        this.page.go({ screen: "requests" });
      });
    }
    // Your own, which would be out of reach once your last friend had gone.
    if (posts.length > 0) {
      this.renderPosts(owner, body.createDiv({ cls: "doms-feed" }), snapshot);
    }
  }

  private renderPanes(
    owner: Component,
    body: HTMLElement,
    snapshot: FriendsSnapshot,
  ): void {
    const panes = body.createDiv({ cls: "doms-friends-panes" });
    const tabs = body.createDiv({ cls: "doms-range-options doms-friends-switch" });
    panes.before(tabs);
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", "Show");
    const options = new Map<"feed" | "friends", HTMLButtonElement>();
    const show = (pane: "feed" | "friends") => {
      this.route.pane = pane;
      panes.dataset.pane = pane;
      for (const [id, option] of options) {
        option.toggleClass("is-active", id === pane);
        option.setAttribute("aria-pressed", String(id === pane));
      }
    };
    for (const [id, text] of [["feed", "Feed"], ["friends", "Friends"]] as const) {
      const option = tabs.createEl("button", { cls: "doms-range-option", text });
      option.type = "button";
      options.set(id, option);
      this.page.taps.on(owner, option, () => {
        show(id);
      });
    }
    this.renderFeed(owner, panes.createDiv({ cls: "doms-feed" }), snapshot);
    this.renderFriends(owner, panes.createDiv({ cls: "doms-friends-list" }), snapshot);
    show(this.route.pane ?? "feed");
  }

  private renderFeed(
    owner: Component,
    feed: HTMLElement,
    snapshot: FriendsSnapshot,
  ): void {
    const share = feed.createEl("button", { cls: "doms-friends-row doms-share-quote" });
    share.type = "button";
    renderIcon(share, "writeQuote");
    share.createSpan({ cls: "doms-friends-row-text", text: "Share a quote" });
    this.page.taps.on(owner, share, () => {
      this.page.go({ screen: "quote" });
    });

    if (snapshot.posts.length === 0) {
      feed.createDiv({ cls: "doms-empty", text: "Nothing yet. The next workout anyone logs shows up here." });
      return;
    }
    this.renderPosts(owner, feed, snapshot);
  }

  private renderPosts(
    owner: Component,
    feed: HTMLElement,
    snapshot: FriendsSnapshot,
  ): void {
    // Kept on the way there, so that coming back from a post lands on it.
    const showing = this.route.posts ?? POSTS_AT_A_TIME;
    let left = showing;
    for (const day of groupByDay(snapshot.posts, Date.now())) {
      if (left <= 0) break;
      const section = feed.createEl("section", { cls: "doms-feed-day" });
      section.createEl("h4", { cls: "doms-feed-date", text: day.label });
      for (const post of day.posts.slice(0, left)) feedCard(owner, section, this.page, post);
      left -= day.posts.length;
    }
    if (snapshot.posts.length <= showing) return;
    const older = button(feed, "Show older posts");
    this.page.taps.on(owner, older, () => {
      this.route.posts = showing + POSTS_AT_A_TIME;
      this.update();
    });
  }

  private renderFriends(
    owner: Component,
    list: HTMLElement,
    snapshot: FriendsSnapshot,
  ): void {
    const editing = this.route.edit === true;
    const slot = new ProblemSlot(owner, this.page, list.createDiv());
    const mode = editing ? button(list, "Done") : comboButton(list, ["Edit", "Add"]);
    this.page.taps.on(owner, mode, () => {
      this.route.edit = !editing;
      this.update();
    });
    if (editing) {
      const add = button(list, "Add a friend", "primary");
      this.page.taps.on(owner, add, () => {
        this.page.go({ screen: "add" });
      });
    }
    friendList(owner, list, this.page, editing ? "edit" : "open", (error, retry) => {
      slot.show(error, retry);
    });
    if (snapshot.outgoing.length > 0) {
      const sent = button(list, `${snapshot.outgoing.length} sent, waiting`);
      this.page.taps.on(owner, sent, () => {
        this.page.go({ screen: "requests" });
      });
    }
  }
}
