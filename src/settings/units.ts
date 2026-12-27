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

const KG_PER_LB = 0.45359237;

/**
 * The same bar in another unit, to two decimals.
 *
 * Two decimals of a kilogram is a hundredth of a pound, so 225 lb stored as
 * kilograms comes back as 225.01. Pounds that land that close to a half are
 * taken to be that half, which makes switching units and back a round trip.
 */
export function convertWeight(
  value: number,
  from: WeightUnit,
  to: WeightUnit,
): number {
  if (from === to) return value;
  if (to === "kg") return Math.round(value * KG_PER_LB * 100) / 100;

  const pounds = value / KG_PER_LB;
  const half = Math.round(pounds * 2) / 2;
  if (Math.abs(pounds - half) <= 0.01103) return half;
  return Math.round(pounds * 100) / 100;
}

/**
 * A weight as typed, or null if it is not one.
 *
 * Half the world writes 82,5, and phone keypads there offer no other mark. With
 * three digits after it, a comma is a thousands separator: nobody loads a bar to
 * the thousandth.
 */
export function parseWeight(raw: string): number | null {
  const text = raw.trim();
  const value = Number(
    /^\d{1,3},\d{3}$/.test(text) ? text.replace(",", "") : text.replace(",", "."),
  );
  return text !== "" && Number.isFinite(value) && value > 0 ? value : null;
}

/** The nearest weight you can load, never less than one step. */
export function roundToPlates(value: number, unit: WeightUnit): number {
  const step = WEIGHT_STEP[unit];
  return Math.max(step, Math.round(value / step) * step);
}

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
