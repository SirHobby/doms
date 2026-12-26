import { DAY_NAMES, dayOfWeek } from "../../data/dates";
import { countSets } from "../../data/muscles";
import type { SessionRecord } from "../../data/types";
import { formatMinutes } from "./duration-picker";

/**
 * The quiet half of a finished row: "Monday · 19 sets", "Saturday · 30 min".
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
