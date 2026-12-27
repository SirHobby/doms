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
} as const;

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
  const { name, nav } = ICONS[icon];
  const el = parent.createSpan({ cls: `doms-icon ${cls}`.trim() });
  el.toggleClass("doms-icon-nav", nav);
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
