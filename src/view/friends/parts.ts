/** Small pieces every Friends screen uses. */
import { Component } from "obsidian";
import type { FriendsError, Person, Sharing } from "../../friends/client";
import {
  ACTION_LABELS,
  errorCopy,
  type ErrorAction,
  type ErrorCopy,
} from "../../friends/error-copy";
import { tintOf, type Phrase } from "../../friends/feed";
import type { Friends } from "../../friends/friends";
import { isSafePicture } from "../../friends/picture";
import { displayName, initials, setFriendText } from "../../friends/safe-text";
import { iconButton, renderIcon } from "../../ui/icon";
import { SETTLE_MS, type FriendsPage, type Taps } from "./page";

/** On a post of yours that left before you had any friends. True for as long as it is there. */
export const REACHED_NOBODY = "Only you can see this";

/** Runs something of ours that must not take anything else down with it. */
export function mountSafely(
  owner: Component,
  make: () => Component,
  otherwise?: (fault: unknown) => void,
): void {
  let child: Component | null = null;
  try {
    child = make();
    owner.addChild(child);
  } catch (fault) {
    // Obsidian keeps a child whose onload threw, half drawn. Take it out.
    if (child) unmountSafely(owner, child);
    otherwise?.(fault);
  }
}

export function unmountSafely(owner: Component, child: Component): void {
  try {
    owner.removeChild(child);
  } catch {
    // It could not even be unloaded. There is nothing left to do for it.
  }
}

// --- people -----------------------------------------------------------------

/** A picture, or initials on a colour that is always the same for this person. */
export function avatar(
  owner: Component,
  parent: HTMLElement,
  person: Person,
  cls = "",
): HTMLElement {
  const el = parent.createSpan({
    cls: `doms-avatar doms-avatar-${tintOf(person.id)} ${cls}`.trim(),
  });
  el.setAttribute("aria-hidden", "true");
  const { picture } = person;
  if (picture && isSafePicture(picture)) {
    const url = URL.createObjectURL(
      new Blob([picture as BlobPart], { type: "image/jpeg" }),
    );
    owner.register(() => {
      URL.revokeObjectURL(url);
    });
    const image = el.createEl("img", { attr: { alt: "", draggable: "false" } });
    // A picture that will not draw after all falls back to initials.
    owner.registerDomEvent(image, "error", () => {
      image.detach();
      setFriendText(el, initials(person.name));
    });
    image.src = url;
  } else {
    setFriendText(el, initials(person.name));
  }
  return el;
}

/** A name, and the end of their ID when somebody else here has the same one. */
export function personName(
  parent: HTMLElement,
  person: Pick<Person, "name">,
  tag: string | undefined,
  cls = "",
): void {
  const line = parent.createSpan({ cls: `doms-person-name ${cls}`.trim() });
  setFriendText(line.createSpan({ cls: "doms-person-text" }), displayName(person.name));
  if (tag !== undefined) line.createSpan({ cls: "doms-person-tag", text: tag });
}

/** Ours as they are, theirs each in a place of its own. See Phrase. */
export function setPhrase(el: HTMLElement, phrase: Phrase): void {
  el.empty();
  for (const { text, typed } of phrase) {
    if (typed) setFriendText(el.createSpan(), text);
    else el.appendText(text);
  }
}

// --- layout -----------------------------------------------------------------

/** What this screen is. The page puts focus here when it opens one. */
export function screenTitle(parent: HTMLElement, title: string): HTMLElement {
  return parent.createEl("h3", {
    cls: "doms-sheet-title doms-friends-title",
    text: title,
    attr: { tabindex: "-1" },
  });
}

/**
 * Back, then what this screen is, in the same row as on every logging sheet.
 * Returns the row, for controls on the right.
 */
export function screenHeader(
  owner: Component,
  root: HTMLElement,
  page: FriendsPage,
  title: string,
): HTMLElement {
  const header = root.createDiv({ cls: "doms-sheet-header" });
  const back = iconButton(header, {
    icon: "back",
    label: "Back",
    cls: "doms-sheet-back",
  });
  page.taps.on(owner, back, () => {
    page.back();
  });
  screenTitle(header, title);
  return header;
}

/** Shorter than this, the words would only flash by. */
const SAY_AFTER_MS = 300;

/** Says on the button what it is doing, once that has taken long enough to wonder. */
export async function sayWhile(
  el: HTMLButtonElement,
  words: string,
  work: () => Promise<void>,
): Promise<void> {
  const label = el.getText();
  const timer = window.setTimeout(() => {
    el.setText(words);
  }, SAY_AFTER_MS);
  try {
    await work();
  } finally {
    window.clearTimeout(timer);
    el.setText(label);
  }
}

export function button(
  parent: HTMLElement,
  text: string,
  kind: "primary" | "plain" | "danger" = "plain",
): HTMLButtonElement {
  const cls = {
    primary: "doms-button doms-button-primary",
    plain: "doms-button",
    danger: "doms-button doms-button-danger",
  }[kind];
  const el = parent.createEl("button", { cls, text });
  el.type = "button";
  return el;
}

/**
 * One button for more than one thing. The owner's rule: the words are divided by
 * " | ", and a screen reader hears "or" instead.
 */
export function comboButton(
  parent: HTMLElement,
  words: readonly string[],
  kind: "primary" | "plain" | "danger" = "plain",
): HTMLButtonElement {
  const el = button(parent, words.join(" | "), kind);
  const spoken = words
    .map((word, index) => (index === 0 ? word : word.charAt(0).toLowerCase() + word.slice(1)))
    .join(" or ");
  el.setAttribute("aria-label", spoken);
  return el;
}

/** A labelled on/off control that is one 44px target, label and all. */
export function toggleRow(
  owner: Component,
  parent: HTMLElement,
  label: string,
  on: boolean,
  onChange: (on: boolean) => void,
): HTMLButtonElement {
  const row = parent.createEl("button", { cls: "doms-toggle-row" });
  row.type = "button";
  row.setAttribute("role", "switch");
  row.createSpan({ cls: "doms-toggle-label", text: label });
  row
    .createSpan({ cls: "doms-toggle-track" })
    .createSpan({ cls: "doms-toggle-knob" });
  let quietUntil = 0;
  owner.registerDomEvent(row, "click", () => {
    // The second half of a double tap would put it straight back.
    if (Date.now() < quietUntil) return;
    quietUntil = Date.now() + SETTLE_MS;
    const value = row.getAttribute("aria-checked") !== "true";
    setToggle(row, value);
    onChange(value);
  });
  setToggle(row, on);
  return row;
}

function setToggle(row: HTMLElement, on: boolean): void {
  row.setAttribute("aria-checked", String(on));
  row.toggleClass("is-on", on);
}

/**
 * One of the two switches for what is let out. It says what will really happen,
 * so it moves by itself when the client does: a no can come from another device
 * while this is on the screen.
 */
export function sharingRow(
  owner: Component,
  parent: HTMLElement,
  friends: Friends,
  what: { key: keyof Sharing; label: string; onChange?: () => void },
): HTMLButtonElement {
  const { key, label, onChange } = what;
  const isOn = () => friends.client.snapshot().sharing[key];
  let was = isOn();
  const row = toggleRow(owner, parent, label, was, (on) => {
    void friends.setSharing({ [key]: on });
  });
  owner.register(
    friends.client.subscribe(() => {
      const now = isOn();
      setToggle(row, now);
      if (now !== was) onChange?.();
      was = now;
    }),
  );
  return row;
}

// --- copying ----------------------------------------------------------------

/** False when the device would not let us, which a phone can decide any time. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Copies, and says so on the button that did it. */
export function copyButton(
  owner: Component,
  taps: Taps,
  el: HTMLButtonElement,
  text: () => string,
): void {
  const label = el.createSpan({ cls: "doms-copy-label", text: "Copy" });
  taps.on(owner, el, async () => {
    say(owner, label, (await copyText(text())) ? "Copied" : "Press and hold to copy");
  });
}

/** Shows `message` where a label is for a moment, then puts the label back. */
export function say(owner: Component, label: HTMLElement, message: string): void {
  const before = label.dataset.label ?? label.textContent;
  label.dataset.label = before;
  label.setText(message);
  label.setAttribute("role", "status");
  const timer = window.setTimeout(() => {
    label.setText(before);
  }, 2_000);
  owner.register(() => {
    window.clearTimeout(timer);
  });
}

// --- problems ---------------------------------------------------------------

export interface ProblemOptions {
  error: FriendsError;
  retry: () => void | Promise<void>;
  /** Says it better than the code alone can. */
  copy?: ErrorCopy | undefined;
  /** A whole screen of its own rather than a strip among other things. */
  large?: boolean;
}

/** One error: what happened, and buttons for what to do about it. */
export class Problem extends Component {
  constructor(
    private readonly page: FriendsPage,
    private readonly host: HTMLElement,
    private readonly options: ProblemOptions,
  ) {
    super();
  }

  override onload(): void {
    const { error, large } = this.options;
    const copy = this.options.copy ?? errorCopy(error);
    const root = this.host.createDiv({
      cls: `doms-problem${large ? " doms-problem-large" : ""}`,
    });
    root.dataset.code = error.code;
    if (error.code === "service_closed") root.dataset.part = error.part;
    root.setAttribute("role", "status");
    this.register(() => {
      root.detach();
    });

    renderIcon(root, large ? "problem" : "notice", "doms-problem-icon");
    const text = root.createDiv({ cls: "doms-problem-text" });
    text.createDiv({ cls: "doms-problem-title", text: copy.title });
    if (copy.detail) text.createDiv({ cls: "doms-problem-detail", text: copy.detail });
    if (copy.steps) text.createDiv({ cls: "doms-problem-detail", text: copy.steps });
    if (copy.actions.length === 0) return;

    const actions = root.createDiv({ cls: "doms-problem-actions" });
    for (const action of copy.actions) {
      this.renderAction(actions, action, copy.waitSeconds ?? 0);
    }
  }

  private renderAction(
    parent: HTMLElement,
    action: ErrorAction,
    waitSeconds: number,
  ): void {
    const el = button(parent, "");
    el.addClass("doms-problem-button");
    el.dataset.action = action;
    const label = el.createSpan({ text: ACTION_LABELS[action] });
    if (action === "copy_details") {
      this.page.taps.on(this, el, async () => {
        const copied = await copyText(this.page.friends.client.diagnostics());
        say(this, label, copied ? "Copied" : "Could not copy");
      });
      return;
    }
    if (action === "retry" && waitSeconds > 0) this.countDown(el, label, waitSeconds);
    this.page.taps.on(this, el, () => this.page.act(action, this.options.retry));
  }

  private countDown(
    el: HTMLButtonElement,
    label: HTMLElement,
    seconds: number,
  ): void {
    // Counted from the clock: a phone in a pocket does not keep an interval.
    const until = Date.now() + seconds * 1000;
    el.disabled = true;
    const paint = () => {
      const left = Math.ceil((until - Date.now()) / 1000);
      if (left <= 0) {
        window.clearInterval(timer);
        el.disabled = false;
        label.setText(ACTION_LABELS.retry);
        return;
      }
      label.setText(`${ACTION_LABELS.retry} in ${left} s`);
    };
    const timer = window.setInterval(paint, 250);
    this.registerInterval(timer);
    paint();
  }
}

/** Shows one problem at a time in the same place, or none. */
export class ProblemSlot {
  private shown: Problem | null = null;

  constructor(
    private readonly owner: Component,
    private readonly page: FriendsPage,
    private readonly host: HTMLElement,
  ) {}

  show(
    error: FriendsError | null,
    retry: () => void | Promise<void> = () => undefined,
    copy?: ErrorCopy,
  ): void {
    if (this.shown) this.owner.removeChild(this.shown);
    this.shown = error
      ? this.owner.addChild(new Problem(this.page, this.host, { error, retry, ...(copy ? { copy } : {}) }))
      : null;
  }
}
