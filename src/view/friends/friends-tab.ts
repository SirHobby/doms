import type { TabId } from "../../constants";
import type { ErrorAction } from "../../friends/error-copy";
import { last } from "../../friends/feed";
import { NEWS_AGE, type Friends } from "../../friends/friends";
import { PLUGIN_UPDATE_URL } from "../../friends/links";
import type DomsPlugin from "../../main";
import type { AsciiKey } from "../../ui/ascii-fonts";
import { DomsTab } from "../tabs/doms-tab";
import { FriendScreen, ReviewScreen } from "./friend-screens";
import { HomeScreen } from "./home-screen";
import {
  CreateScreen,
  JoinedScreen,
  RestoreScreen,
  SeenScreen,
  SignOutScreen,
  WelcomeScreen,
} from "./join-screens";
import { MeScreen, QuoteScreen } from "./me-screens";
import { Taps, type FriendsPage, type Route, type Screen } from "./page";
import { copyText, mountSafely, Problem, unmountSafely } from "./parts";
import { AddScreen, RequestsScreen } from "./people-screens";
import { PostScreen } from "./post-screen";

interface Step {
  route: Route;
  scroll: number;
}

/**
 * The Friends page.
 *
 * Not a fifth tab: it sits behind Stats, which stays lit in the strip, and the
 * way out leads back there. It borrows DomsTab for the banner and the panel.
 */
export class FriendsTab extends DomsTab implements FriendsPage {
  readonly id: TabId = "stats";
  readonly heading = "Friends";
  readonly asciiKey: AsciiKey = "FRIENDS";
  readonly taps = new Taps();

  private body: HTMLElement | null = null;
  private screen: Screen | null = null;
  /** Where Back goes, oldest first. The last one is on screen. */
  private trail: Step[] = [];
  private sawFeed = false;

  constructor(
    readonly friends: Friends,
    private readonly start: Route,
    private readonly toStats: () => void,
  ) {
    super();
  }

  get plugin(): DomsPlugin {
    return this.context.plugin;
  }

  /**
   * Nothing here is drawn from notes or settings, and a redraw would lose what you
   * typed and where you were. News comes through the client instead.
   */
  override get isBusy(): boolean {
    return true;
  }

  /** What said "Today" no longer is. */
  dayChanged(): void {
    this.screen?.update();
  }

  protected override fingerprint(): string {
    return "";
  }

  protected override renderBody(root: HTMLElement): void {
    const { pageExtra, client } = this.friends;
    if (pageExtra) {
      const host = root.createDiv();
      root.prepend(host);
      mountSafely(this, () => pageExtra(host, this));
    }
    this.body = root.createDiv({ cls: "doms-friends" });
    this.friends.showsNews(this, this.body, () => NEWS_AGE.page);
    this.register(
      client.subscribe(() => {
        const here = last(this.trail)?.route;
        // Found out only now, with the page already open on an empty feed.
        if (here?.screen === "home" && this.allowed(here).screen !== "home") {
          this.restart(here);
        } else this.screen?.update();
      }),
    );
    this.register(
      this.friends.whenTurnedOff(() => {
        this.leave();
      }),
    );
    this.show(this.start);
  }

  /** Whatever goes wrong in here on the way out, the next tab still opens. */
  override unload(): void {
    try {
      super.unload();
    } catch (fault) {
      this.friends.client.note("closing", fault);
    }
  }

  override onunload(): void {
    // Seen when you leave, not when you arrive, so the dots are there to read.
    // Not when the plugin itself is going: the client has been stopped by then.
    if (this.sawFeed && this.plugin.friends) void this.friends.client.markSeen();
    this.screen = null;
    this.body = null;
    super.onunload();
  }

  // --- getting around -------------------------------------------------------

  private get scroller(): HTMLElement | null {
    return this.body?.closest<HTMLElement>(".doms-content") ?? null;
  }

  go(route: Route): void {
    const here = last(this.trail);
    if (here) here.scroll = this.scroller?.scrollTop ?? 0;
    this.show(route);
  }

  restart(route: Route): void {
    this.trail = [];
    this.show(route);
  }

  back(): void {
    this.trail.pop();
    const before = this.trail.pop();
    if (!before) {
      // Opened straight here, by a link or by Settings. Without an account the
      // feed would only send you back to where you are.
      const home: Route = { screen: "home" };
      if (this.friends.on && this.allowed(home).screen === "home") this.show(home);
      else this.leave();
      return;
    }
    this.show(before.route, before.scroll, true);
  }

  leave(): void {
    this.toStats();
  }

  /** What can really be shown, given whether Friends is on and set up. */
  private allowed(route: Route): Route {
    if (["welcome", "seen", "create", "restore"].includes(route.screen)) return route;
    if (!this.friends.on) {
      return route.screen === "add" && route.text !== undefined
        ? { screen: "welcome", invite: route.text }
        : { screen: "welcome" };
    }
    const { account, problem } = this.friends.client.snapshot();
    if (problem?.code === "keys_missing") return { screen: "welcome", isKnown: true };
    switch (account) {
      // On, and nothing here to go with it: the setting came from another device.
      case "none":
        return { screen: "welcome", isKnown: true };
      case "restored":
        return route.screen === "review" ? route : { screen: "review" };
      case "unknown":
      case "ready":
        return route;
    }
  }

  private show(asked: Route, scroll = 0, isBack = false): void {
    const { body } = this;
    if (!body) return;
    const route = this.allowed(asked);
    const first = this.trail.length === 0 && this.screen === null;
    this.trail.push({ route, scroll });
    this.taps.settle();
    if (this.screen) this.removeChild(this.screen);
    this.screen = null;
    body.empty();
    try {
      const screen = this.make(route, body, isBack);
      this.screen = screen;
      this.addChild(screen);
    } catch (fault) {
      this.friends.client.note(`screen ${route.screen}`, fault);
      this.showCrash(body, route);
    }
    if (route.screen === "home") this.sawFeed = true;
    const { scroller } = this;
    if (scroller) scroller.scrollTop = scroll;
    // The button that was pressed is gone, and focus with it. The heading takes
    // it, so a screen reader says where you are. Not from a box the screen has
    // already put it in, nor when the page opens.
    if (!first && !body.contains(document.activeElement)) {
      body
        .querySelector<HTMLElement>(".doms-friends-title")
        ?.focus({ preventScroll: true });
    }
  }

  private make(route: Route, host: HTMLElement, isBack: boolean): Screen {
    switch (route.screen) {
      case "home":
        return new HomeScreen(this, host, route, isBack);
      case "welcome":
        return new WelcomeScreen(this, host, route);
      case "seen":
        return new SeenScreen(this, host);
      case "create":
        return new CreateScreen(this, host, route.invite, route.unmade ?? null);
      case "joined":
        return new JoinedScreen(this, host, route);
      case "restore":
        return new RestoreScreen(this, host, route);
      case "sign-out":
        return new SignOutScreen(this, host);
      case "review":
        return new ReviewScreen(this, host, route.wasOff === true);
      case "add":
        return new AddScreen(this, host, route.text ?? "");
      case "requests":
        return new RequestsScreen(this, host);
      case "friend":
        return new FriendScreen(this, host, route.id);
      case "post":
        return new PostScreen(this, host, route.id);
      case "quote":
        return new QuoteScreen(this, host);
      case "me":
        return new MeScreen(this, host, route.edit === true, route.problem ?? null);
    }
  }

  /** A screen of ours threw. Say so, and leave every way out working. */
  private showCrash(body: HTMLElement, route: Route): void {
    if (this.screen) unmountSafely(this, this.screen);
    this.screen = null;
    body.empty();
    this.addChild(
      new Problem(this, body, {
        error: { code: "unexpected" },
        large: true,
        retry: () => {
          this.trail.pop();
          this.show(route);
        },
      }),
    );
  }

  // --- what the buttons on an error do --------------------------------------

  async act(action: ErrorAction, retry: () => void | Promise<void>): Promise<void> {
    switch (action) {
      case "retry":
      case "choose_picture":
        await retry();
        break;
      case "restore":
        this.go({ screen: "restore" });
        break;
      case "start_again":
        this.restart({ screen: "create" });
        break;
      case "see_friends":
        // The way to make room is the only reason to be sent there.
        this.restart({ screen: "home", pane: "friends", edit: true });
        break;
      case "update_plugin":
        window.open(PLUGIN_UPDATE_URL);
        break;
      case "use_here":
      case "sign_out_others":
      case "restore_alone":
        await retry();
        break;
      case "open_friends":
        if (!this.friends.on) await this.friends.turnOn();
        this.restart({ screen: "home" });
        break;
      case "see_requests":
        this.go({ screen: "requests" });
        break;
      case "to_feed":
        this.restart({ screen: "home" });
        break;
      case "change_it": {
        const field = this.body?.querySelector<HTMLInputElement>("textarea, input[type=text]");
        field?.focus();
        field?.select();
        break;
      }
      case "copy_details":
        await copyText(this.friends.client.diagnostics());
        break;
    }
  }
}
