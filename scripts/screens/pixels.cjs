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
 * byte-identical. A different length is a difference of its own (`reason: "size"`). An empty
 * bitmap is refused (it throws): two empty captures are not "identical", they are not captures.
 */
function firstPixelDifference(a, b, width, order = "bgra") {
  if (a.length === 0 || b.length === 0)
    throw new Error("cannot compare empty bitmaps: an empty capture is not a render");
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

/** Whether every pixel of the bitmap is the same colour (a blank page). An empty bitmap is flat. */
function isFlat(bitmap) {
  if (bitmap.length < 8) return true;
  for (let at = 4; at + 3 < bitmap.length; at += 4) {
    if (
      bitmap[at] !== bitmap[0] ||
      bitmap[at + 1] !== bitmap[1] ||
      bitmap[at + 2] !== bitmap[2] ||
      bitmap[at + 3] !== bitmap[3]
    )
      return false;
  }
  return true;
}

/**
 * What is wrong with a captured image, as sentences (empty when it is a capture): empty, not the
 * size of the job's window (width x height, times the device pixel ratio), a bitmap whose byte
 * count does not match its size, or one flat colour over the whole page (a blank root) unless the
 * surface says it expects that.
 */
function inspectCapture({ empty, size, bitmap, width, height, scale, expectsBlank }) {
  if (empty || !size || size.width === 0 || size.height === 0 || !bitmap || bitmap.length === 0)
    return ["the capture is empty"];
  const problems = [];
  const wantWidth = Math.round(width * scale);
  const wantHeight = Math.round(height * scale);
  if (size.width !== wantWidth || size.height !== wantHeight)
    problems.push(
      `the capture is ${size.width}x${size.height}, the job asked for ${wantWidth}x${wantHeight}`
    );
  if (bitmap.length !== size.width * size.height * 4)
    problems.push(`the bitmap is ${bitmap.length} bytes for a ${size.width}x${size.height} image`);
  else if (!expectsBlank && isFlat(bitmap))
    problems.push("the capture is one flat colour over the whole page (a blank root)");
  return problems;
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

/**
 * Two renders of one page that differ only by antialiasing (a rounded corner's edge pixels a colour
 * unit apart) are near-equal: every differing pixel within 1 per channel and at most 64 of them
 * (T213 round 6). Anything beyond is a real difference.
 */
const nearEqualMaxPixels = 64;
const nearEqualMaxDelta = 1;

/**
 * The determinism comparison: the first difference (`firstPixelDifference`), how many pixels differ,
 * the largest channel difference among them, and whether the two are near-equal (see above). A
 * different length is never near-equal.
 */
function comparePixels(a, b, width, order = "bgra") {
  const difference = firstPixelDifference(a, b, width, order);
  if (!difference) return { difference: null, count: 0, maxDelta: 0, nearEqual: false };
  if (difference.reason === "size")
    return { difference, count: countPixelDifferences(a, b), maxDelta: 255, nearEqual: false };
  let count = 0;
  let maxDelta = 0;
  for (let at = 0; at < a.length; at += 4) {
    let pixel = 0;
    for (let channel = 0; channel < 4; channel += 1)
      pixel = Math.max(pixel, Math.abs(a[at + channel] - b[at + channel]));
    if (pixel > 0) {
      count += 1;
      maxDelta = Math.max(maxDelta, pixel);
    }
  }
  return {
    difference,
    count,
    maxDelta,
    nearEqual: count <= nearEqualMaxPixels && maxDelta <= nearEqualMaxDelta
  };
}

module.exports = {
  applyMatrix,
  comparePixels,
  nearEqualMaxDelta,
  nearEqualMaxPixels,
  firstPixelDifference,
  countPixelDifferences,
  inspectCapture,
  isFlat,
  toLinear,
  toSrgb
};
