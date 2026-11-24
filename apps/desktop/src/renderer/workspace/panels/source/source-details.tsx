import { useRef, useState } from "react";

/**
 * The state of the History tab: the earlier document being read and whether its load is under way
 * or failed. It lives in the page, not in the tab, so it survives a switch of tabs.
 *
 * T243: only the last version asked is shown: an answer to an earlier click that lands later is
 * dropped, so the text on screen is always the one its label (`documentId`) names.
 */
export function useSourceHistory(sourceItemId: string) {
  const [historical, setHistorical] = useState<{
    title: string;
    markdown: string;
    documentId: string;
  } | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const asked = useRef(0);
  function open(documentId: string) {
    asked.current += 1;
    const ask = asked.current;
    setLoading(true);
    setError(false);
    window.app.knowledge
      .getSourceDocument({ sourceItemId, documentId })
      .then((found) => {
        if (ask === asked.current) setHistorical({ ...found, documentId });
      })
      .catch(() => {
        if (ask === asked.current) setError(true);
      })
      .finally(() => {
        if (ask === asked.current) setLoading(false);
      });
  }
  return { historical, error, loading, open };
}
