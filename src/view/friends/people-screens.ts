/** Finding people, and answering the ones who found you. */
import { Component } from "obsidian";
import {
  MAX_FRIENDS,
  MAX_REQUESTS,
  type FriendId,
  type FriendsError,
  type IncomingRequest,
  type OutgoingRequest,
} from "../../friends/client";
import { nameTags } from "../../friends/feed";
import { formatFriendId, formatTyping, readFriendInput } from "../../friends/friend-id";
import { renderIcon } from "../../ui/icon";
import { IdCard } from "./id-card";
import { Screen, type FriendsPage } from "./page";
import { avatar, button, personName, ProblemSlot, screenHeader } from "./parts";
import { Ask } from "./ask";
import { getNewId, howToTell, lookalikeNote } from "./friend-screens";

/** One box for an ID, however it arrives. Nothing is ever sent without a tap. */
export class AddScreen extends Screen {
  constructor(
    page: FriendsPage,
    host: HTMLElement,
    private readonly text: string,
  ) {
    super(page, host);
  }

  override onload(): void {
    const root = this.host.createDiv({ cls: "doms-friends-screen" });
    this.register(() => {
      root.detach();
    });
    screenHeader(this, root, this.page, "Add a friend");

    const field = root.createEl("label", { cls: "doms-field doms-field-code" });
    field.createSpan({ cls: "doms-field-label", text: "Their ID" });
    const input = field.createEl("input", {
      cls: "doms-input doms-input-code",
      attr: {
        type: "text",
        placeholder: "XXXX-XXXX-XXXX-XXXX",
        autocomplete: "off",
        autocorrect: "off",
        autocapitalize: "characters",
        spellcheck: "false",
        enterkeyhint: "send",
      },
    });
    const slot = new ProblemSlot(this, this.page, root.createDiv());
    root.createDiv({
      cls: "doms-friends-text",
      text: "They see your name before they accept.",
    });
    const send = button(root, "Send request", "primary");
    const sent = root.createDiv({ cls: "doms-sent" });
    sent.setAttribute("role", "status");

    const { client } = this.page.friends;
    /** What this device already knows is wrong. Nothing has to be asked. */
    const problem = (): FriendsError | null => {
      const { me, friends, outgoing } = client.snapshot();
      const read = readFriendInput(input.value);
      if (read.kind === "mistyped") return { code: "id_mistyped" };
      if (read.kind === "ok") {
        if (read.id === me?.id) return { code: "id_is_mine" };
        if (friends.some((friend) => friend.id === read.id)) {
          return { code: "already_friends" };
        }
      }
      if (friends.length >= MAX_FRIENDS) return { code: "my_list_full" };
      const held = outgoing.filter((request) => !request.expired).length;
      return friends.length + held >= MAX_FRIENDS ? { code: "requests_full" } : null;
    };
    const paint = () => {
      const wrong = problem();
      slot.show(wrong);
      input.setAttribute("aria-invalid", String(wrong !== null));
      send.disabled = wrong !== null || readFriendInput(input.value).kind !== "ok";
    };
    const tidy = (deletingForward: boolean) => {
      const caret = input.selectionStart ?? input.value.length;
      const read = readFriendInput(input.value);
      let next = formatTyping(input.value, caret, deletingForward);
      if (read.kind === "ok" && next.value !== formatFriendId(read.id)) {
        // A link, or a whole message. Keep only the ID that was in it.
        const value = formatFriendId(read.id);
        next = { value, caret: value.length };
      }
      if (next.value === input.value) return;
      input.value = next.value;
      input.setSelectionRange(next.caret, next.caret);
    };
    const changed = (deletingForward = false) => {
      tidy(deletingForward);
      sent.empty();
      paint();
    };
    this.registerDomEvent(input, "input", (event) => {
      // Android keyboards type into a word of their own first. Changing the box
      // under one makes it type everything again, so wait until it is done.
      if (event instanceof InputEvent && event.isComposing) {
        sent.empty();
        paint();
        return;
      }
      changed(event instanceof InputEvent && event.inputType === "deleteContentForward");
    });
    this.registerDomEvent(input, "compositionend", () => {
      changed();
    });

    const request = async () => {
      const read = readFriendInput(input.value);
      if (read.kind !== "ok" || problem()) return;
      const result = await client.requestFriend(read.id);
      slot.show(result.ok ? null : result.error, request);
      if (!result.ok) return;
      input.value = "";
      paint();
      sent.empty();
      renderIcon(sent, "picked");
      sent.createSpan({ text: "Request sent" });
    };
    this.page.taps.on(this, send, request);
    this.registerDomEvent(input, "keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) send.click();
    });

    const { me } = client.snapshot();
    if (me) this.addChild(new IdCard(root, this.page.taps, me.id));

    input.value = this.text;
    changed();
    if (this.text === "") input.focus();
  }
}

/** Fewer than this are as quickly declined one by one. */
const DECLINE_ALL_FROM = 3;

/**
 * Requests, in and out.
 *
 * A row that has been answered stays where it is and says what happened, rather
 * than closing up and sliding the next person's Accept under your finger.
 */
export class RequestsScreen extends Screen {
  private readonly answered = new Map<FriendId, string>();
  private readonly seen = new Map<FriendId, IncomingRequest>();
  /** Accepted here, and never heard back. Kept even if the client loses track. */
  private readonly unsure = new Set<FriendId>();
  /** What is about all of them, over the first. */
  private top: HTMLElement | null = null;
  private slot: ProblemSlot | null = null;
  private list: HTMLElement | null = null;
  private rows: Component | null = null;

  override onload(): void {
    const root = this.host.createDiv({ cls: "doms-friends-screen" });
    this.register(() => {
      root.detach();
    });
    screenHeader(this, root, this.page, "Requests");
    this.top = root.createDiv({ cls: "doms-requests-top" });
    this.slot = new ProblemSlot(this, this.page, root.createDiv());
    this.list = root.createDiv({ cls: "doms-requests" });
    this.update();
  }

  override update(): void {
    const { list } = this;
    if (!list) return;
    if (this.rows) this.removeChild(this.rows);
    const rows = this.addChild(new Component());
    this.rows = rows;
    list.empty();

    const { incoming, outgoing, friends, unreadableRequests } =
      this.page.friends.client.snapshot();
    for (const request of incoming) this.seen.set(request.id, request);
    // Accepted without an answer, and since then the answer turned out to be yes.
    for (const { id } of friends) {
      if (this.unsure.delete(id)) this.answered.set(id, "You're friends");
    }
    const waiting = new Set(incoming.map((request) => request.id));
    const people = [...this.seen.values()].filter(
      (person) => waiting.has(person.id) || this.answered.has(person.id),
    );
    const tags = nameTags([
      ...people,
      ...friends.filter((friend) => !this.seen.has(friend.id)),
    ]);
    this.renderTop(rows, incoming.length + unreadableRequests);
    for (const person of people) {
      this.renderIncoming(rows, list, person, tags.get(person.id));
    }
    if (unreadableRequests > 0) this.renderUnreadable(rows, list, unreadableRequests);
    if (outgoing.length > 0) {
      list.createEl("h4", { cls: "doms-field-label", text: "Sent by you" });
      for (const request of outgoing) this.renderOutgoing(rows, list, request);
    }
    if (people.length + outgoing.length + unreadableRequests === 0) {
      list.createDiv({ cls: "doms-empty", text: "No requests waiting." });
    }
  }

  /**
   * Twenty is all that fit, and after that a real friend's request is dropped
   * without anybody hearing of it. They are never told, here or there: an answer
   * of any kind would say that this ID is somebody's.
   */
  private renderTop(owner: Component, count: number): void {
    const { top } = this;
    top?.empty();
    if (!top) return;
    const isFull = count >= MAX_REQUESTS;
    if (isFull) {
      const note = top.createDiv({ cls: "doms-request" });
      lookalikeNote(note, "Your list is full, new requests are turned away.");
      note.createDiv({
        cls: "doms-friends-text",
        text: "If somebody keeps asking, a new ID stops them. Your friends are not affected.",
      });
      const fresh = button(note, "Get a new ID");
      this.page.taps.on(owner, fresh, () => getNewId(this.page));
    }
    if (count < DECLINE_ALL_FROM) return;
    const all = button(top, "Decline all");
    this.page.taps.on(owner, all, () => {
      new Ask(this.page, {
        title: `Decline all ${count}?`,
        body: ["They aren't told."],
        choices: [
          {
            label: "Decline all",
            danger: true,
            act: async () => {
              await this.declineAll();
            },
          },
          {
            label: "Decline all and get a new ID",
            detail: "Nobody can ask with the old one. Your friends are not affected.",
            act: async () => {
              if (await this.declineAll()) await getNewId(this.page);
            },
          },
        ],
      }).open();
    });
  }

  /** One after another. If it stops half way, trying again takes the rest. */
  private async declineAll(): Promise<boolean> {
    const { client } = this.page.friends;
    const again = async () => {
      await this.declineAll();
    };
    this.slot?.show(null);
    const { incoming, unreadableRequests } = client.snapshot();
    for (const { id, state } of incoming) {
      // One you have said yes to is not among them.
      if (state === "checking" || this.unsure.has(id)) continue;
      const result = await client.declineRequest(id);
      if (!result.ok) {
        this.slot?.show(result.error, again);
        return false;
      }
      this.seen.delete(id);
    }
    if (unreadableRequests > 0) {
      const result = await client.clearUnreadableRequests();
      if (!result.ok) {
        this.slot?.show(result.error, again);
        return false;
      }
    }
    this.update();
    return true;
  }

  private renderOutgoing(
    owner: Component,
    list: HTMLElement,
    request: OutgoingRequest,
  ): void {
    const row = list.createDiv({ cls: "doms-request" });
    const line = row.createDiv({ cls: "doms-request-who" });
    line.createSpan({ cls: "doms-request-id", text: formatFriendId(request.id) });
    line.createSpan({
      cls: "doms-request-state",
      text: request.expired ? "Expired" : "Waiting",
    });
    const cancel = button(row, request.expired ? "Remove" : "Cancel");
    const slot = new ProblemSlot(owner, this.page, row);
    const go = async () => {
      const result = await this.page.friends.client.cancelRequest(request.id);
      if (!result.ok) slot.show(result.error, go);
    };
    this.page.taps.on(owner, cancel, go);
  }

  /** They take up room that real ones need, so they are never just left out. */
  private renderUnreadable(owner: Component, list: HTMLElement, count: number): void {
    const row = list.createDiv({ cls: "doms-request" });
    row.createDiv({ cls: "doms-friends-text", text: unreadableText(count) });
    const clear = button(row, count === 1 ? "Clear it" : "Clear them");
    const slot = new ProblemSlot(owner, this.page, row);
    const go = async () => {
      const result = await this.page.friends.client.clearUnreadableRequests();
      if (!result.ok) slot.show(result.error, go);
    };
    this.page.taps.on(owner, clear, go);
  }

  private renderIncoming(
    owner: Component,
    list: HTMLElement,
    person: IncomingRequest,
    tag: string | undefined,
  ): void {
    const row = list.createDiv({ cls: "doms-request" });
    row.dataset.person = person.id;
    const who = row.createDiv({ cls: "doms-request-who" });
    avatar(owner, who, person);
    personName(who, person, tag);
    const say = (text: string) => {
      who.createSpan({ cls: "doms-request-state", text });
    };
    const done = this.answered.get(person.id);
    if (done !== undefined) {
      say(done);
      return;
    }
    if (person.lookalike) {
      lookalikeNote(
        row,
        `This name looks like somebody else you know. ${howToTell(person.check)}`,
      );
    }

    const slot = new ProblemSlot(owner, this.page, row.createDiv());
    const actions = row.createDiv({ cls: "doms-row" });
    if (person.state === "expired") {
      say("Expired");
      this.renderRemove(owner, actions, person, slot);
      return;
    }
    if (person.state === "checking" || this.unsure.has(person.id)) {
      say("Checking");
      const again = button(actions, "Check again");
      const check = async () => {
        const result = await this.page.friends.client.refresh();
        if (!result.ok) {
          slot.show(result.error, check);
          return;
        }
        // Heard from, and still waiting for an answer: the first one never arrived.
        this.unsure.delete(person.id);
        this.update();
      };
      this.page.taps.on(owner, again, check);
    } else {
      this.renderAccept(owner, actions, person, slot);
    }
    this.renderRefuse(owner, actions, person, slot);
  }

  /** Says what happened on the row before the snapshot can take it away. */
  private settle(id: FriendId, text: string): void {
    this.unsure.delete(id);
    this.answered.set(id, text);
    this.update();
  }

  private renderAccept(
    owner: Component,
    actions: HTMLElement,
    { id }: IncomingRequest,
    slot: ProblemSlot,
  ): void {
    const accept = button(actions, "Accept", "primary");
    const go = async () => {
      const result = await this.page.friends.client.acceptRequest(id);
      if (result.ok) {
        this.settle(id, result.value === "friends" ? "You're friends" : "That request had expired");
      } else if (mayHaveArrived(result.error)) {
        // It may well have worked. Going back to Accept would say that it had not.
        this.unsure.add(id);
        this.update();
      } else {
        slot.show(result.error, go);
      }
    };
    this.page.taps.on(owner, accept, go);
  }

  private renderRemove(
    owner: Component,
    actions: HTMLElement,
    { id }: IncomingRequest,
    slot: ProblemSlot,
  ): void {
    const remove = button(actions, "Remove");
    const go = async () => {
      const result = await this.page.friends.client.declineRequest(id);
      if (result.ok) this.settle(id, "Removed");
      else slot.show(result.error, go);
    };
    this.page.taps.on(owner, remove, go);
  }

  private renderRefuse(
    owner: Component,
    actions: HTMLElement,
    person: IncomingRequest,
    slot: ProblemSlot,
  ): void {
    const decline = async () => {
      const result = await this.page.friends.client.declineRequest(person.id);
      if (result.ok) this.settle(person.id, "Declined");
      else slot.show(result.error, decline);
    };
    this.page.taps.on(owner, button(actions, "Decline"), decline);
  }
}

export function unreadableText(count: number): string {
  return `${count} ${count === 1 ? "request" : "requests"} could not be read`;
}

/** No answer is not a no: what was asked for may have been done all the same. */
function mayHaveArrived(error: FriendsError): boolean {
  return error.code === "timeout" || error.code === "offline" || error.code === "server_down";
}
