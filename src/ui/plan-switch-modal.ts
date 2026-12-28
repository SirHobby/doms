import { Modal, type App } from "obsidian";
import { formatShortDate, parseIsoDate } from "../data/dates";
import type { Plan } from "../data/plans";
import { wearTheme } from "./theme";

/**
 * What happens to your history when you change routine.
 *
 * A bare dropdown gives no warning, and the fear ("I have a year of push/pull/
 * legs, will this wreck it?") is the thing standing between a user and a split
 * that suits them better. So the switch is explained rather than just done.
 *
 * The honest answer is that nothing is rewritten: every session already records
 * the routine it was logged under, and each past week is judged under that plan
 * rather than the new one. The one real hazard is the week in progress, which
 * is what `startNextWeek` exists to avoid.
 *
 * An earlier draft of this copy promised that no template id is shared between
 * routines. That is not true and never was: "cardio" is in most of them. It
 * changes nothing about the guarantee, but a reassurance a user can disprove is
 * worse than no reassurance, so the claim is gone.
 */
export interface PlanSwitchOptions {
  from: Plan;
  to: Plan;
  /** Sessions already logged in the current week under the outgoing plan. */
  sessionsThisWeek: number;
  /** Days the current week asks for, which an immediate switch leaves alone. */
  targetThisWeek: number;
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
    wearTheme(modalEl);
    modalEl.addClass("doms-plan-switch");

    const { from, to, sessionsThisWeek } = this.options;
    this.titleEl.setText(`Switch to ${to.name}?`);

    const points = contentEl.createEl("ul", { cls: "doms-plan-switch-points" });
    for (const point of this.bodyPoints()) {
      points.createEl("li", { text: point });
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

  /**
   * One short line per fact. This was four paragraphs of reassurance, which is
   * the wrong shape for a decision: the reader is looking for what happens to
   * their history, not for an essay about it.
   */
  private bodyPoints(): string[] {
    const { from, to, sessionsThisWeek, targetThisWeek, totalSessions } = this.options;
    const sessionsWord = (n: number) => `session${n === 1 ? "" : "s"}`;

    const points = [
      `Your ${totalSessions} logged ${sessionsWord(totalSessions)} stay exactly as they are.`,
      `Past weeks are still judged by the routine they were logged under.`,
      `Nothing is renamed, moved or recounted.`,
    ];

    if (sessionsThisWeek > 0) {
      points.push(
        `${sessionsThisWeek} ${sessionsWord(sessionsThisWeek)} logged this week under ${from.name}.`,
        `Switch now and every day you trained this week still counts.`,
        `This week keeps its ${targetThisWeek} day target until most of its workouts are logged under ${to.name}.`,
        `Start next week and ${to.name} takes over ${this.nextWeekLabel()}.`,
      );
    } else {
      points.push(
        `Nothing is logged this week, so a switch disrupts nothing.`,
        `Start next week instead to begin clean on ${this.nextWeekLabel()}.`,
      );
    }

    return points;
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
