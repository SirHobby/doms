export const VIEW_TYPE_DOMS = "doms-view";

export const DOMS_ICON = "dumbbell";

export const DOMS_DISPLAY_NAME = "D.O.M.S";

export type TabId = "week" | "stats" | "ideas" | "rehab" | "friends";

/**
 * With Friends on it takes the place of Rehab, which is then a section of Ideas. Four
 * either way: a fifth would leave none of them room on a small phone.
 */
export function tabIds(hasFriends: boolean): readonly TabId[] {
  return ["week", "stats", "ideas", hasFriends ? "friends" : "rehab"];
}

export const TAB_LABELS: Record<TabId, string> = {
  week: "Week",
  stats: "Stats",
  ideas: "Ideas",
  rehab: "Rehab",
  friends: "Friends",
};

export const DEFAULT_TAB: TabId = "week";

/** Shared id scheme so tabs and panels can point at each other via ARIA. */
export function tabButtonId(id: TabId): string {
  return `doms-tab-${id}`;
}

export function tabPanelId(id: TabId): string {
  return `doms-panel-${id}`;
}
