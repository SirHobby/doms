/**
 * For everything in Friends that has to be worked out.
 *
 * Friends is loaded together with the tracker, for people who never turn it on as
 * well. So nothing of it is worked out while the plugin loads. And a pattern that
 * uses a name an old web view has never heard of is never written as /.../: one
 * that can't be read stops the whole file, workouts included.
 */
export function once<T>(make: () => T): () => T {
  let made: { value: T } | null = null;
  return () => (made ??= { value: make() }).value;
}

/** `plain` is what to do without it. Coarser, and in every engine there is. */
export function pattern(source: string, flags: string, plain: RegExp): () => RegExp {
  return once(() => {
    try {
      return new RegExp(source, flags);
    } catch {
      return plain;
    }
  });
}
