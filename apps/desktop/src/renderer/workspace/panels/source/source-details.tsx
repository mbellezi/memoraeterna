import { useState } from "react";

/**
 * The state of the History tab: the earlier document being read and whether its load is under way
 * or failed. It lives in the page, not in the tab, so it survives a switch of tabs.
 */
export function useSourceHistory(sourceItemId: string) {
  const [historical, setHistorical] = useState<{ title: string; markdown: string } | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  function open(documentId: string) {
    setLoading(true);
    setError(false);
    window.app.knowledge
      .getSourceDocument({ sourceItemId, documentId })
      .then(setHistorical)
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }
  return { historical, error, loading, open };
}
