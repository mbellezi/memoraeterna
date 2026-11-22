import { screenLocale } from "../screen-locale";
import type { ScreenModule } from "../surfaces";
import { FramedSource } from "./source-screen-frame";
import { workbenchPairFixtures } from "./source/source-workbench-pair-fixtures";
import {
  bookDetail,
  chapterDetail,
  workbenchBookAddress,
  workbenchFirstAddress
} from "./source/source-workbench-fixtures";

export const surface = "source-workbench-pair";

const locale = screenLocale();

/**
 * Two Source panels side by side, the normal case of the workbench (T240): the book on the left
 * with no draft ("Escrever capítulo 6"), its first chapter on the right ("Anterior" unavailable).
 * Each panel reads, draws and answers N for itself; nothing on one page is found through the other.
 */
export const fixtures: ScreenModule["fixtures"] = workbenchPairFixtures(locale);

export function render() {
  return (
    <div className="flex h-full min-w-0">
      <div className="flex min-w-0 flex-1 *:min-w-0 *:flex-1">
        <FramedSource
          surface={surface}
          address={workbenchBookAddress}
          title={bookDetail(locale).title}
        />
      </div>
      <div className="flex min-w-0 flex-1 border-l border-border *:min-w-0 *:flex-1">
        <FramedSource
          surface={surface}
          address={workbenchFirstAddress}
          title={chapterDetail(locale, Date.now(), 1).title}
        />
      </div>
    </div>
  );
}
