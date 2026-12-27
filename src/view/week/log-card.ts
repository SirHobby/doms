import { Component } from "obsidian";
import { renderIcon } from "../../ui/icon";

/**
 * "Log a custom workout": the way to log anything the plan did not prescribe,
 * and the last thing on the page on every routine.
 *
 * There used to be two of these, one for sets and one for a hike or a game, and
 * someone who had done both had to log it as two workouts. What kind it was is
 * now the first question inside, not a choice between doors.
 */
export class LogCard extends Component {
  constructor(
    private readonly parent: HTMLElement,
    private readonly onOpen: () => void,
  ) {
    super();
  }

  override onload(): void {
    const card = this.parent.createEl("button", { cls: "doms-log-card" });
    card.type = "button";
    this.register(() => {
      card.detach();
    });
    renderIcon(card, "add");
    const words = card.createSpan({ cls: "doms-check-text" });
    words.createSpan({ cls: "doms-bonus-title", text: "Log a custom workout" });
    words.createSpan({ cls: "doms-bonus-hint", text: "Lifting, a sport, or both" });
    this.registerDomEvent(card, "click", this.onOpen);
  }
}
