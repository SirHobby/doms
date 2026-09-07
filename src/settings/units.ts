/**
 * Weight units live here rather than in settings/types.ts so the data layer can
 * import them: settings/types.ts pulls in `Platform` from the Obsidian runtime,
 * which the headless check tool cannot load.
 */
export type WeightUnit = "lb" | "kg";

export const WEIGHT_UNITS: readonly WeightUnit[] = ["lb", "kg"];

export const DEFAULT_WEIGHT_UNIT: WeightUnit = "lb";

export const WEIGHT_UNIT_LABELS: Record<WeightUnit, string> = {
  lb: "Pounds (lb)",
  kg: "Kilograms (kg)",
};

/**
 * The jump a single tap on the weight control makes. A pair of the smallest
 * plates is 5 lb or 2.5 kg, which is the increment people actually load.
 */
export const WEIGHT_STEP: Record<WeightUnit, number> = { lb: 5, kg: 2.5 };

export function isWeightUnit(value: unknown): value is WeightUnit {
  return value === "lb" || value === "kg";
}

/**
 * Trailing zeros are noise on a bar weight: 135, not 135.0. Halves survive
 * because 2.5 kg plates exist.
 */
export function formatWeight(value: number, unit: WeightUnit): string {
  const rounded = Math.round(value * 100) / 100;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return `${text} ${unit}`;
}

/** Without the unit, for chart axes where the unit is in the heading. */
export function formatWeightValue(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}
