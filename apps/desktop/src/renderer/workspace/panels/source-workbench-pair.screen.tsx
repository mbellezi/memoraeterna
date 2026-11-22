import { screenLocale } from "../screen-locale";
import type { ScreenModule } from "../surfaces";
import { FramedSource } from "./source-screen-frame";
import {
  bookDetail,
  chapterDetail,
  workbenchBookAddress,
  workbenchFixtures,
  workbenchPartAddress
} from "./source/source-workbench-fixtures";

export const surface = "source-workbench-pair";

const locale = screenLocale();

/**
 * Two Source panels side by side, the normal case of the workbench (T240): the book on the left,
 * its chapter 7 on the right. Each panel reads, draws and answers N¹ for itself; nothing on one page
 * is found through the other.
 */
export const fixtures: ScreenModule["fixtures"] = {
  success: workbenchFixtures({ locale, draft: true }),
  empty: workbenchFixtures({ locale, gone: true })
};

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
          address={workbenchPartAddress}
          title={chapterDetail(locale).title}
        />
      </div>
    </div>
  );
}
