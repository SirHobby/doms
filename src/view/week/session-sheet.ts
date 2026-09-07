import { Component, type App } from "obsidian";
import { formatIsoDate, today, type CivilDate, type WeekDay } from "../../data/dates";
import { muscleLabel, type MuscleGroup } from "../../data/muscles";
import type { SessionDraft } from "../../data/drafts";
import { draftDate, keyOf, newDraft } from "../../data/drafts";
import { CUSTOM_TEMPLATE_ID, type Template } from "../../data/templates";
import {
  findMainLift,
  sumSets,
  templateSetsWithLifts,
} from "../../data/templates";
import type { LiftEntry } from "../../data/lifts";
import type { LiftSets } from "../../data/types";
import type { WeightUnit } from "../../settings/units";
import { LiftCard } from "./lift-card";
import { MusclePickerModal } from "../../ui/muscle-picker-modal";
import { SheetHeader } from "./sheet-header";
import { Stepper } from "./stepper";

export interface SessionSheetOptions {
  template: Template;
  /** For the date picker the header opens. */
  app: App;
  weekStart: WeekDay;
  /** Seeds the header when the flow already chose a day. */
  date?: CivilDate;
  /** An in-progress session to pick back up, if there is one. */
  draft?: SessionDraft | null;
  onBack: () => void;
  /**
   * Fires on every edit. The sheet holds nothing on disk, so this is what makes
   * a half-counted workout survive leaving the view.
   */
  onDraft?: (draft: SessionDraft, previousKey: string) => void;
  /** Unit new lift weights are recorded in. */
  unit: WeightUnit;
  /**
   * The last time a lift was trained before `date`. Resolved on demand so a
   * backdated sheet compares against the workout that actually preceded it.
   */
  lastLift: (liftId: string, date: CivilDate) => LiftEntry | null;
  onCommit: (
    sets: Record<MuscleGroup, number>,
    note: string,
    date: CivilDate,
    lifts: LiftSets,
  ) => Promise<void>;
}

/**
 * The session sheet (spec §4.2).
 *
 * Nothing is written to the *log* until "Log as planned" is pressed. That is
 * what makes cancel and undo trivial, and it means one celebration per gym visit
 * rather than one per rack.
 *
 * Counting, though, is saved continuously. The two are not in tension: a draft
 * is plugin state that produces no note, no week credit and no stats, so undo
 * stays a single file deletion — while walking away mid-session, which is the
 * normal way this screen gets used, no longer costs you the workout.
 */
export class SessionSheet extends Component {
  /** What the user has actually counted. Starts at zero for every group. */
  private readonly sets: Record<MuscleGroup, number>;
  /** What the template suggests, shown as a per-group goal. */
  private readonly goals: Record<MuscleGroup, number>;
  private totalEl: HTMLElement | null = null;
  private commitEl: HTMLButtonElement | null = null;
  private noteEl: HTMLTextAreaElement | null = null;
  private header: SheetHeader | null = null;
  private committing = false;

  /** Where added rows mount: before the "+" card, after the planned ones. */
  private listEl: HTMLElement | null = null;
  private addEl: HTMLElement | null = null;
  /** Body parts the user added to this session, and their stepper. */
  private readonly extras = new Map<MuscleGroup, Stepper>();

  /** The draft being written to. Its key moves if the date changes. */
  private draft: SessionDraft;

  /**
   * A workout the plan never prescribed: no goals, no "log as planned" fast
   * path, and the body part list starts empty.
   */
  private readonly isCustom: boolean;
  /** One card per main lift this template tracks. Empty on every other day. */
  private readonly liftCards = new Map<string, LiftCard>();

  constructor(
    private readonly parent: HTMLElement,
    private readonly options: SessionSheetOptions,
  ) {
    super();
    this.isCustom = options.template.id === CUSTOM_TEMPLATE_ID;
    this.goals = { ...options.template.sets };

    const draft = options.draft;
    this.draft = draft
      ? { ...draft, sets: { ...draft.sets }, lifts: { ...draft.lifts } }
      : newDraft(options.template.id, options.date ?? today());

    // Count up during the session rather than editing a pre-filled plan down.
    // A restored draft brings back both the planned rows and any body parts the
    // user added before they walked away.
    this.sets = Object.fromEntries(
      Object.keys(this.goals).map((muscle) => [muscle, 0]),
    );
    for (const [muscle, count] of Object.entries(this.draft.sets)) {
      this.sets[muscle] = count;
    }
  }

  onload(): void {
    const root = this.parent.createDiv({ cls: "doms-sheet" });
    this.register(() => root.detach());

    this.renderHeader(root);
    this.renderPrompt(root);
    this.renderLiftCards(root);

    const list = root.createDiv({ cls: "doms-sheet-list" });
    this.listEl = list;

    // Restored extras have to render as extras — removable, no goal — even
    // though they are indistinguishable from planned rows in `sets`.
    const planned = new Set(Object.keys(this.goals));

    for (const muscle of planned) {
      this.addChild(
        new Stepper(list, {
          label: muscleLabel(muscle),
          value: this.sets[muscle] ?? 0,
          goal: this.goals[muscle],
          onChange: (value) => {
            this.sets[muscle] = value;
            this.onChanged();
          },
        }),
      );
    }

    this.renderAddCard(list);

    for (const muscle of Object.keys(this.sets)) {
      if (!planned.has(muscle)) this.mountExtra(muscle);
    }

    this.totalEl = root.createDiv({ cls: "doms-sheet-total" });

    this.renderNote(root);
    this.renderActions(root);
    this.paintTotal();
  }

  /**
   * A line for a template that prescribes nothing, so an empty sheet reads as
   * intended rather than as something that failed to load.
   */
  private renderPrompt(root: HTMLElement): void {
    const prompt = this.options.template.blankPrompt;
    if (!prompt) return;
    root.createDiv({ cls: "doms-blank-prompt", text: prompt });
  }

  /** One card per main lift this template tracks. A no-op on every other day. */
  private renderLiftCards(root: HTMLElement): void {
    const lifts = this.options.template.lifts;
    if (!lifts || lifts.length === 0) return;

    const wrap = root.createDiv({ cls: "doms-sheet-lifts" });
    const date = this.header?.value ?? this.options.date ?? today();

    for (const entry of lifts) {
      const lift = findMainLift(entry.id);
      if (!lift) continue; // Templates are trusted data, but never crash a sheet.
      const card = new LiftCard(wrap, {
        lift,
        goal: entry.sets,
        last: this.options.lastLift(entry.id, date),
        unit: this.options.unit,
        // Bar weights entered before the sheet was closed. Restoring them is
        // the whole point of a draft on a lift day.
        initial: this.draft.lifts[entry.id],
        onChange: () => this.onChanged(),
      });
      this.liftCards.set(entry.id, card);
      this.addChild(card);
    }
  }

  /** Weight per set for each lift that had anything logged against it. */
  private liftValues(): LiftSets {
    const out: LiftSets = {};
    for (const [id, card] of this.liftCards) {
      const weights = card.value;
      if (weights.length > 0) out[id] = weights;
    }
    return out;
  }

  /** Sets logged on lift cards — real sets, so the total has to count them. */
  private liftSetCount(): number {
    let total = 0;
    for (const card of this.liftCards.values()) total += card.value.length;
    return total;
  }

  /**
   * The "+" at the end of the list.
   *
   * Training something the session does not list is normal — abs after push
   * day, a warmup, grip work — and without this there was nowhere to put it,
   * so it either went unlogged or got mashed into an unrelated group.
   */
  private renderAddCard(list: HTMLElement): void {
    const add = list.createEl("button", { cls: "doms-stepper-add" });
    add.type = "button";
    add.setText("+");
    add.setAttribute("aria-label", "Add another body part");
    this.addEl = add;

    this.registerDomEvent(add, "click", () => {
      new MusclePickerModal(this.options.app, {
        // Everything already on the sheet, planned or added.
        exclude: new Set(Object.keys(this.sets)),
        onPick: (muscle) => this.addMuscle(muscle.id),
      }).open();
    });
  }

  private addMuscle(muscle: MuscleGroup): void {
    if (muscle in this.sets || !this.listEl) return;

    this.sets[muscle] = 0;
    this.mountExtra(muscle);
    this.onChanged();
  }

  /** Renders one user-added row and keeps the "+" last in the list. */
  private mountExtra(muscle: MuscleGroup): void {
    if (!this.listEl) return;

    // No goal: the plan never asked for this, so there is nothing to be short
    // of. It still counts toward the weekly bar if the group is a tracked one.
    const stepper = new Stepper(this.listEl, {
      label: muscleLabel(muscle),
      value: this.sets[muscle] ?? 0,
      onRemove: () => this.removeMuscle(muscle),
      onChange: (value) => {
        this.sets[muscle] = value;
        this.onChanged();
      },
    });
    this.addChild(stepper);
    this.extras.set(muscle, stepper);

    // Keep the "+" last, so the list always ends with the way to extend it.
    if (this.addEl) this.listEl.appendChild(this.addEl);
  }

  private removeMuscle(muscle: MuscleGroup): void {
    const stepper = this.extras.get(muscle);
    if (!stepper) return;

    this.removeChild(stepper);
    this.extras.delete(muscle);
    delete this.sets[muscle];
    this.onChanged();
  }

  private renderHeader(root: HTMLElement): void {
    this.header = new SheetHeader(root, {
      title: this.options.template.name,
      app: this.options.app,
      weekStart: this.options.weekStart,
      date: draftDate(this.draft),
      onBack: () => this.options.onBack(),
      onDateChange: (date) => this.onDateChanged(date),
    });
    this.addChild(this.header);
  }

  /** The draft follows the day it is for, rather than staying under the old key. */
  private onDateChanged(date: CivilDate): void {
    const previousKey = keyOf(this.draft);
    this.draft.dateIso = formatIsoDate(date);
    this.emitDraft(previousKey);

    // A lift card's history line is relative to the sheet's date, so a
    // backdate has to re-resolve it or the line quietly goes stale. Only the
    // line changes; sets already entered are left alone.
    for (const [id, card] of this.liftCards) {
      card.setLast(this.options.lastLift(id, date));
    }
  }

  private renderNote(root: HTMLElement): void {
    const wrapper = root.createDiv({ cls: "doms-sheet-note" });

    const toggle = wrapper.createEl("button", {
      cls: "doms-button doms-button-secondary",
      text: "Add a note about today",
    });
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", "false");

    const open = () => {
      const field = wrapper.createEl("textarea", {
        cls: "doms-sheet-textarea",
        attr: {
          rows: "3",
          placeholder: "Felt strong. Knee twinge on the last set.",
          "aria-label": "Note about today",
        },
      });
      field.value = this.draft.note;
      this.noteEl = field;
      toggle.setAttribute("aria-expanded", "true");
      toggle.detach();
      this.registerDomEvent(field, "input", () => this.onChanged());
      return field;
    };

    // A restored note is the whole reason to reopen the field unprompted:
    // hiding typed text behind a button reads as having lost it.
    if (this.draft.note) open();

    this.registerDomEvent(toggle, "click", () => {
      if (this.noteEl) {
        this.noteEl.focus();
        return;
      }
      open().focus();
    });
  }

  private renderActions(root: HTMLElement): void {
    const actions = root.createDiv({ cls: "doms-sheet-actions" });

    const commit = actions.createEl("button", {
      cls: "doms-button doms-button-primary",
      text: "Log as planned",
    });
    commit.type = "button";
    this.commitEl = commit;

    this.registerDomEvent(commit, "click", async () => {
      // A double tap on a slow vault would otherwise write two notes.
      if (this.committing) return;
      this.committing = true;
      commit.disabled = true;
      commit.setText("Logging…");

      try {
        await this.options.onCommit(
          this.payload(),
          this.noteEl?.value.trim() ?? "",
          this.header?.value ?? today(),
          this.liftValues(),
        );
      } finally {
        this.committing = false;
      }
    });
  }

  /**
   * What gets logged. Nothing counted means "I did the plan" — the one-tap fast
   * path — except on a custom workout, which has no plan to fall back on.
   */
  private payload(): Record<MuscleGroup, number> {
    if (this.isCustom || sumSets(this.sets) > 0) return { ...this.sets };

    // Lift sets logged but no accessory counted: pass the accessory goals only.
    // The store folds the real lift sets in, so passing the folded goals here
    // would count them twice.
    if (this.liftSetCount() > 0) return { ...this.goals };

    // Nothing touched at all. "Log as planned" on a bench day has to mean the
    // whole plan, which is five bench sets plus the accessories — logging only
    // the accessories would under-record the day by exactly the lift, and since
    // the weekly band is derived from the folded count, every bench day logged
    // this way would read as a chest shortfall.
    return templateSetsWithLifts(this.options.template);
  }

  /** Records the edit, then repaints the total and the button. */
  private onChanged(): void {
    this.draft.sets = { ...this.sets };
    this.draft.lifts = this.liftValues();
    this.draft.note = this.noteEl?.value ?? "";
    this.draft.updatedAt = Date.now();
    this.emitDraft(keyOf(this.draft));
    this.paintTotal();
  }

  private emitDraft(previousKey: string): void {
    this.options.onDraft?.(
      { ...this.draft, sets: { ...this.sets }, lifts: this.liftValues() },
      previousKey,
    );
  }

  private paintTotal(): void {
    // Lift sets are real sets, and the goal they are compared against has to
    // include the lift or a completed lift day reads as a shortfall.
    const total = sumSets(this.sets) + this.liftSetCount();
    const goal = sumSets(templateSetsWithLifts(this.options.template));

    this.totalEl?.setText(
      goal > 0
        ? `${total} of ${goal} sets`
        : `${total} ${total === 1 ? "set" : "sets"}`,
    );
    this.totalEl?.toggleClass("is-met", total >= goal && goal > 0);

    // Untouched, the button logs the plan. Once you have counted anything, it
    // logs what you counted. A custom workout can only ever log what you counted,
    // so it stays disabled until there is something to log.
    if (this.commitEl && !this.committing) {
      this.commitEl.disabled = this.isCustom && total === 0;
      this.commitEl.setText(
        total === 0 && !this.isCustom
          ? "Log as planned"
          : `Log ${total} ${total === 1 ? "set" : "sets"}`,
      );
    }
  }
}
