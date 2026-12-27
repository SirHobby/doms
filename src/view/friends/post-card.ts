import { Component } from "obsidian";
import { formatLiftSets } from "../../data/lifts";
import type {
  FeedPost,
  FriendId,
  Highlight,
  Person,
  SharedWorkout,
} from "../../friends/client";
import { errorCopy } from "../../friends/error-copy";
import {
  byRegion,
  duration,
  facts,
  highlightText,
  postTime,
  streakText,
  timesEach,
  viewWorkout,
  whatWasHit,
  wholeNumber,
  YEAR_OF_WEEKS,
  type ActivityLine,
  type LiftLine,
  type PartLine,
  type Phrase,
  type WorkoutView,
} from "../../friends/feed";
import { displayMessage, displayName, setFriendText } from "../../friends/safe-text";
import { formatWeight, type WeightUnit } from "../../settings/units";
import { renderIcon, type ControlIcon } from "../../ui/icon";
import { activityIcon } from "./activity-icon";
import type { Taps } from "./page";
import { avatar, personName, REACHED_NOBODY, setPhrase } from "./parts";
import { quotePanel } from "./quote-panel";
import { ReactionBar } from "./reaction-bar";
import { streakRing } from "./streak-ring";

export interface PostCardOptions {
  post: FeedPost;
  author: Person;
  /** Set when somebody else here has the same name. */
  tag?: string | undefined;
  me: FriendId;
  now: number;
  taps: Taps;
  /** The post on a page of its own, with everything that was done. */
  full?: boolean;
  /** Each is left out where it would lead nowhere, as in a preview. */
  onAuthor?: (() => void) | undefined;
  onOpen?: (() => void) | undefined;
  onReact?: ((emoji: string | null) => Promise<void>) | undefined;
  onUpdate?: (() => Promise<void>) | undefined;
}

/**
 * Two short words at the very end stay on one line. The browser evens out a few
 * lines by itself, but in a long list it leaves the last word on its own.
 */
function keepEnd(line: Phrase): Phrase {
  const end = line.length - 1;
  return line.map((piece, index) =>
    index === end
      ? { ...piece, text: piece.text.replace(/ (\S{1,8}) (\S{1,6})$/u, " $1\u00a0$2") }
      : piece,
  );
}

/**
 * One post in the feed.
 *
 * Who and when, then what it was in large type, then the two or three numbers
 * that matter for that kind of thing. The breakdown waits for `full`, so a feed
 * of fifteen people stays something you can skim.
 */
export class PostCard extends Component {
  private root: HTMLElement | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly options: PostCardOptions,
  ) {
    super();
  }

  override onload(): void {
    const { post, onOpen, taps } = this.options;
    const root = this.host.createEl("article", { cls: "doms-post" });
    this.root = root;
    root.dataset.post = post.id;
    root.dataset.kind = post.body.kind;
    this.register(() => {
      root.detach();
    });

    if (post.body.kind === "removed") {
      this.renderRemoved(root);
      return;
    }
    this.renderHeader(root);

    // Everything between the author and the reactions opens the post, as one
    // button beside the others rather than a card with buttons inside a button.
    let body: HTMLElement;
    if (onOpen) {
      const open = root.createEl("button", { cls: "doms-post-body doms-post-open" });
      open.type = "button";
      taps.on(this, open, onOpen);
      body = open;
    } else {
      body = root.createDiv({ cls: "doms-post-body" });
    }
    this.renderBody(body);
    this.renderFooter(root);
  }

  private renderBody(body: HTMLElement): void {
    const { post, author } = this.options;
    switch (post.body.kind) {
      case "workout":
        this.renderWorkout(body, post.body.workout, post.body.highlight);
        break;
      case "streak":
        renderStreak(body, wholeNumber(post.body.weeks, 9999));
        break;
      case "quote":
        quotePanel(body, post.body.text, post.body.by ?? displayName(author.name));
        // A quote inside a button is not read out as the button's name.
        if (body.tagName === "BUTTON") {
          body.setAttribute("aria-label", `Quote: ${displayMessage(post.body.text)}`);
        }
        break;
      case "newer":
        this.renderNewer(body);
        break;
      case "unreadable": {
        const copy = errorCopy({ code: "post_unreadable" });
        body.dataset.code = "post_unreadable";
        body.createDiv({ cls: "doms-post-note", text: `${copy.title}. ${copy.detail}` });
        break;
      }
      case "removed":
        break;
    }
  }

  private renderHeader(root: HTMLElement): void {
    const { post, author, tag, now, onAuthor, taps } = this.options;
    const header = root.createDiv({ cls: "doms-post-header" });

    let who: HTMLElement;
    if (onAuthor) {
      const open = header.createEl("button", { cls: "doms-post-author" });
      open.type = "button";
      taps.on(this, open, onAuthor);
      who = open;
    } else {
      who = header.createDiv({ cls: "doms-post-author" });
    }
    avatar(this, who, author);
    const text = who.createSpan({ cls: "doms-post-who" });
    const line = text.createSpan({ cls: "doms-post-line" });
    personName(line, author, tag);
    if (post.body.kind === "quote") {
      line.createSpan({ cls: "doms-post-said", text: "shared a quote" });
    }

    const meta = text.createSpan({ cls: "doms-post-when" });
    if (post.delivery === "waiting") {
      renderIcon(meta, "waiting");
      meta.createSpan({ text: "Waiting to send" });
    } else if (post.delivery === "nobody") {
      meta.createSpan({ text: REACHED_NOBODY });
    } else {
      const icon = headerIcon(post);
      if (icon) renderIcon(meta, icon);
      const trained =
        post.body.kind === "workout" ? post.body.workout.day : undefined;
      meta.createSpan({ text: postTime(post.at, now, trained) });
    }

    if (post.isNew) {
      const dot = header.createSpan({ cls: "doms-post-new" });
      dot.setAttribute("role", "img");
      dot.setAttribute("aria-label", "New");
    }
  }

  private renderWorkout(
    body: HTMLElement,
    workout: SharedWorkout,
    highlight: Highlight | null,
  ): void {
    const view = viewWorkout(workout);
    if (this.root) this.root.dataset.layout = view.layout;
    setPhrase(body.createDiv({ cls: "doms-post-title" }), view.title);
    const line = whatWasHit(view);
    if (line.length > 0) setPhrase(body.createDiv({ cls: "doms-post-hit" }), keepEnd(line));

    const numbers = facts(view, workout.unit);
    if (numbers.length > 0) {
      const row = body.createDiv({ cls: "doms-post-facts" });
      for (const { label, value } of numbers) {
        const fact = row.createDiv({ cls: "doms-post-fact" });
        // An activity's name can be the label, and somebody may have typed it.
        setFriendText(fact.createDiv({ cls: "doms-post-fact-label" }), label);
        fact.createDiv({ cls: "doms-post-fact-value", text: value });
      }
    }
    if (highlight) renderHighlight(body, highlight, workout.unit);
    if (this.options.full) renderBreakdown(body, view, workout.unit);
  }

  private renderRemoved(root: HTMLElement): void {
    const { author, tag } = this.options;
    personName(root, author, tag);
    root.createSpan({ text: "removed a post" });
  }

  private renderNewer(body: HTMLElement): void {
    body.createDiv({
      cls: "doms-post-note",
      text: "Shared from a newer D.O.M.S. Update to see it.",
    });
    const { onUpdate, onOpen, taps } = this.options;
    // A button cannot hold another one, so it goes beside the body's.
    if (!onUpdate || onOpen || !this.root) return;
    const open = this.root.createEl("button", {
      cls: "doms-button",
      text: "Open the update",
    });
    open.type = "button";
    taps.on(this, open, onUpdate);
  }

  private renderFooter(root: HTMLElement): void {
    const { post, me, taps, onReact, onOpen } = this.options;
    const { kind } = post.body;
    // Nobody has seen it yet, or there is nothing to react to.
    if (post.delivery === "waiting" || kind === "newer" || kind === "unreadable") return;
    if (!onReact) return;

    const footer = root.createDiv({ cls: "doms-post-footer" });
    const reactions = footer.createDiv({ cls: "doms-post-reactions" });
    this.addChild(
      new ReactionBar(reactions, root, { reactions: post.reactions, me, taps, onReact }),
    );
    if (!onOpen) return;
    const count = post.replies.length;
    const replies = footer.createEl("button", { cls: "doms-post-control doms-post-replies" });
    replies.type = "button";
    replies.setAttribute(
      "aria-label",
      count === 0 ? "Reply" : `${count} ${count === 1 ? "reply" : "replies"}`,
    );
    renderIcon(replies, "replies");
    if (count > 0) replies.createSpan({ text: String(count) });
    taps.on(this, replies, onOpen);
  }
}

function headerIcon(post: FeedPost): ControlIcon | null {
  switch (post.body.kind) {
    case "workout": {
      const { activities, totalSets } = viewWorkout(post.body.workout);
      const [only] = activities.map(({ name }) => name);
      return totalSets > 0 && activities.length !== 1 ? "log" : activityIcon(only);
    }
    case "streak":
      return "streak";
    case "quote":
    case "removed":
    case "newer":
    case "unreadable":
      return null;
  }
}

// --- celebrating ------------------------------------------------------------

const HIGHLIGHT_ICONS: Record<Exclude<Highlight["kind"], "streak">, ControlIcon> = {
  first: "first",
  record: "record",
  week: "week",
};

function renderHighlight(
  body: HTMLElement,
  highlight: Highlight,
  unit: WeightUnit,
): void {
  const strip = body.createDiv({ cls: "doms-post-strip" });
  strip.dataset.highlight = highlight.kind;
  if (highlight.kind === "streak") {
    dial(strip, wholeNumber(highlight.weeks, 9999), "doms-dial-small");
  } else {
    renderIcon(strip, HIGHLIGHT_ICONS[highlight.kind], "doms-post-strip-icon");
  }
  strip.createSpan({ text: highlightText(highlight, unit) });
}

/** The number of weeks inside a ring of the year. */
function dial(parent: HTMLElement, weeks: number, cls = ""): void {
  const el = parent.createDiv({ cls: `doms-dial ${cls}`.trim() });
  streakRing(el, weeks);
  el.createSpan({ cls: "doms-dial-value", text: String(weeks) });
}

/** One flame for each step reached on the way to a year, then a trophy. */
const STEPS = [5, 10, 20, 30, 40];

function renderStreak(body: HTMLElement, weeks: number): void {
  body.addClass("doms-post-streak");
  body.toggleClass("is-year", weeks >= YEAR_OF_WEEKS);
  body.dataset.weeks = String(weeks);
  dial(body, weeks);
  const text = body.createDiv({ cls: "doms-post-streak-text" });
  text.createDiv({ cls: "doms-post-title", text: streakText(weeks) });
  const marks = text.createDiv({ cls: "doms-post-marks" });
  if (weeks >= YEAR_OF_WEEKS) renderIcon(marks, "year");
  else {
    for (const step of STEPS) if (weeks >= step) renderIcon(marks, "streak");
  }
}

// --- everything that was done -----------------------------------------------

/** Drawn differently for each kind of workout, because they are read differently. */
function renderBreakdown(
  body: HTMLElement,
  view: WorkoutView,
  unit: WeightUnit,
): void {
  switch (view.layout) {
    case "plan":
      renderBars(body, view.parts);
      break;
    case "lifts":
      renderLifts(body, view.lifts, unit);
      renderTable(body, view.parts);
      break;
    case "mixed":
      renderActivities(body, view.activities);
      renderLifts(body, view.lifts, unit);
      renderTable(body, view.parts);
      break;
    case "activities":
      if (!timesEach(view)) renderActivities(body, view.activities);
      break;
    case "custom":
      renderTable(body, view.parts);
      break;
    case "long":
      renderLifts(body, view.lifts, unit);
      renderRegions(body, view.parts);
      break;
    // The numbers above are already all there is.
    case "single":
    case "cardio":
    case "activity":
      break;
  }
}

function setCount(sets: number): string {
  return `${sets} ${sets === 1 ? "set" : "sets"}`;
}

/** A planned day, as bars like the ones on Stats. */
function renderBars(body: HTMLElement, parts: readonly PartLine[]): void {
  const most = Math.max(...parts.map((part) => part.sets));
  const list = body.createDiv({ cls: "doms-post-bars" });
  for (const part of parts) {
    setFriendText(list.createSpan({ cls: "doms-post-part" }), part.label);
    const track = list.createSpan({ cls: "doms-post-track" });
    const fill = track.createSpan({ cls: "doms-post-fill" });
    fill.style.width = `${Math.round((part.sets / most) * 100)}%`;
    list.createSpan({ cls: "doms-post-sets", text: String(part.sets) });
  }
}

/** What was done, and for how long if anybody was counting. */
function renderActivities(body: HTMLElement, activities: readonly ActivityLine[]): void {
  const list = body.createDiv({ cls: "doms-post-table" });
  for (const { name, minutes } of activities) {
    const row = list.createDiv({ cls: "doms-post-row" });
    setFriendText(row.createSpan({ cls: "doms-post-part" }), name);
    row.createSpan({
      cls: "doms-post-sets",
      text: minutes > 0 ? duration(minutes) : "",
    });
  }
}

function renderTable(body: HTMLElement, parts: readonly PartLine[]): void {
  if (parts.length === 0) return;
  const list = body.createDiv({ cls: "doms-post-table" });
  for (const part of parts) {
    const row = list.createDiv({ cls: "doms-post-row" });
    setFriendText(row.createSpan({ cls: "doms-post-part" }), part.label);
    row.createSpan({ cls: "doms-post-sets", text: String(part.sets) });
  }
}

function renderLifts(
  body: HTMLElement,
  lifts: readonly LiftLine[],
  unit: WeightUnit,
): void {
  if (lifts.length === 0) return;
  const list = body.createDiv({ cls: "doms-post-lifts" });
  for (const lift of lifts) {
    const row = list.createDiv({ cls: "doms-post-lift" });
    row.createSpan({ cls: "doms-post-part", text: lift.name });
    const weighed = lift.top > 0;
    row.createSpan({
      cls: "doms-post-sets",
      text: weighed ? formatWeight(lift.top, unit) : setCount(lift.sets),
    });
    if (weighed) {
      row.createDiv({
        cls: "doms-post-lift-sets",
        text: formatLiftSets(lift.weights, unit),
      });
    }
  }
}

/** Past a dozen parts, a list of them is a wall. Regions can be read. */
function renderRegions(body: HTMLElement, parts: readonly PartLine[]): void {
  const list = body.createDiv({ cls: "doms-post-regions" });
  for (const region of byRegion(parts)) {
    const section = list.createDiv({ cls: "doms-post-region" });
    const head = section.createDiv({ cls: "doms-post-row doms-post-region-head" });
    head.createSpan({ text: region.label });
    head.createSpan({ text: setCount(region.sets) });
    renderTable(section, region.parts);
  }
}
