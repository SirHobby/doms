import { setIcon } from "obsidian";
import { findTemplate, type Template } from "../data/templates";
import type { WidgetSource } from "./options";

export interface QuickLogOptions {
  /** Template id to pre-select, or null to land on the week. */
  session: string | null;
  /**
   * What the user typed, when it matched no template. Kept separate from
   * `session` so the block can say "I did not recognise that" — collapsing
   * both to null made the warning below unreachable and turned a typo into a
   * silently generic button.
   */
  unknown: string | null;
  label: string | null;
}

/** Friendly names people will actually type in a code block. */
const SESSION_ALIASES: Record<string, string> = {
  upper: "upper",
  "upper body": "upper",
  "upper-body": "upper",
  lower: "lower",
  "lower body": "lower",
  "lower-body": "lower",
  full: "full",
  "full body": "full",
  "full-body": "full",
  push: "push",
  pull: "pull",
  legs: "legs",
  leg: "legs",
  cardio: "cardio",
  rehab: "rehab",
  other: "other",
  // Powerlifting. The lift name is what someone would actually type.
  squat: "pl-squat",
  "squat day": "pl-squat",
  bench: "pl-bench",
  benchpress: "pl-bench",
  "bench press": "pl-bench",
  "bench day": "pl-bench",
  deadlift: "pl-deadlift",
  deadlifts: "pl-deadlift",
  "deadlift day": "pl-deadlift",
  "shoulders and arms": "pl-shoulders-arms",
  "shoulders + arms": "pl-shoulders-arms",
  arms: "pl-shoulders-arms",
  light: "pl-light",
  "light day": "pl-light",
};

/**
 * A friendly name, or a template id typed verbatim. Falling back to the raw id
 * means a template added later works in a code block without being listed here.
 */
export function resolveSession(
  value: string | undefined,
  templates: readonly Template[] = [],
): string | null {
  if (!value) return null;
  const key = value.trim().toLowerCase();
  if (!key) return null;

  const alias = SESSION_ALIASES[key];
  if (alias) return alias;

  return templates.find((t) => t.id.toLowerCase() === key)?.id ?? null;
}

export function quickLogOptions(
  source: WidgetSource,
  templates: readonly Template[] = [],
): QuickLogOptions {
  const raw = source.session?.trim() || null;
  const session = resolveSession(source.session, templates);
  return {
    session,
    unknown: raw && !session ? raw : null,
    label: source.label?.trim() || null,
  };
}

export interface QuickLogInput {
  options: QuickLogOptions;
  templates: readonly Template[];
}

/**
 * One big button that goes straight to logging.
 *
 * No confirmation, no intermediate screen: the whole point is someone standing
 * between sets with one hand free.
 */
export function renderQuickLogWidget(
  containerEl: HTMLElement,
  input: QuickLogInput,
  onLog: (session: string | null) => void,
): void {
  containerEl.empty();

  const { session, unknown, label } = input.options;
  const template: Template | null = session
    ? findTemplate(session, input.templates)
    : null;

  const root = containerEl.createDiv({ cls: "doms-widget-quicklog" });

  const button = root.createEl("button", { cls: "doms-widget-logbutton" });
  button.type = "button";

  const icon = button.createSpan({ cls: "doms-widget-logicon" });
  icon.setAttribute("aria-hidden", "true");
  setIcon(icon, "dumbbell");

  const text = button.createSpan({ cls: "doms-widget-logtext" });
  text.setText(label ?? (template ? `Log ${template.name}` : "Log a session"));

  // A requested session that does not exist should still get you to the app,
  // but silently is the wrong kind of forgiving: a typo would leave a button
  // that looks right and goes somewhere else.
  if (unknown ?? (session && !template)) {
    root.createDiv({
      cls: "doms-widget-note",
      text: `Unknown session "${unknown ?? session}". Opening the week instead.`,
    });
  }

  button.addEventListener("click", () => onLog(template ? template.id : null));
}
