/** Boxes people type into: a name, and a message of up to 280 characters. */
import { Component } from "obsidian";
import {
  checkUsername,
  graphemes,
  MAX_NAME_LENGTH,
  readMessage,
  type Message,
  type NameCheck,
} from "../../friends/safe-text";

const NAME_PROBLEMS: Record<Extract<NameCheck, { ok: false }>["problem"], string> = {
  empty: "Type a name",
  too_long: `${MAX_NAME_LENGTH} characters at most`,
  hidden: "There's a hidden character in that. Try typing it instead of pasting.",
};

/** The count only appears once it is close enough to matter. */
const NAME_COUNT_FROM = 5;
const MESSAGE_COUNT_FROM = 40;

/** A username, checked while it is typed. */
export class NameField extends Component {
  private input: HTMLInputElement | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly options: {
      value: string;
      onInput: (check: NameCheck) => void;
      onEnter: () => void;
    },
  ) {
    super();
  }

  /** The name as it would be saved, or what is wrong with it. */
  get check(): NameCheck {
    return checkUsername(this.input?.value ?? "");
  }

  override onload(): void {
    const root = this.host.createEl("label", { cls: "doms-field" });
    this.register(() => {
      root.detach();
    });
    root.createSpan({ cls: "doms-field-label", text: "Name" });
    const input = root.createEl("input", {
      cls: "doms-input",
      attr: { type: "text", autocomplete: "off", dir: "auto", enterkeyhint: "done" },
    });
    input.value = this.options.value;
    this.input = input;
    const hint = root.createSpan({ cls: "doms-field-hint" });
    hint.setAttribute("aria-live", "polite");

    const paint = (touched: boolean) => {
      const { check } = this;
      const left = MAX_NAME_LENGTH - graphemes(input.value.trim()).length;
      // Nothing is wrong with a box nobody has typed in yet.
      const problem = !check.ok && touched ? NAME_PROBLEMS[check.problem] : "";
      const close = left >= 0 && left <= NAME_COUNT_FROM;
      hint.setText(problem || (close ? `${left} left` : ""));
      hint.toggleClass("is-problem", problem !== "");
      input.setAttribute("aria-invalid", String(problem !== ""));
    };
    // Only when somebody types. Whoever made this field does not have it yet
    // while it is still being drawn.
    this.registerDomEvent(input, "input", () => {
      paint(true);
      this.options.onInput(this.check);
    });
    this.registerDomEvent(input, "keydown", (event) => {
      // Enter also ends a word being composed in Japanese or Chinese.
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      this.options.onEnter();
    });
    paint(false);
  }
}

/** A reply or a quote. Counts what a person would count, and grows as it fills. */
export class MessageField extends Component {
  private input: HTMLTextAreaElement | null = null;
  private paint: () => void = () => undefined;

  constructor(
    private readonly host: HTMLElement,
    private readonly options: {
      label: string;
      onInput: (message: Message) => void;
      onEnter: () => void;
    },
  ) {
    super();
  }

  get element(): HTMLTextAreaElement | null {
    return this.input;
  }

  get message(): Message {
    return readMessage(this.input?.value ?? "");
  }

  set value(text: string) {
    if (this.input) this.input.value = text;
    this.paint();
    this.options.onInput(this.message);
  }

  override onload(): void {
    const { label, onEnter } = this.options;
    const root = this.host.createDiv({ cls: "doms-message" });
    this.register(() => {
      root.detach();
    });
    const input = root.createEl("textarea", {
      cls: "doms-input doms-message-input",
      attr: {
        rows: "1",
        dir: "auto",
        placeholder: label,
        "aria-label": label,
        enterkeyhint: "send",
      },
    });
    this.input = input;
    const count = root.createSpan({ cls: "doms-message-count" });
    count.setAttribute("aria-live", "polite");

    this.paint = () => {
      const { message } = this;
      count.setText(message.left <= MESSAGE_COUNT_FROM ? String(message.left) : "");
      count.toggleClass("is-problem", message.left < 0);
      input.setAttribute("aria-invalid", String(message.left < 0));
      // Back to nothing first, or it can only ever grow.
      input.style.height = "auto";
      input.style.height = `${input.scrollHeight + 2}px`;
    };
    this.registerDomEvent(input, "input", () => {
      this.paint();
      this.options.onInput(this.message);
    });
    this.registerDomEvent(input, "keydown", (event) => {
      if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      onEnter();
    });
    this.paint();
  }
}
