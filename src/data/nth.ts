/** An item that may not be there, typed as such. Plain indexing pretends it is. */
export function nth<T>(list: readonly T[], index: number): T | undefined {
  return list[index];
}
