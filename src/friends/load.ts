import type DomsPlugin from "../main";
import { Friends, type PageExtra } from "./friends";
import type { FriendsClient } from "./client";

interface Service {
  client: FriendsClient;
  pageExtra?: PageExtra;
  answerWithinMs?: number;
}

/**
 * What this build talks to: the server, or made-up people in the demo.
 *
 * The demo is behind an import inside a branch that is `if (false)` in every
 * other build, so its files are never read, let alone bundled.
 * esbuild.config.mjs refuses to finish if one gets in.
 */
async function service(plugin: DomsPlugin): Promise<Service> {
  if (DOMS_DEMO) {
    const { demoService } = await import("./demo-entry");
    return demoService(plugin.settings.friendsEnabled);
  }
  // Nothing of the library itself is run by this. That waits until Friends is on.
  const { realService } = await import("./real/service");
  return realService(plugin);
}

/**
 * Last thing the plugin does as it loads, and not waited for. If any of it goes
 * wrong the plugin carries on as if it had no Friends in it.
 */
export async function loadFriends(plugin: DomsPlugin): Promise<void> {
  try {
    const found = await service(plugin);
    const friends = new Friends(
      plugin,
      found.client,
      found.pageExtra,
      found.answerWithinMs,
    );
    plugin.friends = friends;
    plugin.register(() => {
      // Gone first. Something on its way back to the app would start it again.
      plugin.friends = null;
      void friends.client.stop();
    });
    plugin.addCommand({
      id: "open-friends",
      name: "Open Friends",
      // Not in the palette at all until Friends is on.
      checkCallback: (checking) => {
        if (!friends.on) return false;
        if (!checking) void plugin.openFriends();
        return true;
      },
    });
    friends.begin();
  } catch {
    plugin.friends = null;
    plugin.isWithoutFriends = true;
  }
  try {
    plugin.friendsSwitched();
  } catch {
    // Only the tabs of a view that is open already. Never a reason not to start.
  }
}
