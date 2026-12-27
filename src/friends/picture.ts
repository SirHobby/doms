/**
 * Profile pictures.
 *
 * Going out, a photo is redrawn as a small square JPEG, which also leaves behind
 * the location and everything else a camera writes into the file. Coming in,
 * bytes are only drawn if they are a small JPEG, checked before anything decodes
 * them.
 */
import type { FriendsError, Result } from "./client";

/** Big enough to stay sharp at 96px on a phone. */
export const PICTURE_SIZE = 256;
const MAX_BYTES = 64 * 1024;
const MAX_SIDE = 512;
/** Beyond any phone camera. A file this big is not a photo of a face. */
export const MAX_FILE_BYTES = 60 * 1024 * 1024;

/** Reads a JPEG's size from its header, without decoding it. */
export function jpegSize(
  bytes: Uint8Array,
): { width: number; height: number } | null {
  const at = (index: number) => bytes[index] ?? 0;
  if (at(0) !== 0xff || at(1) !== 0xd8) return null;

  let index = 2;
  while (index + 9 < bytes.length) {
    if (at(index) !== 0xff) return null;
    const marker = at(index + 1);
    const isFrame =
      marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isFrame) {
      return {
        height: at(index + 5) * 256 + at(index + 6),
        width: at(index + 7) * 256 + at(index + 8),
      };
    }
    const length = at(index + 2) * 256 + at(index + 3);
    if (length < 2) return null;
    index += 2 + length;
  }
  return null;
}

export function isSafePicture(bytes: Uint8Array): boolean {
  if (bytes.length > MAX_BYTES) return false;
  const size = jpegSize(bytes);
  return (
    size !== null &&
    size.width > 0 &&
    size.height > 0 &&
    size.width <= MAX_SIDE &&
    size.height <= MAX_SIDE
  );
}

/** iPhones save HEIC, which most other things cannot open. */
export function isHeic(start: Uint8Array): boolean {
  const text = String.fromCharCode(...start.slice(4, 12));
  return /^ftyp(hei|hev|mif1|msf1)/.test(text);
}

/** Where the square sits on the photo, in the photo's own pixels. */
export interface Crop {
  x: number;
  y: number;
  side: number;
}

/**
 * `zoom` runs from 1, the largest square that fits, up. The centre is held
 * inside the photo so the square never shows an empty edge.
 */
export function cropFor(
  width: number,
  height: number,
  zoom: number,
  centre: { x: number; y: number },
): Crop {
  const side = Math.min(width, height) / Math.max(1, zoom);
  const hold = (value: number, length: number) =>
    Math.min(Math.max(value, side / 2), length - side / 2) - side / 2;
  return { x: hold(centre.x, width), y: hold(centre.y, height), side };
}

const REJECTED: Result<never> = {
  ok: false,
  error: { code: "picture_rejected" } satisfies FriendsError,
};

/** Opens whatever was picked. Never throws: a file that is not a photo is an answer. */
export async function openPhoto(
  file: File,
): Promise<Result<HTMLImageElement> | { ok: false; heic: true }> {
  if (file.size === 0 || file.size > MAX_FILE_BYTES) return REJECTED;

  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (image.naturalWidth === 0 || image.naturalHeight === 0) return REJECTED;
    return { ok: true, value: image };
  } catch {
    // Tried first, asked after: an iPhone opens its own HEIC files.
    const start = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    return isHeic(start) ? { ok: false, heic: true } : REJECTED;
  } finally {
    // The image keeps what it decoded. The address is no longer needed.
    URL.revokeObjectURL(url);
  }
}

/** Enough to crop from at full zoom. Dragging a 48 megapixel photo is not smooth. */
const WORKING_SIDE = 1600;
export const MAX_ZOOM = 4;

/** The photo, no bigger than cropping needs. */
export function workingCopy(image: HTMLImageElement): HTMLCanvasElement {
  const { naturalWidth: width, naturalHeight: height } = image;
  const scale = Math.min(1, WORKING_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Draws the crop onto a canvas of any size. */
export function drawCrop(
  canvas: HTMLCanvasElement,
  image: CanvasImageSource,
  crop: Crop,
): void {
  const context = canvas.getContext("2d");
  if (!context) return;
  // A see-through PNG would otherwise come out black.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = "high";
  context.drawImage(
    image,
    crop.x,
    crop.y,
    crop.side,
    crop.side,
    0,
    0,
    canvas.width,
    canvas.height,
  );
}

export async function toPicture(
  image: CanvasImageSource,
  crop: Crop,
): Promise<Result<Uint8Array>> {
  const canvas = document.createElement("canvas");
  canvas.width = PICTURE_SIZE;
  canvas.height = PICTURE_SIZE;
  drawCrop(canvas, image, crop);
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, "image/jpeg", 0.85);
  });
  if (!blob) return REJECTED;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return isSafePicture(bytes) ? { ok: true, value: bytes } : REJECTED;
}
