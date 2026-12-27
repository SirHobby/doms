import { activitiesOf, activityLabel, formatMinutes } from "../../data/activities";
import { DAY_NAMES, dayOfWeek } from "../../data/dates";
import { countSets, uncapitalize } from "../../data/muscles";
import type { SessionRecord } from "../../data/types";

/**
 * The quiet half of a finished row: "Monday · 19 sets", "Saturday · 30 min",
 * "Saturday · 4 sets · 45 min".
 *
 * A workout is measured in whatever it recorded. Cardio and activities have no
 * sets, and "0 sets" beside a run reads as though nothing was done. With neither
 * recorded the day stands alone, because not recorded is not the same as none.
 */
export function sessionMeta(session: SessionRecord): string {
  const parts: string[] = [DAY_NAMES[dayOfWeek(session.date)]];
  if (session.totalSets > 0) parts.push(countSets(session.totalSets));
  if (session.minutes !== null) parts.push(formatMinutes(session.minutes));
  return parts.join(" · ");
}

/** "4 sets and pickleball": what was just logged, for the line that offers undo. */
export function whatWasLogged(session: SessionRecord): string {
  const did = activitiesOf(session).map(({ name }) => activityLabel(name));
  const parts = [
    ...(session.totalSets > 0 || did.length === 0 ? [countSets(session.totalSets)] : []),
    ...did,
  ];
  return parts.map((part, index) => (index > 0 ? uncapitalize(part) : part)).join(" and ");
}

export interface DoneRow {
  /** ✓ for a slot, ★ for an extra, • for older notes outside the routine. */
  mark: string;
  name: string;
  session: SessionRecord;
}

/** A finished workout, on one line. */
export function renderDoneRow(parent: HTMLElement, { mark, name, session }: DoneRow): HTMLElement {
  const row = parent.createDiv({ cls: "doms-slot doms-slot-done" });
  row.createSpan({ cls: "doms-slot-check", text: mark });
  row.createSpan({ cls: "doms-slot-name", text: name });
  row.createSpan({ cls: "doms-slot-meta", text: sessionMeta(session) });
  return row;
}
