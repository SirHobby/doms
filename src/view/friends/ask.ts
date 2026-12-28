import { Modal } from "obsidian";
import type { FriendsPage } from "./page";
import { wearTheme } from "../../ui/theme";

export interface Choice {
  label: string;
  /** What it does, for when the label is not the whole story. */
  detail?: string;
  danger?: boolean;
  act: () => void | Promise<void>;
}

export interface Question {
  title: string;
  /** Each line is its own paragraph. */
  body?: readonly string[];
  choices: readonly Choice[];
  /** What saying no is called, when "Cancel" would not be clear. */
  cancel?: string;
}

/** The second half of a double tap lands on whatever has just opened under it. */
const DEAF_FOR_MS = 350;

/**
 * One question with an answer or two, and a way out.
 *
 * What opens when a button does more than one thing, so the screens carry one
 * button each instead of a row of small ones.
 */
export class Ask extends Modal {
  constructor(
    private readonly page: Pick<FriendsPage, "plugin" | "taps">,
    private readonly question: Question,
  ) {
    super(page.plugin.app);
  }

  override onOpen(): void {
    const { title, body = [], choices, cancel = "Cancel" } = this.question;
    // The variables are on .doms-view, and a modal is outside it.
    this.modalEl.addClass("doms-view", "doms-ask");
    wearTheme(this.modalEl);
    this.titleEl.setText(title);
    for (const line of body) this.contentEl.createEl("p", { text: line });

    const openedAt = Date.now();
    const list = this.contentEl.createDiv({ cls: "doms-ask-choices" });
    const add = (choice: Choice, cls: string) => {
      const el = list.createEl("button", { cls: `doms-button ${cls}` });
      el.type = "button";
      el.createDiv({ cls: "doms-ask-label", text: choice.label });
      if (choice.detail !== undefined) {
        el.createDiv({ cls: "doms-ask-detail", text: choice.detail });
      }
      el.addEventListener("click", () => {
        if (Date.now() - openedAt < DEAF_FOR_MS) return;
        // Closed first, and the page waits a moment, so a second tap falls on
        // nothing.
        this.page.taps.settle();
        this.close();
        void choice.act();
      });
    };
    for (const choice of choices) {
      add(choice, choice.danger ? "doms-button-danger" : "");
    }
    add({ label: cancel, act: () => undefined }, "doms-button-secondary");
  }

  override onClose(): void {
    this.contentEl.empty();
  }
}
