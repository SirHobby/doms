import { displayMessage, displayText, setFriendText } from "../../friends/safe-text";
import { renderIcon } from "../../ui/icon";

const MAX_BY = 60;

/** A quote: the mark, the words, and who said them. */
export function quotePanel(parent: HTMLElement, text: string, by: string): void {
  const panel = parent.createEl("figure", { cls: "doms-quote-panel" });
  renderIcon(panel, "quote", "doms-quote-mark");
  setFriendText(
    panel.createEl("blockquote", { cls: "doms-quote-text" }),
    displayMessage(text),
  );
  setFriendText(
    panel.createEl("figcaption", { cls: "doms-quote-by" }),
    displayText(by, MAX_BY, "Unknown"),
  );
}
