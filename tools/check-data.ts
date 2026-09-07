import { deriveWeekState, computeStreaks, sessionLabel } from "../src/data/week-state";
import { DEFAULT_TEMPLATES, REHAB_AREAS, CUSTOM_TEMPLATE_ID, findTemplate, MAIN_LIFTS, templateSetsWithLifts, templateTotal } from "../src/data/templates";
import {
  LATS_LOWER_BACK, MUSCLE_GROUPS, UPPER_BACK, describeSets, findMuscle, isTracked,
  migrateSets, muscleSections, splitLegacyBack, trackedMuscles,
} from "../src/data/muscles";
import {
  PLANS, findPlan, bonusTemplatesFor, slotCount, loggableTemplates,
  CUSTOM_PLAN_ID, clampCustomSessions, isCustomPlan,
} from "../src/data/plans";
import {
  normalizeDrafts, sweepDrafts, isWorthKeeping, newDraft, keyOf, draftTotal,
} from "../src/data/drafts";
import {
  makeDayId, daySetTotal, dayTemplate, normalizeCustomDays,
} from "../src/data/custom-days";
import {
  parseIsoDate, weekKeyFor, formatIsoDate, addDays, startOfWeek, startOfWeekKey,
  BACKDATE_LIMIT_DAYS, earliestLoggableDate,
} from "../src/data/dates";
import type { SessionRecord } from "../src/data/types";

const OPTS = { weekStart: 1 as const, templates: DEFAULT_TEMPLATES, plan: findPlan("three-day"), customSessions: 3 };
const PPL = { ...OPTS, plan: findPlan("ppl") };
const UL = { ...OPTS, plan: findPlan("upper-lower") };
const CUSTOM = { ...OPTS, plan: findPlan(CUSTOM_PLAN_ID) };
let fails = 0;
function check(label: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}: ${JSON.stringify(got)}${ok ? "" : ` (want ${JSON.stringify(want)})`}`);
}

let n = 0;
function s(iso: string, templateId: string): SessionRecord {
  const date = parseIsoDate(iso)!;
  const tpl = DEFAULT_TEMPLATES.find((t) => t.id === templateId)!;
  const total = Object.values(tpl.sets).reduce((a, b) => a + b, 0);
  return {
    file: { path: `DOMS/log/${iso}-${++n}.md` } as any,
    date, dateIso: iso,
    weekKey: weekKeyFor(date, 1), storedWeekKey: null,
    templateId, slot: "required",
    sets: { ...tpl.sets }, totalSets: total, activity: null, planId: null,
    lifts: {}, liftUnit: "lb", minutes: null,
  };
}

function other(iso: string, activity: string): SessionRecord {
  const date = parseIsoDate(iso)!;
  return {
    file: { path: `DOMS/log/${iso}-o${++n}.md` } as any,
    date, dateIso: iso,
    weekKey: weekKeyFor(date, 1), storedWeekKey: null,
    templateId: "other", planId: null, slot: "other",
    sets: {}, totalSets: 0, activity,
    lifts: {}, liftUnit: "lb", minutes: null,
  };
}

/** A cardio session with a duration. */
function cardio(iso: string, activity: string, minutes: number | null): SessionRecord {
  const date = parseIsoDate(iso)!;
  return {
    file: { path: `DOMS/log/${iso}-c${++n}.md` } as any,
    date, dateIso: iso,
    weekKey: weekKeyFor(date, 1), storedWeekKey: null,
    templateId: "cardio", planId: null, slot: "required",
    sets: {}, totalSets: 0, activity,
    lifts: {}, liftUnit: "lb", minutes,
  };
}

/** A powerlifting session: paired body part plus one main lift's weights. */
function pl(iso: string, templateId: string, lifts: Record<string, number[]> = {}): SessionRecord {
  const date = parseIsoDate(iso)!;
  const tpl = DEFAULT_TEMPLATES.find((t) => t.id === templateId)!;
  const sets: Record<string, number> = { ...tpl.sets };
  for (const [id, weights] of Object.entries(lifts)) {
    const muscle = MAIN_LIFTS.find((l) => l.id === id)!.muscle;
    sets[muscle] = (sets[muscle] ?? 0) + weights.length;
  }
  const total = Object.values(sets).reduce((a, b) => a + b, 0);
  return {
    file: { path: `DOMS/log/${iso}-p${++n}.md` } as any,
    date, dateIso: iso,
    weekKey: weekKeyFor(date, 1), storedWeekKey: null,
    templateId, planId: "powerlifting", slot: "required",
    sets, totalSets: total, activity: null,
    lifts, liftUnit: "lb", minutes: null,
  };
}

// --- canonical body part list ---------------------------------------------
console.log("== canonical muscle group list ==");
{
  const ids = MUSCLE_GROUPS.map((m) => m.id);
  check("no duplicate ids", ids.length, new Set(ids).size);
  check("tracked count", trackedMuscles().length, 11);
  check("forearms present", findMuscle("forearms")?.tracked, true);
  check("back is gone", findMuscle("back"), null);
  check("both back groups tracked", [
    findMuscle(UPPER_BACK)?.tracked,
    findMuscle(LATS_LOWER_BACK)?.tracked,
  ], [true, true]);
  check("core is untracked", findMuscle("core")?.tracked, false);
  check("rehab work is untracked", findMuscle("rotator cuff")?.tracked, false);
  check("unknown ids are untracked", isTracked("nonsense"), false);

  // Every set count any template declares has to name a real body part, or the
  // sheet would render a row nothing else in the app knows about.
  const unknown: string[] = [];
  for (const t of DEFAULT_TEMPLATES) {
    for (const m of Object.keys(t.sets)) if (!findMuscle(m)) unknown.push(`${t.id}/${m}`);
  }
  check("every template key is on the list", unknown, []);

  // The picker offers everything, minus what is already on the sheet.
  const sections = muscleSections(new Set(["chest", "quads"]));
  const offered = sections.flatMap((g) => g.muscles.map((m) => m.id));
  check("picker excludes what is present", offered.includes("chest"), false);
  check("picker offers the rest", offered.length, MUSCLE_GROUPS.length - 2);
  check("picker leads with push", sections[0].section, "push");
  check("picker ends with rehab", sections[sections.length - 1].section, "rehab");
}

console.log("\n== legacy `back` migration ==");
{
  check("even split", splitLegacyBack(10), { [UPPER_BACK]: 5, [LATS_LOWER_BACK]: 5 });
  // Odd set goes to upper back.
  check("odd split", splitLegacyBack(7), { [UPPER_BACK]: 4, [LATS_LOWER_BACK]: 3 });
  check("one set", splitLegacyBack(1), { [UPPER_BACK]: 1, [LATS_LOWER_BACK]: 0 });

  // The guarantee that matters: historical totals must not move.
  for (const n of [1, 2, 3, 6, 7, 10, 13]) {
    const split = splitLegacyBack(n);
    check(`  total preserved for ${n}`, split[UPPER_BACK] + split[LATS_LOWER_BACK], n);
  }

  const migrated = migrateSets({ chest: 4, back: 7, biceps: 2 });
  check("back key removed", migrated.back, undefined);
  check("other groups untouched", [migrated.chest, migrated.biceps], [4, 2]);
  check("split applied", [migrated[UPPER_BACK], migrated[LATS_LOWER_BACK]], [4, 3]);
  check(
    "session total preserved",
    Object.values(migrated).reduce((a, b) => a + b, 0),
    13,
  );

  // A note already using the new keys is left exactly as it is.
  const already = { [UPPER_BACK]: 3, [LATS_LOWER_BACK]: 3 };
  check("no legacy key is a no-op", migrateSets(already), already);
  // And one carrying both ends up with the sum rather than losing either.
  const both = migrateSets({ back: 4, [UPPER_BACK]: 1 });
  check("mixed keys add up", [both[UPPER_BACK], both[LATS_LOWER_BACK]], [3, 2]);
}

// --- week state -----------------------------------------------------------
console.log("\n== week state, mid week, 1 of 3 done ==");
{
  const sessions = [s("2026-07-27", "upper")];
  const w = deriveWeekState(sessions, parseIsoDate("2026-07-29")!, OPTS);
  check("weekKey", w.weekKey, "2026-W31");
  check("range", [w.startIso, w.endIso], ["2026-07-27", "2026-08-02"]);
  check("daysLeft", w.daysLeft, 5);
  check("requiredDone", w.requiredDone, 1);
  check("slotsDone", w.slots.map((x) => x.done), [true, false, false]);
  check("bonusUnlocked", w.bonusUnlocked, false);
  check("complete", w.complete, false);
  check("chest volume", w.volume.chest, 4);
  check("totalSets", w.totalSets, 16);
}

console.log("\n== same slot twice: second spills to bonus, slot stays open ==");
{
  const sessions = [s("2026-07-27", "upper"), s("2026-07-29", "upper")];
  const w = deriveWeekState(sessions, parseIsoDate("2026-07-29")!, OPTS);
  check("requiredDone", w.requiredDone, 1);
  check("upper slot done", w.slots[0].done, true);
  check("lower still open", w.slots[1].done, false);
  check("bonus count", w.bonusSessions.length, 1);
  check("bonusUnlocked (still hidden)", w.bonusUnlocked, false);
  check("chest volume doubled", w.volume.chest, 8);
}

console.log("\n== full week + a bonus session ==");
{
  const sessions = [
    s("2026-07-27", "upper"), s("2026-07-29", "lower"),
    s("2026-07-31", "full"), s("2026-08-01", "push"),
  ];
  const w = deriveWeekState(sessions, parseIsoDate("2026-08-02")!, OPTS);
  check("complete", w.complete, true);
  check("bonusUnlocked", w.bonusUnlocked, true);
  check("bonus count", w.bonusSessions.length, 1);
  check("daysLeft on last day", w.daysLeft, 1);
  // spec §3: three required sessions deliver chest 7, back 7, quads 8 ...
  check("chest (3 required + push 6)", w.volume.chest, 13);
  // Back is two groups now. The sum is what has to stay put.
  check("back total", w.volume["upper back"] + w.volume["lats and lower back"], 7);
  check("quads", w.volume.quads, 8);
}

console.log("\n== spec §3 derived volume from a perfect required week ==");
{
  const sessions = [s("2026-07-27","upper"), s("2026-07-29","lower"), s("2026-07-31","full")];
  const w = deriveWeekState(sessions, parseIsoDate("2026-07-31")!, OPTS);
  const want = {
    chest:7, "upper back":4, "lats and lower back":3, shoulders:5,
    quads:8, hamstrings:6, glutes:6, calves:3, core:3, biceps:2, triceps:2,
  };
  for (const [m, v] of Object.entries(want)) check(`  ${m}`, w.volume[m], v);
  // The split must not change what a perfect week delivers in total.
  check("  week total unchanged", w.totalSets, 49);
}

// --- streaks --------------------------------------------------------------
console.log("\n== a different workout never fills a slot ==");
{
  const sessions = [s("2026-07-27", "upper"), other("2026-07-28", "Bike ride"), other("2026-07-29", "Pickleball")];
  const w = deriveWeekState(sessions, parseIsoDate("2026-07-29")!, OPTS);
  check("still 1 of 3", w.requiredDone, 1);
  check("not complete", w.complete, false);
  check("bonus stays empty", w.bonusSessions.length, 0);
  check("other sessions collected", w.otherSessions.length, 2);
  check("bonus still locked", w.bonusUnlocked, false);
  check("volume untouched by activity", w.totalSets, 16);
}
{
  // a full week plus activity: activity must not inflate anything
  const sessions = [s("2026-07-27","upper"), s("2026-07-28","lower"), s("2026-07-29","full"), other("2026-07-30","Hike")];
  const w = deriveWeekState(sessions, parseIsoDate("2026-07-31")!, OPTS);
  check("3 of 3", w.requiredDone, 3);
  check("complete", w.complete, true);
  check("other listed separately", w.otherSessions.length, 1);
  check("totalSets excludes the hike", w.totalSets, 49);
}

console.log("\n== rehab is a bonus option ==");
{
  const bonus = bonusTemplatesFor(findPlan("three-day"), DEFAULT_TEMPLATES).map((t) => t.id);
  check("bonus ids on the three day plan", bonus, ["push", "pull", "legs", "rehab"]);
  check("other is its own kind", DEFAULT_TEMPLATES.find((t) => t.id === "other")!.kind, "other");
  check("other has no sets", Object.keys(DEFAULT_TEMPLATES.find((t) => t.id === "other")!.sets).length, 0);
  check("rehab does not affect required volume", deriveVolumeTargets(findPlan("three-day"), DEFAULT_TEMPLATES).find((t) => t.muscle === "chest")!.target, 7);
}

console.log("\n== streaks ==");
function week(mondayIso: string) {
  const d = parseIsoDate(mondayIso)!;
  // addDays, not d.day + off: 2026-07-27 + 5 is August, not "2026-07-32".
  const iso = (off: number) => formatIsoDate(addDays(d, off));
  return [s(mondayIso, "upper"), s(iso(1), "lower"), s(iso(2), "full")];
}
{
  // three complete weeks running up to and including the current one
  const sessions = [...week("2026-07-13"), ...week("2026-07-20"), ...week("2026-07-27")];
  const st = computeStreaks(sessions, OPTS, parseIsoDate("2026-07-29")!);
  check("current (this week already done)", st.current, 3);
  check("best", st.best, 3);
}
{
  // current week only partly done — must NOT break the streak
  const sessions = [...week("2026-07-13"), ...week("2026-07-20"), s("2026-07-27", "upper")];
  const st = computeStreaks(sessions, OPTS, parseIsoDate("2026-07-29")!);
  check("current (in progress, not broken)", st.current, 2);
  check("best", st.best, 2);
}
{
  // a missed week resets current, best survives
  const sessions = [...week("2026-06-01"), ...week("2026-06-08"), ...week("2026-06-15"), ...week("2026-07-20")];
  const st = computeStreaks(sessions, OPTS, parseIsoDate("2026-07-29")!);
  check("current (last week done, this week empty)", st.current, 1);
  check("best (the old run of 3)", st.best, 3);
}
{
  check("no sessions", computeStreaks([], OPTS, parseIsoDate("2026-07-29")!), { current: 0, best: 0 });
}


// Run with: npm run check

// --- volume bands ---------------------------------------------------------
import { deriveVolumeTargets, trackedTargets } from "../src/data/volume";
console.log("\n== derived volume targets (spec §3) ==");
{
  const targets = deriveVolumeTargets(findPlan("three-day"), DEFAULT_TEMPLATES);
  const by = Object.fromEntries(targets.map((t) => [t.muscle, t]));
  check("quads target", by.quads.target, 8);
  check("biceps target", by.biceps.target, 2);
  check("back split targets", [by[UPPER_BACK].target, by[LATS_LOWER_BACK].target], [4, 3]);
  check("canonical order, push first", targets[0].muscle, "chest");

  // Untracked groups are still derived; they just carry no goal downstream.
  check("core is derived", by.core.target, 3);
  check("core is not a tracked target", trackedTargets(findPlan("three-day"), DEFAULT_TEMPLATES).some((t) => t.muscle === "core"), false);

  // PPL is the plan the targets were sized for.
  const ppl = trackedTargets(findPlan("ppl"), DEFAULT_TEMPLATES);
  check("ppl covers 11 tracked groups", ppl.length, 11);
  check("ppl every group on 12", ppl.every((t) => t.target === 12), true);

  // A zero-set offer on the rehab sheet is not an ask.
  const rehabOnly = deriveVolumeTargets(
    { id: "x", name: "x", description: "", slots: ["rehab"] },
    DEFAULT_TEMPLATES,
  );
  check("zero-set offers excluded", rehabOnly.some((t) => t.muscle === "feet"), false);
  check("non-zero rehab areas included", rehabOnly.find((t) => t.muscle === "rotator cuff")?.target, 3);
}


// --- suggestion / time pressure -------------------------------------------
import { suggestNext, orderSlots, shouldNudgeCatchUp } from "../src/data/suggest";
import { resolveSession, SESSION_ALIAS_TARGETS } from "../src/widgets/quick-log-widget";
console.log("\n== suggested next slot and full body nudge ==");
{
  // Monday, nothing done: plain next up, no nudge
  const w = deriveWeekState([], parseIsoDate("2026-07-27")!, OPTS);
  check("no nudge early in week", shouldNudgeCatchUp(w), false);
  check("suggests first open slot", suggestNext(w)!.slot.templateId, "upper");
  check("nudge copy absent", suggestNext(w)!.nudge, null);
}
{
  // Thursday (4 left), 0 done -> more than half over, under two slots
  const w = deriveWeekState([], parseIsoDate("2026-07-30")!, OPTS);
  check("daysLeft Thu", w.daysLeft, 4);
  check("no nudge with 4 left", shouldNudgeCatchUp(w), false);
}
{
  // Friday (3 left), 0 done -> nudge full body
  const w = deriveWeekState([], parseIsoDate("2026-07-31")!, OPTS);
  check("daysLeft Fri", w.daysLeft, 3);
  check("nudges full body", shouldNudgeCatchUp(w), true);
  check("suggests full", suggestNext(w)!.slot.templateId, "full");
  check("nudge copy", suggestNext(w)!.nudge, "Short on time? Do this one.");
  check("full body ordered first", orderSlots(w)[0].templateId, "full");
}
{
  // Friday but two already done -> no nudge, not under pressure
  const sessions = [s("2026-07-27", "upper"), s("2026-07-29", "lower")];
  const w = deriveWeekState(sessions, parseIsoDate("2026-07-31")!, OPTS);
  check("no nudge with 2 done", shouldNudgeCatchUp(w), false);
  check("suggests remaining slot", suggestNext(w)!.slot.templateId, "full");
}
{
  // Friday, full body already done -> nudge cannot apply
  const sessions = [s("2026-07-27", "full")];
  const w = deriveWeekState(sessions, parseIsoDate("2026-07-31")!, OPTS);
  check("no nudge when full body done", shouldNudgeCatchUp(w), false);
}
{
  // all done -> nothing to suggest
  const sessions = [s("2026-07-27","upper"), s("2026-07-28","lower"), s("2026-07-29","full")];
  const w = deriveWeekState(sessions, parseIsoDate("2026-07-31")!, OPTS);
  check("nothing suggested", suggestNext(w), null);
  check("order keeps all three", orderSlots(w).length, 3);
}
{
  // completed slots sort after open ones
  const sessions = [s("2026-07-27", "upper")];
  const w = deriveWeekState(sessions, parseIsoDate("2026-07-28")!, OPTS);
  check("done slot last", orderSlots(w).map((x) => x.done), [false, false, true]);
}


// --- stats -----------------------------------------------------------------
import { summarize, buildMonth, intensityLevel, weeklySets, cumulativeVolume } from "../src/data/stats";
import { shiftMonth } from "../src/data/dates";
const NOW = parseIsoDate("2026-07-29")!;
console.log("\n== stats summary ==");
{
  const sessions = [...week("2026-07-13"), ...week("2026-07-20"), s("2026-07-27", "upper")];
  const st = summarize(sessions, OPTS, NOW);
  check("totalSessions", st.totalSessions, 7);
  // a full week is upper 16 + lower 16 + full 17 = 49
  check("totalSets", st.totalSets, 49 * 2 + 16);
  check("currentStreak", st.currentStreak, 2);
  check("bestStreak", st.bestStreak, 2);
  check("empty summary", summarize([], OPTS, NOW), { totalSessions: 0, totalSets: 0, currentStreak: 0, bestStreak: 0 });
}

console.log("\n== month calendar ==");
{
  const sessions = [s("2026-07-27", "upper"), s("2026-07-27", "lower"), s("2026-07-29", "full"), other("2026-07-15", "Hike")];
  const m = buildMonth(sessions, 2026, 7, OPTS);
  check("label", m.label, "July 2026");
  check("weekday order (Mon start)", m.weekdays, ["Mo","Tu","We","Th","Fr","Sa","Su"]);
  // 1 Jul 2026 is a Wednesday -> two leading blanks in a Monday-start week
  check("leading blanks", m.cells.slice(0, 3).map((c) => c === null), [true, true, false]);
  check("first real cell is the 1st", m.cells[2]!.date.day, 1);
  check("cells pad to whole weeks", m.cells.length % 7, 0);
  check("31 real days", m.cells.filter((c) => c !== null).length, 31);
  check("sessionCount", m.sessionCount, 4);
  check("totalSets", m.totalSets, 16 + 16 + 17);

  const byDay = Object.fromEntries(m.cells.filter(Boolean).map((c) => [c!.date.day, c!]));
  check("27th stacks two sessions", byDay[27].sets, 32);
  check("27th level maxes out", byDay[27].level, 4);
  check("29th level", byDay[29].level, 3);
  check("empty day level 0", byDay[28].level, 0);
  // a hike logs no sets but must still register as activity
  check("15th has a session with 0 sets", byDay[15].sets, 0);
  check("15th still shows as active", byDay[15].level, 1);
}

console.log("\n== month navigation wraps years ==");
{
  check("Jan -> back", shiftMonth(2026, 1, -1), { year: 2025, month: 12 });
  check("Dec -> forward", shiftMonth(2026, 12, 1), { year: 2027, month: 1 });
  check("no-op", shiftMonth(2026, 7, 0), { year: 2026, month: 7 });
  check("back 13", shiftMonth(2026, 7, -13), { year: 2025, month: 6 });
}

{
  // February leap year
  const feb = buildMonth([], 2028, 2, OPTS);
  check("Feb 2028 has 29 days", feb.cells.filter((c) => c !== null).length, 29);
  const feb27 = buildMonth([], 2027, 2, OPTS);
  check("Feb 2027 has 28 days", feb27.cells.filter((c) => c !== null).length, 28);
}

console.log("\n== intensity buckets ==");
{
  check("0", intensityLevel(0), 0);
  check("1", intensityLevel(1), 1);
  check("6", intensityLevel(6), 1);
  check("7", intensityLevel(7), 2);
  check("16 (a normal session)", intensityLevel(16), 3);
  check("19", intensityLevel(19), 4);
}

console.log("\n== this week's sets ==");
{
  const empty = weeklySets([], OPTS, NOW);
  check("no sessions -> every tracked group at zero", empty.tracked.every((r) => r.done === 0), true);
  check("tracked rows still render", empty.tracked.length, 10);
  check("nothing extra", empty.extra, []);
}
{
  // A perfect three-day week fills every bar exactly.
  const w = weeklySets(week("2026-07-27"), OPTS, NOW);
  const by = Object.fromEntries(w.tracked.map((r) => [r.muscle, r]));
  check("quads 8/8", [by.quads.done, by.quads.target], [8, 8]);
  check("biceps 2/2", [by.biceps.done, by.biceps.target], [2, 2]);
  check("upper back 4/4", [by[UPPER_BACK].done, by[UPPER_BACK].target], [4, 4]);
  check("every bar full", w.tracked.every((r) => r.done === r.target), true);
  // Core is logged but untracked, so it is a count, not a bar.
  check("core is not a bar", w.tracked.some((r) => r.muscle === "core"), false);
  check("core is an extra", w.extra.find((r) => r.muscle === "core")?.sets, 3);
  check("extras carry a label", w.extra[0].label, "Core");
}
{
  // Partial progress is the whole point: one upper day into the week.
  const w = weeklySets([s("2026-07-27", "upper")], OPTS, NOW);
  const by = Object.fromEntries(w.tracked.map((r) => [r.muscle, r]));
  check("chest 4/7 partial", [by.chest.done, by.chest.target], [4, 7]);
  check("quads 0/8 untouched", [by.quads.done, by.quads.target], [0, 8]);
}
{
  // Last week's sessions do not bleed into this week's readout.
  const w = weeklySets(week("2026-07-20"), OPTS, NOW);
  check("previous week excluded", w.tracked.every((r) => r.done === 0), true);
}
{
  // A tracked group logged on a plan that never programs it has no target, so
  // it lands in the counts rather than inventing a denominator.
  const forearms: SessionRecord = { ...s("2026-07-27", "upper"), sets: { forearms: 4 }, totalSets: 4 };
  const w = weeklySets([forearms], OPTS, NOW);
  check("forearms has no bar on three-day", w.tracked.some((r) => r.muscle === "forearms"), false);
  check("forearms counted as extra", w.extra.find((r) => r.muscle === "forearms")?.sets, 4);
  // On PPL it is programmed, so it becomes a bar.
  const ppl = weeklySets([forearms], PPL, NOW);
  check("forearms is a bar on ppl", ppl.tracked.find((r) => r.muscle === "forearms")?.target, 12);
}

console.log("\n== extra body parts added while logging ==");
{
  // Abs after push day: recorded, surfaced, no goal attached.
  const push: SessionRecord = {
    ...s("2026-07-27", "push"),
    sets: { chest: 6, shoulders: 6, triceps: 6, core: 4 },
    totalSets: 22,
  };
  const w = weeklySets([push], PPL, NOW);
  check("abs are not a bar", w.tracked.some((r) => r.muscle === "core"), false);
  check("abs are counted", w.extra.find((r) => r.muscle === "core")?.sets, 4);
  check("abs show all time", cumulativeVolume([push]).find((t) => t.muscle === "core")?.sets, 4);
}
{
  // Forearms on leg day, on a plan that programs forearms: the bar moves.
  const legs: SessionRecord = {
    ...s("2026-07-27", "legs"),
    sets: { quads: 6, hamstrings: 6, glutes: 6, calves: 6, forearms: 3 },
    totalSets: 27,
  };
  const w = weeklySets([legs], PPL, NOW);
  const forearms = w.tracked.find((r) => r.muscle === "forearms");
  check("forearms bar exists", forearms?.target, 12);
  check("forearms bar moved", forearms?.done, 3);
  check("forearms is not an extra", w.extra.some((r) => r.muscle === "forearms"), false);
}

console.log("\n== logging a previous workout ==");
{
  // The picker offers the plan's own sessions first, then everything else,
  // with repeats collapsed.
  const three = loggableTemplates(findPlan("three-day"), DEFAULT_TEMPLATES);
  check("plan sessions lead", three.slice(0, 3).map((t) => t.id), ["upper", "lower", "full"]);
  check("everything is offered", three.length, DEFAULT_TEMPLATES.length);
  check("no duplicates", three.length, new Set(three.map((t) => t.id)).size);

  const ppl = loggableTemplates(findPlan("ppl"), DEFAULT_TEMPLATES);
  check("ppl repeats collapse", ppl.slice(0, 4).map((t) => t.id), ["push", "pull", "legs", "cardio"]);
  check("ppl offers everything once", ppl.length, DEFAULT_TEMPLATES.length);
  check("a different workout is reachable", ppl.some((t) => t.id === "other"), true);
}
{
  // Decision 4: thirty days back, and no further.
  const from = parseIsoDate("2026-08-02")!;
  check("backdate limit", BACKDATE_LIMIT_DAYS, 30);
  check("earliest loggable", formatIsoDate(earliestLoggableDate(from)), "2026-07-03");
}
{
  // Decision 5: a backdated session counts fully in the week it lands in.
  // Last week is missing its full body day; logging it now completes that week.
  const sessions = [
    s("2026-07-20", "upper"), s("2026-07-22", "lower"),
    ...week("2026-07-27"),
  ];
  const before = deriveWeekState(sessions, parseIsoDate("2026-07-24")!, OPTS);
  check("last week incomplete before", before.complete, false);
  check("streak counts this week only", computeStreaks(sessions, OPTS, NOW).current, 1);

  const backdated = [...sessions, s("2026-07-24", "full")];
  const after = deriveWeekState(backdated, parseIsoDate("2026-07-24")!, OPTS);
  check("backdated session completes that week", after.complete, true);
  check("it fills the slot, not the bonus", after.bonusSessions.length, 0);
  // Two complete weeks back to back, so the streak follows.
  check("streak extends to 2", computeStreaks(backdated, OPTS, NOW).current, 2);
  // And it does not touch the current week's readout.
  check("this week's sets unaffected", weeklySets(backdated, OPTS, NOW).tracked.every((r) => r.done === r.target), true);
}

console.log("\n== cumulative volume ==");
{
  const sessions = [...week("2026-07-20"), s("2026-07-27", "push")];
  const totals = cumulativeVolume(sessions);
  const by = Object.fromEntries(totals.map((t) => [t.muscle, t.sets]));
  check("chest 7 + push 6", by.chest, 13);
  check("calves", by.calves, 3);
  check("sorted desc", totals[0].sets >= totals[1].sets, true);
  check("empty", cumulativeVolume([]), []);
}


// --- content -------------------------------------------------------------
import { safeUrl, toLabel, videoUrl, groupNotes, groupRank } from "../src/data/content";
import { STARTER_CONTENT, renderNote } from "../src/data/seed-content";
import { SEED_IDEAS } from "../src/data/seed-ideas";
import { SEED_REHAB } from "../src/data/seed-rehab";
import { VIDEO_IDS, video } from "../src/data/content-videos";
import { ASSIGNMENT_KEYS } from "../src/data/seed-videos";

console.log("\n== url sanitisation ==");
{
  check("https ok", safeUrl("https://example.com/a"), "https://example.com/a");
  check("javascript rejected", safeUrl("javascript:alert(1)"), null);
  check("data rejected", safeUrl("data:text/html,<script>"), null);
  check("file rejected", safeUrl("file:///etc/passwd"), null);
  check("non-string rejected", safeUrl(42), null);
  check("garbage rejected", safeUrl("not a url"), null);
}

console.log("\n== video ids ==");
{
  check("url built from bare id", videoUrl("fGm-ef-4PVk"), "https://www.youtube.com/watch?v=fGm-ef-4PVk");
  check("every id is 11 chars", VIDEO_IDS.every((id) => id.length === 11), true);
  check("every id is url safe", VIDEO_IDS.every((id) => /^[A-Za-z0-9_-]{11}$/.test(id)), true);
  check("lookup returns source", video("fGm-ef-4PVk").source, "Jeff Nippard");
  let threw = false;
  try { video("notarealid"); } catch { threw = true; }
  check("unknown id throws at build time", threw, true);
}

console.log("\n== labels and grouping ==");
{
  check("hyphenated", toLabel("upper-back"), "Upper back");
  check("push before pull", groupRank("push") < groupRank("pull"), true);
  check("other sorts last", groupRank("other") > groupRank("core"), true);
  check("unknown group sorts after known", groupRank("zzz") >= groupRank("other"), true);
}

console.log("\n== starter content integrity ==");
{
  check("ideas categories", SEED_IDEAS.length, 20);
  check("rehab categories", SEED_REHAB.length, 18);

  const slugs = STARTER_CONTENT.map((n) => `${n.category}/${n.slug}`);
  check("no duplicate files", new Set(slugs).size, slugs.length);

  const entries = STARTER_CONTENT.flatMap((n) => n.exercises);
  check("over 150 exercises", entries.length > 150, true);
  check("every exercise has a name", entries.every((e) => e.name.trim().length > 0), true);
  check("every exercise has a note", entries.every((e) => e.note.trim().length > 0), true);

  // the whole point of this pass: videos are the only links
  const json = JSON.stringify(STARTER_CONTENT);
  check("no http links anywhere in the seed", /https?:\/\//.test(json), false);

  const used = [...STARTER_CONTENT.flatMap((n) => n.videos ?? []),
                ...entries.flatMap((e) => e.videos ?? [])];
  check("videos are used", used.length > 30, true);
  check("every video id is verified", used.every((v) => VIDEO_IDS.includes(v.id)), true);
  check("every video has a source", used.every((v) => v.source.trim().length > 0), true);
  check("no title is a playlist name", used.every((v) => v.title !== "Technique Tuesday"), true);
  check("vcBig73ojpE titled correctly", video("vcBig73ojpE").title.includes("Bench Press"), true);

  const parts = SEED_REHAB.map((n) => n.slug);
  for (const required of ["knees", "ankles", "hips", "lower-back", "rotator-cuff", "neck", "wrists", "elbows"]) {
    check(`  rehab covers ${required}`, parts.includes(required), true);
  }
  check("neck carries a caution", SEED_REHAB.find((n) => n.slug === "neck")!.caution !== undefined, true);
  check("every rehab category has 6+ exercises", SEED_REHAB.every((n) => n.exercises.length >= 6), true);

  // Every rehab template area should have a matching content note to read.
  const rehabSlugs = new Set(SEED_REHAB.map((n) => n.slug));
  const areaToSlug = (a: string) => a.replace(/ /g, "-");
  for (const area of REHAB_AREAS) {
    check(`  area "${area}" has content`, rehabSlugs.has(areaToSlug(area)), true);
  }

  const groups = new Set(SEED_IDEAS.map((n) => n.group));
  for (const g of ["push", "pull", "legs", "core", "other"]) {
    check(`  ideas has group ${g}`, groups.has(g), true);
  }
}

console.log("\n== generated note ==");
{
  const text = renderNote(SEED_IDEAS.find((n) => n.slug === "chest")!);
  check("starts with frontmatter", text.startsWith("---\n"), true);
  check("declares content marker", text.includes("doms: content"), true);
  check("has exercises key", text.includes("exercises:"), true);
  check("video id is bare, not a url", /id: [A-Za-z0-9_-]{11}$/m.test(text), true);
  check("no url in generated note", /https?:\/\//.test(text), false);

  // video titles contain colons; unquoted they would break the yaml
  const withColon = SEED_IDEAS.find((n) => (n.videos ?? []).some((v) => v.title.includes(":")));
  check("a colon-bearing title exists", withColon !== undefined, true);
  const colonText = renderNote(withColon!);
  check("titles are quoted", /  title: "/.test(colonText), true);

  check("caution is emitted", renderNote(SEED_REHAB.find((n) => n.slug === "neck")!).includes("caution:"), true);
}

console.log("\n== picker grouping ==");
{
  const fake = SEED_IDEAS.map((n, i) => ({
    file: { path: `x${i}.md` } as any,
    category: "ideas" as const,
    group: n.group, slug: n.slug, label: n.title,
    subtitle: n.subtitle, caution: n.caution ?? null,
    note: n.note ?? null, videos: [], exercises: [],
  }));
  const grouped = groupNotes(fake);
  check("five groups", grouped.length, 5);
  check("first group is push", grouped[0].group, "push");
  check("last group is other", grouped[grouped.length - 1].group, "other");
  check("all notes accounted for", grouped.reduce((n, g) => n + g.notes.length, 0), 20);
  check("group has a label", grouped[0].label, "Push");
}


// --- zero sets are not written -------------------------------------------
import { parseSets, sumValues } from "../src/data/session-store";
console.log("\n== zero-set entries are dropped ==");
{
  const rehab = findTemplate("rehab", DEFAULT_TEMPLATES)!;
  check("template offers every area", Object.keys(rehab.sets).length, REHAB_AREAS.length);
  check("suggested total is modest", sumValues(rehab.sets), 10);

  const stored = parseSets(rehab.sets)!;
  check("only non-zero areas stored", Object.keys(stored).sort(), ["ankles", "hips", "neck", "rotator cuff"]);
  check("total unchanged", sumValues(stored), 10);

  // a user who zeroes out a main group should not log it either
  const upper = findTemplate("upper", DEFAULT_TEMPLATES)!;
  const edited = parseSets({ ...upper.sets, chest: 0, core: 0 })!;
  check("zeroed groups dropped", "chest" in edited || "core" in edited, false);
  check("remaining groups kept", sumValues(edited), sumValues(upper.sets) - 4 - 1);
  check("negatives rejected", parseSets({ chest: -3 })!, {});
  check("non-numeric rejected", parseSets({ chest: "abc" })!, {});
}


// --- every ideas video reaches the page ------------------------------------
console.log("\n== ideas videos are wired to the page ==");
{
  const ideas = STARTER_CONTENT.filter((n) => n.category === "ideas");
  const cat = ideas.flatMap((n) => (n.videos ?? []).map((v) => v.id));
  const ex = ideas.flatMap((n) => n.exercises.flatMap((e) => (e.videos ?? []).map((v) => v.id)));
  const all = new Set([...cat, ...ex]);
  check("more videos on the ideas page than before", all.size > 42, true);
  check("category level videos", cat.length > 0, true);
  check("exercise level videos", ex.length > 0, true);
  // Rehab used to have zero video coverage; Squat University fixed that.
  const rehabVids = STARTER_CONTENT.filter((n) => n.category === "rehab")
    .flatMap((n) => [...(n.videos ?? []), ...n.exercises.flatMap((e) => e.videos ?? [])]);
  check("rehab now has videos", rehabVids.length > 30, true);
  // Balance is the one area with no usable footage: the balance videos in the
  // sources are senior-falls content, which is the wrong framing here.
  //
  // Adductors and tibialis anterior are new in 0.3.1 and ship text only. Every
  // id in this library is one that was actually checked against the video it
  // claims to be; inventing a plausible eleven character id to close the gap
  // would put a dead link under a named creator, which is worse than no link.
  const bare = STARTER_CONTENT.filter(
    (n) => n.category === "rehab" && (n.videos ?? []).length === 0,
  ).map((n) => n.slug);
  check("areas awaiting video coverage", bare, [
    "adductors",
    "tibialis-anterior",
    "balance",
  ]);

  // the round trip that actually matters: seed -> markdown -> what the reader sees
  for (const slug of ["chest", "quads", "glutes", "start-here"]) {
    const note = SEED_IDEAS.find((n) => n.slug === slug)!;
    const text = renderNote(note);
    const expected = [...(note.videos ?? []), ...note.exercises.flatMap((e) => e.videos ?? [])];
    const emitted = [...text.matchAll(/^\s*- id: ([A-Za-z0-9_-]{11})$/gm)].map((m) => m[1]);
    check(`  ${slug}: every video id survives rendering`, emitted.length, expected.length);
    check(`  ${slug}: ids match`, emitted.join(","), expected.map((v) => v.id).join(","));
    check(`  ${slug}: sources emitted`, (text.match(/source: /g) ?? []).length, expected.length);
  }
}


// --- legacy cleanup --------------------------------------------------------
import { LEGACY_SLUGS } from "../src/data/seed-content";
console.log("\n== superseded categories ==");
{
  const current = new Set(STARTER_CONTENT.map((n) => `${n.category}/${n.slug}`));

  // The safety property: cleanup must never target a slug still shipped.
  for (const category of ["ideas", "rehab"] as const) {
    for (const slug of LEGACY_SLUGS[category]) {
      check(`  ${category}/${slug} is not current`, current.has(`${category}/${slug}`), false);
    }
  }

  check("duplicates from image 11 are listed", ["arms", "back", "legs"].every((s) => LEGACY_SLUGS.ideas.includes(s)), true);
  check("merged-away ideas listed", ["abs", "deep-core"].every((s) => LEGACY_SLUGS.ideas.includes(s)), true);
  check("old singular rehab slugs listed", ["knee", "ankle", "hip", "wrist", "elbow", "shin", "low-back"].every((s) => LEGACY_SLUGS.rehab.includes(s)), true);

  // renamed pairs: the old one goes, the new one stays
  check("knee -> knees", LEGACY_SLUGS.rehab.includes("knee") && current.has("rehab/knees"), true);
  check("ankle -> ankles", LEGACY_SLUGS.rehab.includes("ankle") && current.has("rehab/ankles"), true);
  check("low-back -> lower-back", LEGACY_SLUGS.rehab.includes("low-back") && current.has("rehab/lower-back"), true);
  check("abs+deep-core -> core", current.has("ideas/core"), true);
  // rotator-cuff and neck survived the rename and must not be swept up
  check("rotator-cuff not swept", LEGACY_SLUGS.rehab.includes("rotator-cuff"), false);
  check("neck not swept", LEGACY_SLUGS.rehab.includes("neck"), false);
}


console.log("\n== custom routine ==");
{
  const custom = (day: number, sets: Record<string, number>): SessionRecord => {
    const iso = `2026-08-0${day}`;
    const date = parseIsoDate(iso)!;
    return {
      file: { path: `DOMS/log/${iso}-c${++n}.md` } as any,
      date, dateIso: iso, weekKey: weekKeyFor(date, 1), storedWeekKey: null,
      templateId: CUSTOM_TEMPLATE_ID, slot: "required",
      sets, totalSets: Object.values(sets).reduce((a, b) => a + b, 0),
      activity: null, planId: CUSTOM_PLAN_ID,
      lifts: {}, liftUnit: "lb", minutes: null,
    };
  };

  check("custom plan is flagged", isCustomPlan(findPlan(CUSTOM_PLAN_ID)), true);
  check("custom prescribes nothing", findPlan(CUSTOM_PLAN_ID).slots.length, 0);
  check("custom offers no bonus", bonusTemplatesFor(findPlan(CUSTOM_PLAN_ID), DEFAULT_TEMPLATES).length, 0);
  check("session count clamps low", clampCustomSessions(0), 1);
  check("session count clamps high", clampCustomSessions(99), 14);
  check("session count rejects junk", clampCustomSessions("x"), 3);

  const a = custom(3, { chest: 4, shoulders: 2 });
  const b = custom(5, { quads: 6 });
  const c = custom(6, { biceps: 3 });
  const d = custom(7, { calves: 2 });
  const mid = parseIsoDate("2026-08-05")!;
  const end = parseIsoDate("2026-08-07")!;

  const w2 = deriveWeekState([a, b], mid, CUSTOM);
  check("2 of 3 done", [w2.requiredDone, w2.requiredTotal], [2, 3]);
  check("pips match the bar", w2.slots.length, 3);
  check("a logged workout is named by what it hit", w2.slots[0].name, "Chest & shoulders");
  check("an unfilled one is a placeholder", w2.slots[2].name, "Workout 3");

  const w3 = deriveWeekState([a, b, c], end, CUSTOM);
  check("hitting the bar completes the week", w3.complete, true);

  // Spec §2: extra sessions are a bonus and never raise the bar.
  const w4 = deriveWeekState([a, b, c, d], end, CUSTOM);
  check("a fourth does not raise the bar", [w4.requiredDone, w4.requiredTotal], [3, 3]);
  check("a fourth still shows, as bonus", w4.bonusSessions.length, 1);
  check("nothing to unlock on custom", w4.bonusUnlocked, false);
  check("volume counts every session", w4.totalSets, 17);

  check("a complete custom week streaks", computeStreaks([a, b, c], CUSTOM, end).current, 1);
  check("an incomplete one does not", computeStreaks([a, b], CUSTOM, mid).current, 0);
  check("raising the bar re-judges the week", computeStreaks([a, b, c], { ...CUSTOM, customSessions: 5 }, end).current, 0);

  const tpl = findTemplate(CUSTOM_TEMPLATE_ID, DEFAULT_TEMPLATES)!;
  check("the custom template prescribes nothing", Object.keys(tpl.sets).length, 0);
  check("but still logs as gym work", tpl.kind, "strength");
}

console.log("\n== created days ==");
{
  const taken = new Set(DEFAULT_TEMPLATES.map((t) => t.id));
  check("id is a readable slug", makeDayId("Arms and abs", taken), "day-arms-and-abs");
  check("punctuation collapses", makeDayId("Chest / tris!", taken), "day-chest-tris");
  check("an unnameable name still yields an id", makeDayId("!!!", taken), "day-day");
  // Namespaced, so a day called "Push" cannot shadow the real push template.
  check("never collides with a built-in", makeDayId("Push", taken), "day-push");
  check("collisions suffix", makeDayId("Arms", new Set(["day-arms"])), "day-arms-2");
  check("and keep counting", makeDayId("Arms", new Set(["day-arms", "day-arms-2"])), "day-arms-3");

  const day = { id: "day-arms", name: "Arms", sets: { biceps: 4, triceps: 4 } };
  check("set total", daySetTotal(day), 8);
  const tpl = dayTemplate(day);
  check("logs as gym work", tpl.kind, "strength");
  check("flagged as the user's own", tpl.userDefined, true);
  check("kept off prescribed routines", bonusTemplatesFor(findPlan("three-day"), [...DEFAULT_TEMPLATES, tpl]).some((t) => t.id === "day-arms"), false);

  // Untrusted JSON, same as everything else in data.json.
  check("non-array is nothing", normalizeCustomDays("nope"), []);
  check("un-namespaced id dropped", normalizeCustomDays([{ id: "push", name: "X", sets: { chest: 1 } }]), []);
  check("nameless dropped", normalizeCustomDays([{ id: "day-x", name: "  ", sets: { chest: 1 } }]), []);
  check("bodiless dropped", normalizeCustomDays([{ id: "day-x", name: "X", sets: {} }]), []);
  check("duplicate ids collapse", normalizeCustomDays([
    { id: "day-x", name: "First", sets: { chest: 1 } },
    { id: "day-x", name: "Second", sets: { chest: 2 } },
  ]).length, 1);
  const clean = normalizeCustomDays([
    { id: "day-x", name: "X", sets: { chest: 3, bad: -1, worse: 1.5 } },
  ]);
  check("only whole non-negative counts survive", clean[0].sets, { chest: 3 });
}

console.log("\n== derived workout names ==");
{
  check("one body part", describeSets({ chest: 4 }), "Chest");
  check("two, joined mid-phrase", describeSets({ chest: 4, shoulders: 2 }), "Chest & shoulders");
  check("three or more collapse", describeSets({ chest: 4, shoulders: 2, triceps: 1 }), "Chest + 2 more");
  check("uncounted parts are not named", describeSets({ chest: 4, shoulders: 0 }), "Chest");
  check("nothing counted falls back", describeSets({}), "Custom workout");
  check("canonical order, not insertion order", describeSets({ triceps: 1, chest: 2 }), "Chest & triceps");
  check("an activity names itself", sessionLabel(other("2026-08-03", "Easy run"), DEFAULT_TEMPLATES), "Easy run");
}

console.log("\n== drafts ==");
{
  const d = newDraft("upper", parseIsoDate("2026-08-03")!);
  check("keyed by workout and day", keyOf(d), "upper|2026-08-03");
  check("an untouched draft is not kept", isWorthKeeping(d), false);
  d.sets = { chest: 3 };
  check("a counted one is", isWorthKeeping(d), true);
  check("total is what was counted", draftTotal(d), 3);

  // Drafts are untrusted JSON, exactly like settings.
  check("junk normalizes to nothing", normalizeDrafts("nope"), {});
  check("an unparseable date is dropped", normalizeDrafts({ a: { templateId: "upper", dateIso: "nope" } }), {});
  check("a missing template is dropped", normalizeDrafts({ a: { dateIso: "2026-08-03" } }), {});
  const clean = normalizeDrafts({
    "upper|2026-08-03": {
      templateId: "upper", dateIso: "2026-08-03",
      sets: { chest: 3, negative: -2, fractional: 1.5, fine: 2 },
      lifts: {}, note: "hi", activity: "", updatedAt: Date.now(),
    },
  });
  check("only whole non-negative counts survive", clean["upper|2026-08-03"].sets, { chest: 3, fine: 2 });

  const now = Date.now();
  const swept = sweepDrafts({
    fresh: { templateId: "a", dateIso: "2026-08-03", sets: { chest: 1 }, lifts: {}, note: "", activity: "", updatedAt: now },
    stale: { templateId: "b", dateIso: "2026-08-03", sets: { chest: 1 }, lifts: {}, note: "", activity: "", updatedAt: now - 8 * 864e5 },
    empty: { templateId: "c", dateIso: "2026-08-03", sets: {}, lifts: {}, note: "", activity: "", updatedAt: now },
    // A bench day with three sets on the bar and nothing else counted. Before
    // lifts were part of a draft this looked empty and got swept away, which
    // is exactly the work that cannot be reconstructed later.
    lifted: { templateId: "pl-push-heavy", dateIso: "2026-08-03", sets: {}, lifts: { bench: [135, 155, 155] }, note: "", activity: "", updatedAt: now },
  }, now);
  check("stale and empty drafts are swept on load", Object.keys(swept), ["fresh", "lifted"]);

  const bench = newDraft("pl-push-heavy");
  bench.lifts = { bench: [135, 155, 155] };
  check("lift sets count toward the total", draftTotal(bench), 3);
  check("a lift only draft is worth keeping", isWorthKeeping(bench), true);
  check("a new draft tracks no lift", newDraft("pl-push-heavy").lifts, {});

  const restored = normalizeDrafts({
    "pl-legs-a|2026-08-04": {
      templateId: "pl-legs-a", dateIso: "2026-08-04",
      sets: { quads: 2 },
      lifts: { squat: [225, "245", -5, "heavy"], curl: [50] },
      note: "", activity: "", updatedAt: now,
    },
  })["pl-legs-a|2026-08-04"];
  check("weights survive a round trip", restored.lifts, { squat: [225, 245] });
  check("accessory sets still survive too", restored.sets, { quads: 2 });
}

console.log("\n== rehab coverage ==");
{
  // 0.3.1 audit: the two genuine gaps in the body part list.
  check("adductors are offered", findMuscle("adductors")?.label, "Adductors & groin");
  check("tibialis anterior is offered", findMuscle("tibialis anterior")?.label, "Shins & tibialis");
  check("hip flexors were already there", findMuscle("hip flexors")?.label, "Hip flexors");
  check("feet were already there", findMuscle("feet")?.label, "Feet & arches");
  check("new areas carry no weekly target", [isTracked("adductors"), isTracked("tibialis anterior")], [false, false]);
  check("both reach the rehab sheet", [REHAB_AREAS.includes("adductors"), REHAB_AREAS.includes("tibialis anterior")], [true, true]);

  // The rehab template is built from REHAB_AREAS, so the two cannot drift.
  const rehab = findTemplate("rehab", DEFAULT_TEMPLATES)!;
  check("every rehab area is on the sheet", REHAB_AREAS.every((a) => a in rehab.sets), true);
  check("new areas start at zero", rehab.sets["adductors"], 0);
  check("the common ones keep their suggestion", rehab.sets["rotator cuff"], 3);
}

console.log(fails === 0 ? "\nALL PASS" : `\n${fails} FAILURES`);

// ==========================================================================
// 0.3 — cardio duration and the powerlifting split
// ==========================================================================

import { durationLevel, dayLevel } from "../src/data/stats";
import { findPlan as plan_, planTracksLifts, POWERLIFTING_PLAN_ID } from "../src/data/plans";
import { groupSets, formatLiftSets, liftHistory, lastLift, describeLastLift, prefillWeight, summarizeLift, summarizeLifts, hasLiftHistory } from "../src/data/lifts";
import { normalizeLiftGoals } from "../src/settings/types";
import { parseMinutes, foldLiftsIntoSets } from "../src/data/session-store";
import { normalizeLiftSets } from "../src/data/lifts";
import { formatWeight, WEIGHT_STEP } from "../src/settings/units";
import { formatMinutes } from "../src/view/week/duration-picker";

const PL = { ...OPTS, plan: plan_(POWERLIFTING_PLAN_ID) };

console.log("\n== duration intensity: a four hour ride is not a light day ==");
{
  check("nothing recorded", durationLevel(0), 0);
  check("negative is nothing", durationLevel(-5), 0);
  check("10 min is light", durationLevel(10), 1);
  check("20 min light", durationLevel(20), 1);
  check("30 min light", durationLevel(30), 1);
  check("31 min steps up", durationLevel(31), 2);
  check("44 min", durationLevel(44), 2);
  check("45 min medium", durationLevel(45), 3);
  check("59 min medium", durationLevel(59), 3);
  check("60 min full", durationLevel(60), 4);
  check("240 min full", durationLevel(240), 4);
}

console.log("\n== a day is as heavy as the heaviest thing in it ==");
{
  check("sets only", dayLevel(16, 0), 3);
  check("minutes only", dayLevel(0, 90), 4);
  check("light lift + long ride takes the ride", dayLevel(4, 90), 4);
  check("heavy lift + short walk takes the lift", dayLevel(20, 15), 4);
  check("nothing at all", dayLevel(0, 0), 0);
}

console.log("\n== the bug this fixes, end to end ==");
{
  // Before 0.3 both of these painted the same faintest square.
  const sessions = [
    cardio("2026-07-06", "Easy run", 20),
    cardio("2026-07-08", "Zone 2 cycling", 240),
    cardio("2026-07-10", "Swim", null),
  ];
  const m = buildMonth(sessions, 2026, 7, OPTS);
  const byDay = Object.fromEntries(m.cells.filter(Boolean).map((c) => [c!.date.day, c!]));
  check("20 min run reads light", byDay[6].level, 1);
  check("4 hour ride reads full", byDay[8].level, 4);
  check("they are no longer the same", byDay[6].level !== byDay[8].level, true);
  check("no duration recorded still shows up", byDay[10].level, 1);
  check("minutes surface on the cell", byDay[8].minutes, 240);
  check("a rest day is still empty", byDay[7].level, 0);
  check("cardio adds no phantom sets", m.totalSets, 0);
}

console.log("\n== minutes parsing is defensive ==");
{
  check("absent is null, not zero", parseMinutes(undefined), null);
  check("null", parseMinutes(null), null);
  check("empty string", parseMinutes(""), null);
  check("zero is nothing recorded", parseMinutes(0), null);
  check("negative rejected", parseMinutes(-30), null);
  check("string number accepted", parseMinutes("45"), 45);
  check("rounded", parseMinutes(45.6), 46);
  check("garbage rejected", parseMinutes("about an hour"), null);
  check("capped at a day", parseMinutes(99999), 1440);
}

console.log("\n== duration labels ==");
{
  check("under an hour", formatMinutes(45), "45 min");
  check("exactly an hour", formatMinutes(60), "1 h");
  check("past an hour", formatMinutes(90), "1 h 30 m");
  check("two hours", formatMinutes(120), "2 h");
}

console.log("\n== every quick log alias names a template that exists ==");
{
  // Renaming a template used to leave these pointing at nothing, and the block
  // degraded to a generic button instead of failing anywhere visible.
  const dead = Object.entries(SESSION_ALIAS_TARGETS)
    .filter(([, id]) => id !== "other" && findTemplate(id, DEFAULT_TEMPLATES) === null)
    .map(([alias, id]) => `${alias} -> ${id}`);
  check("no alias points at a removed template", dead, []);
  check("the lift reaches the day that trains it", resolveSession("deadlift", DEFAULT_TEMPLATES), "pl-legs-b");
  check("so does the session name", resolveSession("Legs A", DEFAULT_TEMPLATES), "pl-legs-a");
  check("and the way the day is titled", resolveSession("heavy squat", DEFAULT_TEMPLATES), "pl-legs-a");
  // The lift is in the day name, so the week reads as what you are about
  // to do rather than as a letter you have to remember the meaning of.
  check("named for the lift", DEFAULT_TEMPLATES.filter((t) => t.id.startsWith("pl-")).map((t) => t.name),
    ["Push, heavy bench", "Pull", "Legs, heavy squat", "Push, moderate bench", "Legs, heavy deadlift"]);
  check("a raw id still works", resolveSession("pl-pull", DEFAULT_TEMPLATES), "pl-pull");
  // push/pull/legs keep their own meaning rather than being hijacked.
  check("push is still the push day", resolveSession("push", DEFAULT_TEMPLATES), "push");
  check("an unknown word resolves to nothing", resolveSession("leg day 7", DEFAULT_TEMPLATES), null);
}

console.log("\n== the powerlifting plan ==");
{
  const p = plan_(POWERLIFTING_PLAN_ID);
  check("plan exists", p.id, POWERLIFTING_PLAN_ID);
  check("seven days", p.slots.length, 7);
  check("slot order", p.slots, ["pl-push-heavy","pl-pull","pl-legs-a","pl-push-moderate","pl-pull","cardio","pl-legs-b"]);
  // Pull repeats, the way push and legs repeat on push/pull/legs. The two push
  // days and the two leg days are different sessions, so they are not the same
  // template twice.
  check("pull is the only repeated slot", p.slots.filter((id) => id === "pl-pull").length, 2);
  check("tracks lifts", planTracksLifts(p, DEFAULT_TEMPLATES), true);
  check("three day plan does not", planTracksLifts(plan_("three-day"), DEFAULT_TEMPLATES), false);
  check("every slot resolves to a template", p.slots.every((id) => findTemplate(id, DEFAULT_TEMPLATES) !== null), true);
  // No catch-up day. There is no session in this week that is lighter than the
  // rest, so nominating one would be inventing a rest day the routine has not
  // got. Push/pull/legs has none either, for the same reason.
  check("no catch-up slot", p.catchUpTemplateId, undefined);
}

console.log("\n== main lifts ==");
{
  check("exactly three, forever", MAIN_LIFTS.length, 3);
  check("ids", MAIN_LIFTS.map((l) => l.id), ["squat", "bench", "deadlift"]);
  check("squat is quad volume", MAIN_LIFTS.find((l) => l.id === "squat")!.muscle, "quads");
  check("bench is chest volume", MAIN_LIFTS.find((l) => l.id === "bench")!.muscle, "chest");
  check("deadlift is hamstring volume", MAIN_LIFTS.find((l) => l.id === "deadlift")!.muscle, "hamstrings");

  // Four of the six powerlifting days put a bar in your hands. The leg days
  // carry two lifts each: a heavy one and a lighter exposure of the other.
  const withLifts = DEFAULT_TEMPLATES.filter((t) => (t.lifts?.length ?? 0) > 0);
  check("four templates track a lift", withLifts.map((t) => t.id),
    ["pl-push-heavy", "pl-legs-a", "pl-push-moderate", "pl-legs-b"]);
  check("push days carry one lift", withLifts.filter((t) => t.lifts!.length === 1).map((t) => t.id),
    ["pl-push-heavy", "pl-push-moderate"]);
  check("legs A is squat then deadlift", findTemplate("pl-legs-a", DEFAULT_TEMPLATES)!.lifts!.map((l) => l.id),
    ["squat", "deadlift"]);
  check("legs B is deadlift then squat", findTemplate("pl-legs-b", DEFAULT_TEMPLATES)!.lifts!.map((l) => l.id),
    ["deadlift", "squat"]);
  // Each lift gets one heavy exposure and one lighter one across the week.
  check("bench twice", withLifts.flatMap((t) => t.lifts!).filter((l) => l.id === "bench").map((l) => l.sets), [5, 4]);
  check("squat twice", withLifts.flatMap((t) => t.lifts!).filter((l) => l.id === "squat").map((l) => l.sets), [5, 3]);
  check("deadlift twice", withLifts.flatMap((t) => t.lifts!).filter((l) => l.id === "deadlift").map((l) => l.sets), [3, 4]);
}

console.log("\n== lift sets fold into their muscle ==");
{
  const legsA = findTemplate("pl-legs-a", DEFAULT_TEMPLATES)!;
  check("raw sets exclude the lifts", legsA.sets.quads, 3);
  check("the squat folds into quads", templateSetsWithLifts(legsA).quads, 8);
  // RDLs and speed pulls are logged against the deadlift, so they land on
  // hamstrings even though legs A never lists hamstrings itself.
  check("the light pull folds into hamstrings", templateSetsWithLifts(legsA).hamstrings, 3);
  check("legs A trains three groups", Object.keys(templateSetsWithLifts(legsA)), ["quads", "calves", "hamstrings"]);
  check("template total counts both lifts", templateTotal(legsA), 3 + 3 + 5 + 3);

  const legsB = findTemplate("pl-legs-b", DEFAULT_TEMPLATES)!;
  check("the heavy pull folds into hamstrings", templateSetsWithLifts(legsB).hamstrings, 7);
  check("the moderate squat still counts", templateSetsWithLifts(legsB).quads, 3);
  check("legs B trains three groups", Object.keys(templateSetsWithLifts(legsB)), ["hamstrings", "calves", "quads"]);

  const heavy = findTemplate("pl-push-heavy", DEFAULT_TEMPLATES)!;
  check("bench folds into chest", templateSetsWithLifts(heavy).chest, 5);
  check("push is bench, shoulders and triceps", Object.keys(templateSetsWithLifts(heavy)), ["shoulders", "triceps", "chest"]);
  const moderate = findTemplate("pl-push-moderate", DEFAULT_TEMPLATES)!;
  check("the second bench day is lighter", templateSetsWithLifts(moderate).chest, 4);
  check("its accessory work is the same", moderate.sets, heavy.sets);

  // Rear delts live in upper back on the canonical list, so pull day has no
  // shoulder row: the volume is already counted where it belongs.
  const pull = findTemplate("pl-pull", DEFAULT_TEMPLATES)!;
  check("pull is back, biceps and forearms", Object.keys(pull.sets).sort(),
    ["biceps", "forearms", "lats and lower back", "upper back"]);
  check("pull tracks no lift", pull.lifts, undefined);
  check("no shoulders on pull day", pull.sets.shoulders, undefined);

  // A template with no lifts must be unchanged by the fold.
  const upper = findTemplate("upper", DEFAULT_TEMPLATES)!;
  check("no lifts, no change", templateSetsWithLifts(upper), upper.sets);
}

console.log("\n== the weekly targets match what a completed week logs ==");
{
  const targets = deriveVolumeTargets(plan_(POWERLIFTING_PLAN_ID), DEFAULT_TEMPLATES);
  const by = Object.fromEntries(targets.map((t) => [t.muscle, t]));

  // Each lift gets a heavy day and a lighter one, so each lift's muscle carries
  // volume from two sessions rather than one.
  check("chest is both bench days", by.chest.target, 5 + 4);
  check("quads are the heavy squat plus the moderate one", by.quads.target, 8 + 3);
  check("hamstrings are the heavy pull plus the RDLs", by.hamstrings.target, 7 + 3);

  // Pull runs twice, exactly as it does on push/pull/legs.
  check("upper back from two pull days", by["upper back"].target, 10);
  check("lats from two pull days", by["lats and lower back"].target, 10);
  check("biceps from two pull days", by.biceps.target, 8);
  check("forearms from two pull days", by.forearms.target, 6);

  check("shoulders from two push days", by.shoulders.target, 8);
  check("triceps from two push days", by.triceps.target, 8);
  check("calves from both leg days", by.calves.target, 6);

  // The fold is what makes a target reachable: a completed legs A commits 8
  // quad sets, which is most of the week's quad bar on its own.
  check("a completed day fills its share", templateSetsWithLifts(findTemplate("pl-legs-a", DEFAULT_TEMPLATES)!).quads, 8);

  // Only what the routine actually programs carries a weekly target. Glutes
  // and core are trained by plenty of people on this split, but nothing here
  // prescribes them, so neither gets a bar nothing is built to fill.
  check("no target for anything unprogrammed", targets.map((t) => t.muscle).sort(),
    ["biceps", "calves", "chest", "forearms", "hamstrings", "lats and lower back",
     "quads", "shoulders", "triceps", "upper back"]);
}

console.log("\n== folding at commit never double counts ==");
{
  const folded = foldLiftsIntoSets({ quads: 3, glutes: 2 }, { squat: [135, 135, 225] });
  check("lift sets added to quads", folded.quads, 6);
  check("untouched muscle", folded.glutes, 2);
  check("empty lifts is a no-op", foldLiftsIntoSets({ quads: 3 }, {}), { quads: 3 });
  check("lift on a muscle with no accessories", foldLiftsIntoSets({}, { bench: [100, 100] }).chest, 2);
  // The input must not be mutated: the sheet reuses it.
  const original = { quads: 3 };
  foldLiftsIntoSets(original, { squat: [100] });
  check("input untouched", original, { quads: 3 });
}

console.log("\n== lift frontmatter parsing is defensive ==");
{
  check("well formed", normalizeLiftSets({ squat: [135, 225] }), { squat: [135, 225] });
  check("unknown lift dropped", normalizeLiftSets({ curl: [50] }), {});
  check("non-array dropped", normalizeLiftSets({ squat: 135 }), {});
  check("zero and negative weights dropped", normalizeLiftSets({ squat: [0, -5, 100] }), { squat: [100] });
  check("string weights coerced", normalizeLiftSets({ bench: ["135", "185"] }), { bench: [135, 185] });
  check("garbage weights dropped", normalizeLiftSets({ bench: ["heavy"] }), {});
  check("empty list not stored", normalizeLiftSets({ squat: [] }), {});
  check("null", normalizeLiftSets(null), {});
  check("array at the top level", normalizeLiftSets([1, 2]), {});
  check("float noise rounded", normalizeLiftSets({ squat: [100.005] }), { squat: [100.01] });
}

console.log("\n== set grouping reads the way a lifter talks ==");
{
  check("two runs", groupSets([145, 145, 225, 225]), [{ weight: 145, count: 2 }, { weight: 225, count: 2 }]);
  check("single set", groupSets([100]), [{ weight: 100, count: 1 }]);
  check("empty", groupSets([]), []);
  // A ramp back down is three runs, because that is what happened.
  check("non-consecutive repeats stay separate", groupSets([135, 185, 135]).length, 3);

  check("the requested phrasing", formatLiftSets([145, 145, 225, 225], "lb"), "2 x 145 lb, 2 x 225 lb");
  check("a lone set has no multiplier", formatLiftSets([225], "lb"), "225 lb");
  check("kg", formatLiftSets([60, 60], "kg"), "2 x 60 kg");
  check("halves survive", formatWeight(102.5, "kg"), "102.5 kg");
  check("no trailing zeros", formatWeight(135, "lb"), "135 lb");
  check("plate-sized steps", [WEIGHT_STEP.lb, WEIGHT_STEP.kg], [5, 2.5]);
}

console.log("\n== lift history ==");
{
  const sessions = [
    pl("2026-07-06", "pl-legs-a", { squat: [135, 135, 225, 225] }),
    pl("2026-07-08", "pl-push-heavy", { bench: [95, 135, 135] }),
    pl("2026-07-13", "pl-legs-a", { squat: [135, 225, 245] }),
    pl("2026-07-20", "pl-legs-a", { squat: [135, 225, 235] }),
  ];

  const squat = liftHistory(sessions, "squat");
  check("three squat sessions", squat.length, 3);
  check("oldest first", squat.map((e) => e.dateIso), ["2026-07-06","2026-07-13","2026-07-20"]);
  check("top set", squat[1].topSet, 245);
  check("sets counted", squat[0].sets, 4);
  check("volume is the sum of the bar weights", squat[0].volume, 720);
  check("bench kept separate", liftHistory(sessions, "bench").length, 1);
  check("a lift never logged", liftHistory(sessions, "deadlift"), []);

  check("last squat overall", lastLift(sessions, "squat")!.dateIso, "2026-07-20");
  // Backdating: compare against the workout that actually preceded it.
  check("last squat before the 13th", lastLift(sessions, "squat", parseIsoDate("2026-07-13")!)!.dateIso, "2026-07-06");
  check("nothing precedes the first", lastLift(sessions, "squat", parseIsoDate("2026-07-01")!), null);
  check("no history at all", lastLift(sessions, "deadlift"), null);

  check("the line above the card", describeLastLift(lastLift(sessions, "squat", parseIsoDate("2026-07-13")!)),
    "Last workout, Mon 6 Jul: 2 x 135 lb, 2 x 225 lb");
  check("no history, no line", describeLastLift(null), null);

  // Prefill is last time's *first* set: lifters ramp from the same place.
  check("prefill", prefillWeight(lastLift(sessions, "squat")), 135);
  check("prefill with no history", prefillWeight(null), null);

  const summary = summarizeLift(sessions, "squat", "lb");
  check("sessions", summary.sessions, 3);
  check("total sets", summary.totalSets, 10);
  check("best ever", summary.best, 245);
  check("best date", formatIsoDate(summary.bestDate!), "2026-07-13");
  check("latest top set", summary.latest, 235);
  check("change against the previous session", summary.change, -10);
  check("name", summary.name, "Squat");

  check("all three summarised", summarizeLifts(sessions, "lb").map((l) => l.id), ["squat","bench","deadlift"]);
  check("a lift with no history summarises to zero", summarizeLifts(sessions, "lb")[2].sessions, 0);
  check("change needs two sessions", summarizeLift(sessions, "bench", "lb").change, null);
  check("vault has lift data", hasLiftHistory(sessions), true);
  check("a three day vault has none", hasLiftHistory([s("2026-07-06", "upper")]), false);
}

console.log("\n== the repeated pull day fills both of its slots ==");
{
  // Two pull days in one week must fill both slots, not one plus a bonus.
  // This is the same shape push and legs have on push/pull/legs, and it is the
  // one thing a routine with a repeated slot can get wrong.
  const sessions = [
    pl("2026-07-07", "pl-pull"),
    pl("2026-07-10", "pl-pull"),
  ];
  const w = deriveWeekState(sessions, parseIsoDate("2026-07-11")!, PL);
  check("seven slots", w.requiredTotal, 7);
  check("both pull days filled", w.requiredDone, 2);
  check("named by occurrence", w.slots.filter((x) => x.templateId === "pl-pull").map((x) => x.name), ["Pull 1", "Pull 2"]);
  check("nothing spilled to bonus", w.bonusSessions.length, 0);
  check("neither is an 'other' session", w.otherSessions.length, 0);
}

console.log("\n== a complete powerlifting week ==");
{
  const sessions = [
    pl("2026-07-06", "pl-push-heavy", { bench: [135, 185, 185, 195, 195] }),
    pl("2026-07-07", "pl-pull"),
    pl("2026-07-08", "pl-legs-a", { squat: [135, 225, 245, 245, 255], deadlift: [185, 185, 205] }),
    pl("2026-07-09", "pl-push-moderate", { bench: [135, 165, 165, 175] }),
    pl("2026-07-10", "pl-pull"),
    cardio("2026-07-11", "Zone 2 cycling", 75),
    pl("2026-07-12", "pl-legs-b", { deadlift: [225, 315, 315, 335], squat: [135, 185, 205] }),
  ];
  const w = deriveWeekState(sessions, parseIsoDate("2026-07-12")!, PL);
  check("7 of 7", [w.requiredDone, w.requiredTotal], [7, 7]);
  check("complete", w.complete, true);
  check("bonus unlocked", w.bonusUnlocked, true);
  check("no strays", w.bonusSessions.length, 0);

  // A week done as written lands on every derived target, which is the whole
  // point of deriving them: the routine is the goal, not a number beside it.
  const targets = deriveVolumeTargets(plan_(POWERLIFTING_PLAN_ID), DEFAULT_TEMPLATES);
  for (const t of targets) {
    check(`${t.muscle} hits its target`, w.volume[t.muscle] ?? 0, t.target);
  }
  check("both bench days in the chest total", w.volume.chest, 9);
  check("heavy and moderate squats in the quad total", w.volume.quads, 11);
  check("the RDLs and the heavy pull in the hamstring total", w.volume.hamstrings, 10);

  const st = computeStreaks(sessions, PL, parseIsoDate("2026-07-12")!);
  check("a complete week is a streak of one", st.current, 1);
}

console.log("\n== migration: switching split leaves history alone ==");
{
  // Three complete push/pull/legs weeks, then a move to powerlifting.
  const ppl = (mondayIso: string) => {
    const d = parseIsoDate(mondayIso)!;
    const iso = (o: number) => formatIsoDate(addDays(d, o));
    return ["push","pull","legs","push","pull","legs","cardio"].map((id, i) => {
      const rec = s(iso(i), id === "cardio" ? "cardio" : id);
      return { ...rec, planId: "ppl" };
    });
  };
  const history = [...ppl("2026-06-01"), ...ppl("2026-06-08"), ...ppl("2026-06-15")];

  // The user is now on powerlifting. Past weeks must still read as complete.
  const st = computeStreaks(history, PL, parseIsoDate("2026-06-21")!);
  check("three past ppl weeks survive the switch", st.best, 3);
  check("current streak intact", st.current, 3);

  // And judged the other way round too: a three day history under powerlifting.
  const threeDay = [...week("2026-06-01"), ...week("2026-06-08")].map((r) => ({ ...r, planId: "three-day" }));
  check("three day weeks survive too", computeStreaks(threeDay, PL, parseIsoDate("2026-06-14")!).best, 2);

  // No template id collides between the old split and the new one.
  const plIds = plan_(POWERLIFTING_PLAN_ID).slots;
  const oldIds = [...plan_("ppl").slots, ...plan_("three-day").slots, ...plan_("upper-lower").slots];
  const shared = plIds.filter((id) => oldIds.includes(id));
  check("only cardio is shared, and it means the same thing", shared, ["cardio"]);
}

console.log("\n== powerlifting templates stay inside their plan ==");
{
  const onThreeDay = bonusTemplatesFor(plan_("three-day"), DEFAULT_TEMPLATES).map((t) => t.id);
  check("no powerlifting day offered on the three day plan", onThreeDay, ["push","pull","legs","rehab"]);

  const onPl = bonusTemplatesFor(plan_(POWERLIFTING_PLAN_ID), DEFAULT_TEMPLATES).map((t) => t.id);
  check("ordinary gym work is still a bonus on powerlifting", onPl, ["upper","lower","full","push","pull","legs","rehab"]);
  check("no pl template offered as its own bonus", onPl.some((id) => id.startsWith("pl-")), false);
}

console.log("\n== the catch-up nudge follows the plan ==");
{
  // Powerlifting names no catch-up day. Nothing in its week is lighter than
  // the rest, so there is no honest session to point a behind user at, and a
  // nudge toward an arbitrary one would just be picking for them.
  const w = deriveWeekState([], parseIsoDate("2026-07-10")!, PL);
  check("behind, but nothing to nudge toward", shouldNudgeCatchUp(w, PL.plan), false);
  check("the next slot is still the first unfilled one", suggestNext(w, PL.plan)!.slot.templateId, "pl-push-heavy");

  // The three day plan does name one, and that is where a nudge comes from.
  const tw = deriveWeekState([], parseIsoDate("2026-07-10")!, OPTS);
  check("three day nudges when behind and late", shouldNudgeCatchUp(tw, OPTS.plan), true);
  check("surfaces the full body day", suggestNext(tw, OPTS.plan)!.slot.templateId, "full");
  check("ordered first", orderSlots(tw, OPTS.plan)[0].templateId, "full");

  // Plans naming no catch-up template get none.
  const uw = deriveWeekState([], parseIsoDate("2026-07-10")!, UL);
  check("upper/lower has no catch-up slot", shouldNudgeCatchUp(uw, UL.plan), false);
}

console.log("\n== week keys order correctly, which is what defers a switch ==");
{
  check("same year", "2026-W36" < "2026-W37", true);
  check("padded weeks sort numerically", "2026-W09" < "2026-W10", true);
  check("across a year boundary", "2026-W52" < "2027-W01", true);
  check("equal week is not before", "2026-W37" < "2026-W37", false);
}

console.log("\n== the mid-week hazard the deferred switch exists to avoid ==");
{
  // Three push/pull/legs sessions logged Mon-Wed, then the user switches to
  // powerlifting on the Thursday. Nothing is lost — but this is what it looks
  // like, and it is why the switch can be deferred to the week boundary.
  const inProgress = ["push", "pull", "legs"].map((id, i) =>
    ({ ...s(formatIsoDate(addDays(parseIsoDate("2026-07-06")!, i)), id), planId: "ppl" }));

  const asPpl = deriveWeekState(inProgress, parseIsoDate("2026-07-09")!, PPL);
  check("under the old plan the week reads 3 of 7", [asPpl.requiredDone, asPpl.requiredTotal], [3, 7]);
  check("nothing stray", asPpl.bonusSessions.length, 0);

  const asPl = deriveWeekState(inProgress, parseIsoDate("2026-07-09")!, PL);
  check("switching now empties the week", asPl.requiredDone, 0);
  check("the work is still there, as strays", asPl.bonusSessions.length, 3);
  check("and its volume still counts", asPl.totalSets, inProgress.reduce((a, r) => a + r.totalSets, 0));

  // The point: no note changed, only the lens. Deferring means the week is
  // never seen through the wrong one.
  check("no session was rewritten", inProgress.map((r) => r.templateId), ["push","pull","legs"]);

  // And the streak is computed per-week under the plan each week was logged
  // under, so even an immediate switch cannot retroactively break history.
  const past = [
    ...["push","pull","legs","push","pull","legs","cardio"].map((id, i) =>
      ({ ...s(formatIsoDate(addDays(parseIsoDate("2026-06-29")!, i)), id), planId: "ppl" })),
    ...inProgress,
  ];
  check("last week still counts as complete on the new plan", computeStreaks(past, PL, parseIsoDate("2026-07-09")!).best, 1);
}

console.log("\n== deferring: the week the new plan takes over from ==");
{
  // resolvePendingPlan() compares the current week key against the stored one.
  // Thursday 9 July 2026 sits in W28; the next week is W29.
  const thursday = parseIsoDate("2026-07-09")!;
  check("current week", weekKeyFor(thursday, 1), "2026-W28");
  check("next week", weekKeyFor(addDays(startOfWeek(thursday, 1), 7), 1), "2026-W29");
  check("not yet due", weekKeyFor(thursday, 1) < "2026-W29", true);
  // On the Monday it becomes due, and stays due every day after.
  check("due on the Monday", weekKeyFor(parseIsoDate("2026-07-13")!, 1) < "2026-W29", false);
  check("still due later that week", weekKeyFor(parseIsoDate("2026-07-17")!, 1) < "2026-W29", false);
}

console.log("\n== a week key resolves back to its own first day ==");
{
  // Exact inverse of weekKeyFor, which is what lets a stored key be shown as
  // a date rather than as vault vocabulary.
  for (const iso of ["2026-01-01", "2026-07-09", "2026-12-31", "2027-01-04", "2024-02-29"]) {
    const date = parseIsoDate(iso)!;
    const key = weekKeyFor(date, 1);
    check(`  ${iso} round trips`, formatIsoDate(startOfWeekKey(key, 1)!), formatIsoDate(startOfWeek(date, 1)));
  }
  check("a Sunday-start week too", formatIsoDate(startOfWeekKey(weekKeyFor(parseIsoDate("2026-07-09")!, 0), 0)!),
    formatIsoDate(startOfWeek(parseIsoDate("2026-07-09")!, 0)));
  check("malformed key", startOfWeekKey("nonsense", 1), null);
  check("week 0 rejected", startOfWeekKey("2026-W00", 1), null);
  check("week 54 rejected", startOfWeekKey("2026-W54", 1), null);
}

console.log("\n== lift goals and per-lift stat card numbers ==");
{
  const sessions = [
    pl("2026-06-15", "pl-push-heavy", { bench: [100, 150, 200] }),
    pl("2026-06-22", "pl-push-heavy", { bench: [100, 200, 250] }),
  ];
  // volume 450 + 550 = 1000 across 6 sets
  const none = summarizeLift(sessions, "bench", "lb");
  check("PR is the heaviest set ever", none.best, 250);
  check("total sets logged", none.totalSets, 6);
  check("average per set", none.averageWeight, 166.7);
  check("no goal set", [none.goal, none.toGoal], [null, null]);

  const short = summarizeLift(sessions, "bench", "lb", 315);
  check("goal recorded", short.goal, 315);
  check("distance from PR to goal", short.toGoal, 65);

  const met = summarizeLift(sessions, "bench", "lb", 225);
  check("goal reached reads as zero or less", (met.toGoal ?? 1) <= 0, true);
  check("exactly on the goal counts as reached", summarizeLift(sessions, "bench", "lb", 250).toGoal, 0);

  check("a nonsense goal is no goal", summarizeLift(sessions, "bench", "lb", 0).goal, null);
  check("a lift with no history averages zero", summarizeLift(sessions, "squat", "lb").averageWeight, 0);

  const all = summarizeLifts(sessions, "lb", { bench: 315, squat: 405 });
  // Canonical order is squat, bench, deadlift.
  check("goals applied per lift", all.map((l) => l.goal), [405, 315, null]);
}

console.log("\n== goal settings are validated like everything else from disk ==");
{
  check("well formed", normalizeLiftGoals({ squat: 405, bench: 315, deadlift: 495 }),
    { squat: 405, bench: 315, deadlift: 495 });
  check("unknown lift dropped", normalizeLiftGoals({ curl: 100 }), {});
  check("zero is no goal", normalizeLiftGoals({ squat: 0 }), {});
  check("negative dropped", normalizeLiftGoals({ squat: -100 }), {});
  check("string coerced", normalizeLiftGoals({ squat: "405" }), { squat: 405 });
  check("garbage dropped", normalizeLiftGoals({ squat: "heavy" }), {});
  check("null", normalizeLiftGoals(null), {});
  check("array", normalizeLiftGoals([405]), {});
}
