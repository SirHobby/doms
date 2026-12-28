import { Component } from "obsidian";
import { EMPTY_SNAPSHOT, type FriendsSnapshot, type Person } from "../../friends/client";
import { first, headline, newsWords, whatsNew } from "../../friends/feed";
import type DomsPlugin from "../../main";
import { renderIcon } from "../../ui/icon";
import { everyone } from "./feed-card";
import { Taps, type Route } from "./page";
import { ACTION_LABELS, blocksPage, bringsBack, errorCopy } from "../../friends/error-copy";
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

    const news = whatsNew(snapshot);
    if (news.total > 0) {
      this.faces(owner, card, news.from).createSpan({
        cls: "doms-friends-card-title",
        text: newsWords(news),
      });
    } else if (snapshot.friends.length === 0) {
      card.createSpan({
        cls: "doms-friends-card-title",
        text: unreadable > 0 ? unreadableText(unreadable) : "Checking a friend request",
      });
    } else this.paintLatest(owner, card, snapshot);
    renderIcon(card, "expand");
    // Nothing but requests: straight to where they are answered.
    const only =
      news.total > 0 ? news.total === news.requests : snapshot.friends.length === 0;
    this.taps.on(owner, card, () => {
      this.open(only ? { screen: "requests" } : { screen: "home" });
    });
  }

  private faces(owner: Component, card: HTMLElement, people: readonly Person[]): HTMLElement {
    const faces = card.createSpan({ cls: "doms-faces" });
    for (const person of people.slice(0, FACES)) avatar(owner, faces, person);
    return card.createSpan({ cls: "doms-friends-card-text" });
  }

  /** With nothing new, the last thing anybody shared. */
  private paintLatest(owner: Component, card: HTMLElement, snapshot: FriendsSnapshot): void {
    const people = everyone(snapshot);
    const posts = snapshot.posts.filter(
      (post) => post.author !== snapshot.me?.id && post.body.kind !== "removed",
    );
    const recent = [...new Set(posts.map((post) => post.author))]
      .map((id) => people.find((person) => person.id === id))
      .filter((person) => person !== undefined);
    const text = this.faces(owner, card, recent.length > 0 ? recent : snapshot.friends);

    const author = first(recent);
    const latest = posts.find((post) => post.author === author?.id);
    if (!latest || !author) {
      text.createSpan({ cls: "doms-friends-card-title", text: "Nothing new yet" });
      return;
    }
    personName(text, author, "doms-friends-card-title");
    setPhrase(text.createSpan({ cls: "doms-friends-card-line" }), headline(latest));
  }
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
