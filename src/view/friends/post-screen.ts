/** One post, its replies, and the box to add one. */
import { Component } from "obsidian";
import type { FeedPost, Person, Reply } from "../../friends/client";
import { canSendLater, errorCopy } from "../../friends/error-copy";
import { last, nameTags, postTime } from "../../friends/feed";
import {
  displayMessage,
  displayName,
  isEmojiOnly,
  setFriendText,
} from "../../friends/safe-text";
import { iconButton } from "../../ui/icon";
import { Ask } from "./ask";
import { everyone, feedCard } from "./feed-card";
import { Screen, type FriendsPage } from "./page";
import { avatar, button, personName, ProblemSlot, screenHeader, toggleRow } from "./parts";
import { MessageField } from "./text-fields";

export class PostScreen extends Screen {
  private mode: HTMLButtonElement | null = null;
  private body: HTMLElement | null = null;
  private content: Component | null = null;
  private box: ReplyBox | null = null;
  private foot: HTMLElement | null = null;
  private problem: ProblemSlot | null = null;
  /** Shows what can be deleted. There is nothing to delete by accident until then. */
  private editing = false;
  /** How many of the replies were yours, or null before the first look. */
  private ownReplies: number | null = null;

  constructor(
    page: FriendsPage,
    host: HTMLElement,
    private readonly id: string,
  ) {
    super(page, host);
  }

  private get post(): FeedPost | undefined {
    return this.page.friends.client
      .snapshot()
      .posts.find((post) => post.id === this.id && post.body.kind !== "removed");
  }

  override onload(): void {
    const root = this.host.createDiv({ cls: "doms-friends-screen doms-post-screen" });
    this.register(() => {
      root.detach();
    });
    const header = screenHeader(this, root, this.page, "Post");
    this.mode = header.createEl("button", { cls: "doms-text-button" });
    this.mode.type = "button";
    this.page.taps.on(this, this.mode, () => {
      this.editing = !this.editing;
      this.update();
    });
    this.problem = new ProblemSlot(this, this.page, root.createDiv());
    this.body = root.createDiv({ cls: "doms-friends-screen" });
    this.foot = root.createDiv({ cls: "doms-reply-foot" });
    this.update();
  }

  /** Whether replies are open, and the post itself. Only on your own. */
  private renderOwnerControls(owner: Component, body: HTMLElement, post: FeedPost): void {
    const { client } = this.page.friends;
    if (post.delivery !== "waiting") {
      toggleRow(owner, body, "Allow replies", !post.repliesClosed, (on) => {
        const go = async () => {
          const result = await client.closeReplies(post.id, !on);
          this.problem?.show(result.ok ? null : result.error, go);
          if (!result.ok) this.update();
        };
        void go();
      });
    }
    const remove = button(body, "Delete post", "danger");
    const go = async () => {
      const result = await client.removePost(this.id);
      if (result.ok) this.page.back();
      else this.problem?.show(result.error, go);
    };
    this.page.taps.on(owner, remove, () => {
      new Ask(this.page, {
        title: "Delete this post?",
        body: ["It leaves your friends' feeds. The workout stays in your log."],
        choices: [{ label: "Delete post", danger: true, act: go }],
      }).open();
    });
  }

  override update(): void {
    const { body, foot } = this;
    if (!body || !foot) return;
    if (this.content) this.removeChild(this.content);
    const owner = this.addChild(new Component());
    this.content = owner;
    body.empty();

    const { post } = this;
    const myId = this.page.friends.client.snapshot().me?.id;
    const mine = post?.author === myId;
    const canEdit = mine || post?.replies.some((reply) => reply.author === myId) === true;
    if (!canEdit) this.editing = false;
    this.mode?.toggleClass("is-hidden", !canEdit);
    this.mode?.setText(this.editing ? "Done" : "Edit");
    if (!post) {
      body.createDiv({ cls: "doms-empty", text: "This post isn't here any more." });
      this.removeBox();
      return;
    }
    feedCard(owner, body, this.page, post, { full: true });
    if (this.editing && mine) this.renderOwnerControls(owner, body, post);
    // Nobody can answer something that has not gone out yet, or that they cannot
    // see.
    const { kind } = post.body;
    if (post.delivery === "waiting" || kind === "newer" || kind === "unreadable") {
      this.removeBox();
      return;
    }
    this.renderReplies(owner, body, post);

    foot.toggleClass("is-closed", post.repliesClosed);
    if (post.repliesClosed) {
      this.removeBox();
      foot.createDiv({
        cls: "doms-replies-closed",
        text: errorCopy({ code: "replies_closed" }).title,
      });
    } else if (!this.box) {
      foot.empty();
      // Kept across redraws, so a reply arriving does not take away what you
      // are in the middle of typing.
      this.box = this.addChild(new ReplyBox(this.page, foot, this.id));
    }
    this.showWhatYouSent(post);
  }

  /**
   * A reply lands at the end of the list, and that is usually under the box it was
   * typed in. Not seeing it go anywhere looks like losing it.
   */
  private showWhatYouSent(post: FeedPost): void {
    const { body, foot } = this;
    const myId = this.page.friends.client.snapshot().me?.id;
    const own = post.replies.filter((reply) => reply.author === myId);
    const isNew = this.ownReplies !== null && own.length > this.ownReplies;
    this.ownReplies = own.length;
    const id = last(own)?.id;
    if (!isNew || !body || !foot) return;
    const row = Array.from(body.querySelectorAll<HTMLElement>(".doms-reply")).find(
      (el) => el.dataset.reply === id,
    );
    if (!row) return;
    row.scrollIntoView({ block: "nearest" });
    const under = row.getBoundingClientRect().bottom + 8 - foot.getBoundingClientRect().top;
    const scroller = body.closest<HTMLElement>(".doms-content");
    if (scroller && under > 0) scroller.scrollTop += Math.ceil(under);
  }

  private removeBox(): void {
    if (this.box) this.removeChild(this.box);
    this.box = null;
    this.foot?.empty();
  }

  private renderReplies(owner: Component, body: HTMLElement, post: FeedPost): void {
    if (post.replies.length === 0) return;
    const snapshot = this.page.friends.client.snapshot();
    const mine = post.author === snapshot.me?.id;
    body.createEl("h4", { cls: "doms-field-label", text: "Replies" });

    const people = everyone(snapshot);
    const tags = nameTags(people);
    const list = body.createEl("ul", { cls: "doms-replies" });
    for (const reply of post.replies) {
      if (reply.text === null) {
        this.renderUnopened(owner, list, post, reply);
        continue;
      }
      const author = people.find((person) => person.id === reply.author);
      if (!author) continue;
      const canRemove =
        this.editing && (mine || reply.author === snapshot.me?.id);
      this.renderReply(owner, list, post, { ...reply, text: reply.text }, author, tags.get(author.id), canRemove);
    }
  }

  /**
   * On your own post, and only there. The way to remove it is not behind Edit,
   * since there is nothing else to do with it and nothing to lose.
   */
  private renderUnopened(
    owner: Component,
    list: HTMLElement,
    post: FeedPost,
    reply: Reply,
  ): void {
    const { client } = this.page.friends;
    const row = list.createEl("li", { cls: "doms-reply" });
    row.dataset.reply = reply.id;
    row.dataset.state = "unopened";
    const main = row.createDiv({ cls: "doms-reply-main" });
    main.createDiv({ cls: "doms-friends-text", text: "A reply here couldn't be opened." });
    const slot = new ProblemSlot(owner, this.page, main);
    const remove = row.createEl("button", { cls: "doms-text-button", text: "Remove" });
    remove.type = "button";
    const go = async () => {
      const result = await client.removeReply(post.id, reply.id);
      if (!result.ok) slot.show(result.error, go);
    };
    this.page.taps.on(owner, remove, go);
  }

  private renderReply(
    owner: Component,
    list: HTMLElement,
    post: FeedPost,
    reply: Reply & { text: string },
    author: Person,
    tag: string | undefined,
    canRemove: boolean,
  ): void {
    const { client } = this.page.friends;
    const row = list.createEl("li", { cls: "doms-reply" });
    row.dataset.reply = reply.id;
    row.dataset.state = reply.state;
    avatar(owner, row, author, "doms-avatar-small");
    const main = row.createDiv({ cls: "doms-reply-main" });
    const line = main.createDiv({ cls: "doms-reply-line" });
    personName(line, author, tag);
    line.createSpan({
      cls: "doms-post-when",
      text: {
        sending: "Sending…",
        sent: postTime(reply.at, Date.now()),
        failed: "Not sent",
      }[reply.state],
    });
    const text = displayMessage(reply.text);
    const words = main.createDiv({ cls: "doms-reply-text" });
    words.toggleClass("is-emoji", isEmojiOnly(text));
    setFriendText(words, text);

    if (reply.state === "sending") return;
    const slot = new ProblemSlot(owner, this.page, main);
    const removeReply = async () => {
      const result = await client.removeReply(post.id, reply.id);
      if (!result.ok) slot.show(result.error, removeReply);
    };
    if (reply.state === "failed") {
      const again = main.createEl("button", { cls: "doms-text-button", text: "Try again" });
      again.type = "button";
      this.page.taps.on(owner, again, async () => {
        await client.retryReply(post.id, reply.id);
      });
    }
    if (!canRemove) return;
    const remove = iconButton(row, { icon: "delete", label: "Delete this reply", cls: "doms-post-control" });
    this.page.taps.on(owner, remove, removeReply);
  }
}

/**
 * Stays at the bottom of the screen, and above a phone's keyboard.
 *
 * Usually the app gets shorter when the keyboard opens, and that is enough. Where
 * the keyboard is laid over the page instead, the visual viewport says what can
 * still be seen, and the box is lifted to there.
 *
 * It cannot rise past the top of the post it belongs to, so a long reply under a
 * short one would still grow down out of sight. Then the page scrolls instead, by
 * the part that is hidden and no more.
 */
class ReplyBox extends Component {
  constructor(
    private readonly page: FriendsPage,
    private readonly host: HTMLElement,
    private readonly postId: string,
  ) {
    super();
  }

  override onload(): void {
    const { friends, plugin, taps } = this.page;
    const root = this.host.createDiv({ cls: "doms-reply-box" });
    this.register(() => {
      root.detach();
    });

    const post = friends.client.snapshot().posts.find(({ id }) => id === this.postId);
    const owner = friends.client
      .snapshot()
      .friends.find((friend) => friend.id === post?.author);
    let note: HTMLElement | null = null;
    if (owner && !plugin.settings.friendsRepliesExplained) {
      note = root.createDiv({ cls: "doms-reply-note" });
      note.createSpan({ text: "Seen by " });
      setFriendText(note.createSpan(), displayName(owner.name));
      note.createSpan({ text: " and the friends you have in common." });
    }

    const slot = new ProblemSlot(this, this.page, root.createDiv());
    const row = root.createDiv({ cls: "doms-reply-row" });
    const field = this.addChild(
      new MessageField(row, {
        label: "Reply",
        onInput: () => {
          slot.show(null);
          paint();
        },
        onEnter: () => {
          send.click();
        },
      }),
    );
    const send = iconButton(row, { icon: "send", label: "Send", cls: "doms-reply-send" });
    function paint(): void {
      const { text } = field.message;
      root.querySelector(".doms-reply-send")?.toggleAttribute("disabled", text === "");
    }
    paint();

    taps.on(this, send, async () => {
      const { text, left } = field.message;
      if (text === "") return;
      // Back to the words at once, which also keeps a phone's keyboard up.
      field.element?.focus();
      if (left < 0) {
        slot.show({ code: "reply_too_long" });
        return;
      }
      // Empty at once: the reply is already in the list above, being sent.
      field.value = "";
      const result = await friends.client.reply(this.postId, text);
      if (!result.ok) {
        // Not sent yet is said on the reply itself, with a way to try again.
        if (canSendLater(result.error)) return;
        // The words come back unless something else has been typed since. Before
        // the message, because typing is what takes a message away.
        if (field.message.text === "") field.value = text;
        slot.show(result.error);
        return;
      }
      if (note) {
        note.detach();
        note = null;
        plugin.settings.friendsRepliesExplained = true;
        await plugin.persistSettings();
      }
    });
    this.keepAboveKeyboard(root, field.element);
  }

  private keepAboveKeyboard(root: HTMLElement, input: HTMLElement | null): void {
    const { visualViewport } = window;
    if (!input) return;
    let lifted = 0;
    const lift = () => {
      // On a phone on its side the box is part of the page, and most of the time it
      // is below what can be seen. That is not a keyboard's doing.
      const isPinned = getComputedStyle(this.host).position === "sticky";
      if (!isPinned) {
        lifted = 0;
        root.style.removeProperty("--doms-keyboard");
        root.removeClass("is-lifted");
        if (root.ownerDocument.activeElement === input) {
          input.scrollIntoView({ block: "nearest" });
        }
        return;
      }
      // Only by as much of it as is covered. Obsidian moves the page itself on
      // some devices, and a keyboard's height on top of that is far too much.
      const seen = visualViewport ? visualViewport.offsetTop + visualViewport.height : Infinity;
      const bottom = root.getBoundingClientRect().bottom + lifted;
      lifted = Math.max(0, Math.round(bottom - seen));
      root.style.setProperty("--doms-keyboard", `${lifted}px`);
      root.toggleClass("is-lifted", lifted > 0);

      const scroller = root.closest<HTMLElement>(".doms-content");
      if (!scroller) return;
      const hidden = bottom - scroller.getBoundingClientRect().bottom;
      if (hidden > 0) scroller.scrollTop += Math.ceil(hidden);
    };
    const observer = new ResizeObserver(lift);
    observer.observe(root);
    const scroller = root.closest(".doms-content");
    if (scroller) observer.observe(scroller);
    this.register(() => {
      observer.disconnect();
    });
    this.registerDomEvent(input, "focus", lift);
    this.registerDomEvent(input, "blur", lift);
    if (!visualViewport) return;
    visualViewport.addEventListener("resize", lift);
    visualViewport.addEventListener("scroll", lift);
    this.register(() => {
      visualViewport.removeEventListener("resize", lift);
      visualViewport.removeEventListener("scroll", lift);
    });
  }
}
