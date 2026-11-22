import type { SourceRelationView } from "@app/domain";

type Endpoints = Pick<
  SourceRelationView,
  "sourceItemId" | "targetSourceItemId" | "sourceTitle" | "targetTitle"
>;

export function SourceReferenceBadge({ number, title }: { number: 1 | 2; title: string }) {
  const color =
    number === 1
      ? "border-accent bg-accent-soft text-accent"
      : "border-border-strong text-secondary-foreground";
  return (
    <span
      className={`mx-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full border px-0.5 align-baseline text-[10px] font-semibold leading-none ${color}`}
      title={title}
      aria-label={`${number}: ${title}`}
    >
      {number}
    </span>
  );
}

export function SourceRelationReferenceText({
  text,
  relation
}: {
  text: string;
  relation: Endpoints;
}) {
  return (
    <>
      {text.split(/(<source-ref id="[^"]+" \/>)/g).map((part, index) => {
        const id = /^<source-ref id="([^"]+)" \/>$/.exec(part)?.[1];
        if (id === relation.sourceItemId)
          return <SourceReferenceBadge key={index} number={1} title={relation.sourceTitle} />;
        if (id === relation.targetSourceItemId)
          return <SourceReferenceBadge key={index} number={2} title={relation.targetTitle} />;
        return part;
      })}
    </>
  );
}
