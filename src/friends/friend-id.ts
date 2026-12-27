/**
 * Friend IDs: XXXX-XXXX-XXXX-XXXX.
 *
 * Fifteen characters and one check character, from an alphabet with no I, L, O
 * or U, so nothing on it can be mistaken for anything else on it.
 *
 * The check character is a weighted sum over GF(32). Every position has its own
 * weight, which is what makes it catch every single wrong character and every
 * swapped pair, not just most of them. That matters because a typo caught here
 * says "typo", while one that gets through would have to say "Request sent".
 */
import type { FriendId } from "./client";
import { once } from "./lazy";
import { INVITE_URL } from "./links";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const ID_LENGTH = 16;
const GROUP = 4;

/** Multiplying in GF(32), modulo x^5 + x^2 + 1. */
function multiply(a: number, b: number): number {
  let product = 0;
  let shifted = a;
  for (let bit = 0; bit < 5; bit++) {
    if ((b >> bit) & 1) product ^= shifted;
    shifted <<= 1;
    if (shifted > 31) shifted ^= 0b100101;
  }
  return product;
}

/**
 * The character that completes the first fifteen, or null if they are not valid.
 *
 * The weights are 2, 3, 4 and so on, and 1 for the check character itself. The
 * protocol library makes IDs this way, so the two have to agree to the letter.
 */
export function checkCharacter(body: string): string | null {
  let sum = 0;
  let weight = 2;
  for (const char of body) {
    const value = ALPHABET.indexOf(char);
    if (value === -1) return null;
    sum ^= multiply(value, weight++);
  }
  return ALPHABET.charAt(sum);
}

export function isFriendId(value: string): value is FriendId {
  return (
    value.length === ID_LENGTH &&
    checkCharacter(value.slice(0, -1)) === value.slice(-1)
  );
}

/** 27 characters and one more that checks them, made the same way as on an ID. */
const KEY_LENGTH = 28;

/** All of a recovery key, in one piece and with no typo in it. */
export function isRecoveryKey(value: string): boolean {
  return (
    value.length === KEY_LENGTH &&
    checkCharacter(value.slice(0, -1)) === value.slice(-1)
  );
}

/** Upper case, with the letters that are not in the alphabet read as what they look like. */
export function canonical(text: string): string {
  return text
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]/gu, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
}

export function formatFriendId(id: string): string {
  return id.replace(/(.{4})(?=.)/g, "$1-");
}

export type FriendInput =
  | { kind: "empty" }
  /** Still being typed. Nothing is wrong yet. */
  | { kind: "partial" }
  | { kind: "mistyped" }
  | { kind: "ok"; id: FriendId };

const FOUR = "[0-9a-z]{4}";
/** With dashes, which phones make long ones of. In one piece. Then with spaces. */
const idShapes = once(() =>
  ["[-\\u2010-\\u2015\\u2212]", "", "[-\\s\\u2010-\\u2015\\u2212]"].map(
    // The lookahead finds overlapping ones: in "code ABCD ..." the word before fits.
    (between) => new RegExp(`(?=\\b(${FOUR}(?:${between}${FOUR}){3})\\b)`, "gi"),
  ),
);

/**
 * Reads whatever was typed or pasted: an ID in any case, with or without dashes
 * or spaces, an invite link, or the whole message a link arrived in.
 */
export function readFriendInput(raw: string): FriendInput {
  const text = raw.trim();
  if (text === "") return { kind: "empty" };

  // The web page, https://.../add#XXXX, or its button, obsidian://doms?...&id=XXXX.
  // Some apps wrap links in one of their own, where the # is written as %23.
  const inLink = /(?:[?&]id=|\/add#|%2Fadd%23)([^&\s#]+)/i.exec(text)?.[1];
  if (inLink !== undefined) {
    const id = canonical(decodeLoosely(inLink));
    return isFriendId(id) ? { kind: "ok", id } : { kind: "mistyped" };
  }

  const id = canonical(text);
  if (id.length === ID_LENGTH) {
    return isFriendId(id) ? { kind: "ok", id } : { kind: "mistyped" };
  }
  if (id.length < ID_LENGTH) {
    return id === "" ? { kind: "empty" } : { kind: "partial" };
  }

  // Longer than an ID, so it may be a message with one in it. Four words of four
  // letters have the same shape, and now and then they even add up, so the ways
  // nobody writes a sentence are looked for first.
  for (const shape of idShapes()) {
    // Words have no digits in them, so of two that fit it is the one with more.
    // Counted as it was written: made canonical, "code" has a zero.
    const best = [...text.matchAll(shape)]
      .map((match) => match.slice(1).join(""))
      .filter((found) => isFriendId(canonical(found)))
      .sort((a, b) => digitsIn(b) - digitsIn(a))
      .shift();
    if (best !== undefined) return { kind: "ok", id: canonical(best) };
  }
  return { kind: "mistyped" };
}

const digitsIn = (text: string) => text.replace(/\D/g, "").length;

function decodeLoosely(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

export interface Typing {
  value: string;
  caret: number;
}

/**
 * Puts the dashes in while someone types, and leaves the caret where they had it.
 *
 * The caret is counted in ID characters, not in text, because the dashes move.
 * No dash is added until there is something after it, so holding Backspace never
 * gets stuck on one. Pasted links and messages come back untouched.
 */
export function formatTyping(
  value: string,
  caret: number,
  deletingForward = false,
): Typing {
  if (/[^0-9a-z\s\-\u2010-\u2015]/i.test(value)) return { value, caret };
  const id = canonical(value);
  if (id.length > ID_LENGTH) return { value, caret };

  const before = canonical(value.slice(0, caret)).length;
  const formatted = formatFriendId(id);
  let at = before + Math.max(0, Math.floor((before - 1) / GROUP));
  // Delete in front of a dash would take the dash, which comes straight back.
  // Step over it instead, so the next press takes the character behind it.
  if (deletingForward && formatted.startsWith("-", at)) at++;
  return { value: formatted, caret: Math.min(at, formatted.length) };
}

export function inviteLink(id: FriendId): string {
  return `${INVITE_URL}${formatFriendId(id)}`;
}

/** The ID is spelled out too, so it can be compared with the one on the page. */
export function inviteText(id: FriendId): string {
  return `Add me on D.O.M.S, the workout plugin for Obsidian.\nMy ID: ${formatFriendId(id)}\n${inviteLink(id)}`;
}
