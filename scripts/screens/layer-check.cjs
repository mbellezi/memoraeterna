"use strict";
// The full-window check of the screens tool (FULLW round 3, H2). Whenever a shot is taken with a
// full-window layer open (`[data-full-window]`: every `.full` variant), the REAL page is read: the
// chart's main figure (the element a chart marks with `data-full-window-first`) must have a room of at
// least `minFigure` (its own box, and the box of every ancestor that clips it: a card collapsed to
// nothing fails, a figure scrolled out of view by a person who scrolled does not), and the part of it in
// view must not intersect the reading panel's box (the layer's `aside`). A layer whose figure
// collapsed, or whose panel prints over the card, fails the capture run at every width, in the harness's own way (a problem on the shot), instead of passing in silence.
// Kept free of Electron so the capture process (CommonJS) and the tests share the same code.

/** The smallest visible box a full window's main figure may have, in CSS px. */
const minFigure = { width: 240, height: 200 };

/**
 * The page-side reading, as the source of an expression: per open layer, the visible box of its main
 * figure (clipped by every ancestor that clips, up to the layer) and the box of its reading panel.
 */
const readLayersExpression = `(() => {
  const box = (rect) => ({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom });
  const visible = (element, layer) => {
    let rect = box(element.getBoundingClientRect());
    let room = { width: rect.right - rect.left, height: rect.bottom - rect.top };
    for (let parent = element.parentElement; parent && parent !== layer.parentElement; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (style.overflowX === "visible" && style.overflowY === "visible") continue;
      const clip = parent.getBoundingClientRect();
      room = { width: Math.min(room.width, clip.width), height: Math.min(room.height, clip.height) };
      rect = {
        left: Math.max(rect.left, clip.left),
        top: Math.max(rect.top, clip.top),
        right: Math.min(rect.right, clip.right),
        bottom: Math.min(rect.bottom, clip.bottom)
      };
    }
    return { rect, room };
  };
  return [...document.querySelectorAll("[data-full-window]")].map((layer) => {
    const figure = layer.querySelector("[data-full-window-first]");
    const aside = layer.querySelector("aside");
    const seen = figure ? visible(figure, layer) : null;
    return {
      label: layer.getAttribute("aria-label") || "",
      figure: seen ? seen.rect : null,
      room: seen ? seen.room : null,
      aside: aside ? box(aside.getBoundingClientRect()) : null
    };
  });
})()`;

const size = (rect) => ({ width: rect.right - rect.left, height: rect.bottom - rect.top });

/** How much two boxes overlap, as width and height of the common part (zero when they do not). */
function overlap(a, b) {
  return {
    width: Math.min(a.right, b.right) - Math.max(a.left, b.left),
    height: Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
  };
}

/** The problems of what `readLayersExpression` read, worded for the capture's list of problems. */
function layerProblems(readings, when) {
  const problems = [];
  for (const layer of readings) {
    const name = `the full window "${layer.label}"`;
    if (!layer.figure) {
      problems.push(`${name} has no main figure (data-full-window-first) ${when}`);
      continue;
    }
    const { width, height } = layer.room ?? size(layer.figure);
    if (width < minFigure.width || height < minFigure.height)
      problems.push(
        `${name}: the main figure is ${Math.round(width)}x${Math.round(height)} px, under ${minFigure.width}x${minFigure.height} ${when}`
      );
    if (layer.aside) {
      const common = overlap(layer.figure, layer.aside);
      if (common.width > 1 && common.height > 1)
        problems.push(
          `${name}: the main figure and the reading panel overlap by ${Math.round(common.width)}x${Math.round(common.height)} px ${when}`
        );
    }
  }
  return problems;
}

module.exports = { layerProblems, minFigure, readLayersExpression };
