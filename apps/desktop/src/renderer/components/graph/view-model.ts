export const graphTypography = {
  labelFont: "Inter, ui-sans-serif, system-ui, sans-serif",
  labelSize: 12,
  labelWeight: "500",
  edgeLabelFont: "Arial",
  edgeLabelSize: 14,
  edgeLabelWeight: "normal"
};

export function graphNodeSize(degree: number): number {
  return Math.min(13, 3.5 + Math.log2(degree + 1) * 1.8);
}

export function zoomCompensatedEdgeSize(cameraRatio: number, screenThickness = 1.8): number {
  return screenThickness * Math.sqrt(Math.max(0.0001, cameraRatio));
}

export const relationHitAreaScreenThickness = 10;

export function positionOverlayWithinViewport(
  anchor: { x: number; y: number },
  overlay: { width: number; height: number },
  viewport: { width: number; height: number },
  gap = 14,
  margin = 8
): { x: number; y: number } {
  const preferredX = anchor.x + gap;
  const preferredY = anchor.y + gap;
  const alternateX = anchor.x - gap - overlay.width;
  const alternateY = anchor.y - gap - overlay.height;
  const x = preferredX + overlay.width <= viewport.width - margin ? preferredX : alternateX;
  const y = preferredY + overlay.height <= viewport.height - margin ? preferredY : alternateY;
  return {
    x: Math.max(margin, Math.min(x, Math.max(margin, viewport.width - overlay.width - margin))),
    y: Math.max(margin, Math.min(y, Math.max(margin, viewport.height - overlay.height - margin)))
  };
}

/**
 * The dash pattern of a suggested relation, in CSS pixels along the line (decision 29). A suggestion
 * is never told by colour alone: it is drawn dashed, and the legend and the list say so in words.
 * Here, not in `programs.ts`, so a legend can draw the same pattern without loading Sigma.
 */
export const graphDashPattern = { dash: 7, gap: 5 } as const;
