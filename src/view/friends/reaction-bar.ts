import { Component } from "obsidian";
import type { FriendId, Reaction } from "../../friends/client";
import { countReactions } from "../../friends/feed";
import { graphemes, isEmoji } from "../../friends/safe-text";
import { iconButton } from "../../ui/icon";
import type { Taps } from "./page";

/** Flexed arm, fire, clap, heart, fist bump. Content, so typed rather than drawn. */
const QUICK = ["\u{1f4aa}", "\u{1f525}", "\u{1f44f}", "\u2764\ufe0f", "\u{1f44a}"];
const SHOWN = 4;

/**
 * Emoji on a post, one from each person.
 *
 * No emoji pictures and no picker of our own. Every device draws its own and has
 * its own keyboard for them, so "more" is only a box that opens it.
 */
export class ReactionBar extends Component {
  private picker: HTMLElement | null = null;

  constructor(
    /** The row the counts go in. The choices open under it. */
    private readonly row: HTMLElement,
    private readonly under: HTMLElement,
    private readonly options: {
      reactions: readonly Reaction[];
      me: FriendId;
      taps: Taps;
      onReact: (emoji: string | null) => Promise<void>;
    },
  ) {
    super();
  }

  override onload(): void {
    const { reactions, me, taps, onReact } = this.options;
    const counts = countReactions(reactions, me);
    for (const { emoji, count, mine } of counts.slice(0, SHOWN)) {
      const el = this.row.createEl("button", { cls: "doms-reaction" });
      el.type = "button";
      el.toggleClass("is-mine", mine);
      el.setAttribute("aria-pressed", String(mine));
      el.setAttribute("aria-label", `${emoji} ${count}`);
      el.createSpan({ cls: "doms-emoji", text: emoji });
      el.createSpan({ cls: "doms-reaction-count", text: String(count) });
      taps.on(this, el, () => onReact(mine ? null : emoji));
    }
    const add = iconButton(this.row, { icon: "react", label: "Add a reaction", cls: "doms-post-control" });
    add.setAttribute("aria-expanded", "false");
    taps.on(this, add, () => {
      this.toggle(add);
    });
  }

  private toggle(add: HTMLButtonElement): void {
    const { taps, onReact } = this.options;
    add.setAttribute("aria-expanded", String(this.picker === null));
    if (this.picker) {
      this.picker.detach();
      this.picker = null;
      return;
    }
    const picker = this.under.createDiv({ cls: "doms-reaction-picker" });
    this.picker = picker;
    this.register(() => {
      picker.detach();
    });
    for (const emoji of QUICK) {
      const el = picker.createEl("button", { cls: "doms-emoji-choice doms-emoji", text: emoji });
      el.type = "button";
      el.setAttribute("aria-label", `React with ${emoji}`);
      taps.on(this, el, () => onReact(emoji));
    }
    const more = iconButton(picker, {
      icon: "more",
      label: "Any emoji",
      cls: "doms-emoji-more",
    });
    taps.on(this, more, () => {
      this.typeOne(picker);
    });
  }

  private typeOne(picker: HTMLElement): void {
    picker.empty();
    const input = picker.createEl("input", {
      cls: "doms-input doms-emoji",
      attr: {
        type: "text",
        autocomplete: "off",
        placeholder: "Type any emoji",
        "aria-label": "Type any emoji",
      },
    });
    const hint = picker.createSpan({ cls: "doms-field-hint" });
    hint.setAttribute("aria-live", "polite");
    let sent = false;
    this.registerDomEvent(input, "input", () => {
      const typed = graphemes(input.value.trim()).slice(-1).join("");
      if (sent || typed === "") return;
      if (!isEmoji(typed)) {
        hint.setText("That's not an emoji");
        return;
      }
      sent = true;
      void this.options.onReact(typed);
    });
    input.focus();
  }
}
