import { DEFAULT_SETTINGS, lookOf, type DomsSettings } from "../settings/types";

let settings: () => DomsSettings = () => DEFAULT_SETTINGS;

/**
 * Where to find what everything of ours is wearing. Asked each time and not handed
 * around, because a popup hangs off the page and not off the view, can be open
 * without one, and does not always know the plugin.
 */
export function readThemeFrom(read: () => DomsSettings): void {
  settings = read;
}

/**
 * "Inherit" is the absence of the attribute, not a value. That is what keeps user
 * themes and CSS snippets working untouched (spec §6).
 */
export function wearTheme(el: HTMLElement): void {
  const look = lookOf(settings());
  if (look === "inherit") el.removeAttribute("data-doms-theme");
  else el.setAttribute("data-doms-theme", look);
}

const widgets = new Set<HTMLElement>();

/** For a widget, which nothing draws again when a setting changes. Returns the way out. */
export function followTheme(el: HTMLElement): () => void {
  widgets.add(el);
  wearTheme(el);
  return () => widgets.delete(el);
}

export function themeChanged(): void {
  widgets.forEach(wearTheme);
}
