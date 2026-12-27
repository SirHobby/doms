import { Component } from "obsidian";
import type { FriendsError, Person } from "../../friends/client";
import { HEIC_COPY, type ErrorCopy } from "../../friends/error-copy";
import {
  cropFor,
  drawCrop,
  MAX_ZOOM,
  openPhoto,
  toPicture,
  workingCopy,
  type Crop,
} from "../../friends/picture";
import type { FriendsPage } from "./page";
import { Ask } from "./ask";
import { avatar, button, comboButton, Problem } from "./parts";

export interface PictureFieldOptions {
  /** Whose picture. Read again on every redraw. */
  person: () => Person;
  /** Null to go back to initials. An error comes back as a code. */
  onChange: (picture: Uint8Array | null) => Promise<FriendsError | null>;
}

/** Twice what it is drawn at, for a sharp preview on a phone. */
const PREVIEW_PIXELS = 480;
const NUDGE = 0.05;
const ARROWS = new Map([
  ["ArrowLeft", { x: -NUDGE, y: 0 }],
  ["ArrowRight", { x: NUDGE, y: 0 }],
  ["ArrowUp", { x: 0, y: -NUDGE }],
  ["ArrowDown", { x: 0, y: NUDGE }],
]);

/**
 * A profile picture: choose, crop to a square, or take it away.
 *
 * Closing the picker without choosing says nothing to the page at all, so there
 * is no state here that waits for an answer from it.
 */
export class PictureField extends Component {
  private root: HTMLElement | null = null;
  private body: Component | null = null;
  private input: HTMLInputElement | null = null;
  private opening = 0;

  constructor(
    private readonly page: FriendsPage,
    private readonly host: HTMLElement,
    private readonly options: PictureFieldOptions,
  ) {
    super();
  }

  override onload(): void {
    const root = this.host.createDiv({ cls: "doms-picture" });
    this.root = root;
    const input = this.host.createEl("input", {
      cls: "doms-picture-input",
      attr: { type: "file", accept: "image/*", "aria-hidden": "true", tabindex: "-1" },
    });
    this.input = input;
    this.register(() => {
      root.detach();
      input.detach();
      this.root = null;
      this.opening++;
    });
    this.registerDomEvent(input, "change", () => {
      const file = input.files?.item(0);
      if (file) void this.open(file);
    });
    this.show();
  }

  /** The name beside it has changed, and with it the initials. */
  refresh(): void {
    if (this.root?.querySelector(".doms-crop")) return;
    this.show();
  }

  /** Everything inside is replaced as one, listeners and all. */
  private fresh(): { root: HTMLElement; owner: Component } | null {
    if (!this.root) return null;
    if (this.body) this.removeChild(this.body);
    this.root.empty();
    this.body = this.addChild(new Component());
    return { root: this.root, owner: this.body };
  }

  private pick(): void {
    if (!this.input) return;
    // Choosing the same file twice in a row is not a change unless this is empty.
    this.input.value = "";
    this.input.click();
  }

  private show(problem?: { error: FriendsError; copy?: ErrorCopy }): void {
    const place = this.fresh();
    if (!place) return;
    const { root, owner } = place;
    const person = this.options.person();

    const row = root.createDiv({ cls: "doms-picture-row" });
    avatar(owner, row, person, "doms-avatar-large");
    if (person.picture) {
      const change = comboButton(row, ["Change", "Remove"]);
      this.page.taps.on(owner, change, () => {
        new Ask(this.page, {
          title: "Your picture",
          choices: [
            { label: "Choose another", act: () => { this.pick(); } },
            { label: "Remove it", act: () => this.save(null) },
          ],
        }).open();
      });
    } else {
      const choose = button(row, "Add a picture");
      this.page.taps.on(owner, choose, () => {
        this.pick();
      });
    }
    if (problem) {
      const retry = () => {
        this.pick();
      };
      owner.addChild(new Problem(this.page, root, { ...problem, retry }));
    }
  }

  private async save(picture: Uint8Array | null): Promise<void> {
    const error = await this.options.onChange(picture);
    this.show(error ? { error } : undefined);
  }

  private async open(file: File): Promise<void> {
    const turn = ++this.opening;
    this.fresh()?.root.createDiv({
      cls: "doms-friends-text",
      text: "Opening…",
      attr: { role: "status" },
    });
    const opened = await openPhoto(file);
    // Gone, or a different file was chosen while this one was opening.
    if (turn !== this.opening) return;
    if (opened.ok) this.crop(workingCopy(opened.value));
    else {
      this.show({
        error: { code: "picture_rejected" },
        ...("heic" in opened ? { copy: HEIC_COPY } : {}),
      });
    }
  }

  private crop(photo: HTMLCanvasElement): void {
    const place = this.fresh();
    if (!place) return;
    const { root, owner } = place;
    let zoom = 1;
    let centre = { x: photo.width / 2, y: photo.height / 2 };
    let crop: Crop = cropFor(photo.width, photo.height, zoom, centre);

    const canvas = root.createDiv({ cls: "doms-crop" }).createEl("canvas", {
      cls: "doms-crop-canvas",
      attr: {
        tabindex: "0",
        role: "img",
        "aria-label": "Your picture. Drag, or use the arrow keys, to move it.",
      },
    });
    canvas.width = PREVIEW_PIXELS;
    canvas.height = PREVIEW_PIXELS;

    const paint = () => {
      crop = cropFor(photo.width, photo.height, zoom, centre);
      // Keep the centre where the crop was allowed to go, so dragging back from
      // an edge starts moving at once.
      centre = { x: crop.x + crop.side / 2, y: crop.y + crop.side / 2 };
      drawCrop(canvas, photo, crop);
    };
    const move = (dx: number, dy: number) => {
      centre = { x: centre.x + dx * crop.side, y: centre.y + dy * crop.side };
      paint();
    };

    let from: { x: number; y: number } | null = null;
    owner.registerDomEvent(canvas, "pointerdown", (event) => {
      from = { x: event.clientX, y: event.clientY };
      canvas.setPointerCapture(event.pointerId);
    });
    owner.registerDomEvent(canvas, "pointermove", (event) => {
      if (!from) return;
      const width = canvas.clientWidth || 1;
      move((from.x - event.clientX) / width, (from.y - event.clientY) / width);
      from = { x: event.clientX, y: event.clientY };
    });
    const drop = () => {
      from = null;
    };
    owner.registerDomEvent(canvas, "pointerup", drop);
    owner.registerDomEvent(canvas, "pointercancel", drop);
    owner.registerDomEvent(canvas, "keydown", (event) => {
      const by = ARROWS.get(event.key);
      if (!by) return;
      event.preventDefault();
      move(by.x, by.y);
    });

    const slider = root.createEl("input", {
      cls: "doms-crop-zoom",
      attr: {
        type: "range",
        min: "1",
        max: String(MAX_ZOOM),
        step: "0.01",
        value: "1",
        "aria-label": "Zoom",
      },
    });
    owner.registerDomEvent(slider, "input", () => {
      zoom = Number(slider.value);
      paint();
    });
    // Obsidian on a phone opens its sidebars on a sideways swipe.
    const keep = (event: Event) => {
      event.stopPropagation();
    };
    for (const el of [canvas, slider]) {
      owner.registerDomEvent(el, "touchstart", keep);
      owner.registerDomEvent(el, "touchmove", keep);
    }

    const actions = root.createDiv({ cls: "doms-row" });
    const use = button(actions, "Use picture", "primary");
    this.page.taps.on(owner, use, async () => {
      const made = await toPicture(photo, crop);
      if (made.ok) await this.save(made.value);
      else this.show({ error: made.error });
    });
    const cancel = button(actions, "Cancel");
    this.page.taps.on(owner, cancel, () => {
      this.show();
    });
    paint();
  }
}
