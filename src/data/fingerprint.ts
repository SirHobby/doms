import type { ContentNote } from "./content";
import type { SessionRecord } from "./types";

/**
 * Cheap identities for "is what I drew still true?".
 *
 * Plain JSON of everything a screen can show, rather than a hash or a list of
 * hand picked fields: a field added to a record later is covered the day it is
 * added, and a year of training is a few tens of kilobytes. Files are reduced to
 * their path, because a TFile is a cyclic object that changes for reasons no
 * screen cares about.
 */
export function sessionsFingerprint(sessions: readonly SessionRecord[]): string {
  return JSON.stringify(sessions.map((s) => ({ ...s, file: s.file.path })));
}

export function contentFingerprint(notes: readonly ContentNote[]): string {
  return JSON.stringify(notes.map((n) => ({ ...n, file: n.file.path })));
}
