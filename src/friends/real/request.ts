/**
 * The only place in the plugin that talks to a server.
 *
 * What requestUrl does by itself can't be changed from here: it follows a redirect,
 * and reads an answer whole before anybody can see how long it is. Only the server
 * could make use of that. What was signed for it is worth nothing to another one.
 */
import { requestUrl } from "obsidian";
import type { Transport } from "../protocol";

/**
 * requestUrl rather than fetch, because the app's own page may not call other
 * sites. It has no time limit: the library sets one, and stops listening.
 */
export function onlyTo(server: string): Transport {
  return async ({ url, method, headers, body }) => {
    // With the slash, or "https://api.doms.fans.example" would pass.
    if (!url.startsWith(`${server}/`)) throw new Error("not our server");
    const { status, text } = await requestUrl({
      url,
      method,
      headers,
      body,
      contentType: "application/json",
      throw: false,
    });
    return { status, text };
  };
}
