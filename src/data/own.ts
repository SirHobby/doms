/**
 * Body parts and activities the user added to the lists themselves.
 *
 * They live in settings, not in notes. A label is needed wherever a body part is
 * named, which is nearly everywhere, so the lists are read through one source
 * that the plugin sets once. It is asked every time rather than copied, so there
 * is no second copy to fall out of step after a rename.
 */

export interface OwnEntry {
  /**
   * What notes say. Lowercase for a body part, like the built-in ids, and the
   * word itself for an activity. It stops changing once it has been logged.
   */
  id: string;
  /** What screens say. */
  label: string;
}

export interface OwnLists {
  readonly customParts: readonly OwnEntry[];
  readonly customActivities: readonly OwnEntry[];
}

const NONE: OwnLists = { customParts: [], customActivities: [] };

let source: () => OwnLists = () => NONE;

/** Called once by the plugin. Tests pass nothing to go back to empty lists. */
export function readOwnListsFrom(next: () => OwnLists = () => NONE): void {
  source = next;
}

export function ownParts(): readonly OwnEntry[] {
  return source().customParts;
}

export function ownActivities(): readonly OwnEntry[] {
  return source().customActivities;
}
