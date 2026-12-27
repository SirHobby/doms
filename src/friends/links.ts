/** Every address Friends can open. Opened by a tap, in a browser, never fetched. */

/**
 * Only ever written into an invite, for whoever gets it. Nothing here opens it.
 * Most chat apps make it tappable, which they don't do for obsidian://, and it
 * works for somebody who has no plugin yet. What comes after the # stays in their
 * browser and is not sent to the page.
 */
export const INVITE_URL = "https://doms.fans/add#";

/** What the server keeps. A placeholder until the page is up. */
export const PRIVACY_URL = "https://doms.fans/privacy";

/** This plugin's own page in Obsidian, with its Update button. */
export const PLUGIN_UPDATE_URL = "obsidian://show-plugin?id=doms";
