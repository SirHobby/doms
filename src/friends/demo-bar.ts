import { Component } from "obsidian";
import { iconButton } from "../ui/icon";
import type { FriendsPage } from "../view/friends/page";
import { first } from "./feed";
import { BROKEN_KEY, OTHER_KEY, RECOVERY_CODE, type DemoClient, type Friendships, type Player } from "./demo-client";
import { GROUPS, type Demo, type Scenario } from "./demo-scenarios";
import { markOf } from "./key-mark";

const ALL: { id: string; scenario: Scenario }[] = Object.entries(GROUPS).flatMap(
  ([group, scenarios]) =>
    Object.entries(scenarios).map(([id, scenario]) => ({
      id: `${group}/${id}`,
      scenario,
    })),
);

const DEMO_KEYS = [RECOVERY_CODE, OTHER_KEY, BROKEN_KEY];

/** Outlives the page, which a scenario may close and open again. */
let current = "Everyday/everyday";

/**
 * The strip along the top of the Friends page in the demo build: a list of
 * everything there is to look at, and arrows to step through it in order.
 */
export class DemoBar extends Component {
  private select: HTMLSelectElement | null = null;
  private players: HTMLElement | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly page: FriendsPage,
    private readonly demo: Demo & { repair: () => void },
  ) {
    super();
  }

  override onload(): void {
    this.host.addClass("doms-demo");
    const bar = this.host.createDiv({ cls: "doms-demo-bar" });
    this.register(() => {
      this.host.detach();
    });
    bar.createSpan({ cls: "doms-demo-mark", text: "Demo" });
    const select = bar.createEl("select", {
      cls: "doms-demo-select dropdown",
      attr: { "aria-label": "What to look at" },
    });
    this.select = select;
    for (const [group, scenarios] of Object.entries(GROUPS)) {
      const list = select.createEl("optgroup", { attr: { label: group } });
      for (const [id, { label }] of Object.entries(scenarios)) {
        list.createEl("option", { text: label, attr: { value: `${group}/${id}` } });
      }
    }
    select.value = current;
    this.registerDomEvent(select, "change", () => {
      void this.go(select.value);
    });
    this.step(bar, "previous", -1);
    this.step(bar, "next", 1);
    this.players = this.host.createDiv();
    this.renderPlayers();
  }

  private step(bar: HTMLElement, icon: "previous" | "next", by: number): void {
    const el = iconButton(bar, { icon, label: `Demo: ${icon}`, cls: "doms-demo-step" });
    this.registerDomEvent(el, "click", () => {
      const at = ALL.findIndex(({ id }) => id === current);
      const next = ALL.find((_, index) => index === (at + by + ALL.length) % ALL.length);
      if (next) void this.go(next.id);
    });
  }

  private async go(id: string): Promise<void> {
    const found = ALL.find((entry) => entry.id === id);
    if (!found) return;
    current = id;
    if (this.select) this.select.value = id;
    const { plugin } = this.page;
    this.demo.repair();
    plugin.settings.friendsEnabled = found.scenario.off !== true;
    plugin.settings.friendsRepliesExplained = false;
    await plugin.persistSettings();
    plugin.friendsSwitched();
    await this.putNotes(found.scenario);
    const where = found.scenario.show(this.demo);
    if (where === "stats") {
      this.page.leave();
      // Leaving the feed marks everything as seen, this example too.
      found.scenario.show(this.demo);
    } else if (where === "week") void plugin.quickLog("push");
    // A copy: a page keeps in it which half of it was open.
    else this.page.restart({ ...where });
    this.renderPlayers();
    this.demo.client.shown++;
  }

  /** Only ever takes away what the demo wrote, which is known by its keys. */
  private async putNotes({ notes = [], areStrange = false }: Scenario): Promise<void> {
    const { plugin, friends } = this.page;
    const { vault } = plugin.app;
    friends.askedAbout.clear();
    plugin.settings.friendsKeys = {};
    for (const { file } of await friends.keys.all()) {
      const text = await vault.read(file);
      if (DEMO_KEYS.some((key) => text.includes(key))) await vault.delete(file);
    }
    for (const { key, name, id } of notes) await friends.keys.save(key, { name, id });
    // The account of an example, if it has one, was made with the key in its note.
    const mine = notes.find(({ key }) => key === RECOVERY_CODE);
    this.demo.client.learnKey(mine ? await markOf(mine.key) : null);
    if (!areStrange) return;
    plugin.settings.friendsKeys = {};
    await plugin.persistSettings();
  }

  /** For the example with three people: who you are, and who knows whom. */
  private renderPlayers(): void {
    const row = this.players;
    const { client } = this.demo;
    row?.empty();
    if (!row || !client.players) return;
    const { me, who } = client.players;
    row.addClass("doms-demo-players");
    const be = row.createEl("select", {
      cls: "doms-demo-select dropdown",
      attr: { "aria-label": "Who you are" },
    });
    for (const player of ["A", "B", "C"] as const) {
      be.createEl("option", { text: `You are ${player}`, attr: { value: player } });
    }
    be.value = me;
    this.registerDomEvent(be, "change", () => {
      this.play(client, be.value as Player, who);
    });
    const pairs = [["ab", "A and B"], ["ac", "A and C"], ["bc", "B and C"]] as const;
    for (const [pair, text] of pairs) {
      const label = row.createEl("label", { cls: "doms-demo-pair" });
      const box = label.createEl("input", { attr: { type: "checkbox" } });
      box.checked = who[pair];
      label.createSpan({ text });
      this.registerDomEvent(box, "change", () => {
        this.play(client, me, { ...who, [pair]: box.checked });
      });
    }
  }

  private play(client: DemoClient, me: Player, who: Friendships): void {
    client.play(me, who);
    this.renderPlayers();
    // The line over the reply box names who sees it, which depends on who you are.
    const post = first(client.snapshot().posts);
    if (post) this.page.restart({ screen: "post", id: post.id });
  }
}
