import { Component } from "obsidian";
import { EMPTY_SNAPSHOT, type FriendsSnapshot, type Person } from "../../friends/client";
import { answersToYou, first, headline, nameTags } from "../../friends/feed";
import type DomsPlugin from "../../main";
import { renderIcon } from "../../ui/icon";
import { everyone } from "./feed-card";
import { Taps, type Route } from "./page";
import { ACTION_LABELS, blocksPage, bringsBack, errorCopy } from "../../friends/error-copy";
import { NEWS_AGE } from "../../friends/friends";
import { avatar, personName, setPhrase } from "./parts";
import { unreadableText } from "./people-screens";

const FACES = 3;

/**
 * Friends on the Stats tab, and the way to their page.
 *
 * Only there once somebody is connected. The one exception is a request waiting
 * for an answer: nothing else in the plugin would ever tell you about it, since
 * there are no notifications. A request you sent does not count, because there is
 * nothing for you to do about it.
 */
export class FriendsCard extends Component {
  private content: Component | null = null;
  private readonly taps = new Taps();

  constructor(
    /** Holds the card's place among the other sections, and is no box itself. */
    private readonly place: HTMLElement,
    private readonly plugin: DomsPlugin,
    private readonly open: (route: Route) => void,
  ) {
    super();
  }

  override onload(): void {
    this.register(() => {
      this.place.detach();
    });
    const { friends } = this.plugin;
    if (!friends) return;
    // The place goes too if this throws, and Stats is as it was without it.
    this.paint();
    this.register(
      friends.client.subscribe(() => {
        this.paint();
      }),
    );
    // The place is no box, so whether it can be seen is up to what it is in.
    friends.showsNews(this, this.place.parentElement ?? this.place, () =>
      hasJustAsked(friends.client.snapshot()) ? NEWS_AGE.first : NEWS_AGE.card,
    );
    friends.refreshIfOld();
  }

  private paint(): void {
    if (this.content) this.removeChild(this.content);
    this.content = null;
    this.place.empty();
    const snapshot = this.plugin.friends?.client.snapshot() ?? EMPTY_SNAPSHOT;
    const waiting = snapshot.incoming.filter((request) => request.state !== "expired");
    const unreadable = snapshot.unreadableRequests;

    const owner = this.addChild(new Component());
    this.content = owner;
    const header = this.place.createDiv({ cls: "doms-section" });
    header.createEl("h3", { cls: "doms-section-title", text: "Friends" });
    const card = this.place.createEl("button", { cls: "doms-friends-row doms-friends-card" });
    card.type = "button";

    const say = instead(snapshot, waiting.length + unreadable);
    if (say) {
      const text = card.createSpan({ cls: "doms-friends-card-text" });
      text.createSpan({ cls: "doms-friends-card-title", text: say.title });
      if (say.line) text.createSpan({ cls: "doms-friends-card-line", text: say.line });
      renderIcon(card, "expand");
      this.taps.on(owner, card, () => {
        this.open(say.to);
      });
      return;
    }

    const alone = snapshot.friends.length === 0;
    if (alone && waiting.length === 0) {
      card.createSpan({ cls: "doms-friends-card-title", text: unreadableText(unreadable) });
    } else if (alone) this.paintRequests(owner, card, waiting);
    else this.paintLatest(owner, card, snapshot, waiting.length);
    renderIcon(card, "expand");
    this.taps.on(owner, card, () => {
      this.open(alone ? { screen: "requests" } : { screen: "home" });
    });
  }

  private faces(owner: Component, card: HTMLElement, people: readonly Person[]): HTMLElement {
    const faces = card.createSpan({ cls: "doms-faces" });
    for (const person of people.slice(0, FACES)) avatar(owner, faces, person);
    return card.createSpan({ cls: "doms-friends-card-text" });
  }

  private paintRequests(
    owner: Component,
    card: HTMLElement,
    waiting: readonly Person[],
  ): void {
    const text = this.faces(owner, card, waiting);
    text.createSpan({ cls: "doms-friends-card-title", text: requests(waiting.length) });
  }

  private paintLatest(
    owner: Component,
    card: HTMLElement,
    snapshot: FriendsSnapshot,
    waiting: number,
  ): void {
    const people = everyone(snapshot);
    const answers = answersToYou(snapshot.posts, snapshot.me?.id);
    if (answers) {
      const text = this.faces(owner, card, answers.from.flatMap((id) => people.filter((person) => person.id === id)));
      // It may take two lines, but no number is left behind at the end of one.
      const line = answers.text.replace(/(\d) /g, "$1\u00a0");
      text.createSpan({ cls: "doms-friends-card-title", text: line });
      if (waiting > 0) text.createSpan({ cls: "doms-friends-card-line", text: requests(waiting) });
      return;
    }
    const posts = snapshot.posts.filter(
      (post) => post.author !== snapshot.me?.id && post.body.kind !== "removed",
    );
    const recent = [...new Set(posts.map((post) => post.author))]
      .map((id) => people.find((person) => person.id === id))
      .filter((person) => person !== undefined);
    const text = this.faces(
      owner,
      card,
      recent.length > 0 ? recent : snapshot.friends,
    );

    const author = first(recent);
    const latest = posts.find((post) => post.author === author?.id);
    if (latest && author) {
      personName(text, author, nameTags(people).get(author.id), "doms-friends-card-title");
      const line = text.createSpan({ cls: "doms-friends-card-line" });
      if (waiting > 0) line.setText(requests(waiting));
      else setPhrase(line, headline(latest));
    } else {
      text.createSpan({ cls: "doms-friends-card-title", text: "Nothing new yet" });
      if (waiting > 0) {
        text.createSpan({ cls: "doms-friends-card-line", text: requests(waiting) });
      }
    }
    const fresh = posts.filter((post) => post.isNew).length;
    if (fresh > 0) {
      const badge = card.createSpan({ cls: "doms-friends-new", text: String(fresh) });
      badge.setAttribute("role", "img");
      badge.setAttribute("aria-label", `${fresh} new`);
    }
  }
}

/**
 * Did they accept? Asked often for a day or so and not for as long as a request
 * waits: one that was declined looks the same as one nobody has seen.
 */
function hasJustAsked({ outgoing }: FriendsSnapshot): boolean {
  return outgoing.some(({ isRecent, expired }) => isRecent === true && !expired);
}

function requests(count: number): string {
  return `${count} friend ${count === 1 ? "request" : "requests"}`;
}

/**
 * What the card says when there is no news to show, and where it leads. It is
 * there whenever Friends is on: with nobody on the list, or no way in, it is the
 * only thing on any tab that leads to the page that helps.
 */
function instead(
  { account, problem, friends, pending, friendsLost }: FriendsSnapshot,
  requests: number,
): { title: string; line: string; to: Route } | null {
  const code = "Use your recovery key";
  // It may be in the vault, and then nobody has to type it.
  const lookForKey: Route = { screen: "welcome", isKnown: true };
  if (account === "none" || problem?.code === "keys_missing") {
    return { title: "Bring Friends to this device", line: code, to: lookForKey };
  }
  if (pending.account) {
    return { title: "Your account is being deleted", line: "", to: { screen: "home" } };
  }
  if (problem && blocksPage(problem)) {
    const { title, actions } = errorCopy(problem);
    return bringsBack(problem)
      ? { title, line: code, to: lookForKey }
      : {
          title,
          line: actions.slice(0, 1).map((action) => ACTION_LABELS[action]).join(""),
          to: { screen: "home" },
        };
  }
  switch (account) {
    case "restored":
      return { title: "Are these all yours?", line: "Look over your friends", to: { screen: "review" } };
    case "unknown":
      return { title: "Open Friends", line: "", to: { screen: "home" } };
    case "ready":
      return friends.length + requests > 0
        ? null
        : {
            title: friendsLost ? "Add your friends again" : "Add your first friend",
            line: friendsLost ? "Your account is safe" : "",
            to: { screen: "home" },
          };
  }
}
