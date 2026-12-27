import { svgEl } from "../../ui/svg";

const WEEKS_IN_YEAR = 52;
const CENTRE = 60;

/**
 * A year as a ring of 52 weeks, lit as far as the streak has got.
 *
 * It is what tells the milestones apart at a glance: 5 is a corner of it, 30 is
 * most of the way round, and 52 closes it.
 */
export function streakRing(parent: HTMLElement, weeks: number): void {
  const svg = svgEl(parent, "svg", {
    viewBox: "0 0 120 120",
    class: "doms-ring",
    "aria-hidden": "true",
  });
  for (let week = 0; week < WEEKS_IN_YEAR; week++) {
    const angle = (week / WEEKS_IN_YEAR) * 2 * Math.PI - Math.PI / 2;
    const at = (radius: number) => ({
      x: (CENTRE + radius * Math.cos(angle)).toFixed(2),
      y: (CENTRE + radius * Math.sin(angle)).toFixed(2),
    });
    const inner = at(46);
    const outer = at(57);
    svgEl(svg, "line", {
      x1: inner.x,
      y1: inner.y,
      x2: outer.x,
      y2: outer.y,
      class: week < weeks ? "doms-ring-week is-lit" : "doms-ring-week",
    });
  }
}
