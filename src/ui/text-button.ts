export interface TextButtonOptions {
  text: string;
  cls: string;
  /** Read aloud instead of the text, where the text alone would not say enough. */
  label?: string;
}

/** A button with words on it. The caller wires up the click. */
export function textButton(
  parent: HTMLElement,
  { text, cls, label }: TextButtonOptions,
): HTMLButtonElement {
  const button = parent.createEl("button", { cls, text });
  button.type = "button";
  if (label) button.setAttribute("aria-label", label);
  return button;
}

/**
 * The one control beside a list of your own things: saved days, body parts,
 * activities. It opens a screen where they can be changed and new ones made, so
 * it says both, or only "Add" while there is nothing to edit.
 *
 * A single button with a single action. The bar joins the words, it does not
 * make two targets. Any button that does more than one thing is written this
 * way, never with a slash.
 */
export function editAddButton(
  parent: HTMLElement,
  { empty, things, thing }: { empty: boolean; things: string; thing: string },
): HTMLButtonElement {
  return textButton(parent, {
    text: empty ? "Add" : "Edit | Add",
    cls: "doms-link",
    label: empty ? `Add ${thing}` : `Edit or add ${things}`,
  });
}
