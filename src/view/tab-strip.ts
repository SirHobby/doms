import { Component } from "obsidian";
import { TAB_LABELS, TabId, tabButtonId, tabPanelId } from "../constants";

/** Past it, how many exactly is no reason to look sooner. */
const MOST_NEWS = 9;
/** Between the number and the end of its tab. */
const EDGE_PX = 4;

/**
 * Sticky top tab strip (spec §4). Tabs sit at the top because Obsidian mobile
 * already owns the bottom of the screen with its floating navigation bar.
 *
 * Deliberately tap and keyboard only — no swipe handlers, because Obsidian
 * mobile uses edge swipes to open the sidebars and a gesture here would fight
 * it.
 */
export class TabStrip extends Component {
  private readonly root: HTMLElement;
  private readonly buttons = new Map<TabId, HTMLButtonElement>();
  private active: TabId | null = null;
  /** What is new on the Friends tab. */
  private news = 0;
  private readonly fitting = new ResizeObserver(() => {
    this.fit();
  });

  constructor(
    parent: HTMLElement,
    private ids: readonly TabId[],
    private readonly onSelect: (id: TabId) => void,
  ) {
    super();

    this.root = parent.createDiv({ cls: "doms-tabstrip" });
    this.root.setAttribute("role", "tablist");
    this.root.setAttribute("aria-label", "D.O.M.S sections");

    for (const id of ids) this.add(id);

    this.registerDomEvent(this.root, "keydown", (event) =>
      this.onKeydown(event),
    );
  }

  private add(id: TabId): void {
    const button = this.root.createEl("button", {
      cls: "doms-tab",
      text: TAB_LABELS[id],
    });
    button.id = tabButtonId(id);
    button.type = "button";
    button.setAttribute("role", "tab");
    button.setAttribute("aria-controls", tabPanelId(id));
    button.setAttribute("aria-selected", "false");
    button.tabIndex = -1;

    this.registerDomEvent(button, "click", () => this.onSelect(id));
    this.buttons.set(id, button);
  }

  /** True if they are others. The panel underneath is not touched, so nobody loses their place. */
  setTabs(ids: readonly TabId[]): boolean {
    if (ids.join() === this.ids.join()) return false;
    this.ids = ids;
    for (const button of this.buttons.values()) button.detach();
    this.buttons.clear();
    for (const id of ids) this.add(id);
    if (this.active) this.setActive(this.active);
    this.paintNews();
    return true;
  }

  setNews(count: number): void {
    if (count === this.news) return;
    this.news = count;
    this.paintNews();
  }

  /** None on the tab that is open: what is new is on screen there. */
  private paintNews(): void {
    const button = this.buttons.get("friends");
    if (!button) return;
    this.fitting.disconnect();
    button.setText(TAB_LABELS.friends);
    button.removeAttribute("aria-label");
    if (this.news === 0 || this.active === "friends") return;
    const isMany = this.news > MOST_NEWS;
    // Held by the word, which stays exactly where it is without a number.
    button.empty();
    const word = button.createSpan({ cls: "doms-tab-word", text: TAB_LABELS.friends });
    word.createSpan({
      cls: "doms-tab-news",
      text: isMany ? `${MOST_NEWS}+` : String(this.news),
    });
    // Called at once, and again when the page or the letters get another size.
    this.fitting.observe(button);
    this.fitting.observe(word);
    button.setAttribute("aria-label", `${TAB_LABELS.friends}, ${this.news} new`);
  }

  /**
   * Behind the word if there is room for it, and above the end of it if not. Measured,
   * because every theme has letters of its own.
   */
  private fit(): void {
    const button = this.buttons.get("friends");
    const word = button?.querySelector<HTMLElement>(".doms-tab-word");
    const number = word?.querySelector<HTMLElement>(".doms-tab-news");
    if (!button || !word || !number) return;
    word.removeClass("is-tight");
    const end = number.getBoundingClientRect().right;
    word.toggleClass("is-tight", end > button.getBoundingClientRect().right - EDGE_PX);
  }

  setActive(active: TabId): void {
    this.active = active;
    this.paintNews();
    for (const [id, button] of this.buttons) {
      const selected = id === active;
      button.setAttribute("aria-selected", String(selected));
      button.toggleClass("is-active", selected);
      // Roving tabindex: the strip is a single tab stop.
      button.tabIndex = selected ? 0 : -1;
    }
  }

  private onKeydown(event: KeyboardEvent): void {
    const { ids } = this;
    const current = ids.findIndex(
      (id) => this.buttons.get(id) === document.activeElement,
    );
    if (current === -1) return;

    let next: number;
    switch (event.key) {
      case "ArrowRight":
        next = (current + 1) % ids.length;
        break;
      case "ArrowLeft":
        next = (current - 1 + ids.length) % ids.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = ids.length - 1;
        break;
      default:
        return;
    }

    event.preventDefault();
    const id = ids[next];
    this.onSelect(id);
    this.buttons.get(id)?.focus();
  }

  onunload(): void {
    this.fitting.disconnect();
    this.buttons.clear();
    this.root.detach();
  }
}
