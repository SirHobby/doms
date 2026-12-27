import { Component } from "obsidian";
import { daysBetween, formatShortDate } from "../../data/dates";
import type { LiftEntry, LiftSummary } from "../../data/lifts";
import { formatWeightValue } from "../../settings/units";
import { svgEl, svgText } from "../../ui/svg";

/**
 * Top set over time for one main lift, drawn as inline SVG.
 *
 * No chart library: community plugins ship one js file, and a line with a few
 * dozen points does not justify a dependency larger than the plugin. Everything
 * is drawn in `--doms-*` variables so it inherits the accent and reads in both
 * light and dark themes.
 */
export interface LiftChartOptions {
  summary: LiftSummary;
  /** Height of the plot area in px. The width fits the container. */
  height?: number;
}

/**
 * The chart is drawn in real pixels: the viewBox is set to the measured width
 * of the container, so one user unit is one CSS pixel.
 *
 * The alternative — a nominal viewBox stretched with preserveAspectRatio —
 * forces a choice between two bad outcomes. Uniform scaling makes the chart as
 * tall as it is wide, so on a desktop-width pane three lifts become a thousand
 * pixels of chart; non-uniform scaling fills the width but turns the point
 * markers into ellipses and stretches the axis labels. Measuring avoids both,
 * and the codebase already resizes this way (see AsciiTitle).
 */
const MIN_WIDTH = 200;
const DEFAULT_PLOT_HEIGHT = 110;

// Points are spaced across the full width, so a gutter keeps the outermost
// markers and their stroke from being sliced by the viewBox edge.
const SIDE_PAD = 6;
// Room above the plot for the max-value label, so it never sits on the line or on
// the marker of a best set at the left edge, which is 4.5px tall either way.
const TOP_PAD = 16;
// Below the baseline: the min-value label, then the date row underneath it.
const MIN_LABEL_GUTTER = 16;
const DATE_LABEL_GUTTER = 16;
const BOTTOM_PAD = MIN_LABEL_GUTTER + DATE_LABEL_GUTTER;

interface PlottedPoint {
  x: number;
  y: number;
  entry: LiftEntry;
}

export class LiftChart extends Component {
  private root: HTMLElement | null = null;
  private width = 0;

  constructor(
    private readonly parent: HTMLElement,
    private readonly options: LiftChartOptions,
  ) {
    super();
  }

  onload(): void {
    const root = this.parent.createDiv({ cls: "doms-lift-chart" });
    this.register(() => root.detach());
    this.root = root;

    // The panel shows a placeholder instead of mounting a chart at all for a
    // lift with no history, but stay inert rather than broken if this is ever
    // reached with nothing to plot anyway.
    if (this.options.summary.entries.length === 0) return;

    const observer = new ResizeObserver(() => this.draw());
    observer.observe(root);
    this.register(() => observer.disconnect());

    this.draw();
  }

  /** Redraws at the container's current width. Cheap: a few dozen points. */
  private draw(): void {
    const root = this.root;
    if (!root) return;

    const width = Math.max(MIN_WIDTH, Math.round(root.clientWidth));
    // Zero while the tab is still hidden; the observer fires again on reveal.
    if (root.clientWidth <= 0 || width === this.width) return;
    this.width = width;
    root.empty();

    const { entries } = this.options.summary;
    const plotHeight = this.options.height ?? DEFAULT_PLOT_HEIGHT;
    const baseline = TOP_PAD + plotHeight;
    const totalHeight = baseline + BOTTOM_PAD;

    const svg = svgEl(root, "svg", {
      class: "doms-lift-svg",
      viewBox: `0 0 ${width} ${totalHeight}`,
      width: String(width),
      height: String(totalHeight),
      focusable: "false",
      // Decorative: the numbers underneath carry the real information, same
      // division of labour as the celebration burst and the calendar fill.
      "aria-hidden": "true",
    });

    const { min, max } = range(entries);
    const points = layout(entries, width, plotHeight, min, max);

    // A single point has no line to draw and no direction to imply, so it
    // gets a lone marker and nothing else.
    if (points.length > 1) {
      svgEl(svg, "path", { class: "doms-lift-area", d: areaPath(points, baseline) });
      svgEl(svg, "path", { class: "doms-lift-line", d: linePath(points) });
    }

    const best = this.options.summary.best;
    for (const point of points) {
      const isBest = best > 0 && point.entry.topSet === best;
      svgEl(svg, "circle", {
        class: isBest ? "doms-lift-point doms-lift-point-best" : "doms-lift-point",
        cx: point.x.toFixed(1),
        cy: point.y.toFixed(1),
        r: isBest ? "4.5" : "3",
      });
    }

    this.renderYLabels(svg, min, max, baseline);
    this.renderXLabels(svg, entries, baseline, width);
  }

  private renderYLabels(
    svg: SVGElement,
    min: number,
    max: number,
    baseline: number,
  ): void {
    if (min === max) {
      // Every set at the same weight: one label, not two identical numbers
      // stacked either side of a flat line. Above the line, not struck through by it.
      label(svg, SIDE_PAD, (TOP_PAD + baseline) / 2 - 8, formatWeightValue(max), "start");
      return;
    }

    label(svg, SIDE_PAD, TOP_PAD - 8, formatWeightValue(max), "start");
    label(svg, SIDE_PAD, baseline + MIN_LABEL_GUTTER - 2, formatWeightValue(min), "start");
  }

  private renderXLabels(
    svg: SVGElement,
    entries: readonly LiftEntry[],
    baseline: number,
    width: number,
  ): void {
    const first = entries[0];
    const last = entries[entries.length - 1];
    const y = baseline + BOTTOM_PAD - 4;

    if (first.dateIso === last.dateIso) {
      // One entry, or several logged the same day (span of zero) — one date
      // to show, centred, rather than the same string printed twice.
      label(svg, width / 2, y, formatShortDate(first.date), "middle");
      return;
    }

    label(svg, SIDE_PAD, y, formatShortDate(first.date), "start");
    label(svg, width - SIDE_PAD, y, formatShortDate(last.date), "end");
  }
}

function range(entries: readonly LiftEntry[]): { min: number; max: number } {
  let min = entries[0].topSet;
  let max = entries[0].topSet;
  for (const entry of entries) {
    if (entry.topSet < min) min = entry.topSet;
    if (entry.topSet > max) max = entry.topSet;
  }
  return { min, max };
}

function layout(
  entries: readonly LiftEntry[],
  width: number,
  plotHeight: number,
  min: number,
  max: number,
): PlottedPoint[] {
  const first = entries[0];
  const last = entries[entries.length - 1];
  const span = daysBetween(first.date, last.date);
  const plotWidth = width - SIDE_PAD * 2;
  const valueRange = max - min;

  return entries.map((entry, index) => {
    // Points space by calendar date so a three week gap reads as a gap — but
    // a single entry, or several logged the same day, leave no date range to
    // divide by. Fall back to spreading by position instead.
    const t =
      span > 0
        ? daysBetween(first.date, entry.date) / span
        : entries.length > 1
          ? index / (entries.length - 1)
          : 0;
    const x = SIDE_PAD + plotWidth * t;

    // A flat history (every top set identical) has no range to plot against,
    // so the line sits in the middle rather than dividing by zero.
    const y =
      valueRange > 0
        ? TOP_PAD + plotHeight * (1 - (entry.topSet - min) / valueRange)
        : TOP_PAD + plotHeight / 2;

    return { x, y, entry };
  });
}

function linePath(points: readonly PlottedPoint[]): string {
  return points
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");
}

function areaPath(points: readonly PlottedPoint[], baseline: number): string {
  const first = points[0];
  const last = points[points.length - 1];
  return (
    `${linePath(points)} L${last.x.toFixed(1)},${baseline} ` +
    `L${first.x.toFixed(1)},${baseline} Z`
  );
}

/** One axis label, positioned by its anchor rather than by measured width. */
function label(
  svg: SVGElement,
  x: number,
  y: number,
  text: string,
  anchor: "start" | "middle" | "end",
): void {
  svgText(
    svg,
    {
      class: "doms-lift-axis-label",
      x: x.toFixed(1),
      y: y.toFixed(1),
      "text-anchor": anchor,
    },
    text,
  );
}
