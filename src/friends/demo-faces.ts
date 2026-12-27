import type { DemoClient } from "./demo-client";
import { demoId } from "./demo-people";

const FACES: readonly [index: number, back: string, skin: string][] = [
  [0, "#c65d3b", "#f3d9b1"],
  [1, "#2f6f73", "#d9e4dd"],
  [6, "#6a4c93", "#f2c6de"],
  [9, "#355c3a", "#e8d8a0"],
  [12, "#28405e", "#cfd8e6"],
];
const HEAD = { y: 104, radius: 50 };
const SHOULDERS = { y: 262, radius: 92 };

/** Simple portraits, so that some of the demo has a picture and some does not. */
export async function drawDemoFaces(client: DemoClient): Promise<void> {
  const pictures = new Map<string, Uint8Array>();
  for (const [index, back, skin] of FACES) {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 256;
    const draw = canvas.getContext("2d");
    if (!draw) return;
    draw.fillStyle = back;
    draw.fillRect(0, 0, 256, 256);
    draw.fillStyle = skin;
    for (const { y, radius } of [HEAD, SHOULDERS]) {
      draw.beginPath();
      draw.arc(128, y, radius, 0, Math.PI * 2);
      draw.fill();
    }
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, "image/jpeg", 0.8);
    });
    if (blob) pictures.set(demoId(index), new Uint8Array(await blob.arrayBuffer()));
  }
  client.pictures = pictures;
}
