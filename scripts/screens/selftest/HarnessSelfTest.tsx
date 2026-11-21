/**
 * The harness's own surface (`--screen harness-selftest`): a small chart that reads whatever
 * fixture variant the run hands it, so the capture harness is proved end to end without waiting for
 * a visualization card. It is never part of a default run and is not a product surface: its words are
 * fixed English for a tool, and it is bundled only when asked for by id.
 *
 * What it gives the harness to check:
 * - any variant family: neighbours and panel draw a polar dial (kind by hue, glyph-free on purpose:
 *   the greyscale and colour-vision copies must differ from the base), topics draw bars, the others
 *   a list; a run with no variant draws its own default dataset, which also carries a transition
 *   with no reduced-motion guard, so `--reduced-motion` has something real to fail on;
 * - hover (`[data-dot]`), click (selects the dot, writes the readout), the keyboard cursor
 *   (arrows on `[data-testid="selftest-chart"]`) and focus;
 * - planted defects (`--plant render-throws|handler-throws`, read from `window.__screenPlants`): a throw
 *   after a timer and a throw in a click handler, so the harness can be shown to report both;
 * - `data-label-drift-px` on its root, a constant 0.00 because it draws no labels of its own.
 * The four states come from the fake `window.app`, as for every surface.
 */
import { useEffect, useState, type KeyboardEvent, type ReactElement } from "react";
import { createPortal } from "react-dom";

export interface SelfDot {
  id: string;
  kind: string;
  band: "high" | "medium" | "low";
  title: string;
}

export interface SelfData {
  /** The variant name, or null for the default dataset. */
  variant: string | null;
  family: string;
  dots: SelfDot[];
  bars: { name: string; value: number }[];
  lines: string[];
}

const stance: Readonly<Record<string, string>> = {
  supports: "var(--stance-supports)",
  extends: "var(--stance-extends)",
  exampleOf: "var(--stance-example-of)",
  dependsOn: "var(--stance-depends-on)",
  related: "var(--stance-related)",
  contradicts: "var(--stance-contradicts)"
};
const sectorOrder = ["supports", "extends", "exampleOf", "dependsOn", "related", "contradicts"];
const ringRadius = { high: 70, medium: 105, low: 140 } as const;

/** Dots on their band's ring, in kind sectors clockwise from 12 o'clock: a pure function of the data. */
export function dialLayout(dots: readonly SelfDot[]): { dot: SelfDot; x: number; y: number }[] {
  const byKind = sectorOrder.map((kind) => dots.filter((dot) => dot.kind === kind));
  const sector = (2 * Math.PI) / sectorOrder.length;
  return byKind.flatMap((list, kindIndex) =>
    list.map((dot, index) => {
      const angle = kindIndex * sector + ((index + 0.5) / list.length) * sector - Math.PI / 2;
      const radius = ringRadius[dot.band];
      return {
        dot,
        x: Math.round((170 + radius * Math.cos(angle)) * 100) / 100,
        y: Math.round((170 + radius * Math.sin(angle)) * 100) / 100
      };
    })
  );
}

export function HarnessSelfTest(): ReactElement {
  const [data, setData] = useState<SelfData | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [cursor, setCursor] = useState(0);

  const [boom, setBoom] = useState(false);
  const plants = (globalThis as { __screenPlants?: readonly string[] }).__screenPlants;
  const throwsLater = plants?.includes("render-throws") === true;

  // `--plant render-throws`: the surface renders, then a timer makes it throw while rendering.
  useEffect(() => {
    if (!throwsLater) return undefined;
    const timer = setTimeout(() => setBoom(true), 300);
    return () => clearTimeout(timer);
  }, [throwsLater]);
  if (boom) throw new Error("planted: the self-test threw while rendering");

  useEffect(() => {
    const app = (window as unknown as { app: unknown }).app as {
      selftest: { load(): Promise<SelfData> };
    };
    app.selftest.load().then(setData, () => setFailed(true));
  }, []);

  if (failed)
    return (
      <section data-surface="harness-selftest" data-state="error" className="p-4">
        <div role="alert">The harness self-test could not load its data.</div>
      </section>
    );
  if (data === null)
    return (
      <section
        data-surface="harness-selftest"
        data-state="loading"
        aria-busy="true"
        className="p-4"
      >
        <div role="status">Loading the self-test chart.</div>
      </section>
    );
  const empty = data.dots.length + data.bars.length + data.lines.length === 0;
  if (empty)
    return (
      <section data-surface="harness-selftest" data-state="empty" className="p-4">
        <p>Nothing to draw: the self-test dataset is empty.</p>
      </section>
    );

  const placed = dialLayout(data.dots);
  const shown = selected ?? hovered ?? placed[cursor]?.dot.id ?? null;
  const readout = placed.find(({ dot }) => dot.id === shown)?.dot;
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (placed.length === 0) return;
    if (event.key === "ArrowRight" || event.key === "ArrowDown")
      setCursor((value) => (value + 1) % placed.length);
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp")
      setCursor((value) => (value + placed.length - 1) % placed.length);
    else if (event.key === "Enter" || event.key === " ")
      setSelected(placed[cursor]?.dot.id ?? null);
    else return;
    event.preventDefault();
  };

  // `--plant motion-after-click`: selecting a dot opens a portal on the body that keeps a transition
  // (an inline !important beats the app's reduced-motion rule): motion that appears after a step, outside the stand.
  const motionPortal =
    plants?.includes("motion-after-click") && selected !== null
      ? createPortal(
          <div
            data-testid="selftest-portal"
            ref={(element) =>
              element?.style.setProperty(
                "transition",
                "background-color 160ms ease-out",
                "important"
              )
            }
          >
            Selected: motion that appeared after a click.
          </div>,
          document.body
        )
      : null;

  return (
    <section
      data-surface="harness-selftest"
      data-state="success"
      data-label-drift-px="0.00"
      data-variant-shown={data.variant ?? "default"}
      className="p-4 text-[var(--text-primary)]"
    >
      <style>{`
        .selftest-guarded{transition:background-color 160ms ease-out}
        @media (prefers-reduced-motion: reduce){.selftest-guarded{transition:none}}
        .selftest-unguarded{transition:background-color 160ms ease-out}
      `}</style>
      <p>
        <strong>Self-test</strong> · {data.variant ?? "default dataset"} · {data.family}
      </p>
      <div className="selftest-guarded" style={{ background: "var(--surface-raised)" }}>
        {placed.length > 0 ? (
          <div
            data-testid="selftest-chart"
            tabIndex={0}
            role="application"
            aria-label="Self-test dial"
            onKeyDown={onKey}
            className="inline-block rounded outline-offset-2 focus-visible:outline focus-visible:outline-2"
          >
            <svg width="340" height="340" viewBox="0 0 340 340" role="img" aria-label="Dial">
              {(["high", "medium", "low"] as const).map((band) => (
                <circle
                  key={band}
                  cx="170"
                  cy="170"
                  r={ringRadius[band]}
                  fill="none"
                  stroke="var(--border-strong)"
                />
              ))}
              {placed.map(({ dot, x, y }, index) => (
                <g key={dot.id}>
                  <circle
                    data-dot={String(index)}
                    cx={x}
                    cy={y}
                    r={data.dots.length > 24 ? 4 : 8}
                    fill={stance[dot.kind] ?? "var(--stance-related)"}
                    onMouseEnter={() => setHovered(dot.id)}
                    onMouseLeave={() => setHovered(null)}
                    onClick={() => {
                      // `--plant handler-throws`: a click handler that throws.
                      if (plants?.includes("handler-throws"))
                        throw new Error("planted: the self-test's click handler threw");
                      setSelected(dot.id);
                    }}
                  />
                  {dot.id === shown ? (
                    <circle
                      cx={x}
                      cy={y}
                      r={data.dots.length > 24 ? 8 : 12}
                      fill="none"
                      stroke="var(--accent)"
                      strokeWidth="2"
                    />
                  ) : null}
                </g>
              ))}
            </svg>
          </div>
        ) : null}
        {data.bars.length > 0 ? (
          <svg width="520" height={data.bars.length * 22 + 8} role="img" aria-label="Bars">
            {data.bars.map((bar, index) => (
              <g key={bar.name}>
                <rect
                  x="0"
                  y={index * 22 + 4}
                  width={Math.max(2, Math.round((bar.value / (data.bars[0]?.value || 1)) * 360))}
                  height="16"
                  fill="var(--viz-seq-3)"
                />
                <text x="368" y={index * 22 + 17} fontSize="12" fill="var(--text-primary)">
                  {bar.name} · {bar.value}
                </text>
              </g>
            ))}
          </svg>
        ) : null}
        {data.lines.length > 0 ? (
          <ul>
            {data.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : null}
        {data.variant === null ? (
          <p
            className="selftest-unguarded"
            data-testid="selftest-unguarded"
            // An inline `!important` beats the app's global reduced-motion rule: a real defect for the check to find.
            ref={(element) =>
              element?.style.setProperty(
                "transition",
                "background-color 160ms ease-out",
                "important"
              )
            }
          >
            Default dataset: this line keeps a transition under reduced motion.
          </p>
        ) : null}
      </div>
      {motionPortal}
      <p data-testid="selftest-readout" role="status">
        {readout ? `${readout.kind} · ${readout.band} · ${readout.title}` : "no selection"}
      </p>
    </section>
  );
}
