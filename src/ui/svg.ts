/**
 * Inline SVG, built with plain DOM.
 *
 * Obsidian's createSvg helper is what put "Chart unavailable." under all three
 * lift charts while every check passed, because the headless stub implemented
 * the helper and the app did not behave the same way. Nothing here reaches for
 * it, so the checks exercise the calls production actually makes.
 *
 * The two places this plugin draws SVG (the lift charts and the celebration
 * burst) share it, because the second is the worse one to lose: it only fires
 * on a week you finished.
 */
export const SVG_NS = "http://www.w3.org/2000/svg";

/** Creates one SVG node, sets its attributes and appends it to `parent`. */
export function svgEl(
  parent: Element,
  tag: string,
  attrs: Record<string, string>,
): SVGElement {
  const el = document.createElementNS(SVG_NS, tag) as SVGElement;
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
  parent.appendChild(el);
  return el;
}

/** An SVG text node, appended only once its content is in place. */
export function svgText(
  parent: Element,
  attrs: Record<string, string>,
  text: string,
): SVGElement {
  const el = document.createElementNS(SVG_NS, "text") as SVGElement;
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
  el.appendChild(document.createTextNode(text));
  parent.appendChild(el);
  return el;
}
