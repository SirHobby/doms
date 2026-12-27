/** Your own side of it: who you are, and what you want to say. */
import { Component } from "obsidian";
import { pickQuote, type Quote } from "../../data/quotes";
import { loadQuoteBank } from "../../data/quote-store";
import { parseIsoDate } from "../../data/dates";
import type {
  Device,
  FriendsError,
  FriendsSnapshot,
  Person,
} from "../../friends/client";
import { notDeletedCopy } from "../../friends/error-copy";
import { civilDate, dayLabel } from "../../friends/feed";
import { displayName, readMessage } from "../../friends/safe-text";
import { renderIcon } from "../../ui/icon";
import { Ask } from "./ask";
import { numberRow } from "./friend-screens";
import { IdCard } from "./id-card";
import { Screen, type FriendsPage } from "./page";
import {
  avatar,
  button,
  comboButton,
  personName,
  ProblemSlot,
  say,
  screenHeader,
  sharingRow,
} from "./parts";
import { PictureField } from "./picture-field";
import { quotePanel } from "./quote-panel";
import { MessageField, NameField } from "./text-fields";

/** How friends see you. Everything that can be changed waits behind Edit. */
export class MeScreen extends Screen {
  private root: HTMLElement | null = null;
  private body: Component | null = null;
  /** What is drawn, so that news about somebody else redraws nothing. */
  private drawn: Person | null = null;
  private drawnDevices: readonly Device[] = [];

  constructor(
    page: FriendsPage,
    host: HTMLElement,
    private editing: boolean,
    /** What went wrong on the way here, such as getting a new ID. */
    private problem: FriendsError | null,
  ) {
    super(page, host);
  }

  override onload(): void {
    const root = this.host.createDiv({ cls: "doms-friends-screen" });
    this.register(() => {
      root.detach();
    });
    const header = screenHeader(this, root, this.page, "Your profile");
    const mode = header.createEl("button", { cls: "doms-text-button" });
    mode.type = "button";
    const paint = () => {
      mode.setText(this.editing ? "Done" : "Edit");
      this.draw();
    };
    this.page.taps.on(this, mode, () => {
      this.editing = !this.editing;
      paint();
    });
    this.root = root.createDiv({ cls: "doms-friends-screen" });
    paint();
  }

  override update(): void {
    const { me, devices } = this.page.friends.client.snapshot();
    // While editing, the fields hold what you typed and keep themselves true.
    // The ID and the devices are not fields.
    const changed = this.editing ? me?.id !== this.drawn?.id : me !== this.drawn;
    if (changed || devices !== this.drawnDevices) this.draw();
  }

  private draw(): void {
    const { root } = this;
    const { me, devices } = this.page.friends.client.snapshot();
    if (this.body) this.removeChild(this.body);
    const owner = this.addChild(new Component());
    this.body = owner;
    this.drawn = me;
    this.drawnDevices = devices;
    root?.empty();
    if (!root || !me) return;

    if (!this.editing) {
      const head = root.createDiv({ cls: "doms-profile" });
      avatar(owner, head, me, "doms-avatar-large");
      personName(head, me, undefined, "doms-profile-name");
      owner.addChild(new IdCard(root, this.page.taps, me.id));
      numberRow(owner, root, this.page, {
        id: me.id,
        label: "My number",
        means: "If your friend sees the same number on your page, it's really you.",
      });
      renderDevices(root, devices);
      return;
    }
    this.renderPicture(owner, root, me);
    this.renderName(owner, root, me.name);
    const { friends } = this.page;
    sharingRow(owner, root, friends, { key: "weights", label: "Share lift weights" });
    owner.addChild(new IdCard(root, this.page.taps, me.id));
    this.renderReplace(owner, root);
    renderDevices(root, devices);
    this.renderDeviceControls(owner, root, devices);
    this.renderLeaving(owner, root);
  }

  private renderDeviceControls(
    owner: Component,
    root: HTMLElement,
    devices: readonly Device[],
  ): void {
    root.createDiv({
      cls: "doms-friends-text",
      text: "Got another one? Your recovery key connects it.",
    });
    if (devices.length < 2) return;
    const out = button(root, "Sign out other devices");
    this.page.taps.on(owner, out, () => {
      this.page.go({ screen: "sign-out" });
    });
  }

  private renderPicture(owner: Component, root: HTMLElement, me: Person): void {
    const { client } = this.page.friends;
    if (client.snapshot().closed.includes("pictures")) {
      const row = root.createDiv({ cls: "doms-profile" });
      avatar(owner, row, me, "doms-avatar-large");
      new ProblemSlot(owner, this.page, root.createDiv()).show({
        code: "service_closed",
        part: "pictures",
      });
      return;
    }
    owner.addChild(
      new PictureField(this.page, root, {
        person: () => client.snapshot().me ?? me,
        onChange: async (picture) => {
          const result = await client.setPicture(picture);
          return result.ok ? null : result.error;
        },
      }),
    );
  }

  private renderName(owner: Component, root: HTMLElement, name: string): void {
    const { client } = this.page.friends;
    const form = root.createDiv({ cls: "doms-name-form" });
    let saved = name;
    const field = owner.addChild(
      new NameField(form, {
        value: name,
        onInput: (check) => {
          form
            .querySelector(".doms-button")
            ?.toggleAttribute("disabled", !check.ok || check.name === saved);
        },
        onEnter: () => {
          save.click();
        },
      }),
    );
    const save = button(form, "Save name");
    save.disabled = true;
    const slot = new ProblemSlot(owner, this.page, root.createDiv());
    const go = async () => {
      const { check } = field;
      if (!check.ok) return;
      const result = await client.setName(check.name);
      slot.show(result.ok ? null : result.error, go);
      if (!result.ok) return;
      saved = check.name;
      save.disabled = true;
      say(owner, save, "Saved");
    };
    this.page.taps.on(owner, save, go);
  }

  private renderReplace(owner: Component, root: HTMLElement): void {
    const { client } = this.page.friends;
    const slot = new ProblemSlot(owner, this.page, root.createDiv());
    const replace = button(root, "Replace my ID");
    const go = async () => {
      const result = await client.replaceId();
      slot.show(result.ok ? null : result.error, go);
    };
    if (this.problem) slot.show(this.problem, go);
    this.problem = null;
    this.page.taps.on(owner, replace, () => {
      new Ask(this.page, {
        title: "Get a new ID?",
        body: [
          "The old one stops working, so nobody new can add you with it.",
          "Your friends stay, and don't have to do anything.",
        ],
        choices: [{ label: "Get a new ID", act: go }],
      }).open();
    });
  }

  private renderLeaving(owner: Component, root: HTMLElement): void {
    const { friends } = this.page;
    const slot = new ProblemSlot(owner, this.page, root.createDiv());
    const erase = async () => {
      const result = await friends.deleteEverything();
      if (result.ok) await friends.turnOff();
      // Sent, and never answered. The front page says so until it is known.
      else if (friends.client.snapshot().pending.account) {
        this.page.restart({ screen: "home" });
      } else slot.show(result.error, erase, notDeletedCopy(result.error));
    };
    const leave = comboButton(root, ["Turn off", "Delete"], "danger");
    leave.setAttribute("aria-label", "Turn off Friends or delete everything");
    this.page.taps.on(owner, leave, () => {
      new Ask(this.page, {
        title: "Leave Friends?",
        ...(isUnfinished(friends.client.snapshot()) ? { body: [THEY_KEEP_IT] } : {}),
        choices: [
          {
            label: "Turn off",
            detail:
              "Nothing is shared or fetched. Your friends and ID are kept for a year.",
            act: () => friends.turnOff(),
          },
          {
            label: "Delete everything",
            detail:
              "Your ID, name, picture, friends, posts, replies and recovery key. Your workouts stay.",
            danger: true,
            act: () => {
              new Ask(this.page, {
                title: "Delete everything?",
                body: ["This can't be undone, not even with your recovery key."],
                choices: [{ label: "Delete everything", danger: true, act: erase }],
              }).open();
            },
          },
        ],
      }).open();
    });
  }
}

/** Before Friends is turned off, wherever that is done. */
export const THEY_KEEP_IT =
  "Something you deleted is still there for your friends. If you turn Friends off now, they keep it.";

export function isUnfinished({ pending }: FriendsSnapshot): boolean {
  return pending.deletions + pending.goodbyes > 0;
}

const DEVICE_NAMES: Record<NonNullable<Device["kind"]>, string> = {
  computer: "Computer",
  phone: "Phone",
  tablet: "Tablet",
};

/** This one first, then whichever was used last. */
function renderDevices(root: HTMLElement, devices: readonly Device[]): void {
  if (devices.length === 0) return;
  const list = root.createDiv({ cls: "doms-devices" });
  list.createEl("h4", { cls: "doms-field-label", text: "Your devices" });
  const today = civilDate(Date.now());
  const sorted = [...devices].sort(
    (a, b) => Number(b.isThis) - Number(a.isThis) || b.lastDay.localeCompare(a.lastDay),
  );
  for (const { kind, isThis, lastDay } of sorted) {
    const row = list.createDiv({ cls: "doms-post-row" });
    const name = kind === null ? "Device" : DEVICE_NAMES[kind];
    const day = parseIsoDate(lastDay);
    row.createSpan({ text: isThis ? `This ${name.toLowerCase()}` : name });
    row.createSpan({
      cls: "doms-device-used",
      text: isThis ? "In use now" : day ? `Used ${usedOn(dayLabel(day, today))}` : "",
    });
  }
}

/** "today" and "yesterday" in a sentence, and a date as it is. */
function usedOn(day: string): string {
  return /^(Today|Yesterday)$/.test(day) ? day.toLowerCase() : day;
}

/** Your own words, or a line from the quote bank. */
export class QuoteScreen extends Screen {
  override onload(): void {
    const root = this.host.createDiv({ cls: "doms-friends-screen" });
    this.register(() => {
      root.detach();
    });
    screenHeader(this, root, this.page, "Share a quote");
    const { friends, plugin, taps } = this.page;
    const mine = displayName(friends.client.snapshot().me?.name ?? "");

    const field = this.addChild(
      new MessageField(root, {
        label: "Write something",
        onInput: () => {
          paint();
        },
        onEnter: () => {
          share.click();
        },
      }),
    );
    const by = root.createEl("input", {
      cls: "doms-input doms-quote-author",
      attr: {
        type: "text",
        dir: "auto",
        maxlength: "60",
        autocomplete: "off",
        placeholder: "Who said it?",
        "aria-label": "Who said it?",
      },
    });
    const suggest = button(root, "");
    renderIcon(suggest, "suggest");
    suggest.createSpan({ text: "Pick one for me" });
    const preview = root.createDiv();
    const slot = new ProblemSlot(this, this.page, root.createDiv());
    const share = button(root, "Share", "primary");
    share.addClass("doms-quote-share");

    function paint(): void {
      const { text, left } = field.message;
      preview.empty();
      if (text !== "") quotePanel(preview, text, readMessage(by.value).text || mine);
      root
        .querySelector(".doms-quote-share")
        ?.toggleAttribute("disabled", text === "" || left < 0);
    }
    paint();
    this.registerDomEvent(by, "input", paint);

    taps.on(this, suggest, async () => {
      const bank = await loadQuoteBank(plugin.app, plugin.settings.rootFolder);
      const quote = shareableQuote(pickQuote(bank));
      if (!quote) return;
      by.value = quote.by;
      field.value = quote.text;
    });
    const go = async () => {
      const { text, left } = field.message;
      if (text === "" || left < 0) return;
      const result = await friends.shareQuote(text, readMessage(by.value).text || null);
      slot.show(result.ok ? null : result.error, go);
      if (result.ok) this.page.restart({ screen: "home" });
    };
    taps.on(this, share, go);
  }
}

/** The short form of a quote when the long one does not fit. Null if neither does. */
export function shareableQuote(
  quote: Quote,
  shown = quote.text,
): { text: string; by: string } | null {
  const by = quote.source ? `${quote.author}, ${quote.source}` : quote.author;
  for (const words of [shown, quote.text]) {
    const { text, left } = readMessage(words);
    if (text !== "" && left >= 0) return { text, by };
  }
  return null;
}
