import type { MessageKey, Translator } from "@app/i18n";

const untitledTopic: MessageKey = "panelFrame.ribbon.untitled";

/** The crumbs of an object's place as one line of words: "Life sciences › Microbiology". */
export function PlaceText({
  t,
  path,
  className
}: {
  t: Translator;
  path: readonly { title: string }[];
  className?: string;
}) {
  if (path.length === 0)
    return <span className={className}>{t("panelFrame.ribbon.unsorted")}</span>;
  return (
    <span className={className}>
      {path.map((crumb, index) => (
        <span key={index}>
          {index > 0 ? (
            <span aria-hidden="true" className="px-1 text-muted-foreground">
              ›
            </span>
          ) : null}
          {crumb.title === "" ? <span className="italic">{t(untitledTopic)}</span> : crumb.title}
        </span>
      ))}
    </span>
  );
}
