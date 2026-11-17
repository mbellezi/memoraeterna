import type { ScreenModule } from "../surfaces";
import { kind } from "./source.panel";
import { FramedSource } from "./source-screen-frame";
import {
  sourceFixtureAddress,
  sourceFixtureTitle,
  sourcePanelFixtures
} from "./source/source-panel-fixtures";

export const surface = kind;

export const fixtures: ScreenModule["fixtures"] = {
  success: sourcePanelFixtures(false),
  empty: sourcePanelFixtures(true)
};

/** The Source panel while its notes are written (the strip live, two notes from a division). */
export function render() {
  return (
    <FramedSource surface={surface} address={sourceFixtureAddress} title={sourceFixtureTitle} />
  );
}
