import { Component } from "obsidian";
import { formatShortDate, isSameDate, today } from "../../data/dates";
import { draftActivities, draftDate, draftTotal, type SessionDraft } from "../../data/drafts";
import { shortAmount } from "../../data/workout";
import { textButton } from "../../ui/text-button";

export interface ProgressCardOptions {
  name: string;
  draft: SessionDraft;
  onContinue: () => void;
  onDiscard: (draft: SessionDraft) => void;
}

/**
 * A workout that was started and not logged yet, or a day that was not saved.
 *
 * It has to read as neither open nor done. Otherwise coming back to the week
 * after a set looks identical to never having started, and the honest assumption
 * is that the counting was lost. One for another day says which day, because the
 * card is the only way back to it.
 *
 * Continue is the primary action. Discard is deliberately small and separate: it
 * throws away work.
 */
export class ProgressCard extends Component {
  constructor(
    private readonly parent: HTMLElement,
    private readonly options: ProgressCardOptions,
  ) {
    super();
  }

  override onload(): void {
    const { name, draft } = this.options;
    const card = this.parent.createDiv({
      cls: "doms-slot doms-slot-open is-progress",
    });
    this.register(() => {
      card.detach();
    });

    card.createSpan({ cls: "doms-slot-name", text: name });
    card.createSpan({ cls: "doms-slot-meta", text: this.meta() });

    const actions = card.createDiv({ cls: "doms-slot-actions" });
    const resume = textButton(actions, {
      text: "Continue",
      cls: "doms-button doms-button-primary doms-button-small",
      label: `Continue ${name}`,
    });
    this.registerDomEvent(resume, "click", () => {
      this.options.onContinue();
    });
    const discard = textButton(actions, {
      text: "Discard",
      cls: "doms-button doms-button-secondary doms-button-small",
      label: `Discard ${name}`,
    });
    this.registerDomEvent(discard, "click", () => {
      this.options.onDiscard(draft);
    });
  }

  private meta(): string {
    const { draft } = this.options;
    const date = draftDate(draft);
    const amount = shortAmount(draftTotal(draft), draftActivities(draft));
    const parts = draft.day
      ? ["Not saved yet"]
      : ["In progress", ...(isSameDate(date, today()) ? [] : [formatShortDate(date)])];
    return [...parts, ...(amount ? [amount] : [])].join(" · ");
  }
}
