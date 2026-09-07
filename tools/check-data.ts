import { deriveWeekState, computeStreaks } from "../src/data/week-state";
import { DEFAULT_TEMPLATES, MAIN_LIFTS, REHAB_AREAS, findTemplate, templateSetsWithLifts, templateTotal } from "../src/data/templates";
import { PLANS, findPlan, bonusTemplatesFor, slotCount } from "../src/data/plans";
import { parseIsoDate, weekKeyFor, formatIsoDate, addDays } from "../src/data/dates";
import type { SessionRecord } from "../src/data/types";

const OPTS = { weekStart: 1 as const, templates: DEFAULT_TEMPLATES, plan: findPlan("three-day") };
const PPL = { ...OPTS, plan: findPlan("ppl") };
const UL = { ...OPTS, plan: findPlan("upper-lower") };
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
    weekKey: weekKeyFor(date, 1),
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
    weekKey: weekKeyFor(date, 1),
    templateId: "other", planId: null, slot: "other",
    sets: {}, totalSets: 0, activity,
    lifts: {}, liftUnit: "lb", minutes: null,
  };
}

/** A cardio session with a duration, which is what 0.3 added. */
function cardio(iso: string, activity: string, minutes: number | null): SessionRecord {
  const date = parseIsoDate(iso)!;
  return {
    file: { path: `DOMS/log/${iso}-c${++n}.md` } as any,
    date, dateIso: iso,
    weekKey: weekKeyFor(date, 1),
    templateId: "cardio", planId: null, slot: "required",
    sets: {}, totalSets: 0, activity,
    lifts: {}, liftUnit: "lb", minutes,
  };
}

/** A powerlifting session: accessory sets plus one main lift's weights. */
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
    weekKey: weekKeyFor(date, 1),
    templateId, planId: "powerlifting", slot: "required",
    sets, totalSets: total, activity: null,
    lifts, liftUnit: "lb", minutes: null,
  };
}

// --- week state -----------------------------------------------------------
console.log("== week state, mid week, 1 of 3 done ==");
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
  check("chest (3 required + push 5)", w.volume.chest, 12);
  check("back", w.volume.back, 7);
  check("quads", w.volume.quads, 8);
}

console.log("\n== spec §3 derived volume from a perfect required week ==");
{
  const sessions = [s("2026-07-27","upper"), s("2026-07-29","lower"), s("2026-07-31","full")];
  const w = deriveWeekState(sessions, parseIsoDate("2026-07-31")!, OPTS);
  const want = { chest:7, back:7, shoulders:5, quads:8, hamstrings:6, glutes:6, calves:3, core:3, biceps:2, triceps:2 };
  for (const [m, v] of Object.entries(want)) check(`  ${m}`, w.volume[m], v);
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
import { deriveVolumeTargets, isWithinBand } from "../src/data/volume";
console.log("\n== derived volume bands (spec §3 + absolute floor) ==");
{
  const targets = deriveVolumeTargets(findPlan("three-day"), DEFAULT_TEMPLATES);
  const by = Object.fromEntries(targets.map((t) => [t.muscle, t]));
  check("quads target", by.quads.target, 8);
  check("quads band", [by.quads.min, by.quads.max], [6.8, 9.2]);
  // the case a pure percentage breaks on
  check("biceps target", by.biceps.target, 2);
  check("biceps band widened by floor", [by.biceps.min, by.biceps.max], [1, 3]);
  check("biceps 2 in band", isWithinBand(by.biceps, 2), true);
  check("biceps 3 in band", isWithinBand(by.biceps, 3), true);
  check("biceps 1 in band", isWithinBand(by.biceps, 1), true);
  check("biceps 4 out of band", isWithinBand(by.biceps, 4), false);
  check("quads 8 in band", isWithinBand(by.quads, 8), true);
  check("quads 12 out of band", isWithinBand(by.quads, 12), false);
  check("sorted by target desc", targets[0].muscle, "quads");
}


// --- suggestion / time pressure -------------------------------------------
import { suggestNext, orderSlots, shouldNudgeCatchUp } from "../src/data/suggest";
console.log("\n== suggested next slot and full body nudge ==");
{
  // Monday, nothing done: plain next up, no nudge
  const w = deriveWeekState([], parseIsoDate("2026-07-27")!, OPTS);
  check("no nudge early in week", shouldNudgeCatchUp(w, OPTS.plan), false);
  check("suggests first open slot", suggestNext(w, OPTS.plan)!.slot.templateId, "upper");
  check("nudge copy absent", suggestNext(w, OPTS.plan)!.nudge, null);
}
{
  // Thursday (4 left), 0 done -> more than half over, under two slots
  const w = deriveWeekState([], parseIsoDate("2026-07-30")!, OPTS);
  check("daysLeft Thu", w.daysLeft, 4);
  check("no nudge with 4 left", shouldNudgeCatchUp(w, OPTS.plan), false);
}
{
  // Friday (3 left), 0 done -> nudge full body
  const w = deriveWeekState([], parseIsoDate("2026-07-31")!, OPTS);
  check("daysLeft Fri", w.daysLeft, 3);
  check("nudges full body", shouldNudgeCatchUp(w, OPTS.plan), true);
  check("suggests full", suggestNext(w, OPTS.plan)!.slot.templateId, "full");
  check("nudge copy", suggestNext(w, OPTS.plan)!.nudge, "Short on time? Do this one.");
  check("full body ordered first", orderSlots(w, OPTS.plan)[0].templateId, "full");
}
{
  // Friday but two already done -> no nudge, not under pressure
  const sessions = [s("2026-07-27", "upper"), s("2026-07-29", "lower")];
  const w = deriveWeekState(sessions, parseIsoDate("2026-07-31")!, OPTS);
  check("no nudge with 2 done", shouldNudgeCatchUp(w, OPTS.plan), false);
  check("suggests remaining slot", suggestNext(w, OPTS.plan)!.slot.templateId, "full");
}
{
  // Friday, full body already done -> nudge cannot apply
  const sessions = [s("2026-07-27", "full")];
  const w = deriveWeekState(sessions, parseIsoDate("2026-07-31")!, OPTS);
  check("no nudge when full body done", shouldNudgeCatchUp(w, OPTS.plan), false);
}
{
  // all done -> nothing to suggest
  const sessions = [s("2026-07-27","upper"), s("2026-07-28","lower"), s("2026-07-29","full")];
  const w = deriveWeekState(sessions, parseIsoDate("2026-07-31")!, OPTS);
  check("nothing suggested", suggestNext(w, OPTS.plan), null);
  check("order keeps all three", orderSlots(w, OPTS.plan).length, 3);
}
{
  // completed slots sort after open ones
  const sessions = [s("2026-07-27", "upper")];
  const w = deriveWeekState(sessions, parseIsoDate("2026-07-28")!, OPTS);
  check("done slot last", orderSlots(w, OPTS.plan).map((x) => x.done), [false, false, true]);
}


// --- stats -----------------------------------------------------------------
import { summarize, buildMonth, intensityLevel, weeklyHitRate, cumulativeVolume } from "../src/data/stats";
import { shiftMonth, startOfWeek, startOfWeekKey } from "../src/data/dates";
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

console.log("\n== weekly hit rate ==");
{
  check("no sessions -> null rate", weeklyHitRate([], 12, OPTS, NOW)[0].rate, null);
}
{
  // one perfect week, and it is the current week -> window starts there
  const sessions = week("2026-07-27");
  const rates = weeklyHitRate(sessions, 12, OPTS, NOW);
  const by = Object.fromEntries(rates.map((r) => [r.muscle, r]));
  check("only 1 week counted", by.quads.weeks, 1);
  check("quads hit", by.quads.hit, 1);
  check("quads rate", by.quads.rate, 1);
  check("biceps hit (floor saves it)", by.biceps.hit, 1);
}
{
  // two weeks tracked, only one complete
  const sessions = [...week("2026-07-20"), s("2026-07-27", "upper")];
  const rates = weeklyHitRate(sessions, 12, OPTS, NOW);
  const by = Object.fromEntries(rates.map((r) => [r.muscle, r]));
  check("2 weeks counted", by.quads.weeks, 2);
  check("quads hit only the full week", by.quads.hit, 1);
  check("quads rate", by.quads.rate, 0.5);
}

console.log("\n== cumulative volume ==");
{
  const sessions = [...week("2026-07-20"), s("2026-07-27", "push")];
  const totals = cumulativeVolume(sessions);
  const by = Object.fromEntries(totals.map((t) => [t.muscle, t.sets]));
  check("chest 7 + push 5", by.chest, 12);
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
  check("rehab categories", SEED_REHAB.length, 16);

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
import { findTemplate } from "../src/data/templates";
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
  const bare = STARTER_CONTENT.filter(
    (n) => n.category === "rehab" && (n.videos ?? []).length === 0,
  ).map((n) => n.slug);
  check("only balance lacks video coverage", bare, ["balance"]);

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


console.log(fails === 0 ? "\nALL PASS" : `\n${fails} FAILURES`);


// ==========================================================================
// 0.3 — cardio duration and the powerlifting split
// ==========================================================================

import { durationLevel, dayLevel } from "../src/data/stats";
import { findPlan as plan_, planTracksLifts, POWERLIFTING_PLAN_ID } from "../src/data/plans";
import { groupSets, formatLiftSets, liftHistory, lastLift, describeLastLift, prefillWeight, summarizeLift, summarizeLifts, hasLiftHistory } from "../src/data/lifts";
import { normalizeLiftGoals } from "../src/settings/types";
import { parseLifts, parseMinutes, foldLiftsIntoSets } from "../src/data/session-store";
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

console.log("\n== the powerlifting plan ==");
{
  const p = plan_(POWERLIFTING_PLAN_ID);
  check("plan exists", p.id, POWERLIFTING_PLAN_ID);
  check("seven days", p.slots.length, 7);
  check("slot order", p.slots, ["pl-squat","pl-shoulders-arms","pl-light","pl-deadlift","pl-bench","pl-light","cardio"]);
  check("tracks lifts", planTracksLifts(p, DEFAULT_TEMPLATES), true);
  check("three day plan does not", planTracksLifts(plan_("three-day"), DEFAULT_TEMPLATES), false);
  check("every slot resolves to a template", p.slots.every((id) => findTemplate(id, DEFAULT_TEMPLATES) !== null), true);
  check("catch-up slot is the light day", p.catchUpTemplateId, "pl-light");
}

console.log("\n== main lifts ==");
{
  check("exactly three, forever", MAIN_LIFTS.length, 3);
  check("ids", MAIN_LIFTS.map((l) => l.id), ["squat", "bench", "deadlift"]);
  check("squat is quad volume", MAIN_LIFTS.find((l) => l.id === "squat")!.muscle, "quads");
  check("bench is chest volume", MAIN_LIFTS.find((l) => l.id === "bench")!.muscle, "chest");
  check("deadlift is hamstring volume", MAIN_LIFTS.find((l) => l.id === "deadlift")!.muscle, "hamstrings");

  // Only the three lift days declare a lift, and only one each.
  const withLifts = DEFAULT_TEMPLATES.filter((t) => (t.lifts?.length ?? 0) > 0);
  check("three templates track a lift", withLifts.map((t) => t.id), ["pl-squat","pl-deadlift","pl-bench"]);
  check("one lift each", withLifts.every((t) => t.lifts!.length === 1), true);
}

console.log("\n== lift sets fold into their muscle ==");
{
  const squatDay = findTemplate("pl-squat", DEFAULT_TEMPLATES)!;
  check("raw sets exclude the lift", squatDay.sets.quads, 3);
  check("folded sets include it", templateSetsWithLifts(squatDay).quads, 8);
  // The split is the lift plus its one paired body part, nothing else: a squat
  // day must not quietly put glutes or core on the sheet.
  check("squat day is quads only", Object.keys(templateSetsWithLifts(squatDay)), ["quads"]);
  check("template total counts the lift", templateTotal(squatDay), 5 + 3);

  const bench = findTemplate("pl-bench", DEFAULT_TEMPLATES)!;
  check("bench folds into chest", templateSetsWithLifts(bench).chest, 8);
  check("bench day is chest only", Object.keys(templateSetsWithLifts(bench)), ["chest"]);
  const dl = findTemplate("pl-deadlift", DEFAULT_TEMPLATES)!;
  check("deadlift folds into hamstrings", templateSetsWithLifts(dl).hamstrings, 7);
  check("deadlift day is hamstrings only", Object.keys(templateSetsWithLifts(dl)), ["hamstrings"]);

  // "Shoulders + arms", where arms is the two groups the app counts.
  const arms = findTemplate("pl-shoulders-arms", DEFAULT_TEMPLATES)!;
  check("day 2 is shoulders and arms", Object.keys(arms.sets).sort(), ["biceps", "shoulders", "triceps"]);
  check("day 2 tracks no lift", arms.lifts, undefined);
  check("a light day prescribes nothing", Object.keys(findTemplate("pl-light", DEFAULT_TEMPLATES)!.sets), []);

  // A template with no lifts must be unchanged by the fold.
  const upper = findTemplate("upper", DEFAULT_TEMPLATES)!;
  check("no lifts, no change", templateSetsWithLifts(upper), upper.sets);
}

console.log("\n== the derived band matches what a completed day logs ==");
{
  const targets = deriveVolumeTargets(plan_(POWERLIFTING_PLAN_ID), DEFAULT_TEMPLATES);
  const by = Object.fromEntries(targets.map((t) => [t.muscle, t]));
  // squat day quads 8 + light days 0 = 8 for the week
  check("quads target counts the squat", by.quads.target, 8);
  check("chest target counts the bench", by.chest.target, 8);
  check("hamstrings comes from the deadlift day alone", by.hamstrings.target, 7);
  check("shoulders comes from day 2 alone", by.shoulders.target, 5);
  check("a perfect week lands in the quads band", isWithinBand(by.quads, 8), true);
  // Only what the routine actually programs carries a weekly target. Padding
  // the lift days would have given glutes, calves, core and back a band that
  // nothing in the plan is built to hit.
  check("no target for anything unprogrammed", targets.map((t) => t.muscle).sort(),
    ["biceps", "chest", "hamstrings", "quads", "shoulders", "triceps"]);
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
  check("well formed", parseLifts({ squat: [135, 225] }), { squat: [135, 225] });
  check("unknown lift dropped", parseLifts({ curl: [50] }), {});
  check("non-array dropped", parseLifts({ squat: 135 }), {});
  check("zero and negative weights dropped", parseLifts({ squat: [0, -5, 100] }), { squat: [100] });
  check("string weights coerced", parseLifts({ bench: ["135", "185"] }), { bench: [135, 185] });
  check("garbage weights dropped", parseLifts({ bench: ["heavy"] }), {});
  check("empty list not stored", parseLifts({ squat: [] }), {});
  check("null", parseLifts(null), {});
  check("array at the top level", parseLifts([1, 2]), {});
  check("float noise rounded", parseLifts({ squat: [100.005] }), { squat: [100.01] });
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
    pl("2026-07-06", "pl-squat", { squat: [135, 135, 225, 225] }),
    pl("2026-07-08", "pl-bench", { bench: [95, 135, 135] }),
    pl("2026-07-13", "pl-squat", { squat: [135, 225, 245] }),
    pl("2026-07-20", "pl-squat", { squat: [135, 225, 235] }),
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

console.log("\n== the light day fills its slot, unlike a different workout ==");
{
  const light = findTemplate("pl-light", DEFAULT_TEMPLATES)!;
  check("kind", light.kind, "blank");
  check("nothing prescribed", Object.keys(light.sets).length, 0);
  check("carries its prompt", light.blankPrompt, "Remember, it's a light day.");
  check("offers suggestions", light.activities!.length > 0, true);
  check("declares no lift", light.lifts, undefined);

  // Two light days in one week must fill both slots, not one plus a bonus.
  const sessions = [
    pl("2026-07-08", "pl-light"),
    pl("2026-07-11", "pl-light"),
  ];
  const w = deriveWeekState(sessions, parseIsoDate("2026-07-11")!, PL);
  check("seven slots", w.requiredTotal, 7);
  check("both light days filled", w.requiredDone, 2);
  check("named by occurrence", w.slots.filter((x) => x.templateId === "pl-light").map((x) => x.name), ["Light day 1", "Light day 2"]);
  check("nothing spilled to bonus", w.bonusSessions.length, 0);
  check("a light day is not an 'other' session", w.otherSessions.length, 0);
}

console.log("\n== a complete powerlifting week ==");
{
  const sessions = [
    pl("2026-07-06", "pl-squat", { squat: [135, 225, 225, 245, 245] }),
    pl("2026-07-07", "pl-shoulders-arms"),
    pl("2026-07-08", "pl-light"),
    pl("2026-07-09", "pl-deadlift", { deadlift: [225, 315, 315, 335] }),
    pl("2026-07-10", "pl-bench", { bench: [135, 135, 185, 185, 195] }),
    pl("2026-07-11", "pl-light"),
    cardio("2026-07-12", "Zone 2 cycling", 75),
  ];
  const w = deriveWeekState(sessions, parseIsoDate("2026-07-12")!, PL);
  check("7 of 7", [w.requiredDone, w.requiredTotal], [7, 7]);
  check("complete", w.complete, true);
  check("bonus unlocked", w.bonusUnlocked, true);
  check("no strays", w.bonusSessions.length, 0);
  check("quads volume counts the squat", w.volume.quads, 8);
  check("chest volume counts the bench", w.volume.chest, 8);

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
  check("no squat day offered on the three day plan", onThreeDay, ["push","pull","legs","rehab"]);

  const onPl = bonusTemplatesFor(plan_(POWERLIFTING_PLAN_ID), DEFAULT_TEMPLATES).map((t) => t.id);
  check("ordinary gym work is still a bonus on powerlifting", onPl, ["upper","lower","full","push","pull","legs","rehab"]);
  check("no pl template offered as its own bonus", onPl.some((id) => id.startsWith("pl-")), false);
}

console.log("\n== the catch-up nudge follows the plan ==");
{
  // Friday of a powerlifting week with nothing done.
  const w = deriveWeekState([], parseIsoDate("2026-07-10")!, PL);
  check("behind and late", shouldNudgeCatchUp(w, PL.plan), true);
  check("surfaces the light day", suggestNext(w, PL.plan)!.slot.templateId, "pl-light");
  check("ordered first", orderSlots(w, PL.plan)[0].templateId, "pl-light");

  // Four of seven done is not behind.
  const done = [
    pl("2026-07-06","pl-squat"), pl("2026-07-07","pl-shoulders-arms"),
    pl("2026-07-08","pl-light"), pl("2026-07-09","pl-deadlift"),
  ];
  const ahead = deriveWeekState(done, parseIsoDate("2026-07-10")!, PL);
  check("no nudge when on track", shouldNudgeCatchUp(ahead, PL.plan), false);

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
    pl("2026-06-15", "pl-bench", { bench: [100, 150, 200] }),
    pl("2026-06-22", "pl-bench", { bench: [100, 200, 250] }),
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
  check("goal reached reads as zero or less", met.toGoal <= 0, true);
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
