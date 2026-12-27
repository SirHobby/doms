import { setIcon } from "obsidian";

/**
 * Every icon the plugin puts on a control, named for what it does.
 *
 * These used to be typed characters: an arrow, a multiplication sign, a minus.
 * A character is drawn by whatever font the device has, sits wherever that font
 * puts it in the line, and grows and shrinks with the text, so the same back
 * arrow was 8px wide on a computer, off centre, and different again on a phone.
 * Obsidian's bundled Lucide icons are the same drawing everywhere.
 *
 * Callers ask for the job, not the drawing or the size, so two screens cannot
 * disagree about what "back" looks like. The sizes themselves are CSS variables,
 * in the "Icons on controls" block of styles.css.
 *
 * All of these names are in the icon set of Obsidian 1.6.7 and of 1.7.4, the
 * releases either side of the oldest one this plugin supports. That matters
 * because setIcon draws nothing at all, silently, for a name it does not know.
 */
interface Drawing {
  /** Lucide's name for it. */
  name: string;
  /** Takes you somewhere, so it is drawn at the size for that. */
  nav: boolean;
  /** Says something by itself rather than sitting beside words, so it is large. */
  picture?: boolean;
}

const ICONS = {
  // Takes you somewhere.
  back: { name: "arrow-left", nav: true },
  previous: { name: "chevron-left", nav: true },
  next: { name: "chevron-right", nav: true },
  // Changes the row it is on.
  remove: { name: "x", nav: false },
  add: { name: "plus", nav: false },
  more: { name: "plus", nav: false },
  less: { name: "minus", nav: false },
  up: { name: "arrow-up", nav: false },
  down: { name: "arrow-down", nav: false },
  picked: { name: "check", nav: false },
  // Sits beside a label that already says what the control does.
  expand: { name: "chevron-right", nav: false },
  video: { name: "play", nav: false },
  log: { name: "dumbbell", nav: false },
  search: { name: "search", nav: false },

  // --- Friends ---
  // Does something, on a control or beside its words.
  copy: { name: "copy", nav: false },
  refresh: { name: "refresh-cw", nav: false },
  delete: { name: "trash-2", nav: false },
  suggest: { name: "shuffle", nav: false },
  react: { name: "smile-plus", nav: false },
  replies: { name: "message-circle", nav: false },
  send: { name: "arrow-up", nav: false },
  writeQuote: { name: "quote", nav: false },
  // Says what something is.
  waiting: { name: "hourglass", nav: false },
  notice: { name: "alert-circle", nav: false },
  streak: { name: "flame", nav: false },
  year: { name: "trophy", nav: false },
  // What somebody did, beside the time they did it.
  bike: { name: "bike", nav: false },
  climb: { name: "mountain", nav: false },
  feet: { name: "footprints", nav: false },
  water: { name: "waves", nav: false },
  calm: { name: "leaf", nav: false },
  game: { name: "medal", nav: false },
  active: { name: "activity", nav: false },
  // Large, and the first thing you see of whatever it is on.
  quote: { name: "quote", nav: false, picture: true },
  problem: { name: "alert-circle", nav: false, picture: true },
  first: { name: "sparkles", nav: false, picture: true },
  record: { name: "trending-up", nav: false, picture: true },
  week: { name: "calendar-check", nav: false, picture: true },
} as const satisfies Record<string, Drawing>;

export type ControlIcon = keyof typeof ICONS;

/**
 * Draws one icon. Hidden from screen readers, always: the control it belongs to
 * has a label, and hearing "image" as well is noise.
 */
export function renderIcon(
  parent: HTMLElement,
  icon: ControlIcon,
  cls = "",
): HTMLElement {
  const { name, nav, picture = false }: Drawing = ICONS[icon];
  const el = parent.createSpan({ cls: `doms-icon ${cls}`.trim() });
  el.toggleClass("doms-icon-nav", nav);
  el.toggleClass("doms-icon-picture", picture);
  el.setAttribute("aria-hidden", "true");
  setIcon(el, name);
  return el;
}

export interface IconButtonOptions {
  icon: ControlIcon;
  /** Read aloud, and shown as a tooltip. There is no text to fall back on. */
  label: string;
  /** Where the button sits and what it is coloured. Never how big its icon is. */
  cls: string;
}

/** A button that is only an icon. The caller wires up the click. */
export function iconButton(
  parent: HTMLElement,
  { icon, label, cls }: IconButtonOptions,
): HTMLButtonElement {
  const button = parent.createEl("button", { cls: `doms-icon-button ${cls}` });
  button.type = "button";
  button.setAttribute("aria-label", label);
  renderIcon(button, icon);
  return button;
}
