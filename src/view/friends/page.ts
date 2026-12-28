/** What a Friends screen can ask of the page it is on. */
import { Component } from "obsidian";
import type { ErrorAction } from "../../friends/error-copy";
import type { FeedPost, FriendId, FriendsError } from "../../friends/client";
import type { Friends } from "../../friends/friends";
import type { FoundKey } from "../../friends/friends";
import type DomsPlugin from "../../main";

export type Route =
  /**
   * `edit` opens the friends list ready to change. `posts` is how many are shown.
   * `failed` is whether the last try for news did.
   */
  | {
      screen: "home";
      pane?: "feed" | "friends";
      edit?: boolean;
      posts?: number;
      failed?: boolean;
    }
  /**
   * `invite` is an ID to add afterwards. `isSomebodyElse` is what they said when a
   * key was found. `isKnown` is that Friends is in use somewhere already.
   */
  | { screen: "welcome"; invite?: string; isSomebodyElse?: boolean; isKnown?: boolean }
  /** What friends see and never see. */
  | { screen: "seen" }
  /** `unmade` is the name in the note of a key whose account was never made. */
  | { screen: "create"; invite?: string; unmade?: string }
  /** The account has just been made. `savedAs` is the note its key is in, if any. */
  | { screen: "joined"; invite?: string; savedAs: string | null }
  /** With a key that was found and is from here, it starts by itself. */
  | { screen: "restore"; found?: FoundKey; invite?: string }
  /** The friends that came back with an account, before it is used. */
  | { screen: "review"; wasOff?: boolean; invite?: string }
  | { screen: "add"; text?: string }
  | { screen: "requests" }
  | { screen: "friend"; id: FriendId }
  | { screen: "post"; id: string }
  | { screen: "quote" }
  /** `edit` opens it with everything that can be changed. */
  | { screen: "sign-out" }
  | { screen: "me"; edit?: boolean; problem?: FriendsError };

export interface FriendsPage {
  readonly plugin: DomsPlugin;
  /** Whether there is anywhere to go back to. */
  readonly hasBack: boolean;
  /**
   * `el` shows this post. It is read once somebody has been where it can be seen. Gives
   * back what to call when it is taken away.
   */
  drew(el: HTMLElement | null, post: FeedPost): () => void;
  /** Before something on the page gives way to something else: what can be seen now is read. */
  look(): void;
  readonly friends: Friends;
  readonly taps: Taps;
  /** Opens a screen. Back returns to the one before it. */
  go(route: Route): void;
  /** Starts the trail again from here, for when going back makes no sense. */
  restart(route: Route): void;
  back(): void;
  /** Out of Friends, to Stats. */
  leave(): void;
  /** Does what a button on an error says. `retry` is the screen's own. */
  act(action: ErrorAction, retry: () => void | Promise<void>): Promise<void>;
}

export abstract class Screen extends Component {
  constructor(
    protected readonly page: FriendsPage,
    protected readonly host: HTMLElement,
  ) {
    super();
  }

  /** Something the client knows has changed. */
  update(): void {
    // Most screens show nothing that changes under them.
  }
}

export const SETTLE_MS = 300;

/**
 * One tap does one thing.
 *
 * A second tap is a danger on this page in two ways. It can run the same action
 * again, and it can land on whatever has just moved under the finger: accept one
 * request, the list closes up, and the second tap accepts the next person. So
 * after any tap the whole page waits a moment, and a button that is still
 * working ignores everything.
 */
export class Taps {
  private quietUntil = 0;

  /** For something that is about to put different content under the finger. */
  settle(): void {
    this.quietUntil = Date.now() + SETTLE_MS;
  }

  on(
    owner: Component,
    button: HTMLButtonElement,
    action: () => void | Promise<void>,
  ): void {
    let working = false;
    const run = async () => {
      working = true;
      button.addClass("is-busy");
      button.setAttribute("aria-busy", "true");
      try {
        await action();
      } catch {
        // The guard turns client faults into codes, so this is one of ours. The
        // screen stays as it was, and the button works again.
      } finally {
        working = false;
        button.removeClass("is-busy");
        button.removeAttribute("aria-busy");
        this.settle();
      }
    };
    owner.registerDomEvent(button, "click", () => {
      if (working || Date.now() < this.quietUntil) return;
      this.settle();
      void run();
    });
  }
}
