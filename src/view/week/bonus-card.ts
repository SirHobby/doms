import { Component } from "obsidian";
import { DAY_NAMES, dayOfWeek } from "../../data/dates";
import type { Template } from "../../data/templates";
import type { SessionRecord } from "../../data/types";
import { countSets } from "../../data/muscles";

export interface BonusCardOptions {
  unlocked: boolean;
  templates: readonly Template[];
  /** Sessions already logged this week that fill no slot. */
  existing: readonly SessionRecord[];
  /** What to call one of them. */
  nameOf: (session: SessionRecord) => string;
  onOpen: (templateId: string) => void;
}

/**
 * The bonus affordance (spec §4.1): one item, not another requirement, hidden
 * until the week is complete or every slot is filled.
 *
 * Sessions that fill no slot can exist while it is still locked: a rehab day in
 * place of push, or a second push. The *button* stays locked, but they are
 * always shown, since hiding a session the user logged would look like data
 * loss. They go by their own name, not "Bonus session": the day behind one may
 * be a day the week needed.
 */
export class BonusCard extends Component {
  constructor(
    private readonly parent: HTMLElement,
    private readonly options: BonusCardOptions,
  ) {
    super();
  }

  onload(): void {
    const root = this.parent.createDiv({ cls: "doms-bonus" });
    this.register(() => root.detach());

    for (const session of this.options.existing) {
      const day = DAY_NAMES[dayOfWeek(session.date)];
      const row = root.createDiv({ cls: "doms-slot doms-slot-done" });
      row.createSpan({ cls: "doms-slot-check", text: "★" });
      row.createSpan({
        cls: "doms-slot-name",
        text: this.options.nameOf(session),
      });
      row.createSpan({
        cls: "doms-slot-meta",
        text: `${day} · ${countSets(session.totalSets)}`,
      });
    }

    if (this.options.unlocked) this.renderUnlocked(root);
    else this.renderLocked(root);
  }

  private renderLocked(root: HTMLElement): void {
    const card = root.createDiv({ cls: "doms-bonus-card is-locked" });
    card.createSpan({ cls: "doms-bonus-title", text: "Bonus session" });
    card.createSpan({
      cls: "doms-bonus-hint",
      text: "Unlocks when your week is complete",
    });
  }

  /**
   * Names what is actually on offer rather than assuming push/pull/legs, since
   * the bonus list is whatever gym work the active plan does not already ask
   * for — which on the powerlifting split is a different set entirely.
   */
  private hint(): string {
    const names = this.options.templates.map((t) => t.name);
    if (names.length === 0) return "Anything extra";
    if (names.length <= 3) {
      return names.length === 1
        ? names[0]
        : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;
    }
    return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
  }

  private renderUnlocked(root: HTMLElement): void {
    const card = root.createEl("button", { cls: "doms-bonus-card" });
    card.type = "button";
    card.setAttribute("aria-expanded", "false");
    card.createSpan({ cls: "doms-bonus-title", text: "Bonus session" });
    card.createSpan({ cls: "doms-bonus-hint", text: this.hint() });

    this.registerDomEvent(card, "click", () => {
      card.setAttribute("aria-expanded", "true");
      card.detach();
      this.renderPicker(root);
    });
  }

  private renderPicker(root: HTMLElement): void {
    const picker = root.createDiv({ cls: "doms-bonus-picker" });

    for (const template of this.options.templates) {
      const option = picker.createEl("button", {
        cls: "doms-bonus-option",
        text: template.name,
      });
      option.type = "button";
      this.registerDomEvent(option, "click", () =>
        this.options.onOpen(template.id),
      );
    }
  }
}
