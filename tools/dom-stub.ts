/**
 * A DOM small enough to mount real view components against.
 *
 * The point is not to emulate a browser — it is to run the render path so a
 * throw surfaces as a test failure rather than as a half-drawn tab in Obsidian.
 * Only the surface the view code actually touches is here.
 */
export interface ElInit {
  cls?: string;
  text?: string;
  attr?: Record<string, string>;
}

export class El {
  readonly children: El[] = [];
  readonly attrs: Record<string, string> = {};
  classes: string[] = [];
  textContent = "";
  parent: El | null = null;
  type = "";
  /** Views measure this; a real pane always has a width. */
  clientWidth = 720;
  disabled = false;
  tabIndex = 0;
  id = "";
  value = "";
  style: Record<string, string> = {};

  constructor(tag: string) {
    this.type = tag;
  }

  private make(tag: string, init?: ElInit): El {
    const el = new El(tag);
    if (init?.cls) el.classes = init.cls.split(/\s+/).filter(Boolean);
    if (init?.text !== undefined) el.textContent = init.text;
    if (init?.attr) for (const [k, v] of Object.entries(init.attr)) el.attrs[k] = String(v);
    el.parent = this;
    this.children.push(el);
    return el;
  }

  createEl(tag: string, init?: ElInit): El { return this.make(tag, init); }
  createDiv(init?: ElInit): El { return this.make("div", init); }
  createSpan(init?: ElInit): El { return this.make("span", init); }
  /**
   * Deliberately fatal.
   *
   * Obsidian's createSvg helper is what put "Chart unavailable." under all
   * three lifts in the app while every check here passed, because the stub
   * happily implemented it. A stub that is more capable than the real thing
   * hides exactly the bug it exists to catch, so view code that reaches for it
   * fails here first. Build SVG with document.createElementNS instead.
   */
  createSvg(_tag: string, _init?: ElInit): El {
    throw new Error("createSvg: build SVG with document.createElementNS");
  }

  setText(text: string): void { this.textContent = text; }
  setAttribute(name: string, value: string): void {
    this.attrs[name] = String(value);
    // Code that builds SVG by hand sets class as an attribute; keep the two
    // representations in step so assertions do not have to know which was used.
    if (name === "class") this.classes = String(value).split(/\s+/).filter(Boolean);
  }
  getAttribute(name: string): string | null { return this.attrs[name] ?? null; }
  removeAttribute(name: string): void { delete this.attrs[name]; }
  addClass(...c: string[]): void { for (const x of c) if (!this.classes.includes(x)) this.classes.push(x); }
  removeClass(...c: string[]): void { this.classes = this.classes.filter((x) => !c.includes(x)); }
  toggleClass(cls: string, on: boolean): void { on ? this.addClass(cls) : this.removeClass(cls); }
  hasClass(cls: string): boolean { return this.classes.includes(cls); }
  /**
   * Handlers are kept, not dropped, so a check can drive the component the way
   * a finger does. Restoring state is only half the fix worth testing: the
   * other half is that editing after a restore still writes the draft back.
   */
  private readonly listeners: Record<string, Array<(ev: unknown) => void>> = {};
  addEventListener(type: string, handler: (ev: unknown) => void): void {
    (this.listeners[type] ??= []).push(handler);
  }
  removeEventListener(type: string, handler: (ev: unknown) => void): void {
    this.listeners[type] = (this.listeners[type] ?? []).filter((h) => h !== handler);
  }
  /** A disabled control ignores clicks in a browser, so it ignores them here. */
  fire(type: string): void {
    if (this.disabled) return;
    for (const handler of [...(this.listeners[type] ?? [])]) handler({ target: this });
  }
  click(): void { this.fire("click"); }
  /** Types into a field: sets the value, then fires input, as a keypress does. */
  input(value: string): void {
    this.value = value;
    this.fire("input");
  }
  focus(): void {}
  detach(): void {
    if (!this.parent) return;
    const i = this.parent.children.indexOf(this);
    if (i >= 0) this.parent.children.splice(i, 1);
    this.parent = null;
  }
  empty(): void {
    for (const child of this.children.splice(0)) child.parent = null;
  }
  querySelector(): El | null { return null; }
  appendChild(child: El): El {
    child.parent = this;
    this.children.push(child);
    return child;
  }

  /** Every descendant carrying a class, for assertions. */
  findAll(cls: string, out: El[] = []): El[] {
    for (const child of this.children) {
      if (child.classes.includes(cls)) out.push(child);
      child.findAll(cls, out);
    }
    return out;
  }
  text(): string {
    return [this.textContent, ...this.children.map((c) => c.text())].join(" ").trim();
  }
}

export function root(): El {
  return new El("div");
}

/** Views observe their container; fire once on observe, like a real one does. */
export class FakeResizeObserver {
  constructor(private readonly cb: () => void) {}
  observe(): void { this.cb(); }
  disconnect(): void {}
}

/** document.createElementNS / createTextNode, for code that builds SVG by hand. */
export function installDocument(): void {
  (globalThis as any).document = {
    createElementNS: (_ns: string, tag: string) => new El(tag),
    createTextNode: (text: string) => {
      const node = new El("#text");
      node.textContent = text;
      return node;
    },
  };
}
