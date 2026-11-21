/* eslint-disable @typescript-eslint/no-require-imports -- Electron loads this file as CommonJS */
"use strict";
// Pixel work of the screens tool, kept free of Electron and of any image library so the capture
// process (CommonJS) and the tests (TypeScript, through createRequire) run the same code on raw
// 8-bit bitmaps. `capturePage().toBitmap()` gives BGRA on this platform; every function takes the
// channel order it should read.

/** sRGB 0-255 to linear light 0-1 (IEC 61966-2-1). */
const toLinear = new Float64Array(256);
for (let value = 0; value < 256; value += 1) {
  const c = value / 255;
  toLinear[value] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** Linear light 0-1 to sRGB 0-255 (rounded, clamped). */
function toSrgb(linear) {
  const clamped = linear <= 0 ? 0 : linear >= 1 ? 1 : linear;
  const c = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * clamped ** (1 / 2.4) - 0.055;
  return Math.round(c * 255);
}

function offsets(order) {
  if (order === "bgra") return { r: 2, g: 1, b: 0 };
  if (order === "rgba") return { r: 0, g: 1, b: 2 };
  throw new Error(`Unknown channel order ${order}`);
}

/**
 * Applies a 3x3 matrix (nine numbers, row-major) to every pixel in linear light and writes the sRGB
 * result back, in place. The vision filters are Machado 2009 matrices (severity 1) and the
 * luminance row for greyscale, all defined on linear RGB. Alpha is left alone.
 */
function applyMatrix(bitmap, matrix, order = "bgra") {
  if (matrix.length !== 9) throw new Error("A colour matrix has nine numbers");
  const { r, g, b } = offsets(order);
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8] = matrix;
  for (let at = 0; at + 3 < bitmap.length; at += 4) {
    const lr = toLinear[bitmap[at + r]];
    const lg = toLinear[bitmap[at + g]];
    const lb = toLinear[bitmap[at + b]];
    bitmap[at + r] = toSrgb(m0 * lr + m1 * lg + m2 * lb);
    bitmap[at + g] = toSrgb(m3 * lr + m4 * lg + m5 * lb);
    bitmap[at + b] = toSrgb(m6 * lr + m7 * lg + m8 * lb);
  }
  return bitmap;
}

/**
 * The first pixel (row-major) at which two bitmaps of the same width differ, or null when they are
 * byte-identical. A different length is a difference of its own (`reason: "size"`).
 */
function firstPixelDifference(a, b, width, order = "bgra") {
  if (a.length !== b.length)
    return {
      reason: "size",
      x: 0,
      y: 0,
      expected: null,
      actual: null,
      lengths: [a.length, b.length]
    };
  const { r, g, b: blue } = offsets(order);
  for (let at = 0; at < a.length; at += 1) {
    if (a[at] === b[at]) continue;
    const pixel = Math.floor(at / 4);
    const start = pixel * 4;
    const read = (bitmap) => [
      bitmap[start + r],
      bitmap[start + g],
      bitmap[start + blue],
      bitmap[start + 3]
    ];
    return {
      reason: "pixel",
      x: pixel % width,
      y: Math.floor(pixel / width),
      expected: read(a),
      actual: read(b)
    };
  }
  return null;
}

/** How many pixels differ (for a one-line summary beside the first place). */
function countPixelDifferences(a, b) {
  if (a.length !== b.length) return Math.max(a.length, b.length) / 4;
  let count = 0;
  for (let at = 0; at < a.length; at += 4)
    if (
      a[at] !== b[at] ||
      a[at + 1] !== b[at + 1] ||
      a[at + 2] !== b[at + 2] ||
      a[at + 3] !== b[at + 3]
    )
      count += 1;
  return count;
}

module.exports = { applyMatrix, firstPixelDifference, countPixelDifferences, toLinear, toSrgb };
