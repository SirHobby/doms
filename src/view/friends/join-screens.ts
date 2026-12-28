/** Turning Friends on: hello, who you are, and you're in. */
import { TFile, type TAbstractFile } from "obsidian";
import { isKeyNote } from "../../data/vault-files";
import {
  RESTORE_STEPS,
  type FriendId,
  type FriendsError,
  type Person,
  type RestoreStep,
} from "../../friends/client";
import {
  bringsBack,
  errorCopy,
  LIST_UNREADABLE_COPY,
  notJoinedCopy,
} from "../../friends/error-copy";
import { canonical, formatFriendId, readFriendInput } from "../../friends/friend-id";
import type { FoundKey } from "../../friends/friends";
import { PRIVACY_URL } from "../../friends/links";
import { displayName, displayText, type NameCheck } from "../../friends/safe-text";
import { renderIcon } from "../../ui/icon";
import { Ask } from "./ask";
import { IdCard } from "./id-card";
import { Screen, type FriendsPage, type Route } from "./page";
import { button, copyButton, ProblemSlot, sayWhile, screenHeader, sharingRow, toggleRow } from "./parts";
import { PictureField } from "./picture-field";
import { PostCard } from "./post-card";
import { NameField } from "./text-fields";

/** Long enough to recognise, short enough to stay an example. */
const MAX_EXAMPLE = 30;
/** Both are work for the device, and an old phone takes a few seconds over it. */
const CHECKING = "Checking this device…";
const MAKING = "Making your ID…";
const NOBODY: Person = { id: "", name: "You", picture: null };

const withInvite = (invite: string | undefined) => (invite === undefined ? {} : { invite });

/**
 * A key of ours that nobody has been asked about yet. On a new phone the note often
 * comes by sync after the page was opened, and going on would make a second account.
 */
async function hasNewKey({ friends }: FriendsPage, own?: string): Promise<boolean> {
  if (["ready", "restored"].includes(friends.client.snapshot().account)) return false;
  const found = await friends.foundKeys().catch(() => []);
  return found.some(
    ({ key, isOurs }) => isOurs && key !== own && !friends.askedAbout.has(key),
  );
}

/** Sync can be slower than the person, and it can write a note in two goes. */
function whenKeyNoteComes(screen: Screen, { plugin }: FriendsPage, look: () => unknown): void {
  const { vault } = plugin.app;
  const heard = (file: TAbstractFile) => {
    if (file instanceof TFile && isKeyNote(file)) look();
  };
  screen.registerEvent(vault.on("create", heard));
  screen.registerEvent(vault.on("modify", heard));
  screen.registerEvent(vault.on("rename", heard));
}

/** The ID somebody was invited with, when the link had a whole one in it. */
function invitedBy(invite: string | undefined): FriendId | null {
  const read = readFriendInput(invite ?? "");
  return read.kind === "ok" ? read.id : null;
}

/**
 * Hello, in as few words as there are. Everything it does not say is one press
 * away, under "What friends see".
 *
 * With their own key in the vault and no account here, it is somebody's next
 * device, and the question is only whose. A key that is not known to be from here
 * is never brought up: a link on any page can put one in a vault, and a newcomer
 * who is told "Welcome back!" would walk into a stranger's account.
 */
export class WelcomeScreen extends Screen {
  private isGone = false;

  constructor(
    page: FriendsPage,
    host: HTMLElement,
    private readonly route: Extract<Route, { screen: "welcome" }>,
  ) {
    super(page, host);
  }

  override onload(): void {
    const root = this.host.createDiv({ cls: "doms-friends-screen doms-join" });
    this.register(() => {
      this.isGone = true;
      root.detach();
    });
    // Up at once. Looking for a key takes a moment, and an empty page looks broken.
    const header = screenHeader(this, root, this.page, "Train with friends");
    void this.open(root, header);
  }

  private async open(root: HTMLElement, header: HTMLElement): Promise<void> {
    const found = this.route.isSomebodyElse === true ? [] : await this.findKeys();
    // Asked before anything is drawn, or the buttons would move under a thumb.
    const isThere = await this.hasStrangeKey();
    if (this.isGone) return;
    this.page.taps.settle();
    if (found.length > 0) {
      header.querySelector(".doms-friends-title")?.setText("Welcome back!");
      this.renderFound(root, found);
    } else if (this.route.isKnown === true) {
      this.page.restart({ screen: "restore", ...withInvite(this.route.invite) });
    }
    else {
      const line = this.renderHello(root);
      this.pointToKey(line, isThere);
      whenKeyNoteComes(this, this.page, async () => {
        const [isOurs, isStrange] = [await hasNewKey(this.page), await this.hasStrangeKey()];
        if (this.isGone) return;
        if (isOurs) this.startOver();
        else this.pointToKey(line, isStrange);
      });
    }
  }

  /**
   * There is a key here that nobody knows. Mostly it is their own: many syncs bring the
   * note and leave the settings out, and going on would make them a second account. But
   * it can also have been put there, so it says no name and leads nowhere by itself.
   */
  private pointToKey(line: HTMLElement, isThere: boolean): void {
    const hint = line.parentElement?.querySelector(".doms-join-hint") ?? null;
    if (isThere === (hint !== null)) return;
    // The buttons move, and a thumb may be on its way to one.
    this.page.taps.settle();
    hint?.remove();
    if (!isThere) return;
    line.insertAdjacentElement(
      "afterend",
      createDiv({
        cls: "doms-friends-text doms-join-hint",
        text: "There's a recovery key in this vault. If it's yours, press “I already use Friends”.",
      }),
    );
  }

  private async hasStrangeKey(): Promise<boolean> {
    const found = await this.page.friends.foundKeys().catch(() => []);
    return found.some(({ isOurs }) => !isOurs);
  }

  /** Where the key that has just come is found, and they are asked about it. */
  private startOver(): void {
    this.page.restart({ screen: "welcome", ...withInvite(this.route.invite) });
  }

  /** Our own keys in the vault, unless there is an account here that needs none. */
  private async findKeys(): Promise<FoundKey[]> {
    const { friends } = this.page;
    const { client } = friends;
    try {
      const ours = (await friends.foundKeys()).filter(({ isOurs }) => isOurs);
      if (ours.length === 0) return [];
      await client.start();
      return ["ready", "restored"].includes(client.snapshot().account) ? [] : ours;
    } catch {
      return [];
    }
  }

  /** Gives back the last of its lines, for one that may have to go under it. */
  private renderHello(root: HTMLElement): HTMLElement {
    const line = (text: string) => root.createDiv({ cls: "doms-friends-text doms-join-line", text });
    line("See each other's workouts, cheer each other on, and keep the streak alive.");
    const last = line("Rehab and notes always stay with you.");
    const invited = invitedBy(this.route.invite);
    if (invited !== null) {
      root.createDiv({
        cls: "doms-friends-text",
        text: `Then you can add ${formatFriendId(invited)}.`,
      });
    }
    const seen = root.createEl("button", { cls: "doms-text-button", text: "What friends see" });
    seen.type = "button";
    this.page.taps.on(this, seen, () => {
      this.page.go({ screen: "seen" });
    });

    const slot = new ProblemSlot(this, this.page, root.createDiv());
    const next = button(root, "Let's go", "primary");
    this.page.taps.on(this, next, () => sayWhile(next, CHECKING, () => this.next(slot, "create")));
    const old = button(root, "I already use Friends");
    this.page.taps.on(this, old, () => sayWhile(old, CHECKING, () => this.next(slot, "restore")));
    return last;
  }

  private renderFound(root: HTMLElement, found: readonly FoundKey[]): void {
    for (const { key } of found) this.page.friends.askedAbout.add(key);
    // One without an ID never became an account, as far as anybody knows. It is not
    // brought up next to one that did, and is still offered in the box for the key.
    const made = found.filter(({ id }) => id !== null);
    const keys = made.length > 0 ? made : found;
    const only = keys.length === 1 ? keys[0] : undefined;
    const name = only ? displayName(only.name) : "";
    root.createDiv({
      cls: "doms-friends-text doms-join-line",
      text: !only
        ? "Found more than one recovery key. Which one is you?"
        : only.name === ""
          ? "Found your recovery key. Is this you?"
          : `Found your recovery key. Is this you, ${name}?`,
    });
    const slot = new ProblemSlot(this, this.page, root.createDiv());
    for (const found of keys) {
      const label = only ? "Connect this device" : `I'm ${whichOne(found, keys)}`;
      const connect = button(root, label, only ? "primary" : "plain");
      this.page.taps.on(this, connect, () =>
        sayWhile(connect, CHECKING, () => this.connect(slot, found)),
      );
    }
    // As easy to press as the other one. In a vault that two people use, the key
    // that was found is as likely to be the other one's.
    const other = button(root, "I'm somebody else");
    this.page.taps.on(this, other, () => {
      this.page.restart({
        screen: "welcome",
        isSomebodyElse: true,
        ...withInvite(this.route.invite),
      });
    });
  }

  private async connect(slot: ProblemSlot, found: FoundKey): Promise<void> {
    const able = await this.page.friends.client.checkDevice();
    slot.show(able.ok ? null : able.error, () => this.connect(slot, found));
    if (able.ok) this.page.go({ screen: "restore", found, ...withInvite(this.route.invite) });
  }

  /** The device is asked first, so a no costs nobody half an account. */
  private async next(slot: ProblemSlot, to: "create" | "restore"): Promise<void> {
    const { friends } = this.page;
    const { client } = friends;
    const { invite } = this.route;
    const again = () => this.next(slot, to);
    const able = await client.checkDevice();
    const ready = able.ok ? await client.start() : able;
    const { account, problem } = client.snapshot();
    // A key that has gone missing means there is an account to bring back.
    const error = ready.ok ? problem : ready.error;
    if (error && to === "restore" && bringsBack(error)) {
      this.page.go({ screen: "restore", ...withInvite(invite) });
      return;
    }
    // Before saying that the key is missing: it may have come by sync just now.
    if ((!error || bringsBack(error)) && (await hasNewKey(this.page))) {
      this.startOver();
      return;
    }
    slot.show(error, again);
    if (error) return;

    if (account === "restored") {
      await friends.turnOn();
      this.page.restart({ screen: "review", ...withInvite(invite) });
    } else if (account === "ready") {
      await friends.turnOn();
      this.page.restart(
        invite === undefined ? { screen: "home" } : { screen: "add", text: invite },
      );
    } else this.page.go({ screen: to, ...withInvite(invite) });
  }
}

/** Their name, and which one it is when two keys have the same. */
function whichOne({ name, id }: FoundKey, keys: readonly FoundKey[]): string {
  const shown = displayName(name);
  if (keys.filter((other) => displayName(other.name) === shown).length === 1) return shown;
  return `${shown} (${id === null ? "no ID yet" : formatFriendId(id).slice(-4)})`;
}

/** All of what goes out and what never does, with one of your own as the example. */
export class SeenScreen extends Screen {
  override onload(): void {
    const root = this.host.createDiv({ cls: "doms-friends-screen" });
    this.register(() => {
      root.detach();
    });
    screenHeader(this, root, this.page, "What friends see");
    const { friends } = this.page;
    // One of their own if there is one. A made up one is only an example.
    const example = displayText(friends.typedName() ?? "", MAX_EXAMPLE, "Garage day");
    const lists = root.createDiv({ cls: "doms-shared-lists" });
    const paintLists = () => {
      lists.empty();
      const { weights } = friends.client.snapshot().sharing;
      shareList(lists, "When you share a workout", "yes", [
        "Body parts and sets",
        `Names you typed, such as “${example}”`,
        "When you posted, and how long you trained",
        ...(weights ? ["Lift weights"] : []),
      ]);
      // These go out at every refresh, whatever the switch on a workout says.
      shareList(lists, "Friends always see", "yes", [
        "Your name and picture",
        "Your streak and best streak",
        "Workouts this month",
        "The last day you trained",
      ]);
      shareList(lists, "Stays on this device", "no", [
        "Rehab",
        "Notes",
        ...(weights ? [] : ["Lift weights"]),
      ]);
    };
    root.createDiv({
      cls: "doms-friends-text",
      text: "They can see how often you train. Rehab counts as a workout, but is never shown.",
    });

    // Counted by the server from what it handles anyway. Nothing here reports it.
    const totals = root.createDiv({
      cls: "doms-friends-text",
      text: "Our server counts daily totals, like how many posts were sent. Never who, or what. ",
    });
    totals.createEl("a", {
      text: "Privacy",
      attr: { href: PRIVACY_URL, target: "_blank", rel: "noopener" },
    });

    sharingRow(this, root, friends, {
      key: "weights",
      label: "Share lift weights",
      onChange: () => {
        paintLists();
        paintPreview();
      },
    });

    const preview = root.createDiv({ cls: "doms-preview" });
    let card: PostCard | null = null;
    const paintPreview = () => {
      if (card) this.removeChild(card);
      card = null;
      preview.empty();
      const shown = friends.preview();
      if (!shown) return;
      const { post, isLast } = shown;
      preview.createDiv({
        cls: "doms-field-label",
        text: isLast
          ? "Your last workout, as friends see it"
          : "One of your workouts, as friends see it",
      });
      card = this.addChild(
        new PostCard(preview, {
          post,
          author: friends.client.snapshot().me ?? NOBODY,
          me: "",
          now: Date.now(),
          taps: this.page.taps,
          full: true,
        }),
      );
    };
    paintLists();
    paintPreview();
  }
}

function shareList(
  parent: HTMLElement,
  title: string,
  mark: "yes" | "no",
  items: readonly string[],
): void {
  const section = parent.createDiv({ cls: `doms-shared doms-shared-${mark}` });
  section.createEl("h4", { cls: "doms-shared-title", text: title });
  const list = section.createEl("ul", { cls: "doms-shared-items" });
  for (const item of items) {
    const row = list.createEl("li", { cls: "doms-shared-item" });
    renderIcon(row, mark === "yes" ? "picked" : "remove");
    row.createSpan({ text: item });
  }
}

/** A name, a picture if you like, and your age. One press makes the rest. */
export class CreateScreen extends Screen {
  /**
   * The same one for every try on this screen, so that no try makes a second
   * account. Always made here and never taken from a note: anybody who can write in
   * the vault could have put a key of their own in that, and would then hold the key
   * to a new account in which everything looks right.
   */
  private key: string | null = null;
  /** They were shown the key, because there is no note to keep it in. */
  private isShown = false;
  /** They know that nobody can join right now, so the next press asks again. */
  private wasClosed = false;

  constructor(
    page: FriendsPage,
    host: HTMLElement,
    private readonly invite: string | undefined,
    /** The name in the note of a key whose account was never made. */
    private readonly unmade: string | null,
  ) {
    super(page, host);
  }

  override onload(): void {
    const root = this.host.createDiv({ cls: "doms-friends-screen doms-join" });
    this.register(() => {
      root.detach();
    });
    screenHeader(this, root, this.page, "Who are you?");
    if (this.unmade !== null) {
      root.createDiv({
        cls: "doms-friends-text",
        text: "So close! Let's finish your ID.",
      });
    }
    const { client } = this.page.friends;

    let picture: Uint8Array | null = null;
    let named: NameCheck = { ok: false, problem: "empty" };
    let oldEnough = false;

    const pictures = client.snapshot().closed.includes("pictures")
      ? null
      : this.addChild(
          new PictureField(this.page, root, {
            person: () => ({ ...NOBODY, name: named.ok ? named.name : "You", picture }),
            onChange: (chosen) => {
              picture = chosen;
              return Promise.resolve(null);
            },
          }),
        );

    const field = this.addChild(
      new NameField(root, {
        value: this.unmade ?? "",
        onInput: (check) => {
          named = check;
          paint();
          if (!picture) pictures?.refresh();
        },
        onEnter: () => {
          create.click();
        },
      }),
    );
    toggleRow(this, root, "I'm 16 or older", oldEnough, (on) => {
      oldEnough = on;
      paint();
    });
    const slot = new ProblemSlot(this, this.page, root.createDiv());
    const aside = root.createDiv({ cls: "doms-join-key" });
    const create = button(root, "Create my ID", "primary");
    function paint(): void {
      // Called once by the name field, before there is a button to paint.
      root.querySelector<HTMLButtonElement>(".doms-button-primary")?.toggleAttribute(
        "disabled",
        !named.ok || !oldEnough,
      );
    }
    if (field.check.ok) {
      named = field.check;
      pictures?.refresh();
    }
    paint();

    const make = async () => {
      const { check } = field;
      if (!check.ok || !oldEnough) return;
      slot.show(null);
      const error = await this.join({ name: check.name, picture }, aside);
      if (error) slot.show(error, () => sayWhile(create, MAKING, make), notJoinedCopy(error));
    };
    this.page.taps.on(this, create, () => sayWhile(create, MAKING, make));
  }

  /**
   * The key, then its note, then the account, so there is never an account whose
   * key is nowhere. Every try sees to the note again, in case it went missing since
   * the last one. Stopped for good in between, there is a note with a key that opens
   * nothing. That one is left where it is, and the next key gets a note of its own.
   */
  private async join(
    who: { name: string; picture: Uint8Array | null },
    aside: HTMLElement,
  ): Promise<FriendsError | null> {
    const { friends } = this.page;
    const { client, keys } = friends;
    // Before anything is written, for an ID that nobody can make today. Only once: it
    // is what the server said some time ago, and "Try again" is there to ask it.
    const isClosed = client.snapshot().closed.includes("signups");
    if (this.key === null && !this.wasClosed && isClosed) {
      this.wasClosed = true;
      return { code: "service_closed", part: "signups" };
    }
    // The note may have come by sync while they were typing.
    if (await hasNewKey(this.page, this.key ?? undefined)) {
      this.page.restart({ screen: "welcome", ...withInvite(this.invite) });
      return null;
    }
    if (this.key === null) {
      const made = await client.newRecoveryCode();
      if (!made.ok) return made.error;
      this.key = made.value;
    }
    const { key } = this;
    const savedAs = await keys.save(key, { name: who.name, id: null }).catch(() => null);
    if (savedAs === null && !this.isShown) {
      this.isShown = true;
      this.showKey(aside, key);
      return null;
    }

    const result = await client.signUp({ ...who, recoveryCode: key });
    if (!result.ok) return result.error;
    // Also when they have left for another tab meanwhile: they asked for it, and
    // friends can find them from now on.
    const { me } = client.snapshot();
    if (savedAs !== null && me) await keys.describe(key, me).catch(() => undefined);
    await friends.turnOn();
    this.page.restart({ screen: "joined", savedAs, ...withInvite(this.invite) });
    return null;
  }

  /** Only when the vault would not take it. Pressing "Create my ID" again goes on. */
  private showKey(aside: HTMLElement, key: string): void {
    aside.empty();
    aside.createDiv({
      cls: "doms-friends-text",
      text: "Your vault wouldn't save your recovery key. Copy it somewhere safe, then press “Create my ID” again.",
    });
    const box = aside.createDiv({ cls: "doms-recovery" });
    for (const group of key.split("-")) {
      box.createSpan({ cls: "doms-recovery-group", text: group });
    }
    const copy = button(aside, "");
    renderIcon(copy, "copy");
    copyButton(this, this.page.taps, copy, () => key);
  }
}

/** You're in. Now it needs somebody to train with. */
export class JoinedScreen extends Screen {
  constructor(
    page: FriendsPage,
    host: HTMLElement,
    private readonly route: Extract<Route, { screen: "joined" }>,
  ) {
    super(page, host);
  }

  override onload(): void {
    const root = this.host.createDiv({ cls: "doms-friends-screen doms-join" });
    this.register(() => {
      root.detach();
    });
    screenHeader(this, root, this.page, "You're in!");
    const { friends, taps } = this.page;
    const { me } = friends.client.snapshot();
    if (me) this.addChild(new IdCard(root, taps, me.id));
    const add = button(root, "Add a friend", "primary");
    taps.on(this, add, () => {
      const { invite } = this.route;
      this.page.go({ screen: "add", ...(invite === undefined ? {} : { text: invite }) });
    });
    const { savedAs } = this.route;
    const helps = "Your recovery key helps you get back in or connect another device.";
    root.createDiv({
      cls: "doms-friends-text",
      text:
        savedAs === null
          ? `${helps} It isn't in your vault, so hold on to your copy.`
          : `${helps} It's saved in the note “${savedAs}”, and you can copy it in settings.`,
    });
  }
}

const STEP_NAMES: Record<RestoreStep, string> = {
  account: "Finding your account",
  friends: "Getting your friends",
  device: "Setting up this device",
};

/** The whole key, on two lines. */
function recoveryField(root: HTMLElement): HTMLTextAreaElement {
  const field = root.createEl("label", { cls: "doms-field doms-field-code" });
  field.createSpan({ cls: "doms-field-label", text: "Recovery key" });
  return field.createEl("textarea", {
    cls: "doms-input doms-input-code",
    attr: {
      rows: "2",
      autocomplete: "off",
      autocapitalize: "characters",
      spellcheck: "false",
    },
  });
}

/** From the note of the account that is on this device, so nobody has to look for it. */
async function fillIn(page: FriendsPage, input: HTMLTextAreaElement): Promise<void> {
  const mine = await page.friends.myKeyNote().catch(() => null);
  if (mine?.is === "ours") fill(page, input, mine.key);
}

/** Never over something they have typed already. */
function fill({ friends }: FriendsPage, input: HTMLTextAreaElement, key: string): void {
  if (input.value !== "") return;
  friends.askedAbout.add(key);
  input.value = key;
  input.dispatchEvent(new Event("input"));
}

/**
 * For a phone that was lost or stolen. It takes the recovery key, because whoever
 * has the phone could press a button too. From the note it is filled in here.
 */
export class SignOutScreen extends Screen {
  override onload(): void {
    const root = this.host.createDiv({ cls: "doms-friends-screen" });
    this.register(() => {
      root.detach();
    });
    screenHeader(this, root, this.page, "Sign out other devices");
    for (const text of [
      "Nothing new will reach them, and nothing can be posted from them.",
      "What they have already loaded may stay on them. If your vault is on a phone you lost, so is your recovery key, and whoever has that can sign in again.",
    ]) {
      root.createDiv({ cls: "doms-friends-text", text });
    }
    const input = recoveryField(root);
    const slot = new ProblemSlot(this, this.page, root.createDiv());
    const out = button(root, "Sign them out", "danger");
    out.disabled = true;
    this.registerDomEvent(input, "input", () => {
      out.disabled = canonical(input.value) === "";
      slot.show(null);
    });
    void fillIn(this.page, input);
    const go = async () => {
      slot.show(null);
      const result = await this.page.friends.client.signOutOthers(input.value.trim());
      if (result.ok) this.page.back();
      else slot.show(result.error, go);
    };
    this.page.taps.on(this, out, go);
  }
}

/**
 * The way back in, on a new device or after a key was damaged. A second device is
 * added the same way.
 *
 * It takes several steps over a connection that may be bad. Whichever one fails,
 * the key is still in the box and trying again carries on from there. With a key
 * from a note it starts by itself: they pressed "Connect" already.
 */
export class RestoreScreen extends Screen {
  private steps: HTMLElement | null = null;
  /** The furthest it got, so a step that failed is still marked after it did. */
  private reached: RestoreStep | null = null;
  private finished = false;

  constructor(
    page: FriendsPage,
    host: HTMLElement,
    private readonly route: Extract<Route, { screen: "restore" }>,
  ) {
    super(page, host);
  }

  override onload(): void {
    const root = this.host.createDiv({ cls: "doms-friends-screen" });
    this.register(() => {
      root.detach();
    });
    screenHeader(this, root, this.page, "Bring Friends to this device");
    const hint = root.createDiv({ cls: "doms-friends-text" });
    hint.toggle(!this.route.found);
    hint.setText(
      "Pop in your recovery key. It's in the note “Friends recovery key” on your other device.",
    );
    const offers = root.createDiv({ cls: "doms-join-key" });
    const input = recoveryField(root);
    // Off to begin with. A second device is what most people are here for.
    let alone = false;
    const others = toggleRow(this, root, "Sign out my other devices", alone, (on) => {
      alone = on;
      slot.show(null);
    });
    root.createDiv({
      cls: "doms-friends-text",
      text: "For a phone you lost, or to make room for this one.",
    });
    this.steps = root.createDiv({ cls: "doms-restore-steps", attr: { role: "status" } });
    const slot = new ProblemSlot(this, this.page, root.createDiv());
    const restore = button(root, "Bring my friends back", "primary");
    restore.disabled = true;
    this.registerDomEvent(input, "input", () => {
      restore.disabled = canonical(input.value) === "";
      slot.show(null);
    });
    const go = async () => {
      slot.show(null);
      input.readOnly = true;
      const key = input.value.trim();
      const result = await this.page.friends.client.restore(key, { alone });
      input.readOnly = false;
      if (result.ok) await this.finish();
      else if (!this.finished) {
        // Its button does what the switch does, and tries again.
        const withoutOthers = () => {
          if (!alone) others.click();
          return go();
        };
        const { code } = result.error;
        const { found, invite } = this.route;
        if (code === "recovery_not_found" && found && (await this.wasNeverMade(found, key))) {
          // Saved, and then the account was never made. So that is what is left to do.
          this.page.restart({ screen: "create", unmade: found.name, ...withInvite(invite) });
        } else if (code === "keys_damaged") {
          // Never the usual words here: they ask for the key that was just used.
          if (alone) slot.show(result.error, go, errorCopy({ code: "unexpected" }));
          else slot.show(result.error, withoutOthers, LIST_UNREADABLE_COPY);
        } else slot.show(result.error, code === "too_many_devices" ? withoutOthers : go);
      }
    };
    this.page.taps.on(this, restore, go);
    const { found } = this.route;
    if (found) {
      fill(this.page, input, found.key);
      void go();
    } else {
      void this.offer(hint, offers, input);
      whenKeyNoteComes(this, this.page, async () => {
        if (input.value !== "" || this.page.friends.client.snapshot().me) return;
        if (await hasNewKey(this.page)) {
          const { invite } = this.route;
          this.page.restart({ screen: "welcome", isKnown: true, ...withInvite(invite) });
        }
        else await this.offer(hint, offers, input);
      });
    }

    const lost = button(root, "I don't have my key");
    this.page.taps.on(this, lost, () => {
      new Ask(this.page, {
        title: "Start again with a new ID?",
        body: [
          "Without the key, your old ID and its friends can't be brought back.",
          "You get a new ID, and your friends will need to add you again.",
        ],
        choices: [
          {
            label: "Start again",
            act: () => {
              this.page.restart({ screen: "create" });
            },
          },
        ],
      }).open();
    });
    this.update();
  }

  override update(): void {
    const { account, restoring } = this.page.friends.client.snapshot();
    // It can get there after its time was up and a problem was already shown.
    if (account === "restored") {
      void this.finish();
      return;
    }
    if (restoring) this.reached = restoring;
    const { steps, reached } = this;
    if (!steps || !reached) return;
    steps.empty();
    const at = RESTORE_STEPS.indexOf(reached);
    RESTORE_STEPS.forEach((step, index) => {
      const row = steps.createDiv({ cls: "doms-restore-step" });
      const state = index < at ? "done" : index === at ? "now" : "later";
      row.dataset.state = state;
      renderIcon(row, state === "done" ? "picked" : "waiting");
      row.createSpan({ text: STEP_NAMES[step] });
    });
  }

  /**
   * Saves the typing. The key of the account on this device, or else what lies in
   * the vault, with a word of warning: it may have been put there by somebody else,
   * and nothing starts by itself here.
   */
  private async offer(
    hint: HTMLElement,
    offers: HTMLElement,
    input: HTMLTextAreaElement,
  ): Promise<void> {
    const { friends } = this.page;
    if (friends.client.snapshot().me) {
      await fillIn(this.page, input);
      return;
    }
    const keys = await friends.foundKeys().catch(() => []);
    const [first] = keys;
    offers.empty();
    if (!first || input.value !== "") return;
    if (keys.length === 1) {
      hint.setText("This key was in your vault. Only use it if it's yours.");
      fill(this.page, input, first.key);
      return;
    }
    hint.setText("These keys were in your vault. Only use one if it's yours.");
    for (const found of keys) {
      const pick = button(offers, `I'm ${whichOne(found, keys)}`);
      this.page.taps.on(this, pick, () => {
        input.value = "";
        fill(this.page, input, found.key);
      });
    }
  }

  /**
   * Whether the key that was just refused is one that never had an account. Not when
   * another was typed over it, and not with an ID in the note, as that account was
   * deleted. With a second key in the vault that may be the living one, nobody is
   * sent on to a new account.
   */
  private async wasNeverMade(found: FoundKey, key: string): Promise<boolean> {
    if (found.id !== null || canonical(key) !== canonical(found.key)) return false;
    return (await this.page.friends.foundKeys().catch(() => [])).length === 1;
  }

  private async finish(): Promise<void> {
    if (this.finished) return;
    this.finished = true;
    const { friends } = this.page;
    const wasOff = !friends.on;
    await friends.turnOn();
    this.page.restart({ screen: "review", wasOff, ...withInvite(this.route.invite) });
  }
}
