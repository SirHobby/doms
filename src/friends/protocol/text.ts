/**
 * Everything a person typed: names, quotes, replies, reactions.
 *
 * One function cleans all of it, on the way out and again on the way in, and it
 * has to give the same answer on every phone. So it uses its own frozen tables
 * (text-tables.ts) and asks the browser for nothing but NFC, which Unicode
 * promises never changes for characters that already exist.
 */
import { utf8 } from "./bytes";
import { MARK, PICTOGRAPH, SYMBOL, WORD } from "./text-tables";

function table(packed: string): (code: number) => boolean {
  const starts: number[] = [];
  const ends: number[] = [];
  let at = 0;
  for (const entry of packed.split(" ")) {
    const [gap = "0", length = "0"] = entry.split("-");
    const start = at + parseInt(gap, 36);
    at = start + parseInt(length, 36);
    starts.push(start);
    ends.push(at);
  }
  return (code) => {
    let low = 0;
    let high = starts.length - 1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if (code < (starts[middle] ?? 0)) high = middle - 1;
      else if (code > (ends[middle] ?? 0)) low = middle + 1;
      else return true;
    }
    return false;
  };
}

const isWord = table(WORD);
const isMark = table(MARK);
const isSymbol = table(SYMBOL);
const isPictograph = table(PICTOGRAPH);

const JOINER = 0x200d;
const EMOJI_STYLE = 0xfe0f;
const KEYCAP = 0x20e3;
const BLACK_FLAG = 0x1f3f4;
const TAG_END = 0xe007f;
const isSkinTone = (code: number): boolean => code >= 0x1f3fb && code <= 0x1f3ff;
const isRegional = (code: number): boolean => code >= 0x1f1e6 && code <= 0x1f1ff;
const isKeycapBase = (code: number): boolean => (code >= 0x30 && code <= 0x39) || code === 0x23 || code === 0x2a;
/** Lower case letters and digits, as invisible characters. Only in the flags of England, Scotland, Wales and the like. */
const isTag = (code: number): boolean => (code >= 0xe0030 && code <= 0xe0039) || (code >= 0xe0061 && code <= 0xe007a);
const isSpace = (code: number): boolean =>
  code === 0x20 || (code >= 0x09 && code <= 0x0d) || code === 0x85 || code === 0xa0 || code === 0x1680 || (code >= 0x2000 && code <= 0x200a) || code === 0x2028 || code === 0x2029 || code === 0x202f || code === 0x205f || code === 0x3000;

/** Real languages stack up to four. Beyond that it is "zalgo" text. */
const MAX_MARKS = 4;
/** The longest real one, two people kissing, joins four pictures. */
const MAX_JOINED = 4;
/** England is "gbeng": five. */
const MAX_TAGS = 6;

/** Length of the emoji starting here, in code points, or 0. The grammar of Unicode's UTS #51, with ceilings. */
function emojiAt(codes: readonly number[], start: number): number {
  const at = (index: number): number => codes[index] ?? 0;
  const first = at(start);
  if (isRegional(first)) return isRegional(at(start + 1)) ? 2 : 0;
  if (isKeycapBase(first)) {
    const styled = at(start + 1) === EMOJI_STYLE ? 2 : 1;
    return at(start + styled) === KEYCAP ? styled + 1 : 0;
  }
  if (!isPictograph(first)) return 0;
  let end = start + 1;
  if (first === BLACK_FLAG && isTag(at(end))) {
    let stop = end;
    while (isTag(at(stop))) stop++;
    if (at(stop) === TAG_END && stop - end >= 3 && stop - end <= MAX_TAGS) return stop + 1 - start;
  }
  const dress = (): void => {
    if (at(end) === EMOJI_STYLE) end++;
    else if (isSkinTone(at(end))) end++;
  };
  dress();
  for (let joined = 1; joined < MAX_JOINED && at(end) === JOINER && isPictograph(at(end + 1)); joined++) {
    end += 2;
    dress();
  }
  return end - start;
}

/**
 * One pass: keeps whole visible characters and drops everything that is not part
 * of one. `units` are what a person counts.
 */
function pass(text: string): string[] {
  const codes = Array.from(text, (char) => char.codePointAt(0) ?? 0);
  const units: string[] = [];
  for (let i = 0; i < codes.length; ) {
    const code = codes[i] ?? 0;
    const emoji = emojiAt(codes, i);
    if (emoji > 0) {
      units.push(String.fromCodePoint(...codes.slice(i, i + emoji)));
      i += emoji;
      continue;
    }
    i++;
    if (isSpace(code)) {
      if (units.length > 0 && units[units.length - 1] !== " ") units.push(" ");
    } else if (isWord(code) || isSymbol(code)) {
      const unit = [code];
      for (; isMark(codes[i] ?? 0); i++) if (unit.length <= MAX_MARKS) unit.push(codes[i] ?? 0);
      units.push(String.fromCodePoint(...unit));
    }
    // Anything else has nothing to stand on: a stray mark, a joiner or a skin tone
    // with no emoji, a control or direction character, half of a flag.
  }
  if (units[units.length - 1] === " ") units.pop();
  return units;
}

export interface Limits {
  /** Visible characters. */
  units: number;
  /** One visible character can hide thousands of code points, so bytes are capped as well. */
  bytes: number;
}

export type Cleaned = { text: string; units: readonly string[] } | "empty" | "too_long";

/** No honest message comes near this. Checked first, so a huge input costs nothing. */
const MAX_INPUT = 20_000;

export function cleanText(input: string, limits: Limits): Cleaned {
  if (input.length > MAX_INPUT) return "too_long";
  let units = pass(input.normalize("NFC"));
  // Dropping something can bring a letter and a mark together that now combine.
  for (let i = 0; i < 4; i++) {
    const text = units.join("");
    const again = pass(text.normalize("NFC"));
    if (again.join("") === text) break;
    units = again;
  }
  if (units.length === 0) return "empty";
  const text = units.join("");
  // Measured as it will travel: a quote mark or backslash takes two bytes there.
  const bytes = utf8(JSON.stringify(text)).length - 2;
  return units.length > limits.units || bytes > limits.bytes ? "too_long" : { text, units };
}

// --- names --------------------------------------------------------------------------

export const NAME_LIMITS: Limits = { units: 24, bytes: 120 };

/** Already cleaned. The brand stops raw text being shown by mistake. */
export type DisplayName = string & { readonly __brand: "DisplayName" };

const NAME_PUNCTUATION = " '’.-_";

/**
 * Letters, digits, emoji and a little punctuation. What HTML, markdown, wikilinks
 * and URLs need (< > [ ] ( ) ! / \ : | & " = and the backtick) is not on the list,
 * so a view that forgets to treat a name as text has nothing to run.
 */
export function cleanName(input: string): DisplayName | null {
  const all = cleanText(input, { units: 400, bytes: 4000 });
  if (typeof all === "string") return null;
  const kept = all.units.filter((unit) => {
    const code = unit.codePointAt(0) ?? 0;
    // The # and * keycaps are emoji too, but they carry a real # or * inside.
    return isWord(code) || NAME_PUNCTUATION.includes(unit) || (isEmoji(unit) && code !== 0x23 && code !== 0x2a);
  });
  if (!kept.some((unit) => !NAME_PUNCTUATION.includes(unit))) return null;
  // "www.evil.com" is not a name. A dot may end an initial, not join two words.
  const spoken = kept.filter((unit, i) => unit !== "." || !/^[^ '’._-]/u.test(kept[i + 1] ?? " "));
  const clean = cleanText(spoken.join(""), NAME_LIMITS);
  return typeof clean === "string" ? null : (clean.text as DisplayName);
}

// --- reactions ------------------------------------------------------------------------

/** Exactly one emoji and nothing else. Works for ones newer than the phone: it may just show them as a box. */
export function isEmoji(text: string): boolean {
  const codes = Array.from(text, (char) => char.codePointAt(0) ?? 0);
  return codes.length > 0 && emojiAt(codes, 0) === codes.length;
}

// --- quotes and replies -----------------------------------------------------------------

export const REPLY_LIMITS: Limits = { units: 280, bytes: 1000 };
export const QUOTE_LIMITS: Limits = REPLY_LIMITS;
export const CREDIT_LIMITS: Limits = { units: 80, bytes: 280 };
/** Names people give their own days, body parts and activities. */
export const LABEL_LIMITS: Limits = { units: 40, bytes: 120 };

/**
 * A friend's words. Deliberately not a string: put it in innerHTML, a template
 * or a markdown renderer by mistake and out comes "[friend text]".
 */
export class FriendText {
  readonly #text: string;

  constructor(text: string) {
    this.#text = text;
  }

  /** The way to show it. Sets text, never markup. */
  writeTo(element: { textContent: string | null }): void {
    element.textContent = this.#text;
  }

  /** For a screen reader label or the clipboard. Never for anything that parses. */
  asPlainString(): string {
    return this.#text;
  }

  toString(): string {
    return "[friend text]";
  }

  toJSON(): string {
    return "[friend text]";
  }
}

// --- look-alikes ----------------------------------------------------------------------------

/** Capitals that pass for a Latin letter which their small form does not. Looked at before lower-casing. */
const TWIN_CAPITALS: ReadonlyMap<string, string> = new Map(
  Object.entries({ a: "ΑАᎪ", b: "ΒВᏴ", c: "СϹᏟ", d: "ᎠⅮ", e: "ΕЕᎬ", g: "ԌᏀ", h: "ΗНᎻ", i: "ΙІ", j: "ЈᎫ", k: "ΚКᏦ", l: "ᏞⅬ", m: "ΜМᎷ", n: "Ν", o: "ΟОՕ", p: "ΡРᏢ", q: "Ԛ", s: "ЅᏚ", t: "ΤТᎢ", v: "ᏙⅤ", w: "ԜᎳ", x: "ΧХ", y: "ΥҮ", z: "ΖᏃ" }).flatMap(([latin, twins]) => Array.from(twins, (twin): [string, string] => [twin, latin])),
);

/** Letters from other alphabets that pass for Latin ones. Not complete, and cannot be. */
const TWINS: ReadonlyMap<string, string> = new Map(
  Object.entries({
    a: "аɑαᴀ", b: "ьвʙᴃ", c: "сϲᴄ", d: "ԁᴅ", e: "еєεᴇ", f: "ꜰ", g: "ɡɢ", h: "һнʜ", i: "іιıl1ӏɪʟᴌ", j: "јᴊ", k: "кκᴋ", m: "мᴍ",
    n: "пηɴᴎ", o: "оοσ0օᴏ", p: "рρᴘ", q: "ԛ", r: "гʀᴙ", s: "ѕꜱ", t: "тτᴛ", u: "υսᴜ", v: "νᴠ", w: "ԝшᴡ", x: "хχ", y: "уγʏ", z: "ʐᴢ",
  }).flatMap(([latin, twins]) => Array.from(twins, (twin): [string, string] => [twin, latin])),
);

/**
 * Two names that would look the same in a list come out equal. Used to warn, not
 * to forbid: two friends really can both be called Alex.
 */
export function nameSkeleton(name: string): string {
  const latin = Array.from(name.normalize("NFKD"), (char) => TWIN_CAPITALS.get(char) ?? char);
  return Array.from(latin.join("").toLowerCase())
    .filter((char) => {
      const code = char.codePointAt(0) ?? 0;
      return isWord(code) || isPictograph(code);
    })
    .map((char) => TWINS.get(char) ?? char)
    .join("")
    .replace(/l/g, "i")
    .replace(/rn/g, "m")
    .replace(/vv/g, "w");
}
