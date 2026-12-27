/**
 * The only picture format on the wire: a plain 128 x 128 JPEG, rebuilt from the
 * few parts a picture needs.
 *
 * A list of what may stay, not of what must go. EXIF, GPS, comments, colour
 * profiles, thumbnails and anything stuck on the end are not looked for. They are
 * simply never copied. That also leaves nowhere to hide a second file type, and
 * nothing for a decoder to do that a 128 x 128 picture does not need.
 */
import { concat, type Bytes } from "./bytes";
import { PICTURE_MAX_BYTES } from "./sizes";

export const PICTURE_SIDE = 128;

const MAX_SCANS = 32;

const TABLES = new Set([
  0xdb, // quantisation
  0xc4, // Huffman
  0xdd, // restart interval
]);
/** Baseline, extended and progressive. Lossless, arithmetic and hierarchical are refused. */
const FRAMES = new Set([0xc0, 0xc1, 0xc2]);

/** The same picture with nothing else in it, or null if it is not exactly that. */
export function plainJpeg(bytes: Bytes): Bytes | null {
  const at = (index: number): number => bytes[index] ?? -1;
  if (at(0) !== 0xff || at(1) !== 0xd8) return null;
  const parts: Bytes[] = [bytes.slice(0, 2)];
  let frames = 0;
  let scans = 0;
  let i = 2;
  for (;;) {
    if (at(i) !== 0xff) return null;
    const marker = at(i + 1);
    if (marker === 0xd9) break;
    const length = at(i + 2) * 256 + at(i + 3);
    const end = i + 2 + length;
    if (length < 2 || end > bytes.length) return null;
    if (FRAMES.has(marker)) {
      const height = at(i + 5) * 256 + at(i + 6);
      const width = at(i + 7) * 256 + at(i + 8);
      const channels = at(i + 9);
      if (++frames > 1 || width !== PICTURE_SIDE || height !== PICTURE_SIDE) return null;
      if (at(i + 4) !== 8 || (channels !== 1 && channels !== 3) || length !== 8 + 3 * channels) return null;
      parts.push(bytes.slice(i, end));
    } else if (TABLES.has(marker)) {
      parts.push(bytes.slice(i, end));
    } else if (marker === 0xda) {
      if (frames !== 1 || ++scans > MAX_SCANS) return null;
      let stop = end;
      // Picture data runs until a marker that is not an escaped FF or a restart.
      while (stop < bytes.length && !(at(stop) === 0xff && at(stop + 1) !== 0 && !(at(stop + 1) >= 0xd0 && at(stop + 1) <= 0xd7))) stop++;
      if (stop >= bytes.length) return null;
      parts.push(bytes.slice(i, stop));
      i = stop;
      continue;
    } else if (!((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe)) {
      return null;
    }
    i = end;
  }
  if (frames !== 1 || scans === 0) return null;
  const out = concat(...parts, new Uint8Array([0xff, 0xd9]));
  return out.length <= PICTURE_MAX_BYTES ? out : null;
}

/** From a friend: already in exactly the form we would have made, or refused. */
export function isPlainJpeg(bytes: Bytes): boolean {
  const plain = plainJpeg(bytes);
  return plain !== null && plain.length === bytes.length && plain.every((byte, index) => byte === bytes[index]);
}
