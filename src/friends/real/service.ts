/** Puts the connected client together out of what Obsidian offers. */
import { Component, Platform, requireApiVersion } from "obsidian";
import type DomsPlugin from "../../main";
import type { FriendsClient } from "../client";
import { SERVER } from "./address";
import { RealClient } from "./client";
import { browserMemory } from "./memory";
import { onlyTo } from "./request";

/** Where the vault keeps a no to each. */
const NO = { workouts: "friendsNoWorkouts", weights: "friendsNoWeights" } as const;

/**
 * Obsidian asks before it closes, and waits for the answer. But it asks on a reload as
 * well, and older versions then close for good if there is anything to wait for (seen
 * on 1.7.4). This is the oldest one that was seen to come back.
 */
const COMES_BACK_SINCE = "1.15.1";

/**
 * Lets a post that is held for the undo button leave before the app does. Hooked in
 * only while there is one, so at any other time closing Obsidian has nothing to do
 * with us. Where it can't be waited for, the post leaves at the next start.
 */
function watchClosing(plugin: DomsPlugin, leave: () => Promise<void>): (isHeld: boolean) => void {
  let watch: Component | null = null;
  return (isHeld) => {
    if (watch) plugin.removeChild(watch);
    watch = null;
    if (!isHeld) return;
    watch = plugin.addChild(new Component());
    if (Platform.isMobile) {
      const go = () => {
        void leave();
      };
      watch.registerDomEvent(window, "pagehide", go);
      watch.registerDomEvent(document, "visibilitychange", () => {
        if (document.visibilityState === "hidden") go();
      });
    } else if (requireApiVersion(COMES_BACK_SINCE)) {
      // Not when the window is hidden: that can be one behind another, which runs on.
      watch.registerEvent(
        plugin.app.workspace.on("quit", (tasks) => {
          tasks.addPromise(leave());
        }),
      );
    }
  };
}

export function realService(plugin: DomsPlugin): { client: FriendsClient } {
  const { app } = plugin;
  // Every vault has a number of its own, so two of them never share an account.
  const vault = (app as unknown as { appId?: string }).appId ?? app.vault.getName();
  const client: RealClient = new RealClient({
    server: SERVER,
    transport: onlyTo(SERVER),
    cabinet: (library) => library.browserCabinet(vault),
    memory: browserMemory(vault),
    now: () => Date.now(),
    kind: Platform.isTablet ? "tablet" : Platform.isPhone ? "phone" : "computer",
    isOn: () => plugin.settings.friendsEnabled,
    no: {
      saidAt: (what) => plugin.settings[NO[what]],
      say: (what, at) => {
        plugin.settings[NO[what]] = at;
        void plugin.persistSettings();
      },
    },
    onHold: watchClosing(plugin, () => client.leave()),
    stats: () => plugin.friends?.myStats() ?? null,
    preparePicture: (library, picture) => library.preparePicture(picture),
  });
  // Both do nothing unless Friends is on and something is left to be sent.
  plugin.registerDomEvent(window, "online", () => {
    client.finish();
  });
  plugin.registerDomEvent(document, "visibilitychange", () => {
    if (document.visibilityState !== "hidden") client.finish();
  });
  return { client };
}
