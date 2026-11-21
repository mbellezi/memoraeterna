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

/**
 * The dash pattern of a suggested relation, in CSS pixels along the line (decision 29). A suggestion
 * is never told by colour alone: it is drawn dashed, and the legend and the list say so in words.
 * Here, not in `programs.ts`, so a legend can draw the same pattern without loading Sigma.
 */
export const graphDashPattern = { dash: 7, gap: 5 } as const;
