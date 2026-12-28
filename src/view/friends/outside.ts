/**
 * Everything Friends puts on a screen that is not its own.
 *
 * Each of these is safe to call at any time. With Friends off, or in a build
 * without it, they add nothing at all. If they go wrong, they add nothing at all.
 */
import { Component, Setting } from "obsidian";
import type { Quote } from "../../data/quotes";
import type { SessionRecord } from "../../data/types";
import type { Friends, MyKeyNote } from "../../friends/friends";
import { whatsNew } from "../../friends/feed";
import { canShare } from "../../friends/share";
import type DomsPlugin from "../../main";
import { Ask } from "./ask";
import { FriendsCard } from "./friends-card";
import { isUnfinished, shareableQuote, THEY_KEEP_IT } from "./me-screens";
import { Taps, type Route } from "./page";
import { copyText, mountSafely, REACHED_NOBODY, sharingRow } from "./parts";

function attempt<T>(make: () => T, otherwise: T): T {
  try {
    return make();
  } catch {
    return otherwise;
  }
}

export function friendsOn(plugin: DomsPlugin): boolean {
  return attempt(() => plugin.friends?.on === true, false);
}

/**
 * Whether Friends has a tab in the strip. By the setting, which is there before
 * Friends itself is: otherwise Rehab would flash up at every start. When Friends
 * can't be loaded at all, the tabs are the ones from before there was any.
 */
export function hasFriendsTab({ settings, isWithoutFriends }: DomsPlugin): boolean {
  return settings.friendsEnabled && !isWithoutFriends;
}

/** `el` is an open D.O.M.S, and `show` hears how much is new in it. */
export function watchNews(
  owner: Component,
  plugin: DomsPlugin,
  el: HTMLElement,
  show: (count: number) => void,
): void {
  attempt(() => {
    const { friends } = plugin;
    if (!friends) return;
    const count = () => {
      attempt(() => {
        const snapshot = friends.client.snapshot();
        show(friends.on && snapshot.account === "ready" ? whatsNew(snapshot).total : 0);
      }, undefined);
    };
    owner.register(friends.client.subscribe(count));
    count();
    friends.showsNews(owner, el);
  }, undefined);
}

/** Somebody went to another tab, so they are here. */
export function lookedAround(plugin: DomsPlugin): void {
  attempt(() => plugin.friends?.refreshIfOld(), undefined);
}

/**
 * A workout has been saved. Nothing about it depends on this, so there is nothing
 * to wait for and nothing to hear back.
 */
export function workoutLogged(
  plugin: DomsPlugin,
  session: SessionRecord,
  before: { streak: number; weekDone: boolean },
): void {
  attempt(() => plugin.friends?.logged(session, before), undefined);
}

export function workoutUndone(plugin: DomsPlugin, session: SessionRecord): void {
  attempt(() => plugin.friends?.undone(session), undefined);
}

/** Coming back to the app, which main.ts watches for. */
export function cameBack(plugin: DomsPlugin): void {
  attempt(() => plugin.friends?.cameBack(), undefined);
}

/** data.json had something new in it from another device. */
export function settingsArrived(plugin: DomsPlugin): void {
  attempt(() => plugin.friends?.settingsArrived(), undefined);
}

/** On Stats, straight under the calendar. */
export function addFriendsCard(
  owner: Component,
  body: HTMLElement,
  plugin: DomsPlugin,
  open: (route: Route) => void,
): void {
  if (!friendsOn(plugin)) return;
  const place = body.createDiv({ cls: "doms-friends-place" });
  mountSafely(owner, () => new FriendsCard(place, plugin, open));
}

/** What a logging sheet puts above its button, or undefined for nothing. */
export type SheetExtra = (actions: HTMLElement, owner: Component) => void;

/**
 * The "Share with friends" switch.
 *
 * It keeps your last choice, on disk, rather than starting on every time. A
 * workout half counted, left and come back to would otherwise turn itself on.
 */
export function shareSwitch(
  plugin: DomsPlugin,
  templateId: string,
): SheetExtra | undefined {
  if (!friendsOn(plugin) || !canShare(templateId)) return undefined;
  return (actions, owner) => {
    mountSafely(owner, () => new ShareSwitch(actions, plugin));
  };
}

/**
 * There only once Friends is ready, which can be after the sheet is: a link on a
 * home screen opens straight on a workout, while the account is still loading.
 */
class ShareSwitch extends Component {
  private shown = false;

  constructor(
    private readonly actions: HTMLElement,
    private readonly plugin: DomsPlugin,
  ) {
    super();
  }

  override onload(): void {
    const { friends } = this.plugin;
    if (!friends) return;
    const place = this.actions.createDiv({ cls: "doms-friends-place" });
    this.register(() => {
      place.detach();
    });
    // The sheet stays open when Friends is turned off, and this would promise something.
    this.register(
      friends.whenTurnedOff(() => {
        place.detach();
      }),
    );
    const paint = () => {
      if (this.shown || friends.client.snapshot().account !== "ready") return;
      this.shown = true;
      this.render(place, friends);
    };
    this.register(friends.client.subscribe(paint));
    paint();
  }

  private render(place: HTMLElement, friends: Friends): void {
    sharingRow(this, place, friends, {
      key: "workouts",
      label: "Share with friends",
    }).addClass("doms-share-switch");
  }
}

/** One row in Settings: the way in, and the way out. */
export function addFriendsSetting(containerEl: HTMLElement, plugin: DomsPlugin): void {
  const open = () => {
    // Without it the page still opens, behind Settings.
    closeSettings(plugin);
    void plugin.openFriends();
  };
  attempt(() => {
    const { friends } = plugin;
    if (!friends) return;
    const row = new Setting(containerEl)
      .setName("Friends")
      .setDesc("Share workouts with people you choose.");
    const turnOff = async () => {
      await friends.turnOff();
      paint();
    };
    const key = keyRow(containerEl, plugin, friends);
    const paint = () => {
      row.clear();
      void key();
      if (!friends.on) {
        row.addButton((el) => el.setButtonText("Turn on").onClick(open));
        return;
      }
      row
        .addButton((el) => el.setButtonText("Open").setCta().onClick(open))
        // Off from here too, so turning it off never depends on its own page.
        .addToggle((el) =>
          el
            .setTooltip("Turn off Friends")
            .setValue(true)
            .onChange(() => {
              if (!attempt(() => isUnfinished(friends.client.snapshot()), false)) {
                void turnOff();
                return;
              }
              // Still on until they have answered.
              paint();
              new Ask(
                { plugin, taps: new Taps() },
                {
                  title: "Turn off Friends?",
                  body: [THEY_KEEP_IT],
                  choices: [{ label: "Turn off", act: turnOff }],
                },
              ).open();
            }),
        );
    };
    paint();
  }, undefined);
}

/**
 * The recovery key, under the row that turns Friends on. Read from its note each
 * time, because the note is where it is: nothing here remembers it. What comes back
 * draws the row again.
 */
function keyRow(
  containerEl: HTMLElement,
  plugin: DomsPlugin,
  friends: Friends,
): () => Promise<void> {
  const row = new Setting(containerEl).setName("Recovery key");
  // Settings are for more than Friends, so nothing that is wrong there gets out here.
  const hasAccount = () => {
    try {
      return friends.on && friends.client.snapshot().me !== null;
    } catch {
      return false;
    }
  };
  const find = (): Promise<MyKeyNote> => friends.myKeyNote().catch(() => ({ is: "none" }));
  const paint = async () => {
    const isHere = hasAccount();
    row.settingEl.toggle(isHere);
    if (!isHere) return;
    const mine = await find();
    row.clear();
    row.setDesc(KEY_ROW[mine.is]);
    if (mine.is === "none") return;
    if (mine.is === "ours") {
      row.addButton((el) =>
        el.setButtonText("Copy").onClick(async () => {
          // What the note says now, which may not be what it said when this was drawn.
          const now = await find();
          if (now.is !== "ours") {
            await paint();
            return;
          }
          el.setButtonText((await copyText(now.key)) ? "Copied" : "Couldn't copy");
          window.setTimeout(() => el.setButtonText("Copy"), 2_000);
        }),
      );
    }
    // Also when the key in it is wrong, so that they can put their own back.
    row.addButton((el) =>
      el.setButtonText("Open note").onClick(async () => {
        const now = await find();
        if (now.is === "none") {
          await paint();
          return;
        }
        closeSettings(plugin);
        await plugin.app.workspace.getLeaf("tab").openFile(now.file);
      }),
    );
  };
  return paint;
}

const KEY_ROW: Record<MyKeyNote["is"], string> = {
  ours: "",
  "not ours": "The key in this note isn't yours",
  damaged: "The key in your note isn't whole any more",
  none: "Not in this vault",
};

/** Not in the public API, so only if it is there. */
function closeSettings(plugin: DomsPlugin): void {
  const { setting } = plugin.app as unknown as { setting?: { close?: () => void } };
  setting?.close?.();
}

/** In the "Need motivation?" window. `shown` is asked for when it is pressed. */
export function addQuoteShare(
  actions: HTMLElement,
  plugin: DomsPlugin,
  shown: () => { quote: Quote; text: string } | null,
): void {
  attempt(() => {
    const { friends } = plugin;
    if (!friends?.on || friends.client.snapshot().account !== "ready") return;
    // A row of its own under the others, which share theirs.
    const row = (actions.parentElement ?? actions).createDiv({
      cls: "doms-motivation-actions doms-motivation-more",
    });
    const el = row.createEl("button", {
      cls: "doms-button doms-motivation-share",
      text: "Share with friends",
    });
    el.type = "button";
    let last: Quote | null = null;
    let sent: string | null = null;
    // Shared is when it has left. Until then it is only waiting to.
    const paint = () => {
      const post = friends.client.snapshot().posts.find(({ id }) => id === sent);
      if (post?.delivery === "nobody") el.setText(REACHED_NOBODY);
      else if (post) el.setText(post.delivery === "waiting" ? "Waiting to send" : "Shared");
    };
    const stop = friends.client.subscribe(() => {
      // The window has nobody to say that it was closed.
      if (el.isConnected) paint();
      else stop();
    });
    el.addEventListener("click", () => {
      const now = shown();
      const quote = now && shareableQuote(now.quote, now.text);
      // The same one twice is a second tap, not a second thought.
      if (!now || !quote || now.quote === last) return;
      last = now.quote;
      el.setText("Waiting to send");
      void friends.shareQuote(quote.text, quote.by).then((result) => {
        if (now.quote !== last) return;
        if (result.ok) {
          sent = result.value;
          paint();
          return;
        }
        last = null;
        el.setText("Couldn't share. Try again");
      });
    });
    // "Another" shows a new quote, which has not been shared.
    actions.addEventListener("click", () => {
      last = null;
      sent = null;
      el.setText("Share with friends");
    });
  }, undefined);
}
