/**
 * Text that somebody else typed.
 *
 * A friend's name can be ten thousand characters, blank, or carry controls that
 * turn the rest of the line backwards. Everything a friend supplies goes through
 * setFriendText, which only ever sets text and never parses it.
 */

import { pattern } from "./lazy";

/**
 * One emoji, however many characters it is written with: a flag is two letters,
 * a keycap is a digit and a frame, Wales is a black flag spelled out in tags, and
 * a family is people held together by joiners. Four joins is one more than any real
 * emoji has, and stops one "character" from being a thousand people long.
 *
 * No lookbehind here or anywhere in Friends. iOS before 16.4 cannot parse it,
 * and one pattern that does not parse stops the whole plugin from loading.
 */
const PICTURE = "\\p{Extended_Pictographic}(?:[\\ufe0e\\ufe0f]|\\p{Emoji_Modifier})?";
const EMOJI = [
  "\\p{Regional_Indicator}{2}",
  "[0-9#*]\\ufe0f?\\u20e3",
  "\\u{1f3f4}[\\u{e0030}-\\u{e0039}\\u{e0061}-\\u{e007a}]{1,6}\\u{e007f}",
  `${PICTURE}(?:\\u200d${PICTURE}){0,4}`,
].join("|");

const emojiOrCharacter = pattern(`(${EMOJI})|.`, "gsu", /([\ud800-\udbff][\udc00-\udfff])|[^]/g);
const oneEmoji = pattern(`^(?:${EMOJI})$`, "u", /^(?:[\ud83c-\ud83e][\udc00-\udfff]|[\u2600-\u27bf])\ufe0f?$/);
/** For a device with no Intl.Segmenter: an emoji, or a letter and its marks. */
const emojiOrLetter = pattern(
  `${EMOJI}|.[\\p{M}\\u200c\\u200d]*`,
  "gsu",
  /(?:[\ud800-\udbff][\udc00-\udfff]|[^])[\u0300-\u036f\u200c\u200d\ufe0f]*/g,
);
const emojiInColour = pattern(
  "[\\ufe0f\\u20e3\\p{Emoji_Presentation}\\p{Regional_Indicator}]",
  "u",
  /[\ufe0f\u20e3]|[\ud83c-\ud83e]/,
);
const pictures = pattern("\\p{Extended_Pictographic}", "gu", /[\ud83c-\ud83e][\udc00-\udfff]/g);
/** An emoji newer than this device is not a symbol to it yet, only a picture. */
const somethingToSee = pattern("[\\p{L}\\p{N}\\p{P}\\p{S}\\p{Extended_Pictographic}]", "u", /\S/);

/**
 * Controls, formatting, private use, broken halves, letters drawn as nothing, and
 * the leftovers of an emoji. Whole emoji are taken out before this is asked.
 */
const drawsNothing = pattern(
  "[\\p{Cc}\\p{Cf}\\p{Co}\\p{Cs}\\u115f\\u1160\\u3164\\uffa0\\u2800\\u180b-\\u180f\\u034f\\ufe00-\\ufe0f\\u{e0100}-\\u{e01ef}]",
  "u",
  /[\0-\x1f\x7f-\x9f\xad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb\ud800-\uf8ff\u115f\u1160\u3164\uffa0\u2800\u180b-\u180f\u034f\ufe00-\ufe0f]/,
);
/** Arabic number signs count as formatting, and are drawn. */
const DRAWN_ANYWAY = /[\u0600-\u0605\u06dd\u070f\u08e2]/u;
const JOINER = /[\u200c\u200d]/;
const LETTER = /[\p{L}\p{M}]/u;
/** More marks on one letter than any script needs, so they climb out of the line. */
const STACKED_MARKS = /(\p{M}{4})\p{M}+/gu;

interface Segmenter {
  segment(text: string): Iterable<{ segment: string }>;
}
type SegmenterMaker = new (
  locale: undefined,
  options: { granularity: "grapheme" },
) => Segmenter;

/** What a person would count as characters: a family is one, and so is a flag. */
export function graphemes(text: string): string[] {
  const Maker = (Intl as unknown as { Segmenter?: SegmenterMaker }).Segmenter;
  if (!Maker) return text.match(emojiOrLetter()) ?? [];
  const maker = new Maker(undefined, { granularity: "grapheme" });
  return Array.from(maker.segment(text), (part) => part.segment);
}

/** Exactly one emoji and nothing else. */
export function isEmoji(text: string): boolean {
  if (!oneEmoji().test(text)) return false;
  // A bare copyright sign or "1" is a character that could be a picture. Newer
  // emoji than this device has heard of are in the range below all the same.
  return (
    emojiInColour().test(text) ||
    (text.codePointAt(0) ?? 0) >= 0x1f000
  );
}

const LARGE_EMOJI = 3;

/** A message that is one to three emoji, which is drawn bigger. */
export function isEmojiOnly(text: string): boolean {
  const characters = graphemes(text.replace(/\s/g, ""));
  return (
    characters.length > 0 &&
    characters.length <= LARGE_EMOJI &&
    characters.every(isEmoji)
  );
}

/** True if any of it would be dropped on display. A username may not have any. */
export function hasHiddenCharacters(text: string): boolean {
  return strip(text) !== text;
}

function strip(text: string): string {
  return text
    .replace(
      emojiOrCharacter(),
      (char, emoji: string | undefined, at: number) => {
        if (emoji !== undefined) return char;
        // Part of a letter in Persian and Hindi. Anywhere else, only invisible.
        if (JOINER.test(char)) {
          const joins =
            LETTER.test(text.charAt(at - 1)) && LETTER.test(text.charAt(at + 1));
          return joins ? char : "";
        }
        if (!drawsNothing().test(char) || DRAWN_ANYWAY.test(char)) return char;
        return "";
      },
    )
    .replace(STACKED_MARKS, "$1");
}

/** Spaces are closed up twice: what was between two of them may have been hidden. */
function oneLine(text: string): string {
  return strip(text.replace(/\s+/g, " ")).replace(/ {2,}/g, " ").trim();
}

/** One line, nothing hidden, no longer than `max`. Never empty. */
export function displayText(raw: string, max: number, fallback: string): string {
  // Cut first: no reason to clean ten thousand characters to show forty.
  const cut = raw.slice(0, max * 32);
  const line = oneLine(cut);
  if (!somethingToSee().test(line)) {
    return fallback;
  }

  const characters = graphemes(line);
  if (characters.length <= max) return line;
  return `${cutAtWord(characters, max).trimEnd()}…`;
}

/**
 * The first `max` characters, less a word that only partly fits. One long word
 * is cut where it has to be. Words already cut like this come out the same, since
 * what one device cuts to send, another cuts again to show.
 */
function cutAtWord(characters: readonly string[], max: number): string {
  const kept = characters.slice(0, max);
  const [next] = characters.slice(max, max + 1);
  const space = kept.lastIndexOf(" ");
  const whole = next === " " || next === "…" || space < max / 2;
  return (whole ? kept : kept.slice(0, space)).join("");
}

export const MAX_NAME_LENGTH = 24;
export const NO_NAME = "No name";

export function displayName(raw: string): string {
  return displayText(raw, MAX_NAME_LENGTH, NO_NAME);
}

/**
 * The only way a friend's words reach the page. `dir=auto` also isolates the
 * element, so a name written right to left cannot reorder what is beside it.
 */
export function setFriendText(el: HTMLElement, text: string): void {
  el.setAttribute("dir", "auto");
  el.setText(text);
}

export type NameCheck =
  | { ok: true; name: string }
  | { ok: false; problem: "empty" | "too_long" | "hidden" };

/** 1 to 24 visible characters, in any language, emoji included. */
export function checkUsername(raw: string): NameCheck {
  const name = raw.replace(/[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]+/g, " ").trim().normalize("NFC");
  if (name === "") return { ok: false, problem: "empty" };
  if (hasHiddenCharacters(name)) return { ok: false, problem: "hidden" };
  if (displayText(name, MAX_NAME_LENGTH, "") === "") {
    return { ok: false, problem: "empty" };
  }
  if (graphemes(name).length > MAX_NAME_LENGTH) {
    return { ok: false, problem: "too_long" };
  }
  return { ok: true, name };
}

export const MAX_MESSAGE_LENGTH = 280;

export interface Message {
  /** What would be sent, with anything hidden already gone. */
  text: string;
  /** Characters left, as a person counts them. Negative when it is too long. */
  left: number;
}

/** A reply or a quote as it is typed. */
export function readMessage(raw: string): Message {
  const text = oneLine(raw);
  return { text, left: MAX_MESSAGE_LENGTH - graphemes(text).length };
}

export function displayMessage(raw: string): string {
  return displayText(raw, MAX_MESSAGE_LENGTH, "Nothing to show");
}

/** A family is four people, a kiss is two of them, a heart and lips. */
const MAX_JOINED = 4;

/**
 * The first character of a word. Emoji can be joined without end, and a chain
 * that no font has is drawn as a row of faces, wider than any avatar.
 */
function firstMark(word: string): string {
  const mark = graphemes(word).slice(0, 1).join("");
  const joined = mark.match(pictures()) ?? [];
  return joined.length > MAX_JOINED ? joined.slice(0, 1).join("") : mark;
}

/** Two letters for a picture nobody uploaded, or the emoji a name starts with. */
export function initials(name: string): string {
  const starts = displayName(name)
    .split(" ")
    .map(firstMark);
  const start = starts.slice(0, 1).join("");
  if (isEmoji(start)) return start;
  const letters = starts.slice(1).filter((char) => /[\p{L}\p{N}]/u.test(char));
  return (start + letters.slice(-1).join("")).toUpperCase();
}
