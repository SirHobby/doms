import { TAB_LABELS, TabId } from "../../constants";
import { loadContent } from "../../data/content";
import { contentFingerprint } from "../../data/fingerprint";
import type { AsciiKey } from "../../ui/ascii-fonts";
import { ContentPanel } from "../content/content-panel";
import { hasFriendsTab } from "../friends/outside";
import { DomsTab, type TabContext } from "./doms-tab";
import { rehabPanel } from "./rehab-tab";

export class IdeasTab extends DomsTab {
  readonly id: TabId = "ideas";
  readonly heading = TAB_LABELS.ideas;
  readonly asciiKey: AsciiKey = "IDEAS";
  /** Where Rehab begins. Only while Friends has its place in the strip. */
  private rehabEl: HTMLElement | null = null;

  protected renderBody(root: HTMLElement, context: TabContext): void {
    this.addChild(
      new ContentPanel(root, {
        plugin: context.plugin,
        category: "ideas",
        prompt: "Need workout ideas?",
      }),
    );
    this.rehabEl = null;
    if (!hasFriendsTab(context.plugin)) return;
    const section = root.createEl("section", { cls: "doms-rehab-section" });
    section.createEl("h3", { cls: "doms-section-title", text: TAB_LABELS.rehab });
    this.addChild(rehabPanel(section, context.plugin));
    this.rehabEl = section;
  }

  get hasRehab(): boolean {
    return this.rehabEl !== null;
  }

  /** Straight to Rehab, for everything that used to open its tab. */
  showRehab(): void {
    this.rehabEl?.scrollIntoView({ block: "start" });
  }

  /** Is Rehab what somebody is looking at? */
  get isAtRehab(): boolean {
    const { rehabEl } = this;
    const view = rehabEl?.closest(".doms-content")?.getBoundingClientRect();
    if (!rehabEl || !view) return false;
    return rehabEl.getBoundingClientRect().top < view.top + view.height / 3;
  }

  /** This tab draws the exercise library, not the session log. */
  protected override fingerprint(): string {
    const { app, settings } = this.context.plugin;
    const read = (what: "ideas" | "rehab") =>
      contentFingerprint(loadContent(app, settings.rootFolder, what));
    return this.rehabEl ? `${read("ideas")}\n${read("rehab")}` : read("ideas");
  }
}
