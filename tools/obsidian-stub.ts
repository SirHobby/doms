// Minimal stand-in so tools/check-data.ts can import modules that touch the
// Obsidian runtime. Only the surface the pure logic actually reaches is here —
// anything else should stay out of the tested modules.

export function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/|\/$/g, "");
}

/**
 * Enough of the vault's file objects for the store harness to build a fake
 * tree. `instanceof` is how the real code tells files from folders, so these
 * have to be classes rather than plain shapes.
 */
export class TFile {
  path = "";
  name = "";
  basename = "";
  extension = "";
}

export class TFolder {
  path = "";
  children: Array<TFile | TFolder> = [];
}
/**
 * Enough of the component lifecycle to mount real view code headlessly.
 * Mirrors Obsidian's semantics: addChild loads immediately once the parent is
 * loaded, and unload tears children down before the component's own onunload.
 */
export class Component {
  _loaded = false;
  _children: Component[] = [];
  _cleanup: Array<() => void> = [];

  load(): void {
    if (this._loaded) return;
    this._loaded = true;
    this.onload();
    for (const child of this._children) child.load();
  }

  unload(): void {
    if (!this._loaded) return;
    this._loaded = false;
    for (const child of this._children.slice()) child.unload();
    for (const fn of this._cleanup.splice(0)) fn();
    this.onunload();
  }

  onload(): void {}
  onunload(): void {}

  addChild<T extends Component>(child: T): T {
    this._children.push(child);
    if (this._loaded) child.load();
    return child;
  }

  removeChild<T extends Component>(child: T): T {
    this._children = this._children.filter((c) => c !== child);
    child.unload();
    return child;
  }

  register(cb: () => void): void {
    this._cleanup.push(cb);
  }

  registerDomEvent(el: unknown, type: string, handler: unknown): void {
    const target = el as { addEventListener?: (t: string, h: unknown) => void };
    target.addEventListener?.(type, handler);
  }
}
export class Notice {}
export class Modal {}
export class Setting {}
export class PluginSettingTab {}
export class Plugin {}
export const Platform = { isMobile: false };

/** No-op: the icon *mapping* is what gets tested, not the DOM injection. */
export function setIcon(_el: unknown, _name: string): void {}
