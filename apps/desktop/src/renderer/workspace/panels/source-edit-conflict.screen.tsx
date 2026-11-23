import type { ScreenModule } from "../surfaces";
import { FramedSource } from "./source-screen-frame";
import { fixtures as editFixtures, open } from "./source/edit/conflict-fixtures";
import { sourceFixtureAddress, sourceFixtureTitle } from "./source/source-panel-fixtures";

export const surface = "source-edit-conflict";

/**
 * A refused save of the form (D47, frame 9f): another window saved the paper after the edit began;
 * nothing was saved and every typed value is still there, with "Recarregar e manter minhas
 * mudanças" and "Descartar minhas mudanças". `reload=click:[data-conflict-reload];wait:400` shows
 * the field changed on both sides ringed, "Na versão mais nova: …" under it, the other one with its
 * plain dot (9g).
 */
export const fixtures: ScreenModule["fixtures"] = editFixtures;

export function render() {
  open();
  return (
    <FramedSource surface={surface} address={sourceFixtureAddress} title={sourceFixtureTitle} />
  );
}
