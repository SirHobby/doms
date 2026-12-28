import { TAB_LABELS, TabId } from "../../constants";
import { loadContent } from "../../data/content";
import { contentFingerprint } from "../../data/fingerprint";
import type DomsPlugin from "../../main";
import type { AsciiKey } from "../../ui/ascii-fonts";
import { ContentPanel } from "../content/content-panel";
import { DomsTab, type TabContext } from "./doms-tab";

export class RehabTab extends DomsTab {
  readonly id: TabId = "rehab";
  readonly heading = TAB_LABELS.rehab;
  readonly asciiKey: AsciiKey = "REHAB";

  protected renderBody(root: HTMLElement, context: TabContext): void {
    this.addChild(rehabPanel(root, context.plugin));
  }

  /** This tab draws the exercise library, not the session log. */
  protected override fingerprint(): string {
    const { app, settings } = this.context.plugin;
    return contentFingerprint(loadContent(app, settings.rootFolder, "rehab"));
  }
}

/** All of Rehab. On a tab of its own, or a section of Ideas. */
export function rehabPanel(root: HTMLElement, plugin: DomsPlugin): ContentPanel {
  return new ContentPanel(root, {
    plugin,
    category: "rehab",
    prompt: "Something bothering you?",
    // Required by spec §4.6: short, and not alarming.
    disclaimer:
      "General information only, not a substitute for a clinician's guidance. If something is getting worse, get it looked at.",
  });
}
