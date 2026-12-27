/**
 * Codes a person types: Crockford base32 with a check character.
 *
 * The check character is a weighted sum over GF(32) with a different weight per
 * position. It is error detection, not security: any single wrong character and
 * any swap of two characters is caught, always, not just usually.
 */
import { randomBytes, type Bytes } from "./bytes";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** Longest thing worth looking at. A pasted novel is not a code. */
const MAX_INPUT = 200;

/** Multiply in GF(2^5) modulo x^5 + x^2 + 1. */
function multiply(a: number, b: number): number {
  let product = 0;
  for (let bit = 0; bit < 5; bit++) if ((b >> bit) & 1) product ^= a << bit;
  for (let bit = 9; bit >= 5; bit--) if ((product >> bit) & 1) product ^= 0b100101 << (bit - 5);
  return product;
}

/**
 * Weights 2, 3, 4... are distinct and never 1, which is the check character's own
 * weight. That is what makes every swap, including one with the check character,
 * change the sum. It holds up to 30 data characters.
 */
function checkValue(values: readonly number[]): number {
  let sum = 0;
  values.forEach((value, index) => {
    sum ^= multiply(value, index + 2);
  });
  return sum;
}

function group(text: string): string {
  return (text.match(/.{1,4}/g) ?? []).join("-");
}

/** First `chars` x 5 bits of `bytes`, plus a check character, as XXXX-XXXX-... */
export function encodeCode(bytes: Bytes, chars: number): string {
  const values: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5 && values.length < chars) {
      bits -= 5;
      values.push((buffer >> bits) & 31);
    }
    buffer &= (1 << bits) - 1;
  }
  if (values.length !== chars) throw new Error("not enough bytes for a code");
  values.push(checkValue(values));
  return group(values.map((value) => ALPHABET.charAt(value)).join(""));
}

/**
 * Dashes and invisible characters. Written out: a web view that does not know the
 * class for dashes would refuse to read the whole plugin.
 */
const IGNORED = /[\s\-\u00ad\u200b-\u200f\u2010-\u2015\u202a-\u202e\u2060-\u206f\u061c\u180e\u2212\u3030\ufe58\ufe63\ufeff\uff0d]/g;

/**
 * Forgiving about how a code is typed, strict about what it is. Accepts any
 * case, spaces, every kind of dash, invisible characters picked up by a paste,
 * and O for 0, I or L for 1. Returns the one canonical spelling, or null.
 */
export function parseCode(input: string, chars: number): string | null {
  if (input.length > MAX_INPUT) return null;
  const text = input
    .replace(IGNORED, "")
    .toUpperCase()
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  if (text.length !== chars + 1) return null;
  const values: number[] = [];
  for (const char of text) {
    const value = ALPHABET.indexOf(char);
    if (value === -1) return null;
    values.push(value);
  }
  return checkValue(values.slice(0, chars)) === values[chars] ? group(text) : null;
}

/** 135 random bits as 28 characters: long enough that it needs no stretching. */
export const RECOVERY_CHARS = 27;

export function newRecoveryCode(): string {
  return encodeCode(randomBytes(17), RECOVERY_CHARS);
}

export function parseRecoveryCode(input: string): string | null {
  return parseCode(input, RECOVERY_CHARS);
}
