import type { TopicShape } from "@app/domain";

import { firstImportShape, sampleShape } from "../shape-fixtures";

/**
 * A deep tree right after its first import (T233 round 3, the live deep library): areas with topics
 * and subtopics, every note new in the last 7 days, so every block of the Árvore shares one fill
 * step and its parts take their area's colour.
 */
export function deepFirstImportShape(): TopicShape {
  return firstImportShape(sampleShape());
}
