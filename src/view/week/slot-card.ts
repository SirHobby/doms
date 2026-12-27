import { Component } from "obsidian";
import type { SessionDraft } from "../../data/drafts";
import { templateTotal, type Template } from "../../data/templates";
import type { SlotState } from "../../data/types";
import { shortAmount } from "../../data/workout";
import { ProgressCard } from "./progress-card";
import { renderDoneRow } from "./session-meta";

export interface SlotCardOptions {
  slot: SlotState;
  template: Template | null;
  /** Copy for the time pressure nudge, when this is the suggested slot. */
  nudge: string | null;
  /** A session counted but not yet logged, if the user walked away mid-workout. */
  draft?: SessionDraft | null;
  onOpen: (templateId: string) => void;
  onDiscard: (draft: SessionDraft) => void;
}

/**
 * One of the required slots. Completed slots collapse to a single line with the
 * day and set total (spec §4.1) — the decision is already made, so it stops
 * taking up space. A slot with a draft against it is a `ProgressCard`.
 */
export class SlotCard extends Component {
  constructor(
    private readonly parent: HTMLElement,
    private readonly options: SlotCardOptions,
  ) {
    super();
  }

  override onload(): void {
    const { slot, draft, template, nudge, onOpen, onDiscard } = this.options;
    const open = () => {
      onOpen(slot.templateId);
    };

    if (slot.done && slot.session) {
      const row = renderDoneRow(this.parent, {
        mark: "✓",
        name: slot.name,
        session: slot.session,
      });
      this.register(() => {
        row.detach();
      });
    } else if (draft) {
      this.addChild(
        new ProgressCard(this.parent, { name: slot.name, draft, onContinue: open, onDiscard }),
      );
    } else {
      this.addChild(new OpenCard(this.parent, { name: slot.name, template, nudge, onOpen: open }));
    }
  }
}

export interface OpenCardOptions {
  name: string;
  template: Template | null;
  nudge?: string | null;
  onOpen: () => void;
}

/**
 * A workout you can start: its name, how much it is, and nothing else. Used for
 * prescribed slots, saved days and ready-made ones, which all work the same.
 */
export class OpenCard extends Component {
  constructor(
    private readonly parent: HTMLElement,
    private readonly options: OpenCardOptions,
  ) {
    super();
  }

  override onload(): void {
    const { name, template, nudge = null, onOpen } = this.options;
    const card = this.parent.createEl("button", { cls: "doms-slot doms-slot-open" });
    card.type = "button";
    card.toggleClass("is-suggested", nudge !== null);
    this.register(() => {
      card.detach();
    });

    card.createSpan({ cls: "doms-slot-name", text: name });
    const amount = template
      ? shortAmount(templateTotal(template), template.activities)
      : "";
    if (amount) card.createSpan({ cls: "doms-slot-meta", text: amount });
    if (nudge) card.createSpan({ cls: "doms-slot-nudge", text: nudge });

    this.registerDomEvent(card, "click", onOpen);
  }
}
