import { z } from "zod";

import { captureLimits } from "./config.js";

/**
 * What the injected extractor may hand back, checked before anything is built from it: the page
 * controls what runs in it only through the DOM, but the result still crosses a boundary (Zod on
 * every boundary). Strict (no unknown key) and bounded (every string and the metadata).
 */
export const extractedPageSchema = z
  .object({
    url: z.string().min(1).max(8_192),
    title: z.string().max(captureLimits.titleMaxChars),
    html: z.string().max(captureLimits.htmlMaxChars),
    textContent: z.string().max(captureLimits.textMaxChars),
    selection: z.string().max(captureLimits.textMaxChars),
    surroundingText: z.string().max(captureLimits.surroundingMaxChars).optional(),
    metadata: z
      .record(z.string().max(100), z.string().max(captureLimits.metadataValueMaxChars))
      .refine((record) => Object.keys(record).length <= 20, "too many metadata keys"),
    refused: z.enum(["too_large", "clobbered"]).optional(),
    selectionBlocked: z.boolean().optional(),
    iframes: z.number().int().min(0).max(1_000_000).optional()
  })
  .strict();
