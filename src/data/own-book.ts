/**
 * Adding, renaming and deleting the user's own body parts and activities.
 *
 * Every way in comes through here, whether it was typed into the search or into
 * the list itself, so there is one set of rules about what can be added.
 */

import { sameActivity } from "./activities";
import {
  catalogue,
  checkName,
  findItem,
  fold,
  MAX_ITEM_NAME,
  sentenceCase,
  tidyName,
  type Item,
  type Kind,
} from "./catalogue";
import type { CustomDay } from "./custom-days";
import type { DraftMap } from "./drafts";
import { LEGACY_BACK } from "./muscles";
import { nth } from "./nth";
import type { OwnEntry } from "./own";
import type { SessionRecord } from "./types";

/** What this needs from the plugin. */
export interface OwnHost {
  readonly settings: {
    customParts: OwnEntry[];
    customActivities: OwnEntry[];
    customDays: CustomDay[];
  };
  drafts: DraftMap;
  readonly data: { sessions(): readonly SessionRecord[] };
  persistSettings(): Promise<void>;
}

export type OwnResult = { item: Item } | { error: string };

export class OwnBook {
  constructor(private readonly host: OwnHost) {}

  async add(kind: Kind, raw: string): Promise<OwnResult> {
    const check = checkName(raw);
    if (!check.ok) return { error: check.error };

    const entry = { id: idFor(kind, check.name), label: check.name };
    this.save(kind, [...this.list(kind), entry]);
    await this.host.persistSettings();
    return this.result(kind, entry.id);
  }

  /**
   * A new label, always. A new id only while nothing has been logged under the
   * old one, so a typo caught in time does not live on in every note, and one
   * caught too late does not cut its history in two.
   */
  async rename(item: Item, raw: string): Promise<OwnResult> {
    const check = checkName(raw, item);
    if (!check.ok) return { error: check.error };

    const { kind, id } = item;
    const next = this.isLogged(item) ? id : idFor(kind, check.name);
    this.save(
      kind,
      this.list(kind).map((entry) =>
        entry.id === id ? { id: next, label: check.name } : entry,
      ),
    );
    if (next !== id) this.replaceId(kind, id, next);
    await this.host.persistSettings();
    return this.result(kind, next);
  }

  /** Takes it off the list and nothing else. Returns the way back. */
  async remove(item: Item): Promise<() => Promise<void>> {
    const { kind, id } = item;
    const before = this.list(kind);
    const at = before.findIndex((entry) => entry.id === id);
    const gone = nth(before, at);
    this.save(kind, before.filter((entry) => entry.id !== id));
    await this.host.persistSettings();

    return async () => {
      const now = this.list(kind);
      if (!gone || now.some((entry) => entry.id === id)) return;
      this.save(kind, [...now.slice(0, at), gone, ...now.slice(at)]);
      await this.host.persistSettings();
    };
  }

  isLogged({ kind, id }: Item): boolean {
    return this.host.data.sessions().some((session) =>
      kind === "part"
        ? id in session.sets
        : [session.activity ?? "", ...(session.activities ?? []).map((a) => a.name)]
            .some((name) => sameActivity(name, id)),
    );
  }

  private list(kind: Kind): OwnEntry[] {
    const { settings } = this.host;
    return kind === "part" ? settings.customParts : settings.customActivities;
  }

  private save(kind: Kind, entries: OwnEntry[]): void {
    const { settings } = this.host;
    if (kind === "part") settings.customParts = entries;
    else settings.customActivities = entries;
  }

  private result(kind: Kind, id: string): OwnResult {
    const item = findItem(kind, id);
    return item ? { item } : { error: "That could not be saved." };
  }

  /** Saved days and unfinished workouts follow the new id. */
  private replaceId(kind: Kind, from: string, to: string): void {
    const swap = (counts: Record<string, number>): Record<string, number> =>
      Object.fromEntries(
        Object.entries(counts).map(([id, count]) => [id === from ? to : id, count]),
      );
    const { settings, drafts } = this.host;
    settings.customDays = settings.customDays.map((day) =>
      kind === "part"
        ? { ...day, sets: swap(day.sets) }
        : day.activities
          ? { ...day, activities: swap(day.activities) }
          : day,
    );
    this.host.drafts = Object.fromEntries(
      Object.entries(drafts).map(([key, draft]) => [
        key,
        kind === "part"
          ? {
              ...draft,
              sets: swap(draft.sets),
              ...(draft.added
                ? { added: draft.added.map((id) => (id === from ? to : id)) }
                : {}),
            }
          : {
              ...draft,
              activity: draft.activity === from ? to : draft.activity,
              ...(draft.activities ? { activities: swap(draft.activities) } : {}),
            },
      ]),
    );
  }
}

/** Body part ids are lowercase in every note. An activity is written as it reads. */
function idFor(kind: Kind, name: string): string {
  return kind === "part" ? name.toLowerCase() : name;
}

/**
 * The user's own entries, from data.json. A later version may bring a body part
 * the user had already added under the same id: the built-in one wins and their
 * notes carry on under it. A name that is taken falls back to the id, so there
 * are never two things on the list called the same.
 */
export function normalizeOwn(raw: unknown, kind: Kind): OwnEntry[] {
  if (!Array.isArray(raw)) return [];

  const listed = catalogue(kind);
  const ids = new Set(listed.map((item) => fold(item.id)));
  const names = new Set(listed.map((item) => fold(item.label)));
  const out: OwnEntry[] = [];

  for (const value of raw) {
    if (!value || typeof value !== "object") continue;
    const data = value as Record<string, unknown>;
    if (typeof data.id !== "string" || !/\p{L}/u.test(data.id)) continue;

    const id = kind === "part" ? data.id.trim().toLowerCase() : data.id.trim();
    if (ids.has(fold(id)) || fold(id) === LEGACY_BACK || id.toLowerCase() in {}) continue;

    const label = typeof data.label === "string" ? tidyName(data.label) : "";
    const free = /\p{L}/u.test(label) && !names.has(fold(label));
    const name = free ? label : sentenceCase(id).slice(0, MAX_ITEM_NAME);
    ids.add(fold(id));
    names.add(fold(name));
    out.push({ id, label: name });
  }
  return out;
}
