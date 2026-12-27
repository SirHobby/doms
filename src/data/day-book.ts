/**
 * Adding, changing, copying, moving and deleting saved days.
 *
 * Four different buttons make a new day. They all end up in `insert`, because
 * the id it hands out has to be one no note has ever used.
 */

import {
  freeDayName,
  makeDayId,
  MAX_DAY_NAME,
  type CustomDay,
} from "./custom-days";
import type { DraftMap, SessionDraft } from "./drafts";
import { nth } from "./nth";
import type { Template } from "./templates";
import type { ActivityTimes, SetCounts } from "./workout";

/** What this needs from the plugin. */
export interface DayHost {
  readonly settings: { customDays: CustomDay[] };
  drafts: DraftMap;
  readonly data: {
    readonly templates: readonly Template[];
    readonly store: { templateIdsInUse(): Promise<Set<string>> };
  };
  persistSettings(): Promise<void>;
}

/** What a day is made of, before it has an id. */
export interface DayContents {
  name: string;
  sets: SetCounts;
  activities?: ActivityTimes;
}

export class DayBook {
  constructor(private readonly host: DayHost) {}

  get days(): readonly CustomDay[] {
    return this.host.settings.customDays;
  }

  /** At the end of the list, under a name nothing else has. */
  add(contents: DayContents): Promise<CustomDay> {
    return this.insert(contents, () => this.days.length);
  }

  /** Right below the one it was copied from. */
  duplicate(day: CustomDay): Promise<CustomDay> {
    return this.insert(day, () => this.days.findIndex(({ id }) => id === day.id) + 1);
  }

  /** The id stays, so workouts already logged under it still find their day. */
  async update(id: string, contents: DayContents): Promise<void> {
    this.save(this.days.map((day) => (day.id === id ? { id, ...tidy(contents) } : day)));
    await this.host.persistSettings();
  }

  async rename(day: CustomDay, name: string): Promise<void> {
    await this.update(day.id, { ...day, name });
  }

  async move(id: string, by: 1 | -1): Promise<void> {
    const days = [...this.days];
    const from = days.findIndex((day) => day.id === id);
    const to = from + by;
    const day = nth(days.splice(from, 1), 0);
    if (!day || to < 0 || to > days.length) return;
    days.splice(to, 0, day);
    this.save(days);
    await this.host.persistSettings();
  }

  /**
   * Deletes a day and anything half finished on it, and returns the way back.
   * Undo restores the same id in the same place, not a new day that looks alike.
   */
  async remove(day: CustomDay): Promise<() => Promise<void>> {
    const at = this.days.findIndex(({ id }) => id === day.id);
    const belongs = (draft: SessionDraft) =>
      draft.templateId === day.id || draft.day?.id === day.id;
    const entries = Object.entries(this.host.drafts);
    const lost = entries.filter(([, draft]) => belongs(draft));

    this.save(this.days.filter(({ id }) => id !== day.id));
    this.host.drafts = Object.fromEntries(entries.filter(([, draft]) => !belongs(draft)));
    await this.host.persistSettings();

    return async () => {
      if (this.days.some(({ id }) => id === day.id)) return;
      this.save([...this.days.slice(0, at), day, ...this.days.slice(at)]);
      this.host.drafts = { ...Object.fromEntries(lost), ...this.host.drafts };
      await this.host.persistSettings();
    };
  }

  private async insert(contents: DayContents, at: () => number): Promise<CustomDay> {
    const inNotes = await this.host.data.store.templateIdsInUse();
    // Nothing is awaited from here to the save, so two taps in a row cannot both
    // be handed the same id.
    const { templates } = this.host.data;
    const taken = new Set([
      ...inNotes,
      ...templates.map(({ id }) => id),
      ...Object.values(this.host.drafts).map(({ templateId }) => templateId),
    ]);
    const name = freeDayName(contents.name, this.days);
    const day: CustomDay = { id: makeDayId(name, taken), ...tidy({ ...contents, name }) };
    const index = at();
    this.save([...this.days.slice(0, index), day, ...this.days.slice(index)]);
    await this.host.persistSettings();
    return day;
  }

  private save(days: CustomDay[]): void {
    this.host.settings.customDays = days;
  }
}

/** Copies the contents, so editing one day can never reach into another. */
function tidy({ name, sets, activities }: DayContents): Omit<CustomDay, "id"> {
  const active = activities && Object.keys(activities).length > 0;
  return {
    name: name.trim().slice(0, MAX_DAY_NAME),
    sets: { ...sets },
    ...(active ? { activities: { ...activities } } : {}),
  };
}
