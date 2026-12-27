import { Component } from "obsidian";
import { MAX_DAY_NAME, type CustomDay } from "../../data/custom-days";
import { today } from "../../data/dates";
import type { DayContents } from "../../data/day-book";
import { DAY_DRAFT_ID, draftActivities, newDraft, type SessionDraft } from "../../data/drafts";
import { nth } from "../../data/nth";
import { Picks, shortAmount, suggestDayName } from "../../data/workout";
import { textButton } from "../../ui/text-button";
import { CountGrid } from "./count-grid";
import { SheetHeader } from "./sheet-header";
import { SheetPages, type PickServices } from "./sheet-pages";

export interface DaySheetOptions {
  /** The day being changed, or null when making a new one. */
  day: CustomDay | null;
  /** One left unfinished earlier. */
  draft: SessionDraft | null;
  picking: PickServices;
  onBack: () => void;
  onDraft: (draft: SessionDraft) => void;
  onSave: (contents: DayContents, draft: SessionDraft) => Promise<void>;
}

/**
 * Making a day you repeat, or changing one.
 *
 * The same steps and the same cards as logging a custom workout, because it is
 * the same question asked about every time instead of about today. No date, and
 * nothing here reaches the log.
 */
export class DaySheet extends Component {
  private readonly picks: Picks;
  private draft: SessionDraft;
  private pages: SheetPages | null = null;
  private grid: CountGrid | null = null;
  private nameEl: HTMLInputElement | null = null;
  private saveEl: HTMLButtonElement | null = null;
  private saving = false;

  constructor(
    private readonly parent: HTMLElement,
    private readonly options: DaySheetOptions,
  ) {
    super();
    const { day, draft } = options;
    this.draft = draft ?? {
      ...newDraft(DAY_DRAFT_ID, today()),
      day: { id: day?.id ?? null, name: day?.name ?? "" },
    };
    this.picks = new Picks(
      {},
      draft
        ? { sets: draft.sets, activities: draftActivities(draft) }
        : { sets: day?.sets, activities: day?.activities },
    );
  }

  override onload(): void {
    const root = this.parent.createDiv({ cls: "doms-sheet" });
    this.register(() => {
      root.detach();
    });

    const changing = Boolean(this.draft.day?.id);
    const title = changing ? "Change day" : "New day";
    const header = new SheetHeader(root, {
      title,
      undated: true,
      onBack: () => {
        this.pages?.back();
      },
    });
    this.addChild(header);

    const host = root.createDiv({ cls: "doms-pages" });
    const count = root.createDiv({ cls: "doms-count" });
    this.renderName(count);
    this.grid = new CountGrid(count, {
      picks: this.picks,
      // A day that asks for none of something is a day without it: that is what
      // the × is for.
      min: 1,
      onChange: () => {
        this.onChanged();
      },
      onAdd: () => {
        this.pages?.addMore();
      },
      onRemove: (kind, id, label) => {
        this.pages?.remove(kind, id, label);
        this.grid?.focusAdd();
      },
    });
    this.addChild(this.grid);
    this.renderActions(count);

    const fresh = !changing && !this.options.draft;
    this.pages = new SheetPages({
      ...this.options.picking,
      root,
      host,
      header,
      count,
      picks: this.picks,
      start: [fresh ? "what" : "count"],
      guided: fresh,
      cardio: false,
      countTitle: title,
      whatTitle: title,
      onPicked: () => {
        this.grid?.draw();
        this.onChanged();
      },
      onCounting: () => {
        this.grid?.draw();
        this.paint();
      },
      onLeave: this.options.onBack,
    });
    this.addChild(this.pages);
    this.paint();
  }

  /** Optional: a day of chest, shoulders and triceps already knows it is Push. */
  private renderName(root: HTMLElement): void {
    const field = root.createEl("input", {
      cls: "doms-input",
      attr: {
        type: "text",
        autocomplete: "off",
        maxlength: String(MAX_DAY_NAME),
        "aria-label": "Name for this day. Optional.",
      },
    });
    field.value = this.draft.day?.name ?? "";
    this.nameEl = field;
    this.registerDomEvent(field, "input", () => {
      this.onChanged();
    });
  }

  private renderActions(root: HTMLElement): void {
    const bar = root.createDiv({ cls: "doms-bar doms-sheet-actions" });
    const save = textButton(bar, {
      text: "Save day",
      cls: "doms-button doms-button-primary",
    });
    this.saveEl = save;
    this.registerDomEvent(save, "click", () => {
      void this.save(save);
    });
  }

  private async save(button: HTMLButtonElement): Promise<void> {
    if (this.saving || this.picks.isEmpty) return;
    this.saving = true;
    button.disabled = true;
    button.setText("Saving…");
    try {
      await this.options.onSave(
        {
          name: (this.nameEl?.value.trim() ?? "") || this.suggested(),
          sets: this.picks.sets,
          activities: this.picks.activities,
        },
        this.draft,
      );
    } finally {
      this.saving = false;
    }
  }

  private suggested(): string {
    return suggestDayName(this.picks.extras, this.picks.names());
  }

  private onChanged(): void {
    const { picks } = this;
    this.draft = {
      ...this.draft,
      sets: picks.sets,
      added: picks.extras,
      activity: nth(picks.names(), 0) ?? "",
      day: { id: this.draft.day?.id ?? null, name: this.nameEl?.value.trim() ?? "" },
      updatedAt: Date.now(),
    };
    if (picks.names().length > 0) this.draft.activities = picks.activities;
    else delete this.draft.activities;
    this.options.onDraft(this.draft);
    this.paint();
  }

  private paint(): void {
    const { picks } = this;
    this.nameEl?.setAttribute("placeholder", this.suggested() || "Name this day");
    if (!this.saveEl || this.saving) return;
    const amount = shortAmount(picks.setTotal, picks.activities);
    this.saveEl.disabled = picks.isEmpty;
    this.saveEl.setText(amount ? `Save day · ${amount}` : "Save day");
  }

  override onunload(): void {
    this.pages = null;
    this.grid = null;
    this.nameEl = null;
    this.saveEl = null;
  }
}
