/**
 * Reading JSON from someone who wants to hurt you. Both a friend and the server
 * are treated that way.
 *
 * Nothing here returns the parsed object. Callers take out the fields they know,
 * one by one, and build their own.
 */

export type Fields = ReadonlyMap<string, unknown>;

/** JSON text to a value, or null. `max` is checked first. */
export function parseJson(text: string, max: number): unknown {
  if (text.length > max) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/**
 * An object with exactly the `required` keys plus any of `optional`. One unknown
 * key, `__proto__` included, and the whole thing is refused. The result is a Map,
 * so a lookup can never reach Object.prototype.
 */
export function fields(value: unknown, required: readonly string[], optional: readonly string[] = []): Fields | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (entries.length > required.length + optional.length) return null;
  const map = new Map<string, unknown>(entries);
  for (const key of map.keys()) if (!required.includes(key) && !optional.includes(key)) return null;
  for (const key of required) if (!map.has(key)) return null;
  return map;
}

/** Rejects NaN, Infinity, fractions and strings that look like numbers. */
export function int(value: unknown, min: number, max: number): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) return null;
  return value === 0 ? 0 : value; // -0 becomes 0
}

export function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  return allowed.find((item) => item === value) ?? null;
}

export function list(value: unknown, max: number): readonly unknown[] | null {
  return Array.isArray(value) && value.length <= max ? value : null;
}

/** Unpadded base64url of an exact length in characters. */
export function token(value: unknown, chars: number): string | null {
  return typeof value === "string" && value.length === chars && /^[A-Za-z0-9_-]*$/.test(value) ? value : null;
}
