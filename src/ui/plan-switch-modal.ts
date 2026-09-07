import { Modal, type App } from "obsidian";
import { formatShortDate, parseIsoDate } from "../data/dates";
import type { Plan } from "../data/plans";

/**
 * What happens to your history when you change routine.
 *
 * A bare dropdown gives no warning, and the fear ("I have a year of push/pull/
 * legs, will this wreck it?") is the thing standing between a user and a split
 * that suits them better. So the switch is explained rather than just done.
 *
 * The honest answer is that nothing is rewritten: every session already records
 * the routine it was logged under, and the new split's template ids are all new,
 * so no existing note can be reinterpreted. The one real hazard is the week in
 * progress, which is what `startNextWeek` exists to avoid.
 */
export interface PlanSwitchOptions {
  from: Plan;
  to: Plan;
  /** Sessions already logged in the current week under the outgoing plan. */
  sessionsThisWeek: number;
  /** Total sessions on disk, for the reassurance line. */
  totalSessions: number;
  /** ISO date the next week begins, e.g. "2026-09-14". */
  nextWeekStartIso: string;
  /** Week key the deferred switch would take effect from. */
  nextWeekKey: string;
  /** Take effect immediately. */
  onSwitchNow: () => void | Promise<void>;
  /** Defer until `nextWeekKey`, leaving the week in progress alone. */
  onStartNextWeek: () => void | Promise<void>;
  /** Leave the plan as it was. */
  onCancel: () => void;
}

/**
 * Three ways out, not two: "switch now" and "cancel" alone would leave no
 * honest answer for the one real hazard, a week already partway logged under
 * the plan being left. Scoped under .doms-view like MotivationModal, since a
 * modal renders outside the view's DOM and would otherwise miss the accent.
 */
export class PlanSwitchModal extends Modal {
  /**
   * Sentinel so a chosen action fires exactly once. `onClose` runs on every
   * dismissal path — Escape, the built-in close button, a click outside — as
   * well as after a button already called `this.close()`, and only the former
   * case is a cancel.
   */
  private resolved = false;

  constructor(
    app: App,
    private readonly options: PlanSwitchOptions,
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl, modalEl } = this;
    modalEl.addClass("doms-view");
    modalEl.addClass("doms-plan-switch");

    const { from, to, sessionsThisWeek } = this.options;
    this.titleEl.setText(`Switch to ${to.name}?`);

    for (const paragraph of this.bodyParagraphs()) {
      contentEl.createEl("p", { text: paragraph });
    }

    const actions = contentEl.createDiv({ cls: "doms-plan-switch-actions" });
    // The recommended path leads when it matters (a week already in
    // progress) and trails when it does not (nothing logged yet to disrupt).
    const disruptive = sessionsThisWeek > 0;
    const startNext = {
      text: disruptive ? "Start next week" : `Start next week (${this.nextWeekLabel()})`,
      onClick: () => this.finish(this.options.onStartNextWeek),
    };
    const switchNow = {
      text: disruptive ? "Switch now anyway" : "Switch now",
      onClick: () => this.finish(this.options.onSwitchNow),
    };
    const [primary, secondary] = disruptive ? [startNext, switchNow] : [switchNow, startNext];

    this.button(actions, primary.text, "doms-button-primary", primary.onClick);
    this.button(actions, secondary.text, "doms-button-secondary", secondary.onClick);
    this.button(
      actions,
      `Keep ${from.name}`,
      "doms-button-secondary doms-plan-switch-cancel",
      () => this.finish(this.options.onCancel),
    );
  }

  private button(
    root: HTMLElement,
    text: string,
    cls: string,
    onClick: () => void,
  ): void {
    const button = root.createEl("button", { cls: `doms-button ${cls}`, text });
    button.type = "button";
    button.addEventListener("click", onClick);
  }

  private bodyParagraphs(): string[] {
    const { from, to, sessionsThisWeek, totalSessions } = this.options;
    const sessionsWord = (n: number) => `session${n === 1 ? "" : "s"}`;

    const paragraphs = [
      `Your ${totalSessions} logged ${sessionsWord(totalSessions)} are not touched by this. Every one already recorded the routine it was run under, and past weeks stay judged by that — not by whatever you switch to.`,
      `None of ${to.name}'s templates share an id with ${from.name}'s, so nothing already on disk gets reinterpreted either way.`,
    ];

    if (sessionsThisWeek > 0) {
      paragraphs.push(
        `You've already logged ${sessionsThisWeek} ${sessionsWord(sessionsThisWeek)} under ${from.name} this week. Switch now and the week is re-laid out under ${to.name}'s slots — those ${sessionsThisWeek} ${sessionsWord(sessionsThisWeek)} fall out of their slots and the week reads 0 of ${to.slots.length}. Nothing is deleted; it just looks like nothing happened.`,
        `Start next week instead and ${from.name} finishes the week already in progress. ${to.name} takes over ${this.nextWeekLabel()}.`,
      );
    } else {
      paragraphs.push(
        `Nothing is logged yet this week, so there is nothing for a switch to disrupt — switching now is the simpler choice. You can still wait if you would rather begin on a clean week: ${to.name} would take over ${this.nextWeekLabel()}.`,
      );
    }

    return paragraphs;
  }

  /** "Mon 14 Sep" when the ISO date parses; the raw string is a safe fallback. */
  private nextWeekLabel(): string {
    const date = parseIsoDate(this.options.nextWeekStartIso);
    return date ? formatShortDate(date) : this.options.nextWeekStartIso;
  }

  private finish(action: () => void | Promise<void>): void {
    if (this.resolved) return;
    this.resolved = true;
    this.close();
    void action();
  }

  onClose(): void {
    this.contentEl.empty();
    this.modalEl.removeClass("doms-view");
    this.modalEl.removeClass("doms-plan-switch");

    // Any dismissal that did not already go through `finish` — Escape, the
    // close button, a click outside — is a cancel.
    if (!this.resolved) {
      this.resolved = true;
      this.options.onCancel();
    }
  }
}
