/**
 * Mounts real view components against a stub DOM.
 *
 * The data suites prove the numbers; this proves the render path actually
 * completes. A component that throws halfway leaves Obsidian showing a
 * half-drawn tab and — because the throw escapes mountTab — a tab strip still
 * pointing at the previous tab. That failure is invisible to every other check
 * in this repo, so it gets its own.
 *
 * Run with: npm run check:view
 */
import { El, FakeResizeObserver, installDocument, root } from "./dom-stub";
import { LiftPanel } from "../src/view/stats/lift-panel";
import { SessionSheet } from "../src/view/week/session-sheet";
import { lastLift, summarizeLifts } from "../src/data/lifts";
import { newDraft, type SessionDraft } from "../src/data/drafts";
import { DEFAULT_TEMPLATES, findTemplate } from "../src/data/templates";
import { parseIsoDate, weekKeyFor, formatIsoDate, addDays } from "../src/data/dates";
import type { SessionRecord } from "../src/data/types";

(globalThis as any).ResizeObserver = FakeResizeObserver;
installDocument();

let fails = 0;
function check(label: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}: ${JSON.stringify(got)}${ok ? "" : ` (want ${JSON.stringify(want)})`}`);
}

let n = 0;
function lift(iso: string, id: string, weights: number[]): SessionRecord {
  const date = parseIsoDate(iso)!;
  return {
    file: { path: `DOMS/log/${iso}-${++n}.md` } as never,
    date, dateIso: iso, weekKey: weekKeyFor(date, 1), storedWeekKey: null,
    templateId: "pl-legs-a", planId: "powerlifting", slot: "required",
    sets: {}, totalSets: weights.length, activity: null,
    lifts: { [id]: weights }, liftUnit: "lb", minutes: null,
  };
}

function mount(sessions: SessionRecord[]): El {
  const host = root();
  const panel = new LiftPanel(host as never, {
    summaries: summarizeLifts(sessions, "lb"),
  });
  panel.load();
  return host;
}

console.log("== the whole panel renders, not just the first lift ==");
{
  // Twelve weeks of all three lifts, the shape the demo vault holds.
  const sessions: SessionRecord[] = [];
  const start = parseIsoDate("2026-06-15")!;
  for (let w = 0; w < 12; w++) {
    const mon = formatIsoDate(addDays(start, w * 7));
    const thu = formatIsoDate(addDays(start, w * 7 + 3));
    const fri = formatIsoDate(addDays(start, w * 7 + 4));
    sessions.push(lift(mon, "squat", [135, 185, 205 + w * 5, 205 + w * 5]));
    sessions.push(lift(thu, "deadlift", [225, 275, 245 + w * 8]));
    sessions.push(lift(fri, "bench", [95, 135, 145 + w * 4]));
  }

  const host = mount(sessions);
  const cards = host.findAll("doms-lift-summary");
  check("one card per lift", cards.length, 3);
  check("named", cards.map((c) => c.findAll("doms-lift-summary-name")[0]?.textContent),
    ["Squat", "Bench press", "Deadlift"]);

  // The bug this suite exists for: rendering stopped inside the first chart,
  // so lifts two and three never appeared and the caller's render threw.
  check("a chart per lift", host.findAll("doms-lift-chart").length, 3);
  check("an svg per chart", host.findAll("doms-lift-svg").length, 3);
  check("axis labels drawn", host.findAll("doms-lift-axis-label").length > 0, true);
  check("stats row per lift", host.findAll("doms-lift-stats").length, 3);
  // No fallback notice anywhere: the charts drew, and a lift with history
  // never shows the empty-state line.
  check("nothing stood in for a chart", host.findAll("doms-empty").length, 0);
  check("points drawn", host.findAll("doms-lift-point").length, 36);

  // Four readouts per lift: PR, goal distance, average per set, total sets.
  check("stat cards per lift", host.findAll("doms-lift-stat").length, 12);
  const labels = cards[0].findAll("doms-lift-stat-label").map((e) => e.textContent);
  check("PR leads", labels[0].startsWith("PR"), true);
  check("goal is second", labels[1], "No goal set");
  check("the rest", labels.slice(2), ["Average per set", "Total sets"]);
  check("exactly four, nothing invented", labels.length, 4);
}

console.log("\n== goals turn the PR into a distance ==");
{
  const host = root();
  const sessions = [lift("2026-06-15", "squat", [135, 225, 275])];
  const withGoal = new LiftPanel(host as never, {
    summaries: summarizeLifts(sessions, "lb", { squat: 315, bench: 200 }),
  });
  withGoal.load();

  const squat = host.findAll("doms-lift-summary")[0];
  const values = squat.findAll("doms-lift-stat-value").map((e) => e.textContent);
  check("PR", values[0], "275 lb");
  check("distance to goal", values[1], "40 lb");
  check("labelled with the goal", squat.findAll("doms-lift-stat-label")[1].textContent, "To goal · 315 lb");
  check("average per set", values[2], "211.7 lb");
  check("total sets", values[3], "3");

  // A goal already beaten reads as reached, in the positive colour.
  const beaten = root();
  new LiftPanel(beaten as never, {
    summaries: summarizeLifts(sessions, "lb", { squat: 200 }),
  }).load();
  const reached = beaten.findAll("doms-lift-summary")[0].findAll("doms-lift-stat-value")[1];
  check("reached", reached.textContent, "Reached");
  check("and shown positively", reached.classes.includes("doms-lift-change-up"), true);
}

console.log("\n== degenerate histories still render ==");
{
  check("no history at all", mount([]).findAll("doms-lift-summary").length, 3);
  check("empty placeholder shown", mount([]).findAll("doms-empty").length, 3);

  const one = mount([lift("2026-06-15", "squat", [225])]);
  check("a single session", one.findAll("doms-lift-chart").length, 1);
  check("no line through one point", one.findAll("doms-lift-line").length, 0);

  const flat = mount([
    lift("2026-06-15", "squat", [225]),
    lift("2026-06-22", "squat", [225]),
  ]);
  check("a flat history", flat.findAll("doms-lift-svg").length, 1);
  check("flat still draws a line", flat.findAll("doms-lift-line").length, 1);

  const sameDay = mount([
    lift("2026-06-15", "squat", [225]),
    lift("2026-06-15", "squat", [245]),
  ]);
  check("two sessions one day", sameDay.findAll("doms-lift-point").length, 2);
}

console.log("\n== a draft brings the bar weights back with it ==");
{
  const push = findTemplate("pl-push-heavy", DEFAULT_TEMPLATES)!;
  const history = [lift("2026-07-31", "bench", [95, 135, 185])];

  /** Mounts a bench day, returning the host and whatever the sheet last saved. */
  function sheet(draft: SessionDraft | null): { host: El; saved: () => SessionDraft | null } {
    const host = root();
    let saved: SessionDraft | null = null;
    const s = new SessionSheet(host as never, {
      template: push,
      app: {} as never,
      weekStart: 1,
      date: parseIsoDate("2026-08-05")!,
      draft,
      unit: "lb",
      lastLift: (id) => lastLift(history, id),
      onBack: () => {},
      onDraft: (d) => { saved = d; },
      onCommit: async () => {},
    });
    s.load();
    return { host, saved: () => saved };
  }

  // Walked away three sets in, with two sets of accessory triceps counted.
  const resumed: SessionDraft = {
    ...newDraft("pl-push-heavy", parseIsoDate("2026-08-05")!),
    sets: { triceps: 2 },
    lifts: { bench: [135, 155, 155] },
  };
  const { host, saved } = sheet(resumed);

  const chips = host.findAll("doms-lift-chip");
  check("every logged set is back", chips.map((c) => c.textContent), ["135 lb", "155 lb", "155 lb"]);
  // The box holds the set just done, so the next tap repeats it rather than
  // jumping back to the warmup weight the prefill would have guessed.
  check("the box carries on from the last set", host.findAll("doms-lift-weight-input")[0].value, "155");
  check("the count agrees", host.findAll("doms-lift-set-count")[0].textContent, "3");
  // triceps 2 + three bench sets, against a push day's folded goal of 13.
  check("lift sets count toward the total", host.findAll("doms-sheet-total")[0].textContent, "5 of 13 sets");

  // The other half: editing after a restore has to write the weights back, or
  // the sheet quietly drops them again on the next teardown.
  const add = host.findAll("doms-lift-set-button")[1];
  add.click();
  check("a fourth set is saved", saved()?.lifts, { bench: [135, 155, 155, 155] });
  check("accessory sets ride along", saved()?.sets, { shoulders: 0, triceps: 2 });

  const minus = host.findAll("doms-lift-set-button")[0];
  minus.click();
  minus.click();
  check("removing sets saves too", saved()?.lifts, { bench: [135, 155] });
}

console.log("\n== a fresh sheet is untouched by any of that ==");
{
  const host = root();
  const history = [lift("2026-07-31", "bench", [95, 135, 185])];
  new SessionSheet(host as never, {
    template: findTemplate("pl-push-heavy", DEFAULT_TEMPLATES)!,
    app: {} as never,
    weekStart: 1,
    date: parseIsoDate("2026-08-05")!,
    draft: null,
    unit: "lb",
    lastLift: (id) => lastLift(history, id),
    onBack: () => {},
    onCommit: async () => {},
  }).load();

  check("nothing logged yet", host.findAll("doms-lift-chip").length, 0);
  // Last workout opened at 95, so this one does too.
  check("prefilled from last workout", host.findAll("doms-lift-weight-input")[0].value, "95");
  check("one tap still logs the plan", host.findAll("doms-sheet-total")[0].textContent, "0 of 13 sets");
}

console.log(fails === 0 ? "\nALL PASS" : `\n${fails} FAILURES`);
if (fails > 0) process.exit(1);
