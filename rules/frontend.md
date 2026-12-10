# Frontend, accessibility and i18n

Load for renderer components, styles, themes, product copy, locales,
accessibility, visualizations or user-visible backend messages.

## Stack and structure

- The target information architecture (destinations, workspace zones, object
  pages) is described in `docs/plan.md`; destinations and panels open objects by ID or address, never by title.
- New code receives live updates through pushed events, not polling. Large lists
  and trees use bounded pages or virtualization. Background state is shown
  quietly (status indicators, drawers), never by blocking the reading surface.
- Destinations and panels that hold navigation, filters or scroll stay mounted while hidden, and every object panel shows its path ribbon. A hidden view loads nothing, holds no open modal and ignores history events; shown again it refreshes in place only when its key is unchanged and its last load succeeded, otherwise a failed load stays visible and retryable.
- A page resolves its links in one batch per revision and evidence-currency change; an opened note is read again. A refresh that found no change neither re-renders nor re-requests, and a failed resolution backs off.

## Visual language

- Use semantic design tokens only: `tokens.css` is the one source of colour, type,
  spacing, radius and motion values; controls, dialogs, meters and confirmations come from `components/ui`
  (no `window.confirm`; `scripts/contrast/ui-primitives-sources.test.ts`). New code adds no raw palette classes, hex
  colours or arbitrary font sizes (the quality ratchet only lets them decrease).
- Colour carries meaning (object type, relation kind, state; ordered quantities through `--viz-seq-*`, `--viz-cell-*`
  and `--viz-loss-*`; on the branch graph's note dots, topic) and is never the only signal: pair it with a glyph, icon
  or label. Receding marks step down the ink ranks, never a runtime opacity (a 0-or-1 fade is none; viz folders: no alpha form).
  The one exception, by the owner's request of 2026-12-10: the Grafo's whole-library views (the living graph,
  `components/graph/living/`, and its lens, `map/library/`) blend by alpha and recede by fading
  (`alphaBlendedFolders` in `scripts/contrast/contrast.ts`); everywhere else the ink ranks stand.
- Text meets WCAG AA contrast (4.5:1, glyphs, boundaries and large text 3:1) in light and dark; `npm run contrast`
  (part of `npm run check`) enforces it for every token pair and prints D21's one registered exception (the dial's
  13-40 leaders at 2:1) apart. Fields and buttons bound themselves with `--border-strong`, never `--border-subtle`.
  The graph and canvases read colours from tokens. In both contrast scans (journeys, `--contrast`) only two tags exempt an
  svg from the glyph bar: `data-contrast-drawing` on a chart's root (its `data-contrast-mark`s are judged by `--contrast` on
  what they are painted on and counted by the journeys; a mark tag outside a root exempts nothing) and `data-contrast-key` on a
  plain-shape swatch with words of its own outside aria-hidden. Carriers are pinned in `scripts/contrast/contrast-tags.test.ts`, counts exactly in `e2e/j-idle.ceilings.ts`, `scripts/screens/contrast-ceilings.json`.
- Inter (interface) and Source Serif 4 (reading surfaces) are bundled offline; no
  remote font or stylesheet is used. Motion is short and functional; durations
  are tokens, zero under `prefers-reduced-motion`.
- Themes: Dark (default, owner 2026-11-12), Light and System (follows the OS live). Check UI in DEV
  at the normal opening and minimum window sizes (never full screen), in both themes.

## Accessibility

- Icon-only or non-obvious controls have accessible names and tooltips.
- Everything is keyboard-operable; controls show keyboard focus, areas (panels, charts) draw no
  ring. Trees use one roving tab stop (arrows, Home, End); dialogs trap and restore focus and close
  with Escape.
- Hover cards and previews are non-modal: they also open on keyboard focus, close with
  Escape, never trap focus and never answer Cmd-W.
- Single-key shortcuts never fire while typing in inputs or editors, and app
  shortcuts do not collide with platform or editing conventions (no Cmd-. Cmd-E
  Cmd-I or Option-Arrow). The localized application menu owns them: Cmd-W closes
  the topmost dialog or panel, does nothing when nothing is open and never closes
  the window; Cmd-[ and Cmd-] follow the history, and so does a Backspace nothing else
  took (never in a field, a dialog or a menu). No move drops unsaved edits unasked.
  Cmd-Y, Cmd-Shift-N and Cmd-Option-N are workspace keymap keys read in the
  renderer until F7 adds their menu rows (D40, D43, D47).
- Canvas and WebGL views (graphs, icicles, maps) offer a text or table alternative. Live updates that matter are announced through live regions. Undo affordances stay visible long enough to use and are reachable by keyboard.
- Use the correct control for the data: toggles for booleans, selects for
  choices, tabs for views, numeric inputs or sliders for numbers.

## States and copy

- Every important view covers loading, empty, error and success states (plus
  partial or waiting states). Failures stay visible and retryable.
- Every persisted setting has a registry entry (section, label, help, keywords, default, reset, reader); a setting no code reads is removed.
- Every surface in `workspace/surfaces.ts` has a screen module with loading, empty, error and success states over a fake `window.app` (`npm run screens -- --check`).
- A surface never outgrows its page: its height chain is bounded (`flex-1`, `min-h-0`) and what is long scrolls inside it. The screens harness draws no scrollbar (one layout under every macOS setting) and fails a capture whose page overflows by more than 1 px, unless the surface is registered with a reason in `scrollingPages` (`scripts/screens/page-overflow.ts`: the specimen sheets only; the app's own screens never). A scroller that holds an absolutely positioned child (a screen-reader label) is `relative`, so the label never lengthens the window.
- Product copy speaks from the user's side: what is happening and what they can
  do. State-machine terms, raw IDs and UUIDs never appear in normal UI (Diagnostics).
- Cancelable work offers cancellation (destructive actions: `security-privacy.md`).
- Model-generated text is rendered as safe React nodes, never raw HTML.
  Reference tags resolve by canonical ID and render as safe links or badges;
  unknown references stay inert.

## Internationalization

- Never hardcode product copy in components, clients, menus, notifications, job
  statuses or user-visible backend errors. All copy goes through `@app/i18n`.
- Supported locales are `en` (fallback), `pt-BR`, `it`, `fr` and `es`. Add or
  update every locale in the same change and keep typed key parity.
- The content-generation language is separate from the interface language; both
  initially follow the supported OS locale with English fallback. `<html lang>`
  follows the interface language.
- Technical identifiers (protocol names, enum values, table names, routes) are
  not product copy unless displayed.
- The Obsidian plugin and the Chrome extension follow their host conventions.

## Visualizations

- Layout, positions and community assignments are presentation state, never
  canonical identity; layout physics runs in a renderer Web Worker. The living graph's pins (the notes
  the person left in place) are presentation state too, kept in browser storage, never in the library.
- Graph views show context around a focus and expand on demand instead of
  defaulting to a global hairball: the Map opens on the Grafo's "Globo 3D" (the owner, 2026-12-10)
  and then on the lens, scope and display the person left; the whole-library views are bounded by the
  read's limits (`relationsLibraryLimits`, the most connected first, the cut said in words) and by
  level of detail. A relation graph draws a suggestion (suggest band, not kept) dashed and softer than an applied
  or kept one, and an arrow only where the owner or a decider gave the direction.
- Every chart (the Grafo, its dial and the context panel's and Note page's, the Ramo, the Árvore, the Atlas) shows, while it is
  on screen, the same icon button that fills the app window (a layer inside it, never the OS full screen): at the top
  right of the outer card that carries its headline, and for the small dial at the right end of its links row (the Note
  page's, in the "Lista | Grafo" row) (`components/viz/full-window.tsx`). In the layer there is one exit, the layer's
  own, sticky at the window's top right: the icon, the words and the Esc key, in every state of the chart; the chart's
  corner button is not drawn there. Each such surface lists a `standing` `full` interaction in `workspace/surfaces.ts`,
  so every screens run opens its layer at both widths under the layer check. Esc asks the chart first (a
  selection, a step back), then closes, and never reaches the page beneath (`lib/page-layers.ts`, `isInsideLayer`); a
  navigation from inside closes the layer first and leaves the focus where it lands; a chart read again keeps the
  layer, a chart that goes away or another scope ends it with the focus on a stated root, never `body`. The app behind
  is inert (one counted registry, taken once per opening), toasts stay live and reachable by Tab after the layer's own
  controls, and the activity drawer closes while it stands.
- Renderers, workers, listeners and animation frames are disposed when a view
  unmounts; teardown is idempotent. They are rebuilt only when their data or
  mode changes, never because a parent passed a new callback.
