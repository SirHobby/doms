import { Platform } from "obsidian";
import { DEFAULT_WEEK_START, isWeekDay, isWeekKey, WeekDay } from "../data/dates";
import { DEFAULT_ROOT_FOLDER, normalizeRoot } from "../data/paths";
import { normalizeCustomDays, type CustomDay } from "../data/custom-days";
import {
  clampCustomSessions,
  DEFAULT_CUSTOM_SESSIONS,
  DEFAULT_PLAN_ID,
  PLANS,
} from "../data/plans";
import type { OwnEntry } from "../data/own";
import { normalizeOwn } from "../data/own-book";
import { MAIN_LIFT_IDS } from "../data/templates";
import type { LiftGoals } from "../data/lifts";
import {
  DEFAULT_WEIGHT_UNIT,
  isWeightUnit,
  type WeightUnit,
} from "./units";

export type { WeightUnit } from "./units";

/**
 * Accent presets from spec §6. "inherit" is the default and is represented as
 * the *absence* of a data-doms-theme attribute, so the user's theme and any CSS
 * snippets keep working untouched.
 */
export const ACCENT_PRESETS = [
  "magenta",
  "violet",
  "teal",
  "coral",
  "blue",
  "amber",
] as const;

export type AccentPreset = (typeof ACCENT_PRESETS)[number];

export type AccentSetting = "inherit" | AccentPreset;

export const ACCENT_LABELS: Record<AccentSetting, string> = {
  inherit: "Inherit from theme",
  magenta: "Magenta",
  violet: "Violet",
  teal: "Teal",
  coral: "Coral",
  blue: "Blue",
  amber: "Amber",
};

/**
 * Spec §8 lists this as "compact / full (defaults by platform)". It is stored
 * as three values rather than two so that a desktop user picking "full" does
 * not push a five row banner onto their 360px phone through vault sync.
 */
export type TitleSize = "auto" | "compact" | "full";

export type ResolvedTitleSize = "compact" | "full";

export const TITLE_SIZE_LABELS: Record<TitleSize, string> = {
  auto: "Auto (compact on mobile)",
  compact: "Compact (3 rows)",
  full: "Full (5 rows)",
};

/** Spec §8. Remote sources are a later phase. */
export type CelebrationMode = "animation" | "folder";

export const CELEBRATION_MODE_LABELS: Record<CelebrationMode, string> = {
  animation: "Animation only",
  folder: "Images from a vault folder",
};

export interface DomsSettings {
  /** Appearance */
  accent: AccentSetting;
  asciiTitles: boolean;
  titleSize: TitleSize;

  /** Plan */
  planId: string;
  weekStart: WeekDay;
  /**
   * Target days a week on the custom routine, which prescribes no sessions of
   * its own. Ignored by every other plan, but kept when you switch away and back
   * rather than reset, because it is a preference, not plan state.
   */
  customSessions: number;
  /**
   * Days built on the custom routine. Offered as one tap workouts there, and
   * kept when you switch away so switching back does not lose them.
   */
  customDays: CustomDay[];
  /** Body parts and activities the user added to the lists. See data/own.ts. */
  customParts: OwnEntry[];
  customActivities: OwnEntry[];
  /**
   * A routine change agreed but not yet in effect, so a week already in
   * progress finishes under the routine it was started on. Both null when no
   * switch is scheduled.
   */
  pendingPlanId: string | null;
  /** Week key the pending plan takes over from, e.g. "2026-W37". */
  pendingPlanFrom: string | null;

  /** Lifts */
  weightUnit: WeightUnit;
  /**
   * Target bar weight per main lift. Absent means no goal, which is the
   * default: a goal is an invitation, not something the app should invent.
   */
  liftGoals: LiftGoals;

  /** Celebration */
  celebrationMode: CelebrationMode;
  celebrationFolder: string;

  /** Storage */
  rootFolder: string;
}

export const DEFAULT_SETTINGS: DomsSettings = {
  accent: "inherit",
  asciiTitles: true,
  titleSize: "auto",
  planId: DEFAULT_PLAN_ID,
  weekStart: DEFAULT_WEEK_START,
  customSessions: DEFAULT_CUSTOM_SESSIONS,
  customDays: [],
  customParts: [],
  customActivities: [],
  pendingPlanId: null,
  pendingPlanFrom: null,
  weightUnit: DEFAULT_WEIGHT_UNIT,
  liftGoals: {},
  celebrationMode: "animation",
  celebrationFolder: "",
  rootFolder: DEFAULT_ROOT_FOLDER,
};

export function resolveTitleSize(settings: DomsSettings): ResolvedTitleSize {
  if (settings.titleSize === "auto") {
    return Platform.isMobile ? "compact" : "full";
  }
  return settings.titleSize;
}

/**
 * Settings arrive from disk as untrusted JSON. Merging key by key means an old
 * or hand-edited data.json cannot inject a bad value that later phases would
 * have to defend against.
 */
export function normalizeSettings(raw: unknown): DomsSettings {
  const data = (raw ?? {}) as Partial<Record<keyof DomsSettings, unknown>>;
  const accent = data.accent;
  const titleSize = data.titleSize;

  return {
    accent:
      accent === "inherit" ||
      (ACCENT_PRESETS as readonly unknown[]).includes(accent)
        ? (accent as AccentSetting)
        : DEFAULT_SETTINGS.accent,
    asciiTitles:
      typeof data.asciiTitles === "boolean"
        ? data.asciiTitles
        : DEFAULT_SETTINGS.asciiTitles,
    titleSize:
      titleSize === "auto" || titleSize === "compact" || titleSize === "full"
        ? titleSize
        : DEFAULT_SETTINGS.titleSize,
    planId:
      typeof data.planId === "string" && PLANS.some((p) => p.id === data.planId)
        ? data.planId
        : DEFAULT_SETTINGS.planId,
    weekStart: isWeekDay(data.weekStart)
      ? data.weekStart
      : DEFAULT_SETTINGS.weekStart,
    customSessions: clampCustomSessions(data.customSessions),
    customDays: normalizeCustomDays(data.customDays),
    customParts: normalizeOwn(data.customParts, "part"),
    customActivities: normalizeOwn(data.customActivities, "activity"),
    // Only meaningful as a pair, and only to a plan that still exists — a
    // half-written value must not strand the user on a routine they cannot see.
    pendingPlanId:
      typeof data.pendingPlanId === "string" &&
      PLANS.some((p) => p.id === data.pendingPlanId) &&
      isWeekKey(data.pendingPlanFrom)
        ? data.pendingPlanId
        : null,
    pendingPlanFrom:
      isWeekKey(data.pendingPlanFrom) &&
      typeof data.pendingPlanId === "string" &&
      PLANS.some((p) => p.id === data.pendingPlanId)
        ? data.pendingPlanFrom
        : null,
    weightUnit: isWeightUnit(data.weightUnit)
      ? data.weightUnit
      : DEFAULT_SETTINGS.weightUnit,
    liftGoals: normalizeLiftGoals(data.liftGoals),
    celebrationMode:
      data.celebrationMode === "folder" ? "folder" : "animation",
    celebrationFolder:
      typeof data.celebrationFolder === "string"
        ? data.celebrationFolder.trim()
        : DEFAULT_SETTINGS.celebrationFolder,
    rootFolder:
      typeof data.rootFolder === "string" && data.rootFolder.trim().length > 0
        ? normalizeRoot(data.rootFolder)
        : DEFAULT_SETTINGS.rootFolder,
  };
}

/**
 * Goals arrive from disk as untrusted JSON, and only the three known lifts are
 * accepted. A non-positive or unparseable value is dropped rather than stored
 * as zero, so "no goal" has exactly one representation.
 */
export function normalizeLiftGoals(raw: unknown): LiftGoals {
  const out: LiftGoals = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;

  const data = raw as Record<string, unknown>;
  for (const id of MAIN_LIFT_IDS) {
    const value = typeof data[id] === "number" ? data[id] : Number(data[id]);
    if (Number.isFinite(value) && value > 0) {
      out[id] = Math.round(value * 100) / 100;
    }
  }
  return out;
}
