import { Component } from "obsidian";
import { activityLabel } from "../../data/activities";
import type { Kind } from "../../data/catalogue";
import { muscleLabel } from "../../data/muscles";
import { MAX_SETS, type Picks } from "../../data/workout";
import { iconButton } from "../../ui/icon";
import { ActivityCard } from "./activity-card";
import { Stepper } from "./stepper";

export interface CountGridOptions {
  picks: Picks;
  /** The least a card without a goal can say. Zero, unless zero makes no sense. */
  min?: number;
  onChange: () => void;
  onRemove: (kind: Kind, id: string, label: string) => void;
  onAdd: () => void;
}

/**
 * What is being counted, as cards: the day's own body parts with their goals,
 * then whatever was picked by hand, then activities, then the way to add more.
 *
 * Every sheet that counts sets shows this and nothing else, so a custom workout,
 * a saved day and Push all work the way Push does.
 */
export class CountGrid extends Component {
  private root: HTMLElement | null = null;
  /** Owns the cards, so redrawing them is one removeChild. */
  private cards: Component | null = null;

  constructor(
    private readonly parent: HTMLElement,
    private readonly options: CountGridOptions,
  ) {
    super();
  }

  override onload(): void {
    this.root = this.parent.createDiv({ cls: "doms-sheet-list" });
    this.register(() => {
      this.root?.detach();
      this.root = null;
    });
    this.draw();
  }

  /** Call after something was picked or removed. Counting updates its own card. */
  draw(): void {
    const { root } = this;
    if (!root) return;
    if (this.cards) this.removeChild(this.cards);
    const cards = this.addChild(new Component());
    this.cards = cards;

    const { picks } = this.options;
    for (const id of Object.keys(picks.plan)) this.bodyPart(root, cards, id);
    for (const id of picks.extras) this.bodyPart(root, cards, id);
    for (const name of picks.names()) this.activity(root, cards, name);

    const add = iconButton(root, {
      icon: "add",
      label: "Add something else",
      cls: "doms-stepper-add",
    });
    cards.register(() => {
      add.detach();
    });
    cards.registerDomEvent(add, "click", () => {
      this.options.onAdd();
    });
  }

  /** Somewhere sensible for focus once the card that had it is gone. */
  focusAdd(): void {
    this.root?.querySelector<HTMLElement>(".doms-stepper-add")?.focus({ preventScroll: true });
  }

  private bodyPart(root: HTMLElement, cards: Component, id: string): void {
    const { picks, onChange, onRemove } = this.options;
    const goal = picks.isPlanned(id) ? (picks.plan[id] ?? 0) : null;
    cards.addChild(
      new Stepper(root, {
        label: muscleLabel(id),
        value: picks.amount("part", id),
        max: MAX_SETS,
        // No goal on anything added by hand: nothing asked for it, so there is
        // nothing to be short of. It can be taken off again instead.
        ...(goal === null
          ? {
              min: this.options.min ?? 0,
              onRemove: () => {
                onRemove("part", id, muscleLabel(id));
              },
            }
          : { goal }),
        onChange: (value) => {
          picks.set("part", id, value);
          onChange();
        },
      }),
    );
  }

  private activity(root: HTMLElement, cards: Component, name: string): void {
    const { picks, onChange, onRemove } = this.options;
    cards.addChild(
      new ActivityCard(root, {
        label: activityLabel(name),
        minutes: picks.amount("activity", name),
        onChange: (minutes) => {
          picks.set("activity", name, minutes);
          onChange();
        },
        onRemove: () => {
          onRemove("activity", name, activityLabel(name));
        },
      }),
    );
  }
}
