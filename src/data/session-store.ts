import { App, TFile, TFolder, getFrontMatterInfo, normalizePath, parseYaml } from "obsidian";
import {
  compareDates,
  formatIsoDate,
  isWeekKey,
  parseIsoDate,
  today,
  weekKeyFor,
  WeekDay,
} from "./dates";
import { MAX_MINUTES, sameActivity, totalMinutes, type LoggedActivity } from "./activities";
import { migrateSets, type MuscleGroup } from "./muscles";
import { contentFolder, ideasFolder, logFolder, rehabFolder, sessionPath } from "./paths";
import { isWeightUnit, type WeightUnit } from "../settings/units";
import { findMainLift } from "./templates";
import { normalizeLiftSets } from "./lifts";
import type { CommitInput, LiftSets, SessionRecord, SlotKind } from "./types";
import { markdownFilesIn } from "./vault-files";

/** Frontmatter as it actually is: string keys, unknown values. */
type Frontmatter = Record<string, unknown>;

export interface StoreConfig {
  root: string;
  /** Stamped onto notes that record main lift weights. */
  weightUnit: WeightUnit;
  weekStart: WeekDay;
}

/**
 * Reads and writes session notes. The vault is the database (spec §1.5): there
 * is no index file, so every read is a scan of the log folder's frontmatter
 * through the metadata cache.
 */
export class SessionStore {
  /** The text under each workout logged since the app started, for undo to go by. */
  private readonly notes = new WeakMap<SessionRecord, string>();

  constructor(
    private readonly app: App,
    private readonly config: () => StoreConfig,
  ) {}

  private get root(): string {
    return this.config().root;
  }

  /** Idempotent. Called lazily before the first write, never on plugin load. */
  async ensureFolders(): Promise<void> {
    const root = this.root;
    for (const path of [
      root,
      logFolder(root),
      contentFolder(root),
      ideasFolder(root),
      rehabFolder(root),
    ]) {
      await this.ensureFolder(path);
    }
  }

  private async ensureFolder(path: string): Promise<void> {
    const existing = this.app.vault.getAbstractFileByPath(path);
    if (existing instanceof TFolder) return;
    if (existing) {
      throw new Error(`D.O.M.S: ${path} exists but is not a folder.`);
    }
    await this.app.vault.createFolder(path);
  }

  /** Every valid session note in the log folder, oldest first. */
  listSessions(): SessionRecord[] {
    const records: SessionRecord[] = [];

    for (const file of markdownFilesIn(this.app, logFolder(this.root))) {
      const record = this.parse(file);
      if (record) records.push(record);
    }

    // By name without the ".md": with it, "2026-12-26-2.md" sorts before
    // "2026-12-26.md", and the second workout of a day came out as the first.
    records.sort(
      (a, b) =>
        compareDates(a.date, b.date) ||
        a.file.basename.localeCompare(b.file.basename, undefined, { numeric: true }),
    );
    return records;
  }

  /**
   * Frontmatter comes from the metadata cache, never from parsing the file by
   * hand (spec §9). Anything malformed is skipped rather than throwing — one
   * bad note should not take down the whole week view.
   */
  parse(file: TFile): SessionRecord | null {
    // The cache types frontmatter as `any`; narrow once here rather than
    // reaching into an untyped value a dozen times below.
    const fm: Frontmatter | undefined =
      this.app.metadataCache.getFileCache(file)?.frontmatter;
    return fm ? this.toRecord(file, fm) : null;
  }

  private toRecord(file: TFile, fm: Frontmatter): SessionRecord | null {
    if (fm.doms !== "session") return null;

    const date = parseIsoDate(fm.date);
    if (!date) return null;

    const templateId = typeof fm.template === "string" ? fm.template : null;
    if (!templateId) return null;

    // Deliberately permissive: a cardio or light day legitimately has no sets,
    // and `sets:` with nothing after it is YAML null. Rejecting the note over
    // that would silently drop a session the user definitely logged.
    const parsed = parseSets(fm.sets) ?? {};

    // Sessions logged before `back` was split in two still say `back`.
    // Translating on read rather than rewriting notes means nothing on disk is
    // touched, the split applies the moment the plugin updates, and all time
    // back volume comes out to exactly the same number it did before.
    const sets = migrateSets(parsed);

    const slot: SlotKind =
      fm.slot === "bonus" ? "bonus" : fm.slot === "other" ? "other" : "required";
    const activity = typeof fm.activity === "string" ? fm.activity : null;
    const lifts = normalizeLiftSets(fm.lifts);
    // Notes written before 0.4 carry neither field. Absent is not zero: a
    // session with no duration recorded is scored on its sets alone.
    const liftUnit = isWeightUnit(fm.lift_unit)
      ? fm.lift_unit
      : this.config().weightUnit;
    const activities = parseActivities(fm.activities);
    const minutes = parseMinutes(fm.minutes) ?? parseMinutes(totalMinutes(activities));
    const planId = typeof fm.plan === "string" && fm.plan.trim() ? fm.plan.trim() : null;

    // week is denormalized on disk, but a hand-edited or stale value would
    // silently misfile a session, so it is recomputed from the date.
    const weekKey = weekKeyFor(date, this.config().weekStart);

    return {
      file,
      date,
      dateIso: formatIsoDate(date),
      weekKey,
      storedWeekKey: isWeekKey(fm.week) ? fm.week : null,
      templateId,
      planId,
      slot,
      sets,
      totalSets: sumValues(sets),
      activity,
      ...(activities.length > 0 ? { activities } : {}),
      lifts,
      liftUnit,
      minutes,
    };
  }

  /**
   * Writes one session note. Nothing touches disk until this is called, which
   * is what makes cancel and undo trivial (spec §4.2).
   */
  async commit(input: CommitInput): Promise<SessionRecord> {
    await this.ensureFolders();

    const date = input.date ?? today();
    const dateIso = formatIsoDate(date);
    const lifts = normalizeLiftSets(input.lifts);
    // A main lift's sets are that muscle's volume, so they are folded in here
    // rather than tracked twice. `lifts` stays alongside as the detail: the
    // volume readout only ever reads `sets`, so nothing is double counted.
    const sets = foldLiftsIntoSets(parseSets(input.sets) ?? {}, lifts);
    const activities = parseActivities(input.activities);
    const activity = activities[0]?.name ?? (input.activity?.trim() || null);
    const minutes = parseMinutes(
      activities.length > 0 ? totalMinutes(activities) : input.minutes,
    );
    // One activity is fully said by `activity` and `minutes`. The map is only
    // for telling several apart, and those two stay right beside it: the first
    // activity and the total, so queries written against them keep working.
    const several = activities.length > 1;
    const weightUnit = this.config().weightUnit;
    const total = sumValues(sets);
    const weekKey = weekKeyFor(date, this.config().weekStart);

    const path = await this.freePath(dateIso);
    const words = input.note?.trim() ? `${input.note.trim()}\n` : "";
    // Words that start with a line of dashes would be read as the properties of the note
    // and lost to ours, or refused. With a block of its own in front they are only words.
    const body = words.startsWith("---") ? `---\n---\n${words}` : words;
    const file = await this.app.vault.create(path, body).catch(async (error: unknown) => {
      await this.takeBack(path, body);
      throw error;
    });

    // Non-gym activity never competes for a slot. Otherwise, a second session
    // of the same template in the same week is a bonus (spec §2).
    const slot: SlotKind =
      input.kind === "other"
        ? "other"
        : this.wouldBeBonus(weekKey, input.templateId, file)
          ? "bonus"
          : "required";

    await this.app.fileManager.processFrontMatter(file, (fm: Frontmatter) => {
      fm.doms = "session";
      fm.date = dateIso;
      fm.week = weekKey;
      fm.template = input.templateId;
      if (input.planId) fm.plan = input.planId;
      fm.slot = slot;
      fm.sets = sets;
      fm.total_sets = total;
      if (activity) fm.activity = activity;
      // Written only when there is something to write, so a note logged
      // without them stays as short as it always was.
      if (minutes !== null) fm.minutes = minutes;
      if (several) {
        fm.activities = Object.fromEntries(
          activities.map((entry) => [entry.name, entry.minutes ?? 0]),
        );
      }
      if (Object.keys(lifts).length > 0) {
        fm.lifts = lifts;
        fm.lift_unit = weightUnit;
      }
    }).catch(async (error: unknown) => {
      await this.takeBack(path, body);
      throw error;
    });

    // processFrontMatter returns before Obsidian has re-indexed the file, so a
    // caller doing `await commit(); weekState()` would miss the session it just
    // wrote. Wait for the cache to catch up before handing back control.
    await this.waitForCache(file);

    const record: SessionRecord = {
      file,
      date,
      dateIso,
      weekKey,
      storedWeekKey: weekKey,
      templateId: input.templateId,
      planId: input.planId ?? null,
      slot,
      sets,
      totalSets: total,
      activity,
      ...(several ? { activities } : {}),
      lifts,
      liftUnit: weightUnit,
      minutes,
    };
    this.notes.set(record, words.trim());
    return record;
  }

  /**
   * A full disk makes the file and then fails to fill it. That note counts as
   * nothing and would sit in the log for ever, so it goes. Only if all that is in
   * it is what was being written: sync may have put a real one there just now.
   */
  private async takeBack(path: string, body: string): Promise<void> {
    const { adapter } = this.app.vault;
    try {
      if ((await adapter.exists(path)) && body.startsWith(await adapter.read(path))) {
        await adapter.remove(path);
      }
    } catch {
      // The write that failed is the news. That this one did too adds nothing.
    }
  }

  /**
   * Resolves once the metadata cache reflects `file`, or after a timeout. The
   * listener removes itself on both paths, so nothing outlives the promise.
   */
  private waitForCache(file: TFile, timeoutMs = 3000): Promise<void> {
    if (this.app.metadataCache.getFileCache(file)?.frontmatter?.doms === "session") {
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      let timer = 0;

      const ref = this.app.metadataCache.on("changed", (changed) => {
        if (changed.path !== file.path) return;
        this.app.metadataCache.offref(ref);
        window.clearTimeout(timer);
        resolve();
      });

      timer = window.setTimeout(() => {
        this.app.metadataCache.offref(ref);
        resolve();
      }, timeoutMs);
    });
  }

  /**
   * Sessions whose on-disk `week` no longer matches the configured week start.
   * The plugin itself is immune (it recomputes), but Dataview and Bases queries
   * read the stored value, so it has to be repairable.
   */
  staleSessions(): SessionRecord[] {
    return this.listSessions().filter(
      (record) => record.storedWeekKey !== record.weekKey,
    );
  }

  /** Rewrites stale `week` values in place. Body text and unknown keys survive. */
  async rewriteWeekKeys(): Promise<number> {
    const stale = this.staleSessions();
    for (const record of stale) {
      await this.app.fileManager.processFrontMatter(record.file, (fm: Frontmatter) => {
        fm.week = record.weekKey;
      });
    }
    return stale.length;
  }

  /** Sessions logged before plans existed, so their history has no plan. */
  sessionsMissingPlan(): SessionRecord[] {
    return this.listSessions().filter((record) => record.planId === null);
  }

  /**
   * Writes a plan id onto sessions that have none. Offered when the user
   * switches plans, so weeks already logged stay judged by what was actually
   * being run at the time rather than by whatever is selected later.
   */
  async stampPlan(planId: string): Promise<number> {
    const missing = this.sessionsMissingPlan();
    for (const record of missing) {
      await this.app.fileManager.processFrontMatter(record.file, (fm: Frontmatter) => {
        fm.plan = planId;
      });
    }
    return missing.length;
  }

  /**
   * Every template id a note in the log mentions, so a new day can avoid them.
   *
   * Reads the raw value, whether or not the rest of the note makes sense, and
   * opens the file when Obsidian has not indexed it yet. An id handed out twice
   * would quietly attach old workouts to a new day, for good.
   */
  async templateIdsInUse(): Promise<Set<string>> {
    const ids = new Set<string>();
    for (const file of markdownFilesIn(this.app, logFolder(this.root))) {
      const cache = this.app.metadataCache.getFileCache(file);
      const id: unknown = cache
        ? cache.frontmatter?.template
        : /^template:[ \t]*["']?([^"'\r\n]+)/m.exec(await this.app.vault.cachedRead(file))?.[1];
      if (typeof id === "string") ids.add(id.trim().toLowerCase());
    }
    return ids;
  }

  /**
   * Undo. Goes to the vault trash rather than a hard delete.
   *
   * Two devices that log on the same day before they sync write the same file,
   * and sync may have put the other one's workout in it by now. So this looks at
   * the note itself, not at the index, which can be a moment behind.
   */
  async undo(record: SessionRecord): Promise<void> {
    // Sync can have replaced the file as well as what is in it.
    const file = this.app.vault.getAbstractFileByPath(record.file.path);
    if (!(file instanceof TFile)) return;
    if (!(await this.isStill(record, file))) {
      throw new Error(
        "That workout's note has changed since you logged it, so it was left as it is.",
      );
    }
    await this.app.fileManager.trashFile(file);
  }

  private async isStill(record: SessionRecord, file: TFile): Promise<boolean> {
    const text = await this.app.vault.read(file);
    const { exists, frontmatter, contentStart } = getFrontMatterInfo(text);
    const fm: unknown = exists ? parseYaml(frontmatter) : null;
    if (typeof fm !== "object" || fm === null) return false;
    const now = this.toRecord(file, fm as Frontmatter);
    if (now === null || whatItSays(now) !== whatItSays(record)) return false;
    const mine = plainEnds(this.notes.get(record) ?? "");
    const below = plainEnds(text.slice(contentStart));
    // Word for word. Text that was added may be the other device's, and an undo that
    // says no costs a press, where a wrong one costs somebody their workout.
    return !this.notes.has(record) || below === mine;
  }

  private wouldBeBonus(
    weekKey: string,
    templateId: string,
    exclude: TFile,
  ): boolean {
    return this.listSessions().some(
      (s) =>
        s.file.path !== exclude.path &&
        s.weekKey === weekKey &&
        s.templateId === templateId,
    );
  }

  /** Appends -2, -3 … until the name is free (spec §5). */
  private async freePath(dateIso: string): Promise<string> {
    for (let index = 1; index < 100; index++) {
      const path = sessionPath(this.root, dateIso, index);
      if (!this.app.vault.getAbstractFileByPath(normalizePath(path))) {
        return path;
      }
    }
    throw new Error(`D.O.M.S: too many sessions logged on ${dateIso}.`);
  }
}

/** Four digits is more than anyone does. Past it is a slip in a hand edited note. */
const MAX_COUNT = 9999;

/**
 * Zero is dropped, not stored. A template can then offer every muscle group or
 * rehab area as an option without a session note recording a wall of `: 0`
 * lines for everything the user did not do.
 */
function parseSets(raw: unknown): Record<MuscleGroup, number> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;

  const out: Record<MuscleGroup, number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const count = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(count) || count <= 0) continue;
    out[key] = Math.min(MAX_COUNT, Math.round(count));
  }
  return out;
}

function sumValues(sets: Record<MuscleGroup, number>): number {
  let total = 0;
  for (const value of Object.values(sets)) total += value;
  return total;
}

/**
 * `lifts: { squat: [135, 135, 225] }`.
 *
 * Keys are restricted to the three main lifts, so a hand-edited note cannot
 * invent a fourth one that the charts would then have to defend against.
 * Non-positive and non-finite weights are dropped rather than stored as zero.
 */

/**
 * `activities: { Walk: 30, Yoga: 0 }`, where 0 says it was not timed.
 *
 * Anything that is not a name with a number beside it is ignored rather than
 * guessed at: the note still has `activity`, so nothing disappears.
 */
function parseActivities(raw: unknown): LoggedActivity[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];

  const out: LoggedActivity[] = [];
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const name = key.trim();
    if (!name) continue;
    const minutes = parseMinutes(value);
    const twin = out.find((entry) => sameActivity(entry.name, name));
    if (twin) twin.minutes = totalMinutes([twin, { name, minutes }]);
    else out.push({ name, minutes });
  }
  return out;
}

/** Minutes of activity. Null means "not recorded", which is not the same as 0. */
function parseMinutes(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const value = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.min(MAX_MINUTES, Math.round(value));
}

/** Adds each lift's sets to the muscle it trains. Never mutates the input. */
function foldLiftsIntoSets(
  sets: Record<MuscleGroup, number>,
  lifts: LiftSets,
): Record<MuscleGroup, number> {
  const out: Record<MuscleGroup, number> = { ...sets };
  for (const [id, weights] of Object.entries(lifts)) {
    const muscle = findMainLift(id)?.muscle;
    if (!muscle || weights.length === 0) continue;
    out[muscle] = (out[muscle] ?? 0) + weights.length;
  }
  return out;
}

/** Windows and some sync tools end lines their own way, which is not another text. */
function plainEnds(text: string): string {
  return text.replace(/\r\n/g, "\n").trim();
}

/** A workout, however its note is laid out and whatever other plugins add to it. */
function whatItSays(record: SessionRecord): string {
  const { templateId, dateIso, sets, activity, activities, lifts, minutes } = record;
  const sorted = (of: object) => Object.entries(of).sort(([a], [b]) => (a < b ? -1 : 1));
  return JSON.stringify([
    templateId,
    dateIso,
    // Read back, the old "back" is two parts, and it has to be the same here.
    sorted(migrateSets(sets)),
    activity,
    sorted(Object.fromEntries((activities ?? []).map(({ name, minutes: each }) => [name, each]))),
    sorted(lifts),
    minutes,
  ]);
}

export { parseSets, sumValues, parseMinutes, parseActivities, foldLiftsIntoSets };
