/**
 * How often news is looked for without anybody pressing anything.
 *
 * The server counts all devices of an account together, and everybody shares one
 * allowance a day. So looks are as rare as they can be without the number on the tab
 * feeling late: soon after one another at first, and an hour apart when many are used.
 * Whoever presses something always gets an answer, whatever the looks have used.
 */
const MINUTE = 60_000;
/** Object requests one account may cause in a day. A fetch is one for you and one per friend. */
export const OBJECTS_A_DAY = 600;
/** For all devices of an account together. */
const LOOKS_A_DAY = 16;
/** With many friends a fetch costs more, and most of the day is for people, not for looks. */
const LOOKS_SHARE = 1 / 3;

/** How often an account can fetch news in a day. */
export const fetchesFor = (friends: number): number =>
  Math.floor(OBJECTS_A_DAY / (1 + friends));

/** What one of `devices` may use of it by itself. */
export function looksFor(friends: number, devices: number): number {
  const all = Math.min(LOOKS_A_DAY, fetchesFor(friends) * LOOKS_SHARE);
  return Math.max(1, Math.floor(all / Math.max(1, devices)));
}

/** How old news may get before the next look, with so many of them used today. */
export function lookEvery(used: number, allowed: number): number {
  if (used < allowed / 4) return 15 * MINUTE;
  return used < allowed / 2 ? 30 * MINUTE : 60 * MINUTE;
}

/** Whether it is time for one. `age` is that of the news, or of the last try. */
export function isTimeToLook(age: number, used: number, allowed: number): boolean {
  if (used >= allowed) return false;
  // Older than nothing is a clock that was put back.
  return age < 0 || age >= lookEvery(used, allowed);
}
