/**
 * Replies and reactions.
 *
 * The rule: to see what someone wrote on a post you must have been shown the
 * post, and be friends with the person who wrote it. Each copy is sealed to one
 * friend of the writer, with the post's thread key as a second lock.
 */
import type { PublicEpoch } from "./documents";
import { fits, open, seal, type Known, type Reader, type Thread, type Writer } from "./envelope";
import { PLAINTEXT_BYTES, POST_TTL_DAYS } from "./limits";
import type { Bytes } from "./bytes";
import { fields, int, parseJson, token } from "./shape";
import { TOKEN_CHARS } from "./sizes";
import { cleanText, isEmoji, REPLY_LIMITS } from "./text";

export type NoteKind = "reply" | "reaction";

export interface NoteContent {
  id: string;
  kind: NoteKind;
  /** Minutes since 1970, when it was written. */
  at: number;
  /** Rises with every change of mind. A reaction with a lower one is a replay. */
  version: number;
  /** The words, or the one emoji. */
  text: string;
}

const MINUTES_A_DAY = 1440;

export function noteText({ id, at, version, text }: NoteContent): string {
  return JSON.stringify({ v: 1, i: id, a: at, n: version, x: text });
}

export const noteFits = (note: NoteContent): boolean => fits(note.kind, noteText(note));

export function sealNote(me: Writer, to: { uid: string; boxPub: Bytes }, thread: Thread, note: NoteContent): Promise<string> {
  return seal(note.kind, me, to, noteText(note), thread);
}

/**
 * Older keys are believed only about the time before they were replaced. If the
 * set that replaced them is one we never got, nothing after their first day is.
 */
export function keysCover(known: Known, used: PublicEpoch, day: number): boolean {
  const at = known.keys.findIndex((keys) => keys.epoch === used.epoch);
  const next = known.keys[at - 1];
  return at !== -1 && (next === undefined || day <= (next.before === used.epoch ? next.day : used.day));
}

/** Null unless `from` wrote exactly this, for us, on this post. */
export async function openNote(me: Reader, from: Known, thread: Thread, kind: NoteKind, box: string, today: number): Promise<NoteContent | null> {
  const opened = await open(kind, me, from, box, thread);
  const map = opened === null ? null : fields(parseJson(opened.text, PLAINTEXT_BYTES), ["v", "i", "a", "n", "x"]);
  const id = token(map?.get("i"), TOKEN_CHARS);
  const at = int(map?.get("a"), 0, 1_000_000 * MINUTES_A_DAY);
  const version = int(map?.get("n"), 1, Number.MAX_SAFE_INTEGER);
  const raw = map?.get("x");
  if (opened === null || map?.get("v") !== 1 || id === null || at === null || version === null || typeof raw !== "string") return null;
  const day = Math.floor(at / MINUTES_A_DAY);
  if (day > today + 1 || day < today - POST_TTL_DAYS - 2 || !keysCover(from, opened.keys, day)) return null;
  const clean = cleanText(raw, REPLY_LIMITS);
  if (typeof clean === "string") return null;
  if (kind === "reaction" && !isEmoji(clean.text)) return null;
  return { id, kind, at, version, text: clean.text };
}
