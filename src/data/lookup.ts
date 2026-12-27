/**
 * A lookup by something a person typed. A plain `record[key]` also finds what
 * every object inherits, so a group called "constructor" would come back as a
 * function.
 */
export function own<T>(
  record: Readonly<Record<string, T>>,
  key: string,
): T | undefined {
  return Object.prototype.hasOwnProperty.call(record, key)
    ? record[key]
    : undefined;
}
