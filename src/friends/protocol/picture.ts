/**
 * The two ends of a picture that need a browser: making one from a file the user
 * picked, and showing one a friend sent.
 *
 * Only things iOS 15.6 has: an <img>, a 2D canvas and toBlob. No WebP, which
 * Safari cannot write, and no OffscreenCanvas or resizing createImageBitmap,
 * which came later.
 */
import type { Bytes } from "./bytes";
import { FriendsError } from "./errors";
import { isPlainJpeg, PICTURE_SIDE, plainJpeg } from "./jpeg";

/** A phone camera makes 2 to 25 MB. */
const MAX_FILE_BYTES = 40_000_000;
const MAX_SIDE = 20_000;
const MAX_PIXELS = 210_000_000;

/** By content, never by name or declared type. SVG and GIF are not on the list. */
function sniff(bytes: Bytes): string | null {
  const starts = (offset: number, ...want: number[]): boolean => want.every((byte, i) => bytes[offset + i] === byte);
  if (starts(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(0, 0x52, 0x49, 0x46, 0x46) && starts(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  // ftyp heic / heix / mif1: iPhone photos. Only Safari can open these.
  if (starts(4, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69) || starts(4, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x69, 0x66, 0x31)) return "image/heic";
  return null;
}

async function withImage<T>(blob: Blob, use: (image: HTMLImageElement) => Promise<T>): Promise<T> {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return await use(image);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function canvas(side: number): { element: HTMLCanvasElement; draw: CanvasRenderingContext2D } {
  const element = document.createElement("canvas");
  element.width = side;
  element.height = side;
  const draw = element.getContext("2d");
  if (draw === null) throw new Error("no canvas");
  draw.imageSmoothingEnabled = true;
  draw.imageSmoothingQuality = "high";
  // JPEG has no transparency. Without this a see-through logo turns black.
  draw.fillStyle = "#ffffff";
  draw.fillRect(0, 0, side, side);
  return { element, draw };
}

async function encode(element: HTMLCanvasElement, type: "image/jpeg" | "image/png", quality?: number): Promise<Blob> {
  const blob = await new Promise<Blob | null>((resolve) => {
    element.toBlob(resolve, type, quality);
  });
  // An engine that cannot write JPEG quietly gives back PNG instead of failing.
  if (blob?.type !== type) throw new Error("no encoder");
  return blob;
}

/** A square 128 x 128 JPEG with nothing but the picture in it. Throws picture_rejected. */
export async function preparePicture(file: Blob): Promise<Bytes> {
  try {
    if (file.size === 0 || file.size > MAX_FILE_BYTES) throw new Error("size");
    const type = sniff(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
    if (type === null) throw new Error("type");
    return await withImage(file.slice(0, file.size, type), async (image) => {
      const { naturalWidth: width, naturalHeight: height } = image;
      if (width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) throw new Error("dimensions");
      const side = Math.min(width, height);
      // Two steps: shrinking a big photo to 128 in one goes jagged.
      const middle = canvas(PICTURE_SIDE * 4);
      const half = PICTURE_SIDE * 4;
      middle.draw.drawImage(image, (width - side) / 2, (height - side) / 2, side, side, 0, 0, half, half);
      const small = canvas(PICTURE_SIDE);
      small.draw.drawImage(middle.element, 0, 0, PICTURE_SIDE, PICTURE_SIDE);
      for (const quality of [0.85, 0.7, 0.5, 0.3]) {
        const blob = await encode(small.element, "image/jpeg", quality);
        const plain = plainJpeg(new Uint8Array(await blob.arrayBuffer()));
        if (plain !== null) return plain;
      }
      throw new Error("too big");
    });
  } catch {
    throw new FriendsError("picture_rejected");
  }
}

/**
 * A friend's picture as a blob: URL for an <img>, decoded and drawn again first so
 * what reaches the page is our own encoder's output, not their bytes. Call
 * `release` when the element goes away.
 */
export async function showPicture(jpeg: Bytes): Promise<{ url: string; release: () => void }> {
  try {
    if (!isPlainJpeg(jpeg)) throw new Error("not plain");
    const fresh = await withImage(new Blob([jpeg], { type: "image/jpeg" }), async (image) => {
      if (image.naturalWidth !== PICTURE_SIDE || image.naturalHeight !== PICTURE_SIDE) throw new Error("dimensions");
      const { element, draw } = canvas(PICTURE_SIDE);
      draw.drawImage(image, 0, 0);
      // PNG, because every browser can write it.
      return encode(element, "image/png");
    });
    const url = URL.createObjectURL(fresh);
    return {
      url,
      release: () => {
        URL.revokeObjectURL(url);
      },
    };
  } catch {
    throw new FriendsError("picture_rejected");
  }
}
