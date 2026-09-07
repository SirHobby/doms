/**
 * Round trip harness for the session store.
 *
 * check-data.ts builds SessionRecord objects by hand, which tests the derived
 * logic but never exercises the frontmatter boundary. That boundary is where
 * 0.3 added the most: lift weights, the unit stamp, duration, and the fold of
 * a lift's sets into its muscle. A key name that disagrees between the write
 * and the read would pass every test in check-data.ts and lose a user's data.
 *
 * So this drives the real SessionStore against an in-memory vault and asserts
 * that what commit() writes is exactly what parse() reads back.
 *
 * Run with: npm run check:store
 */
import { TFile, TFolder } from "obsidian";
import { SessionStore } from "../src/data/session-store";
import { deriveWeekState } from "../src/data/week-state";
import { deriveVolumeTargets } from "../src/data/volume";
import { findPlan } from "../src/data/plans";
import { DEFAULT_TEMPLATES, templateSetsWithLifts, findTemplate } from "../src/data/templates";
import { parseIsoDate } from "../src/data/dates";
import type { CommitInput } from "../src/data/types";

let fails = 0;
function check(label: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log(
    `${ok ? "ok  " : "FAIL"} ${label}: ${JSON.stringify(got)}${ok ? "" : ` (want ${JSON.stringify(want)})`}`,
  );
}

// waitForCache reaches for window timers on the slow path.
(globalThis as any).window = globalThis;

type Frontmatter = Record<string, unknown>;

/**
 * An in-memory vault. processFrontMatter keeps the object rather than
 * serialising it, which is the right level: YAML is Obsidian's job, and what
 * this harness is testing is which keys the store writes and reads.
 */
class FakeApp {
  private readonly nodes = new Map<string, TFile | TFolder>();
  private readonly frontmatter = new Map<string, Frontmatter>();
  readonly trashed: string[] = [];

  constructor() {
    const root = new TFolder();
    root.path = "";
    this.nodes.set("", root);
  }

  vault = {
    getAbstractFileByPath: (path: string) => this.nodes.get(path) ?? null,

    createFolder: async (path: string) => {
      const folder = new TFolder();
      folder.path = path;
      this.nodes.set(path, folder);
      this.link(path, folder);
      return folder;
    },

    create: async (path: string, _body: string) => {
      const file = new TFile();
      file.path = path;
      file.name = path.split("/").pop() ?? path;
      const dot = file.name.lastIndexOf(".");
      file.basename = dot === -1 ? file.name : file.name.slice(0, dot);
      file.extension = dot === -1 ? "" : file.name.slice(dot + 1);
      this.nodes.set(path, file);
      this.link(path, file);
      return file;
    },
  };

  fileManager = {
    processFrontMatter: async (file: TFile, fn: (fm: Frontmatter) => void) => {
      const fm = this.frontmatter.get(file.path) ?? {};
      fn(fm);
      this.frontmatter.set(file.path, fm);
    },
    trashFile: async (file: TFile) => {
      this.trashed.push(file.path);
      this.nodes.delete(file.path);
      this.frontmatter.delete(file.path);
      const parent = this.nodes.get(parentOf(file.path));
      if (parent instanceof TFolder) {
        parent.children = parent.children.filter((c) => c !== file);
      }
    },
  };

  metadataCache = {
    getFileCache: (file: TFile) => {
      const fm = this.frontmatter.get(file.path);
      return fm ? { frontmatter: fm } : null;
    },
    on: () => ({}),
    offref: () => {},
  };

  /**
   * Writes frontmatter directly, standing in for a hand-edited note. The store
   * walks down from the log folder rather than scanning the vault, so the
   * ancestors have to exist or the file is invisible.
   */
  seed(path: string, fm: Frontmatter): void {
    const parts = path.split("/").slice(0, -1);
    let current = "";
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (!this.nodes.has(current)) void this.vault.createFolder(current);
    }
    void this.vault.create(path, "");
    this.frontmatter.set(path, fm);
  }

  private link(path: string, node: TFile | TFolder): void {
    const parent = this.nodes.get(parentOf(path));
    if (parent instanceof TFolder) parent.children.push(node);
  }
}

function parentOf(path: string): string {
  const cut = path.lastIndexOf("/");
  return cut === -1 ? "" : path.slice(0, cut);
}

function makeStore(weekStart: 0 | 1 = 1, weightUnit: "lb" | "kg" = "lb") {
  const app = new FakeApp();
  const store = new SessionStore(app as any, () => ({
    root: "DOMS",
    weekStart,
    weightUnit,
  }));
  return { app, store };
}

const iso = (v: string) => parseIsoDate(v)!;

async function main() {
  console.log("== a plain strength session round trips ==");
  {
    const { app, store } = makeStore();
    const input: CommitInput = {
      templateId: "upper",
      sets: { chest: 4, shoulders: 3, triceps: 2 },
      date: iso("2026-09-07"),
      kind: "strength",
      planId: "three-day",
      note: "Felt strong.",
    };
    const written = await store.commit(input);
    const [read] = store.listSessions();

    check("one note on disk", store.listSessions().length, 1);
    check("path is the iso date", written.file.path, "DOMS/log/2026-09-07.md");
    check("sets survive", read.sets, { chest: 4, shoulders: 3, triceps: 2 });
    check("total", read.totalSets, 9);
    check("week key", read.weekKey, "2026-W37");
    check("plan stamped", read.planId, "three-day");
    check("slot", read.slot, "required");
    check("no lifts written", read.lifts, {});
    check("no duration written", read.minutes, null);
    check("what was written is what is read", read.sets, written.sets);
    // `back` was split in two after these notes could already exist, so a note
    // that still says `back` has to keep reading as the same total volume.
    check("legacy back is translated on read, not rewritten",
      (() => {
        const { app: a, store: st } = makeStore();
        a.seed("DOMS/log/2026-01-05.md", {
          doms: "session", date: "2026-01-05", week: "2026-W02",
          template: "upper", slot: "required", sets: { back: 4 }, total_sets: 4,
        });
        const r = st.listSessions()[0];
        return [r.sets.back, r.totalSets];
      })(),
      [undefined, 4]);
    check("total agrees", read.totalSets, written.totalSets);
    void app;
  }

  console.log("\n== a lift day: weights round trip and fold into the muscle ==");
  {
    const { store } = makeStore();
    await store.commit({
      templateId: "pl-push-heavy",
      // Accessory work only; the bench sets arrive separately.
      sets: { shoulders: 4, triceps: 4 },
      lifts: { bench: [135, 135, 185, 185, 205] },
      date: iso("2026-09-07"),
      kind: "strength",
      planId: "powerlifting",
    });
    const [read] = store.listSessions();

    check("weights round trip in order", read.lifts.bench, [135, 135, 185, 185, 205]);
    check("unit stamped", read.liftUnit, "lb");
    // Chest is never on a push day's sheet: the bench is the chest work, and
    // the fold is what puts it in the volume.
    check("bench sets folded into chest", read.sets.chest, 5);
    check("push day is shoulders, triceps and the bench", Object.keys(read.sets), ["shoulders", "triceps", "chest"]);
    check("total counts the lift", read.totalSets, 13);
    // The fold must happen once. A second read must not add them again.
    check("re-reading does not double count", store.listSessions()[0].sets.chest, 5);
  }

  console.log("\n== kg vaults stamp kg, and old notes keep their own unit ==");
  {
    const { store } = makeStore(1, "kg");
    await store.commit({
      templateId: "pl-legs-a",
      sets: {},
      lifts: { squat: [60, 100, 102.5] },
      date: iso("2026-09-07"),
      kind: "strength",
    });
    const [read] = store.listSessions();
    check("kg stamped", read.liftUnit, "kg");
    check("half plates survive", read.lifts.squat, [60, 100, 102.5]);
    check("squat folded into quads", read.sets.quads, 3);
  }
  {
    // A note written in lb must keep reading as lb after the setting changes.
    const { app, store } = makeStore(1, "kg");
    app.seed("DOMS/log/2026-09-01.md", {
      doms: "session", date: "2026-09-01", week: "2026-W36",
      template: "pl-legs-a", slot: "required",
      sets: { quads: 3 }, total_sets: 3,
      lifts: { squat: [225, 225, 275] }, lift_unit: "lb",
    });
    const [read] = store.listSessions();
    check("the note's own unit wins over the setting", read.liftUnit, "lb");
  }

  console.log("\n== cardio duration round trips ==");
  {
    const { store } = makeStore();
    await store.commit({
      templateId: "cardio", sets: {}, kind: "cardio",
      activity: "Zone 2 cycling", minutes: 75, date: iso("2026-09-07"),
    });
    const [read] = store.listSessions();
    check("minutes", read.minutes, 75);
    check("activity", read.activity, "Zone 2 cycling");
    check("no phantom sets", read.totalSets, 0);
    check("cardio still fills a required slot", read.slot, "required");
  }
  {
    // Not recording a duration must stay indistinguishable from before 0.3.
    const { store } = makeStore();
    await store.commit({
      templateId: "cardio", sets: {}, kind: "cardio",
      activity: "Swim", date: iso("2026-09-07"),
    });
    check("absent stays absent", store.listSessions()[0].minutes, null);
  }

  console.log("\n== an added body part and a duration survive; a different workout does not ==");
  {
    const { store } = makeStore();
    await store.commit({
      templateId: "pl-pull", sets: { "upper back": 5, core: 3 }, kind: "strength",
      minutes: 55, date: iso("2026-09-09"),
    });
    const [pull] = store.listSessions();
    check("a prescribed day is a required slot", pull.slot, "required");
    check("a body part the plan never listed survives", pull.sets.core, 3);
    check("duration survives", pull.minutes, 55);
  }
  {
    const { store } = makeStore();
    await store.commit({
      templateId: "other", sets: {}, kind: "other",
      activity: "Hike", minutes: 240, date: iso("2026-09-09"),
    });
    check("other never claims a slot", store.listSessions()[0].slot, "other");
    check("but its duration is recorded", store.listSessions()[0].minutes, 240);
  }

  console.log("\n== a repeated template in one week becomes a bonus ==");
  {
    const { store } = makeStore();
    await store.commit({ templateId: "upper", sets: { chest: 4 }, kind: "strength", date: iso("2026-09-07") });
    await store.commit({ templateId: "upper", sets: { chest: 4 }, kind: "strength", date: iso("2026-09-09") });
    const slots = store.listSessions().map((s) => s.slot);
    check("first required, second bonus", slots, ["required", "bonus"]);
  }

  console.log("\n== two sessions on one day get their own notes ==");
  {
    const { store } = makeStore();
    await store.commit({ templateId: "upper", sets: { chest: 4 }, kind: "strength", date: iso("2026-09-07") });
    await store.commit({ templateId: "lower", sets: { quads: 5 }, kind: "strength", date: iso("2026-09-07") });
    // Order between two notes on the same day is not meaningful, so assert
    // that both exist rather than which sorts first.
    check("both notes exist", store.listSessions().map((s) => s.file.path).sort(),
      ["DOMS/log/2026-09-07-2.md", "DOMS/log/2026-09-07.md"]);
    check("the second did not overwrite the first", store.listSessions().length, 2);
  }

  console.log("\n== undo removes the note ==");
  {
    const { app, store } = makeStore();
    const record = await store.commit({
      templateId: "pl-legs-b", sets: {}, kind: "strength",
      lifts: { deadlift: [315, 315] }, date: iso("2026-09-07"),
    });
    check("written", store.listSessions().length, 1);
    await store.undo(record);
    check("gone", store.listSessions().length, 0);
    check("trashed, not hard deleted", app.trashed, ["DOMS/log/2026-09-07.md"]);
  }

  console.log("\n== hand-edited notes are tolerated, never trusted ==");
  {
    const { app, store } = makeStore();
    app.seed("DOMS/log/bad-1.md", { doms: "session", date: "not a date", template: "upper", sets: {} });
    app.seed("DOMS/log/bad-2.md", { doms: "session", date: "2026-09-07", sets: {} });
    app.seed("DOMS/log/bad-3.md", { doms: "note", date: "2026-09-07", template: "upper", sets: {} });
    app.seed("DOMS/log/bad-4.md", {
      doms: "session", date: "2026-09-07", template: "pl-legs-a",
      // A lift that does not exist, and junk weights.
      sets: { quads: 3 }, lifts: { curl: [50], squat: [0, -10, "heavy", 225] },
      minutes: "about an hour",
    });
    const records = store.listSessions();
    check("three bad notes skipped", records.length, 1);
    check("unknown lift dropped", records[0].lifts.curl, undefined);
    check("only the valid weight survives", records[0].lifts.squat, [225]);
    check("unparseable duration is nothing recorded", records[0].minutes, null);
    // The stored sets are trusted as written: the fold happens at commit, not
    // on read, so a hand-edited note is not silently rewritten.
    check("stored sets read as written", records[0].sets.quads, 3);
  }

  console.log("\n== a session with no readable sets is still a session ==");
  {
    const { app, store } = makeStore();
    // `sets:` with nothing after it is YAML null, which is exactly what a
    // hand-written or externally-rewritten cardio note looks like.
    app.seed("DOMS/log/2026-09-06.md", {
      doms: "session", date: "2026-09-06", week: "2026-W36",
      template: "cardio", slot: "required", sets: null, total_sets: 0,
      activity: "Ruck", minutes: 90,
    });
    app.seed("DOMS/log/2026-09-05.md", {
      doms: "session", date: "2026-09-05", week: "2026-W36",
      template: "cardio", slot: "required", activity: "Swim", minutes: 40,
    });
    app.seed("DOMS/log/2026-09-04.md", {
      doms: "session", date: "2026-09-04", week: "2026-W36",
      template: "pl-pull", slot: "required", sets: "nonsense",
    });
    const records = store.listSessions();
    check("null sets does not drop the session", records.length, 3);
    check("it reads as no sets", records[0].sets, {});
    check("and its duration survives", records[2].minutes, 90);
    check("a missing sets key is fine too", records[1].activity, "Swim");
    check("garbage sets degrades to empty, not gone", records[0].templateId, "pl-pull");
  }

  console.log("\n== week key repair still works with the new fields ==");
  {
    const { app, store } = makeStore();
    app.seed("DOMS/log/2026-09-07.md", {
      doms: "session", date: "2026-09-07", week: "2026-W99",
      template: "pl-push-heavy", slot: "required", sets: { chest: 5 }, total_sets: 5,
      lifts: { bench: [135] }, lift_unit: "lb", minutes: 50,
    });
    check("detected as stale", store.staleSessions().length, 1);
    check("repaired", await store.rewriteWeekKeys(), 1);
    check("no longer stale", store.staleSessions().length, 0);
    const [read] = store.listSessions();
    check("lifts survived the repair", read.lifts.bench, [135]);
    check("duration survived the repair", read.minutes, 50);
  }

  console.log("\n== plan stamping leaves everything else alone ==");
  {
    const { app, store } = makeStore();
    app.seed("DOMS/log/2026-09-07.md", {
      doms: "session", date: "2026-09-07", week: "2026-W37",
      template: "push", slot: "required", sets: { chest: 5 }, total_sets: 5,
    });
    check("missing a plan", store.sessionsMissingPlan().length, 1);
    check("stamped", await store.stampPlan("ppl"), 1);
    const [read] = store.listSessions();
    check("plan written", read.planId, "ppl");
    check("sets untouched", read.sets, { chest: 5 });
    check("nothing left to stamp", store.sessionsMissingPlan().length, 0);
  }

  console.log("\n== 'log as planned' on a lift day records the whole plan ==");
  {
    // The one-tap fast path with nothing touched: the sheet commits the
    // template's sets *with the lift folded in*, because "as planned" on a
    // bench day means five bench sets as well as the accessories. Logging
    // only the accessories would under-record the day by exactly the lift.
    const { store } = makeStore();
    // Every slot in plan order, pull included twice, so the repeated slot is
    // covered rather than assumed.
    const slots = findPlan("powerlifting").slots;
    // Monday to Sunday of one week. Spilling a day past Sunday would put the
    // seventh session in the next week and quietly test nothing.
    const days = [
      "2026-08-31", "2026-09-01", "2026-09-02", "2026-09-03",
      "2026-09-04", "2026-09-05", "2026-09-06",
    ];
    for (let i = 0; i < slots.length; i++) {
      const template = findTemplate(slots[i], DEFAULT_TEMPLATES)!;
      await store.commit({
        templateId: template.id,
        sets: templateSetsWithLifts(template),
        kind: template.kind,
        planId: "powerlifting",
        activity: template.kind === "cardio" ? "Zone 2 cycling" : undefined,
        minutes: template.kind === "cardio" ? 60 : undefined,
        date: iso(days[i]),
      });
    }

    const options = { weekStart: 1 as const, templates: DEFAULT_TEMPLATES, plan: findPlan("powerlifting"), customSessions: 3 };
    const week = deriveWeekState(store.listSessions(), iso("2026-09-06"), options);

    check("all seven slots filled", week.requiredDone, 7);
    check("both pull days claimed a slot", week.bonusSessions.length, 0);
    check("both bench days recorded the lift", week.volume.chest, 9);
    check("both squat exposures recorded", week.volume.quads, 11);

    // The invariant the whole derived-target design exists to protect: a week
    // run exactly as prescribed delivers exactly what the plan implies, so no
    // muscle reads as a shortfall.
    const targets = deriveVolumeTargets(findPlan("powerlifting"), DEFAULT_TEMPLATES);
    const short = targets
      .filter((t) => (week.volume[t.muscle] ?? 0) < t.target)
      .map((t) => `${t.muscle} ${week.volume[t.muscle] ?? 0}/${t.target}`);
    check("a plan-perfect week delivers every target", short, []);
  }

  console.log(fails === 0 ? "\nALL PASS" : `\n${fails} FAILURES`);
  if (fails > 0) process.exit(1);
}

void main();
