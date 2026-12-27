import { Component } from "obsidian";
import type { FriendId } from "../../friends/client";
import { formatFriendId, inviteText } from "../../friends/friend-id";
import type { Taps } from "./page";
import { comboButton, copyText, say } from "./parts";

/** Your ID, big enough to read out, and one button to send it. */
export class IdCard extends Component {
  constructor(
    private readonly host: HTMLElement,
    private readonly taps: Taps,
    private readonly id: FriendId,
  ) {
    super();
  }

  override onload(): void {
    const root = this.host.createDiv({ cls: "doms-id-card" });
    this.register(() => {
      root.detach();
    });
    root.createDiv({ cls: "doms-field-label", text: "Your ID" });
    const code = root.createDiv({ cls: "doms-id-code" });
    // Every other piece is one of the dashes, kept so that selecting copies them.
    formatFriendId(this.id)
      .split(/(-)/)
      .forEach((piece, index) => {
        code.createSpan({ cls: index % 2 === 1 ? "doms-id-dash" : "", text: piece });
      });

    const send = comboButton(root, ["Copy", "Share"]);
    this.taps.on(this, send, async () => {
      // Both have to start inside the tap itself, or a phone refuses them. So
      // the ID is on the clipboard whatever happens to the share sheet.
      const copying = copyText(formatFriendId(this.id));
      if (typeof navigator.share === "function") {
        // Closing the share sheet is an answer, not a failure.
        await navigator.share({ text: inviteText(this.id) }).catch(() => undefined);
      }
      say(this, send, (await copying) ? "Copied" : "Press and hold the ID to copy");
    });
  }
}
