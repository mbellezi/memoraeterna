import { livingSceneConfig as config } from "./scene-config";

/**
 * The living graph's GLSL. Every mark reads its note's place from one float texture (x, y, z and
 * the note's eased strength in w), so a frame uploads that texture and nothing else: relations,
 * halos and the ring follow their notes without a per-relation write. The numbers are
 * `scene-config.ts`'s, written in when the programs are built; the CPU twins of these curves are in
 * `lod.ts` (picking and names use them), and a test holds both to the same numbers.
 *
 * Colours arrive as sRGB values (each area's from `livingAreaColours`, per vertex) and leave
 * unchanged (no colour-space conversion), so a dot drawn in `--graph-topic-1-ink` is that token on
 * the canvas `--surface-canvas`.
 */

const f = (value: number) => (Number.isInteger(value) ? `${value}.0` : `${value}`);

const common = /* glsl */ `
  uniform sampler2D uPositions;
  uniform float uTextureWidth;
  uniform float uPixelRatio;
  uniform float uNoteScale;
  uniform float uGlobe;
  uniform float uTargetDepth;
  uniform vec2 uBall;
  uniform vec2 uNear;
  uniform float uMinRadius;
  uniform float uDensity;
  uniform float uInside;

  // The CPU twin is lod.ts's nearFade: inside the globe what the camera nears fades out.
  float nearOf(float depth) {
    return mix(1.0, smoothstep(uNear.x, uNear.y, depth), uGlobe);
  }

  vec4 fetchNote(float index) {
    float row = floor(index / uTextureWidth);
    float column = index - row * uTextureWidth;
    return texelFetch(uPositions, ivec2(int(column), int(row)), 0);
  }

  // The CPU twin is lod.ts's depthFar (without the globe's share).
  float farRawOf(float depth) {
    float front = max(uBall.x - uBall.y, 0.0);
    return uBall.y > 0.0 ? smoothstep(front, front + 2.0 * uBall.y, depth) : 0.0;
  }

  float farOf(float depth) {
    return uGlobe * farRawOf(depth);
  }

  // The CPU twin is lod.ts's noteScreenRadius (with depthScale), the base × the density scale.
  float noteRadius(float base, float depth, float far) {
    float perspective = pow(max(uTargetDepth / max(depth, 1e-3), 1e-6), ${f(config.notes.zoomExponent)});
    float scale = clamp(uNoteScale * mix(1.0, perspective, uGlobe), ${f(config.notes.minScale)}, ${f(config.notes.maxScale)});
    float cue = mix(1.0, mix(${f(config.notes.nearGrow)}, ${f(config.notes.farShrink)}, far), uGlobe);
    // Inside the globe the notes are smaller lights: a starfield, never a carpet of discs.
    cue *= mix(1.0, ${f(config.notes.insideShrink)}, uInside);
    return clamp(base * uDensity * scale * cue, uMinRadius, ${f(config.notes.maxRadius)});
  }

  vec3 saturated(vec3 ink) {
    return ink / max(max(ink.r, max(ink.g, ink.b)), 1e-3);
  }
`;

const offscreen = "gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0;";

export const noteVertex = /* glsl */ `
  ${common}
  uniform float uHalo;
  attribute float aIndex;
  attribute float aBase;
  attribute vec3 aColour;
  attribute float aPinned;
  attribute float aSpot;
  varying vec3 vColour;
  varying float vRadius;
  varying float vSize;
  varying float vStrength;
  varying float vPinned;
  varying float vFar;
  varying float vNear;
  varying float vSoft;
  varying float vDash;

  void main() {
    vec4 note = fetchNote(aIndex);
    vec4 mv = modelViewMatrix * vec4(note.xyz, 1.0);
    float depth = -mv.z;
    float strength = note.w * nearOf(depth);
    if (strength < 0.002 || mv.z > -1e-3) { ${offscreen} return; }
    gl_Position = projectionMatrix * mv;
    float far = farOf(depth);
    float radius = noteRadius(aBase, depth, far);
    // A receded note is never a big disc (a foreground note in the globe while an area is in focus).
    float whole = smoothstep(0.15, 0.7, note.w);
    float recededMax = mix(${f(config.notes.recededMax)}, ${f(config.notes.maxRadius)}, whole);
    radius = min(radius * mix(${f(config.notes.recededShrink)}, 1.0, whole), recededMax);
    // A spotlight's note is a little larger.
    radius *= mix(1.0, ${f(config.notes.spotGrow)}, aSpot);
    // Inside the globe: what is very near or far from the eye is soft and quieter (depth of field).
    float R = uBall.y;
    float nearSoft = 1.0 - smoothstep(${f(config.notes.dofNear[0])} * R, ${f(config.notes.dofNear[1])} * R, depth);
    float farSoft = smoothstep(${f(config.notes.dofFar[0])} * R, ${f(config.notes.dofFar[1])} * R, depth);
    float soft = R > 0.0 ? uInside * max(nearSoft, farSoft) : 0.0;
    // The globe's depth: far notes fainter and softer, near ones whole and crisp.
    vSoft = max(soft, far * ${f(config.notes.farSoft)});
    vStrength = strength * mix(1.0, ${f(config.notes.dofAlpha)}, soft) * mix(1.0, ${f(config.notes.farAlpha)}, far);
    vFar = far;
    // The ball's near side: a little brighter (the globe's depth cue, with the size).
    vNear = uGlobe * (1.0 - uInside) * (1.0 - smoothstep(0.0, 0.5, farRawOf(depth)));
    vColour = aColour;
    float ringed = max(aPinned, aSpot);
    vPinned = ringed;
    // A pinned note's ring is dashed (a solid ring reads as "chosen"); a spotlight's stays whole.
    vDash = aPinned;
    vRadius = radius * uPixelRatio;
    float extent = uHalo > 0.5
      ? radius * ${f(config.notes.haloScale)}
      : radius + 1.5 + ringed * ${f(config.notes.pinGap + config.notes.pinWidth + 1)} + vSoft * radius * 0.6;
    vSize = 2.0 * extent * uPixelRatio;
    gl_PointSize = vSize;
  }
`;

export const noteFragment = /* glsl */ `
  uniform vec3 uCanvas;
  uniform vec3 uLabel;
  uniform float uDark;
  uniform float uPixelRatio;
  varying vec3 vColour;
  varying float vRadius;
  varying float vSize;
  varying float vStrength;
  varying float vPinned;
  varying float vFar;
  varying float vNear;
  varying float vSoft;
  varying float vDash;

  vec3 saturated(vec3 ink) {
    return ink / max(max(ink.r, max(ink.g, ink.b)), 1e-3);
  }

  void main() {
    vec2 offset = gl_PointCoord - 0.5;
    float d = length(offset) * vSize;
    float r = vRadius;
    float edge = mix(0.75, max(0.75, r * 0.6), vSoft);
    float coverage = 1.0 - smoothstep(r - edge, r + edge, d);
    // A pinned note wears a thin ring of the label ink a little outside its dot.
    float p0 = r + ${f(config.notes.pinGap)} * uPixelRatio;
    float p1 = p0 + ${f(config.notes.pinWidth)} * uPixelRatio;
    float pin = vPinned * smoothstep(p0 - 0.6, p0 + 0.4, d) * (1.0 - smoothstep(p1 - 0.4, p1 + 0.6, d));
    // The pinned note's ring in ${config.notes.pinDashes} dashes.
    float turn = fract(atan(offset.y, offset.x) / 6.2831853 * ${f(config.notes.pinDashes)});
    pin *= mix(1.0, smoothstep(0.05, 0.15, turn) * (1.0 - smoothstep(0.5, 0.6, turn)), step(0.5, vDash));
    if (coverage <= 0.0 && pin <= 0.0) discard;
    vec3 ink = vColour;
    // Dark: a small light, the ink at full chroma with a lighter core.
    vec3 dark = mix(ink, saturated(ink), ${f(config.notes.darkLift)});
    float core = 1.0 - smoothstep(0.0, r * 0.78, d);
    dark = mix(dark, uLabel, (${f(config.notes.coreLift)} + ${f(config.notes.nearLift)} * vNear) * core * core);
    // Light: ink on paper (darkened on the CPU), rimmed in the canvas so overlapping dots stay apart.
    float rimWidth = ${f(config.notes.lightRim)} * uPixelRatio;
    float rim = (1.0 - uDark) * smoothstep(r - rimWidth - 0.75, r - rimWidth + 0.25, d) * step(2.4 * uPixelRatio, r);
    vec3 colour = mix(mix(ink, uCanvas, rim), dark, uDark);
    // The globe's fog: the far side of the ball sinks toward the canvas.
    colour = mix(colour, uCanvas, vFar * mix(${f(config.notes.farDimLight)}, ${f(config.notes.farDim)}, uDark));
    float share = pin / max(pin + coverage, 1e-3);
    gl_FragColor = vec4(mix(colour, uLabel, share), max(coverage, pin) * vStrength);
  }
`;

export const haloFragment = /* glsl */ `
  uniform float uHaloGain;
  varying vec3 vColour;
  varying float vStrength;
  varying float vFar;

  vec3 saturated(vec3 ink) {
    return ink / max(max(ink.r, max(ink.g, ink.b)), 1e-3);
  }

  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d >= 1.0) discard;
    float glow = (exp(-5.5 * d * d) - exp(-5.5)) / (1.0 - exp(-5.5));
    float strength = glow * uHaloGain * vStrength * vStrength * (1.0 - 0.85 * vFar);
    gl_FragColor = vec4(saturated(vColour) * strength, strength);
  }
`;

export const relationVertex = /* glsl */ `
  ${common}
  uniform vec3 uStances[6];
  uniform vec3 uLabel;
  uniform vec3 uRestLight;
  uniform vec2 uViewport;
  uniform float uWidth;
  uniform float uHot;
  uniform float uAlpha;
  uniform float uDark;
  uniform float uChosen;
  uniform float uCurved;
  uniform float uCrossFloor;
  uniform float uCrossShow;
  attribute vec2 aCorner;
  attribute vec2 aEnds;
  attribute vec3 aColourA;
  attribute vec3 aColourB;
  attribute vec2 aBases;
  attribute vec3 aStyle;
  attribute vec2 aState;
  attribute float aGrow;
  attribute float aCurve;
  varying vec3 vColour;
  varying float vAlpha;
  varying float vAcross;
  varying float vHalf;
  varying float vAlong;
  varying float vSuggested;

  vec3 restInk(vec3 ink) {
    return uDark > 0.5 ? mix(mix(ink, saturated(ink), 0.55), uLabel, 0.16) : uRestLight;
  }

  void main() {
    float strength = uHot > 0.5 ? aState.y : aState.x;
    // At rest a relation between two ramos is drawn by the curved strip, every other by the quad.
    float bowed = uHot > 0.5 ? 0.0 : step(1e-4, abs(aCurve));
    if (abs(bowed - uCurved) > 0.5) { ${offscreen} return; }
    vec4 a = fetchNote(aEnds.x);
    vec4 b = fetchNote(aEnds.y);
    vec4 mva = modelViewMatrix * vec4(a.xyz, 1.0);
    vec4 mvb = modelViewMatrix * vec4(b.xyz, 1.0);
    if (strength < 0.003 || mva.z > -1e-3 || mvb.z > -1e-3) { ${offscreen} return; }
    vec4 ca = projectionMatrix * mva;
    vec4 cb = projectionMatrix * mvb;
    vec2 sa = (ca.xy / ca.w * 0.5 + 0.5) * uViewport;
    vec2 sb = (cb.xy / cb.w * 0.5 + 0.5) * uViewport;
    vec2 direction = sb - sa;
    float span = max(length(direction), 1e-4);
    direction /= span;
    vec2 normal = vec2(-direction.y, direction.x);
    float farA = farOf(-mva.z);
    float farB = farOf(-mvb.z);
    float t0 = 0.0;
    float t1 = 1.0;
    if (uHot > 0.5) {
      // The emphasised line stops outside the dots it joins.
      float ra = noteRadius(aBases.x, -mva.z, farA) * uPixelRatio + ${f(config.relations.hotInset)} * uPixelRatio;
      float rb = noteRadius(aBases.y, -mvb.z, farB) * uPixelRatio + ${f(config.relations.hotInset)} * uPixelRatio;
      if (aStyle.z != 0.0) {
        float arrow = ${f(config.relations.arrowLength)} * uPixelRatio;
        if (aStyle.z > 0.0) rb += arrow * 0.8; else ra += arrow * 0.8;
      }
      t0 = ra / span;
      t1 = 1.0 - rb / span;
      // The chosen note's relations grow outward from it as they arrive.
      if (aEnds.x == uChosen) t1 = mix(t0, t1, aGrow);
      else if (aEnds.y == uChosen) t0 = mix(t1, t0, aGrow);
      if (t1 <= t0 + 1e-4) { ${offscreen} return; }
    }
    float t = mix(t0, t1, aCorner.x);
    vec4 clip = mix(ca, cb, t);
    float halfWidth = 0.5 * uWidth * uPixelRatio;
    float extent = halfWidth + 1.0;
    // A bridge between two ramos bows to one side (a parabola, its height a share of its length, its
    // side fixed by the two ramos' order, so many between the same two read as one soft bundle).
    float bow = uCurved * clamp(aCurve * span, -${f(config.relations.bowMax)} * uPixelRatio, ${f(config.relations.bowMax)} * uPixelRatio);
    vec2 side = normal;
    if (uCurved > 0.5) {
      vec2 tangent = direction * span + normal * bow * 4.0 * (1.0 - 2.0 * t);
      side = normalize(vec2(-tangent.y, tangent.x));
    }
    vec2 offset = normal * bow * 4.0 * t * (1.0 - t) + side * aCorner.y * extent;
    clip.xy += offset / uViewport * 2.0 * clip.w;
    gl_Position = clip;
    vAcross = aCorner.y * extent;
    vHalf = halfWidth;
    vAlong = t * span;
    vSuggested = aStyle.y;
    float far = mix(farA, farB, aCorner.x);
    if (uHot > 0.5) {
      vColour = uStances[int(aStyle.x)];
      vAlpha = strength * mix(1.0, 0.7, far);
    } else {
      vColour = restInk(aCorner.x < 0.5 ? aColourA : aColourB);
      // The CPU twin is lod.ts's relationLengthFade.
      float lengthy = smoothstep(${f(config.relations.short)}, ${f(config.relations.long)}, span / uPixelRatio);
      float inner = uAlpha * mix(1.0, ${f(config.relations.longAlpha)}, lengthy);
      // A relation between two ramos (its ends in two colours, uCurved): never under its floor,
      // so the bridges between the ramos stay visible at the overview as quiet hairlines.
      float bridge = max(uAlpha * ${f(config.relations.crossShare)}, uCrossFloor)
        * mix(1.0, ${f(config.relations.crossLongAlpha)}, lengthy);
      // The bridges between ramos give way to their bundles at the overview ("bundles.ts").
      vAlpha = mix(inner, bridge * uCrossShow, uCurved) * strength
        * mix(1.0, ${f(config.relations.suggestedShare)}, aStyle.y)
        * mix(1.0, ${f(config.relations.farShare)}, far)
        * min(a.w, b.w) / max(max(a.w, b.w), 1e-3);
    }
    vAlpha *= nearOf(min(-mva.z, -mvb.z));
  }
`;

export const relationFragment = /* glsl */ `
  uniform float uDark;
  uniform float uHot;
  uniform float uPixelRatio;
  varying vec3 vColour;
  varying float vAlpha;
  varying float vAcross;
  varying float vHalf;
  varying float vAlong;
  varying float vSuggested;

  void main() {
    float coverage = clamp(vHalf + 0.5 - abs(vAcross), 0.0, 1.0);
    if (vSuggested > 0.5) {
      float dash = (uHot > 0.5 ? ${f(config.relations.hotDash)} : ${f(config.relations.dash)}) * uPixelRatio;
      float gap = (uHot > 0.5 ? ${f(config.relations.hotGap)} : ${f(config.relations.gap)}) * uPixelRatio;
      float phase = mod(vAlong, dash + gap);
      coverage *= smoothstep(0.0, 1.0, phase) * (1.0 - smoothstep(dash - 0.5, dash + 0.5, phase));
    }
    float alpha = vAlpha * coverage;
    if (alpha <= 0.002) discard;
    gl_FragColor = vec4(vColour, alpha);
  }
`;

/**
 * The bridges between ramos at the overview: one bowed arc per linked pair of ramos, laid out in
 * screen space by the scene (its ends at the two territories' near edges, CSS px, y down), a
 * gradient from one ramo's colour to the other's, dashed when it carries only suggestions.
 */
export const bundleVertex = /* glsl */ `
  uniform vec2 uViewport;
  uniform float uPixelRatio;
  attribute vec2 aCorner;
  attribute vec2 aFrom;
  attribute vec2 aTo;
  attribute vec3 aColourA;
  attribute vec3 aColourB;
  attribute float aWidth;
  attribute float aDash;
  attribute float aAlpha;
  varying vec3 vColour;
  varying float vAlpha;
  varying float vAcross;
  varying float vHalf;
  varying float vAlong;
  varying float vSuggested;

  void main() {
    if (aAlpha < 0.002) { ${offscreen} return; }
    vec2 a = vec2(aFrom.x, uViewport.y / uPixelRatio - aFrom.y) * uPixelRatio;
    vec2 b = vec2(aTo.x, uViewport.y / uPixelRatio - aTo.y) * uPixelRatio;
    vec2 d = b - a;
    float span = max(length(d), 1e-4);
    vec2 direction = d / span;
    vec2 normal = vec2(-direction.y, direction.x);
    float bow = clamp(${f(config.bundles.bow)} * span, 0.0, ${f(config.bundles.bowMax)} * uPixelRatio);
    float t = aCorner.x;
    vec2 tangent = d + normal * bow * 4.0 * (1.0 - 2.0 * t);
    vec2 side = normalize(vec2(-tangent.y, tangent.x));
    float halfWidth = 0.5 * aWidth * uPixelRatio;
    float extent = halfWidth + 1.0;
    vec2 point = a + d * t + normal * bow * 4.0 * t * (1.0 - t) + side * aCorner.y * extent;
    gl_Position = vec4(point / uViewport * 2.0 - 1.0, 0.0, 1.0);
    vColour = mix(aColourA, aColourB, smoothstep(0.15, 0.85, t));
    // Its ends taper in, so the arc reads as leaving one territory and reaching the other.
    vAlpha = aAlpha * smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.92, 1.0, t));
    vAcross = aCorner.y * extent;
    vHalf = halfWidth;
    vAlong = t * span;
    vSuggested = aDash;
  }
`;

export const bundleFragment = /* glsl */ `
  uniform float uPixelRatio;
  varying vec3 vColour;
  varying float vAlpha;
  varying float vAcross;
  varying float vHalf;
  varying float vAlong;
  varying float vSuggested;

  void main() {
    float coverage = clamp(vHalf + 0.5 - abs(vAcross), 0.0, 1.0);
    if (vSuggested > 0.5) {
      float dash = ${f(config.bundles.dash)} * uPixelRatio;
      float gap = ${f(config.bundles.gap)} * uPixelRatio;
      float phase = mod(vAlong, dash + gap);
      coverage *= smoothstep(0.0, 1.0, phase) * (1.0 - smoothstep(dash - 0.5, dash + 0.5, phase));
    }
    float alpha = vAlpha * coverage;
    if (alpha <= 0.002) discard;
    gl_FragColor = vec4(vColour, alpha);
  }
`;

export const arrowVertex = /* glsl */ `
  ${common}
  uniform vec3 uStances[6];
  uniform vec2 uViewport;
  attribute vec2 aCorner;
  attribute vec2 aEnds;
  attribute vec2 aBases;
  attribute vec3 aStyle;
  attribute vec2 aState;
  attribute float aGrow;
  varying vec3 vColour;
  varying float vAlpha;

  void main() {
    if (aStyle.z == 0.0 || aState.y < 0.003 || aGrow < 0.85) { ${offscreen} return; }
    // The tip stands at the end the arrow points to.
    vec4 tip = fetchNote(aStyle.z > 0.0 ? aEnds.y : aEnds.x);
    vec4 tail = fetchNote(aStyle.z > 0.0 ? aEnds.x : aEnds.y);
    float base = aStyle.z > 0.0 ? aBases.y : aBases.x;
    vec4 mvTip = modelViewMatrix * vec4(tip.xyz, 1.0);
    vec4 mvTail = modelViewMatrix * vec4(tail.xyz, 1.0);
    if (mvTip.z > -1e-3 || mvTail.z > -1e-3) { ${offscreen} return; }
    vec4 cTip = projectionMatrix * mvTip;
    vec4 cTail = projectionMatrix * mvTail;
    vec2 sTip = (cTip.xy / cTip.w * 0.5 + 0.5) * uViewport;
    vec2 sTail = (cTail.xy / cTail.w * 0.5 + 0.5) * uViewport;
    vec2 direction = sTip - sTail;
    float span = max(length(direction), 1e-4);
    direction /= span;
    vec2 normal = vec2(-direction.y, direction.x);
    float far = farOf(-mvTip.z);
    float inset = (noteRadius(base, -mvTip.z, far) + ${f(config.relations.hotInset)}) * uPixelRatio;
    float arrow = ${f(config.relations.arrowLength)} * uPixelRatio;
    if (span < inset * 2.0 + arrow) { ${offscreen} return; }
    vec2 point = sTip - direction * (inset + arrow * aCorner.x) + normal * aCorner.y * ${f(config.relations.arrowWidth / 2)} * uPixelRatio;
    gl_Position = vec4((point / uViewport * 2.0 - 1.0) * cTip.w, cTip.z, cTip.w);
    vColour = uStances[int(aStyle.x)];
    vAlpha = aState.y * smoothstep(0.85, 1.0, aGrow) * nearOf(min(-mvTip.z, -mvTail.z));
  }
`;

export const arrowFragment = /* glsl */ `
  varying vec3 vColour;
  varying float vAlpha;
  void main() {
    gl_FragColor = vec4(vColour, vAlpha);
  }
`;

export const ringVertex = /* glsl */ `
  ${common}
  attribute float aIndex;
  attribute float aBase;
  varying float vRadius;
  varying float vSize;

  void main() {
    vec4 note = fetchNote(aIndex);
    vec4 mv = modelViewMatrix * vec4(note.xyz, 1.0);
    if (mv.z > -1e-3) { ${offscreen} return; }
    gl_Position = projectionMatrix * mv;
    float radius = noteRadius(aBase, -mv.z, farOf(-mv.z));
    vRadius = radius * uPixelRatio;
    vSize = 2.0 * (radius + ${f(config.ring.gap + config.ring.width)} + 1.5) * uPixelRatio;
    gl_PointSize = vSize;
  }
`;

export const ringFragment = /* glsl */ `
  uniform vec3 uCanvas;
  uniform vec3 uAccent;
  uniform float uPixelRatio;
  uniform float uRingAlpha;
  varying float vRadius;
  varying float vSize;
  void main() {
    float d = length(gl_PointCoord - 0.5) * vSize;
    float inner = vRadius + ${f(config.ring.gap)} * uPixelRatio;
    float outer = inner + ${f(config.ring.width)} * uPixelRatio;
    float ring = smoothstep(inner - 0.75, inner + 0.25, d) * (1.0 - smoothstep(outer - 0.25, outer + 0.75, d));
    float gap = smoothstep(vRadius - 0.25, vRadius + 0.5, d) * (1.0 - smoothstep(inner - 0.75, inner + 0.25, d));
    float alpha = max(ring, gap) * uRingAlpha;
    if (alpha <= 0.002) discard;
    gl_FragColor = vec4(mix(uCanvas, uAccent, ring / max(ring + gap, 1e-3)), alpha);
  }
`;

/**
 * The ramos' territories, pass 1: each note a soft gaussian splat of its area's colour, summed into
 * a small half-float target (rgb: colour × weight, a: weight). The sum is a smooth field: a ramo's
 * notes merge into one territory with a soft, rounded edge (an iso-line of the field), a lone note
 * is a small patch. A second pass (`uStrengthPass`) sums the notes' emphasis the same way, so the
 * composite knows how strong each place is without the emphasis changing the territory's shape.
 */
export const territoryVertex = /* glsl */ `
  ${common}
  uniform float uSplat;
  uniform float uFieldScale;
  uniform vec2 uViewport;
  attribute float aIndex;
  attribute vec3 aColour;
  attribute float aTerritory;
  varying vec3 vColour;
  varying float vWeight;
  varying float vStrength;

  void main() {
    vec4 note = fetchNote(aIndex);
    vec4 mv = modelViewMatrix * vec4(note.xyz, 1.0);
    float depth = -mv.z;
    float near = nearOf(depth);
    if (aTerritory < 0.5 || note.w < 0.004 || near < 0.01 || mv.z > -1e-3) { ${offscreen} return; }
    gl_Position = projectionMatrix * mv;
    float far = farOf(depth);
    vWeight = near;
    vStrength = note.w * mix(1.0, ${f(config.territory.farShare)}, far);
    vColour = aColour;
    float radius = uSplat * projectionMatrix[1][1] * 0.5 * uViewport.y * uFieldScale / depth;
    gl_PointSize = clamp(2.0 * radius, 1.0, 1000.0);
  }
`;

export const territoryFragment = /* glsl */ `
  uniform float uStrengthPass;
  varying vec3 vColour;
  varying float vWeight;
  varying float vStrength;

  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d >= 1.0) discard;
    float g = (exp(-4.0 * d * d) - exp(-4.0)) / (1.0 - exp(-4.0)) * vWeight;
    gl_FragColor = uStrengthPass > 0.5 ? vec4(g * vStrength, 0.0, 0.0, 0.0) : vec4(vColour * g, g);
  }
`;

/** Pass 2: the field over the canvas, an even wash in each ramo's hue and a faint iso-line round it. */
export const territoryCompositeVertex = /* glsl */ `
  attribute vec2 aCorner;
  varying vec2 vUv;
  void main() {
    vUv = aCorner * 0.5 + 0.5;
    gl_Position = vec4(aCorner, 0.0, 1.0);
  }
`;

export const territoryCompositeFragment = /* glsl */ `
  uniform sampler2D uField;
  uniform sampler2D uStrength;
  uniform vec3 uCanvas;
  uniform float uWash;
  uniform float uContour;
  uniform float uDark;
  uniform float uUseStrength;
  /** The field's texel (uv) and the blur's reach in texels: the edge follows a smoothed field. */
  uniform vec2 uTexel;
  uniform float uBlur;
  varying vec2 vUv;

  vec3 saturated(vec3 ink) {
    return ink / max(max(ink.r, max(ink.g, ink.b)), 1e-3);
  }

  float fieldAt(vec2 offset) {
    return texture2D(uField, vUv + offset * uTexel * uBlur).a;
  }

  void main() {
    vec4 field = texture2D(uField, vUv);
    // The shape is the field smoothed over a disc (13 taps): a small gap between a few notes is
    // filled, so the edge never loops round a hole on a small library.
    float ring = fieldAt(vec2(1.0, 0.0)) + fieldAt(vec2(-1.0, 0.0)) + fieldAt(vec2(0.0, 1.0))
      + fieldAt(vec2(0.0, -1.0)) + fieldAt(vec2(0.707, 0.707)) + fieldAt(vec2(-0.707, 0.707))
      + fieldAt(vec2(0.707, -0.707)) + fieldAt(vec2(-0.707, -0.707));
    float inner = fieldAt(vec2(0.5, 0.0)) + fieldAt(vec2(-0.5, 0.0)) + fieldAt(vec2(0.0, 0.5))
      + fieldAt(vec2(0.0, -0.5));
    float a = (field.a * 2.0 + inner * 1.5 + ring) / 16.0;
    if (a < 0.02 || field.a < 1e-4) discard;
    vec3 hue = field.rgb / field.a;
    float strength = uUseStrength > 0.5 ? clamp(texture2D(uStrength, vUv).r / field.a, 0.0, 1.0) : 1.0;
    vec3 colour = uDark > 0.5 ? mix(hue, saturated(hue), 0.5) : hue;
    float body = smoothstep(${f(config.territory.edge[0])}, ${f(config.territory.edge[1])}, a);
    // Where a ramo is dense its territory glows a little more (bounded: never toward white).
    float glow = 1.0 + ${f(config.territory.coreGlow)} * smoothstep(1.5, 7.0, a);
    float wash = body * glow * uWash * strength;
    float w = max(fwidth(a), 1e-4);
    float level = ${f(config.territory.contourLevel)};
    float line = (1.0 - smoothstep(0.0, 1.5 * w, abs(a - level))) * uContour * strength;
    gl_FragColor = vec4(colour, min(1.0, wash + line));
  }
`;

/**
 * The globe's ramos as volumes, pass 1: each topic (and, broader and fainter, each ramo) a soft
 * gaussian billboard at the 3D middle of its notes, as large as their spread, facing the eye (a
 * gaussian cloud seen from anywhere projects to a gaussian disc). Summed into a small half-float
 * target: rgb colour × weight, a weight. The weights (`scene.ts`) carry the depth fog, the eye being
 * inside one, the emphasis and the morph's share.
 */
export const glowVertex = /* glsl */ `
  attribute vec2 aCorner;
  attribute vec3 aCentre;
  attribute float aRadius;
  attribute vec3 aGlowColour;
  attribute float aWeight;
  varying vec2 vCorner;
  varying vec3 vColour;
  varying float vWeight;

  void main() {
    vec4 mv = modelViewMatrix * vec4(aCentre, 1.0);
    if (aWeight < 0.002 || mv.z > -1e-3) { ${offscreen} return; }
    mv.xy += aCorner * aRadius;
    gl_Position = projectionMatrix * mv;
    vCorner = aCorner;
    vColour = aGlowColour;
    vWeight = aWeight;
  }
`;

export const glowFragment = /* glsl */ `
  uniform float uGlowPass;
  varying vec2 vCorner;
  varying vec3 vColour;
  varying float vWeight;

  void main() {
    float d2 = dot(vCorner, vCorner);
    if (d2 >= 1.0) discard;
    // The billboard's edge is three sigmas out: exp(-4.5 d²), its tail taken off so it ends at 0.
    float g = (exp(-4.5 * d2) - exp(-4.5)) / (1.0 - exp(-4.5)) * vWeight;
    // Pass 0: the hue, weighted by g² (the strongest cloud under a pixel leads); pass 1: the summed
    // weight (rgb, added) and its peak (alpha, max-blended).
    gl_FragColor = uGlowPass < 0.5 ? vec4(vColour * g * g, g * g) : vec4(g, 0.0, 0.0, g);
  }
`;

/**
 * Pass 2: the summed glow over the canvas. Its hue is the weighted mean of the glows under the pixel
 * (one ramo's own where it dominates), its alpha a capped curve of their sum (1 − e^(−k·a), times the
 * gain): however many overlap, the pixel tends to their colour, never to white. The ball's limb: the
 * glow keeps `1 − uLimb` at the ball's rim and is whole through its middle (the chord through a
 * ball), so the middle reads deeper than the edge without any drawn outline.
 */
export const glowCompositeFragment = /* glsl */ `
  uniform sampler2D uGlow;
  uniform sampler2D uGlowPeak;
  uniform vec3 uLabel;
  uniform float uDark;
  uniform float uGlowGain;
  uniform float uLimb;
  /** The ball on the drawing buffer: centre (device px, y up) and radius (device px). */
  uniform vec3 uBallScreen;
  varying vec2 vUv;

  vec3 saturated(vec3 ink) {
    return ink / max(max(ink.r, max(ink.g, ink.b)), 1e-3);
  }

  void main() {
    vec4 field = texture2D(uGlow, vUv);
    vec4 sums = texture2D(uGlowPeak, vUv);
    if (field.a < 1e-5 || sums.r < 0.002) discard;
    vec3 hue = field.rgb / field.a;
    float body = 1.0 - exp(-${f(config.glow.density)} * sums.r);
    // Where three or more clouds overlap evenly (their peak a third of their sum or less) the fog
    // thins, so the ball's middle never turns to a muddy mix.
    float purity = sums.a / max(sums.r, 1e-4);
    body *= mix(${f(config.glow.overlapFloor)}, 1.0, smoothstep(0.3, 0.6, purity));
    vec3 colour = uDark > 0.5 ? mix(hue, saturated(hue), ${f(config.glow.chroma)}) : hue;
    // The densest places glow a little lighter in the dark theme (bounded far short of white).
    colour = mix(colour, uLabel, ${f(config.glow.coreLift)} * body * body * uDark);
    float d = length(gl_FragCoord.xy - uBallScreen.xy) / max(uBallScreen.z, 1.0);
    float chord = sqrt(max(0.0, 1.0 - min(d * d, 1.0)));
    float limb = mix(1.0 - uLimb, 1.0, chord);
    gl_FragColor = vec4(colour, uGlowGain * body * limb);
  }
`;
