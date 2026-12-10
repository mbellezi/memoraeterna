import type { LivingForces } from "../../../../components/graph/living/contract";
import type { LivingDisplay } from "../../../../components/graph/living/types";

/**
 * The Grafo's whole-library views in numbers (F7, the owner's request of 2026-12-10: "Todos os
 * ramos" and "Globo 3D"): what the lens around the living graph reads, so no rule of the panel, the
 * read or the stored pins is a literal in a component (`RULES.md`; `library-config.test.ts` pins
 * them). The simulation's own numbers are the physics card's (`living/physics-config.ts`).
 */

/** The four forces the "Arranjo" group offers, each a slider over its part of `livingForcesSchema`. */
export type LibraryForce = Extract<
  keyof LivingForces,
  "repulsion" | "linkDistance" | "linkStrength" | "gravity"
>;

export interface LibrarySliderRange {
  min: number;
  max: number;
  step: number;
}

/**
 * `memora.map.library.pins.v1`, `memora.map.library.teach.v1` and `memora.map.library.display.v1`:
 * device-local layout keys, not settings (like `memora.workspace.v1`), versioned with their shape.
 */
const libraryStorageVersion = 1;

export const libraryConfig = {
  /** A burst of pushed changes settles this long before the library is read again in place. */
  rereadDelayMs: 1_000,
  /** A slider moved is handed to the simulation once the hand rests this long. */
  forcesDebounceMs: 80,
  /** The panel's search asks the app's engine for this many results at most (`searchOmniLimits.limitMax`). */
  searchLimit: 50,
  /** The key of the ramos shows this many rows; the rest wait behind "+ N ramos". */
  areaRowsShown: 6,
  /** A bridge's row in "Pontes entre ramos" shows the swatches of this many ramos it reaches, then "+N". */
  bridgeSwatches: 6,
  /** The teaching strip's steps (the gestures, then the ramos and Esc). */
  teachSteps: 2,
  /** A folded group opened is scrolled into the panel's view with this much air below it. */
  revealAirPx: 12,
  /** One step of the canvas's zoom (its buttons, `+` and `-`). */
  zoomStep: 1.5,
  /** Where the pins are kept, versioned: a new shape takes a new key and the old one is ignored. */
  pinStorageKey: `memora.map.library.pins.v${libraryStorageVersion}`,
  /** The most notes kept in place per mode; past it the oldest give way. */
  pinsPerModeMax: 5_000,
  /** Whether the canvas's first-time strip was put away, versioned like the pins. */
  teachStorageKey: `memora.map.library.teach.v${libraryStorageVersion}`,
  /** A list of "Atalhos" or of results shows this many notes at a time; "Mostrar mais" adds as many again. */
  findPageRows: 100,
  /** "Mais conectadas": this many notes. */
  hubCount: 25,
  /** "Novas": the notes made in the last this many days, one choice or the other. */
  recentDays: [7, 30] as const,
  /** "Conexões mínimas" offers up to the most a note has drawn, never past this. */
  minConnectionsCap: 20,
  /** A note is a bridge when it has relations to at least this many ramos other than its own. */
  bridgeMinAreas: 2,
  /**
   * A band laid over the canvas (the first-time strip, the globe's "inside" chip) is reserved with
   * this much air past it: the scene's fit keeps the picture out of it (`LivingGraph.setInsets`).
   */
  bandGapPx: 8,
  /** The hover card sits this far from the note's dot, and flips sides this near the canvas's edge. */
  hoverCard: { offsetPx: 16, flipPx: 260, topRoomPx: 72 },
  /** The "Exibição" group as the person left it, versioned like the pins (`library-display.ts`). */
  displayStorageKey: `memora.map.library.display.v${libraryStorageVersion}`,
  /** The scope of the Grafo the person used last (`relations`, `web` or `globe`). */
  scopeStorageKey: "memora.map.graph.scope",
  /** The sliders, inside `livingForcesSchema`'s ranges. */
  sliders: {
    repulsion: { min: 0, max: 400, step: 5 },
    linkDistance: { min: 4, max: 240, step: 2 },
    linkStrength: { min: 0, max: 2, step: 0.05 },
    gravity: { min: 0, max: 0.5, step: 0.01 }
  } satisfies Record<LibraryForce, LibrarySliderRange>
} as const;

/**
 * "Exibição": how the picture is drawn until the person says otherwise (the owner's choice of
 * 2026-12-10: names as the scene's, smaller notes, stronger lines), and each slider's range
 * (`LivingDisplay`). What the person leaves replaces it from then on (`library-display.ts`).
 */
export const libraryDisplayDefaults: LivingDisplay = {
  names: 1,
  noteSize: 0.7,
  relationStrength: 2,
  arrows: true
};

export type LibraryDisplaySlider = Exclude<keyof LivingDisplay, "arrows">;

export const libraryDisplaySliders: Readonly<Record<LibraryDisplaySlider, LibrarySliderRange>> = {
  names: { min: 0, max: 2, step: 0.1 },
  noteSize: { min: 0.5, max: 2, step: 0.1 },
  relationStrength: { min: 0.3, max: 2.5, step: 0.1 }
};

/** The order the "Arranjo" group lists its sliders in. */
export const libraryForces: readonly LibraryForce[] = [
  "repulsion",
  "linkDistance",
  "linkStrength",
  "gravity"
];
