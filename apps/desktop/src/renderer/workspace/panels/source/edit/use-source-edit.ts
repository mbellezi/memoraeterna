import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { MessageKey } from "@app/i18n";

import type {
  DesktopApi,
  EnrichmentCandidate,
  SourceDetail,
  SourceEditInput
} from "../../../../../shared/ipc";
import { errorMessageKey, type FormValues } from "../../import/descriptor-values";
import {
  baseValues,
  catalogueChanges,
  changedNames,
  descriptorFor,
  fieldOrder,
  formFields,
  lookupQuery,
  lossesFor,
  lossKey,
  ownText,
  reloadKeeping,
  reloadText,
  saveInput,
  shownValues,
  typeValue,
  type CatalogueChange,
  type Refusal,
  type SaveProblem,
  type StoredLoss
} from "./edit-model";

/**
 * The state of one Source page's editing (D47, T241): the rename in the `h1`, the form in
 * "Detalhes" and the text in "Conteúdo", one at a time. Each save is one `editSource` guarded by
 * the version the edit started from, followed by a read of the source (handed to the page through
 * `onFresh`), so the next save starts from the new version and never conflicts with the last one.
 * A refused save keeps everything typed and stays refused until the person reloads or discards.
 * The state is the page's own: two panels of the same source edit apart.
 */

export type EditApi = {
  ingestion: Pick<DesktopApi["ingestion"], "editSource" | "enrichMetadata">;
  knowledge: Pick<DesktopApi["knowledge"], "getSourceDetail">;
  settings: Pick<DesktopApi["settings"], "getApp">;
};

export type Lookup =
  | { status: "closed" }
  | { status: "off" }
  | { status: "loading"; query: string }
  | { status: "error" | "none"; query: string }
  | {
      status: "ready";
      query: string;
      provider: string;
      changes: CatalogueChange[];
      same: string[];
      ticked: string[];
    };

interface FormSession {
  kind: "form";
  /** The version the edit started from (or was reloaded onto): its stamp guards the save. */
  base: SourceDetail;
  typed: FormValues;
  saving: boolean;
  refusal: Refusal | null;
  /** The runs read the page had when a save was refused as "processing" (M2). */
  refusedAt?: number | null;
  /** Fields changed on both sides after "Recarregar e manter", with the newer value. */
  ringed: string[];
  reloaded: boolean;
  lookup: Lookup;
  /** How many fields the last "Aplicar" filled (its status line). */
  applied: number;
  /**
   * A save was asked while stored values would be dropped (N1): the page named them first. The
   * set it named, by `lossKey`: another set (a field typed, "Aplicar", a reload) asks again (Q3).
   */
  lossAsked?: string;
  /**
   * The text the person was editing when "Corrigir em Detalhes" opened this form (N1): it comes
   * back in "Conteúdo" when the form closes, over the version the page then holds, as a reload
   * brings it (Q2): a text another window saved meanwhile is said, never overwritten unseen.
   */
  parked?: ParkedText | null;
}

/** A text put aside by "Corrigir em Detalhes": what was typed, over which version's text. */
interface ParkedText {
  text: string;
  /** The text of the version the edit started from. */
  before: string;
  /** The edit already knew the version had moved under it. */
  overNewer: boolean;
}

interface TextSession {
  kind: "text";
  base: SourceDetail;
  /** The text as typed; null while it is the version's own. */
  text: string | null;
  saving: boolean;
  refusal: Refusal | null;
  refusedAt?: number | null;
  overNewer: boolean;
  copied: boolean | "failed";
  lossAsked?: string;
}

interface RenameSession {
  kind: "rename";
  base: SourceDetail;
  draft: string;
  saving: boolean;
  refusal: Refusal | null;
  refusedAt?: number | null;
  /** The newer version's title after a refused rename, when the other side renamed too. */
  newer: string | null;
  lossAsked?: string;
}

export type EditSession = { kind: "none" } | FormSession | TextSession | RenameSession;

/** Where the focus goes after the next render. */
export type FocusTarget =
  "edit" | "text" | "rename" | "title" | "editor" | "renameField" | "renameEnd" | `field:${string}`;

const refusalOf = (error: unknown): Refusal => {
  const key = errorMessageKey(error);
  return key === "sourceWorkspace.conflict"
    ? "conflict"
    : key === "sourceWorkspace.processing"
      ? "processing"
      : key;
};

export interface SourceEditOptions {
  detail: SourceDetail;
  /** The source's notes are being made: editing waits (the run guard). */
  running: boolean;
  /**
   * Which read of the source's runs (its strip) the page shows, or null when it cannot read them (the
   * strip failed): a read after a "processing" refusal that shows no run lets the person save again.
   */
  runsRead?: number | null;
  /** A fresh read after a save or a reload: the page shows it (the controller takes it). */
  onFresh: (detail: SourceDetail) => void;
  /** A save was refused because a run started: the page reads the strip again. */
  onRunsChanged?: () => void;
  /** The text was saved and changed: the after-save strip asks whether to update the notes. */
  onTextSaved?: () => void;
  /** Says a result to assistive tech (the page's live region). */
  announce: (key: MessageKey) => void;
  api?: () => EditApi;
  clipboard?: (text: string) => Promise<void>;
  /** Screens and tests: the session the page opens with. */
  initial?: EditSession | "form" | "text";
}

export function useSourceEdit(options: SourceEditOptions) {
  const { detail, running } = options;
  const apiOf = options.api ?? (() => window.app as unknown as EditApi);
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });
  const [session, setSession] = useState<EditSession>(() => {
    const initial = options.initial;
    if (!initial) return { kind: "none" };
    if (initial === "form") return formSession(detail);
    if (initial === "text") return textSession(detail);
    return initial;
  });
  const [focus, setFocus] = useState<FocusTarget | null>(
    options.initial === "form" ? "title" : options.initial === "text" ? "editor" : null
  );
  /** "Salvo" beside "Editar fonte" after a save of the details (cleared by the next edit or 3 s). */
  const [saved, setSaved] = useState(false);
  /** The session a save belongs to: a save that returns after the session moved on is dropped. */
  const epoch = useRef(0);
  // The session as the actions see it: written with each change (so a second ⌘↵ before the
  // next render already sees the first save running), and from every render's state.
  const sessionRef = useRef(session);
  useLayoutEffect(() => {
    sessionRef.current = session;
  }, [session]);
  const commit = useCallback((next: EditSession | ((current: EditSession) => EditSession)) => {
    const value = typeof next === "function" ? next(sessionRef.current) : next;
    sessionRef.current = value;
    setSession(value);
  }, []);

  // Another source in this page (an address change) starts clean.
  const [sourceId, setSourceId] = useState(detail.id);
  if (sourceId !== detail.id) {
    setSourceId(detail.id);
    setSession({ kind: "none" });
    setSaved(false);
  }

  // A "processing" refusal lasts until a read of the runs made after it shows none (M2): a run that
  // ended, or one that had already ended when the refusal came back. The main process checks again
  // under its lock, so a save sent then is refused again if a run is still there. A strip that
  // cannot be read keeps nobody waiting: the refusal clears as soon as it is said.
  const runsRead = options.runsRead === undefined ? 0 : options.runsRead;
  if (
    session.kind !== "none" &&
    session.refusal === "processing" &&
    !running &&
    (runsRead === null || session.refusedAt !== runsRead)
  )
    setSession({ ...session, refusal: null, refusedAt: null });

  useEffect(() => {
    if (!saved) return undefined;
    const timer = window.setTimeout(() => setSaved(false), 3000);
    return () => window.clearTimeout(timer);
  }, [saved]);

  const form = session.kind === "form" ? session : null;
  const text = session.kind === "text" ? session : null;
  const rename = session.kind === "rename" ? session : null;

  const base = useMemo(() => (form ? baseValues(form.base) : null), [form]);
  const order = useMemo(() => (form ? fieldOrder(form.base) : []), [form]);
  const changed = form && base ? changedNames(base, form.typed, order) : [];
  const values = form && base ? shownValues(base, form.typed) : {};
  const baseText = text ? (ownText(text.base) ?? "") : "";
  const shownText = text ? (text.text ?? baseText) : "";
  const textChanged = text !== null && text.text !== null && text.text !== baseText;
  const renameChanged = rename !== null && rename.draft !== rename.base.title;
  /** Why the form's Save waits, by the field's name (M4): a required value missing or refused. */
  const problem = useMemo((): SaveProblem | null => {
    if (!form) return null;
    const fieldBase = baseValues(form.base);
    const shown = shownValues(fieldBase, form.typed);
    const names = changedNames(fieldBase, form.typed, fieldOrder(form.base));
    if (names.length === 0) return null;
    if (!(shown.title ?? "").trim()) return { field: "title", reason: "required" };
    const result = descriptorFor(form.base, shown, names);
    return result.ok ? null : result.problem;
  }, [form]);
  const dirty =
    changed.length > 0 || textChanged || renameChanged || (form?.parked ?? null) !== null;
  /**
   * The stored values this edit's save would drop or change (N1), in the form's terms: none of a
   * field the person typed. Said before the save, which then needs "Salvar mesmo assim".
   */
  const losses = useMemo(() => sessionLosses(session), [session]);
  /** The page named this very set of losses: the next save is the second act (N1, Q3). */
  const lossAsked =
    session.kind !== "none" && losses.length > 0 && session.lossAsked === lossKey(losses);

  const close = useCallback(
    (to: FocusTarget | null) => {
      epoch.current += 1;
      const current = sessionRef.current;
      // A text put aside by "Corrigir em Detalhes" comes back as it was typed (N1).
      if (current.kind === "form" && current.parked) {
        commit(parkedText(latest.current.detail, current.parked));
        setFocus("editor");
        return;
      }
      commit({ kind: "none" });
      if (to) setFocus(to);
    },
    [commit]
  );

  const openForm = useCallback(() => {
    if (latest.current.running || otherOpen(sessionRef.current, "form")) return;
    epoch.current += 1;
    setSaved(false);
    commit(formSession(latest.current.detail));
    setFocus("title");
  }, [commit]);
  const openText = useCallback(() => {
    if (
      latest.current.running ||
      otherOpen(sessionRef.current, "text") ||
      ownText(latest.current.detail) === null
    )
      return;
    epoch.current += 1;
    commit(textSession(latest.current.detail));
    setFocus("editor");
  }, [commit]);
  const openRename = useCallback(() => {
    if (latest.current.running || otherOpen(sessionRef.current, "rename")) return;
    epoch.current += 1;
    const current = latest.current.detail;
    commit({
      kind: "rename",
      base: current,
      draft: current.title,
      saving: false,
      refusal: null,
      newer: null
    });
    setFocus("renameField");
  }, [commit]);

  /**
   * Esc (S1): what "Cancelar" does. A pristine edit closes; a changed one answers "dirty", and the
   * page asks before it drops anything (the leave dialog, "Continuar aqui" first).
   */
  const escape = useCallback((): "closed" | "dirty" | "ignored" => {
    const current = sessionRef.current;
    if (current.kind === "none" || current.saving) return "ignored";
    // A rename already sent lands whatever Esc says (N6). An open catalogue lookup is the inner
    // thing (A4): Esc closes it first, wherever the focus is; the next Esc is Cancelar.
    if (current.kind === "form" && current.lookup.status !== "closed") {
      commit({ ...current, lookup: { status: "closed" } });
      return "closed";
    }
    // A text put aside by "Corrigir em Detalhes" is not lost by closing the form: it comes back.
    const changed =
      current.kind === "form"
        ? changedNames(baseValues(current.base), current.typed, fieldOrder(current.base)).length > 0
        : dirtyOf(current);
    if (changed) return "dirty";
    close(current.kind === "form" ? "edit" : current.kind);
    return "closed";
  }, [close, commit]);

  const typeField = useCallback(
    (name: string, value: string) => {
      commit((current) => {
        if (current.kind !== "form" || current.saving) return current;
        const fieldBase = baseValues(current.base);
        return {
          ...current,
          typed: typeValue(fieldBase, current.typed, name, value),
          // A refusal that named a field goes with the next keystroke: the form says it live.
          refusal: isProblem(current.refusal) ? null : current.refusal,
          applied: 0
        };
      });
    },
    [commit]
  );
  const typeText = useCallback(
    (value: string) => {
      commit((current) => {
        if (current.kind !== "text" || current.saving) return current;
        const own = ownText(current.base) ?? "";
        return { ...current, text: value === own ? null : value, copied: false };
      });
    },
    [commit]
  );
  const typeTitle = useCallback(
    (value: string) => {
      commit((current) =>
        current.kind === "rename" && !current.saving
          ? {
              ...current,
              draft: value,
              refusal: isProblem(current.refusal) ? null : current.refusal
            }
          : current
      );
    },
    [commit]
  );

  /** One save: `editSource`, then a read of the source handed to the page. */
  const persist = useCallback(
    async (input: SourceEditInput, mine: number) => {
      const api = apiOf();
      const result = await api.ingestion.editSource(input);
      const fresh = await api.knowledge.getSourceDetail(input.sourceItemId).catch(() => null);
      if (fresh && fresh.id === latest.current.detail.id) latest.current.onFresh(fresh);
      return { result, stale: mine !== epoch.current, fresh };
    },
    // `apiOf` is the caller's, read once per call.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const refuse = useCallback(
    (error: unknown, mine: number) => {
      if (mine !== epoch.current) return;
      const refusal = refusalOf(error);
      const refusedAt = latest.current.runsRead ?? null;
      if (refusal === "processing") latest.current.onRunsChanged?.();
      commit((current) =>
        current.kind === "none" ? current : { ...current, saving: false, refusal, refusedAt }
      );
    },
    [commit]
  );

  /**
   * The form's save. `accept`: "Salvar mesmo assim", after the page named the stored values the
   * save drops or changes (N1); without it such a save only asks.
   */
  const saveForm = useCallback(
    async (accept = false) => {
      const current = sessionRef.current;
      if (current.kind !== "form" || current.saving || current.refusal || latest.current.running)
        return;
      const fieldBase = baseValues(current.base);
      const names = changedNames(fieldBase, current.typed, fieldOrder(current.base));
      const shown = shownValues(fieldBase, current.typed);
      if (names.length === 0 || !(shown.title ?? "").trim()) return;
      const descriptor = descriptorFor(current.base, shown, names);
      if (!descriptor.ok) {
        commit({ ...current, refusal: { problem: descriptor.problem } });
        return;
      }
      const lost = sessionLosses(current);
      // Once named, only "Salvar mesmo assim" saves (S3): ↵ and ⌘↵ leave the list where it is. An
      // accept counts only for the very set the page named over this base (T243 r3).
      if (lost.length > 0 && !(accept && current.lossAsked === lossKey(lost))) {
        if (current.lossAsked !== lossKey(lost)) commit({ ...current, lossAsked: lossKey(lost) });
        return;
      }
      const mine = ++epoch.current;
      commit({ ...current, saving: true });
      try {
        const { stale, fresh } = await persist(
          saveInput(current.base, descriptor.descriptor),
          mine
        );
        if (stale) return;
        if (current.parked) {
          commit(parkedText(fresh ?? latest.current.detail, current.parked));
          setFocus("editor");
        } else {
          commit({ kind: "none" });
          setSaved(true);
          setFocus("edit");
        }
        latest.current.announce("sourcePage.inPlaceEdit.savedAnnounce");
      } catch (error) {
        refuse(error, mine);
      }
    },
    [commit, persist, refuse]
  );

  const saveText = useCallback(
    async (accept = false) => {
      const current = sessionRef.current;
      if (current.kind !== "text" || current.saving || current.refusal || latest.current.running)
        return;
      const own = ownText(current.base) ?? "";
      if (current.text === null || current.text === own || !current.text.trim()) return;
      const descriptor = descriptorFor(current.base, baseValues(current.base), []);
      if (!descriptor.ok) {
        commit({ ...current, refusal: { problem: descriptor.problem } });
        return;
      }
      const lost = sessionLosses(current);
      // Once named, only "Salvar mesmo assim" saves (S3): ↵ and ⌘↵ leave the list where it is. An
      // accept counts only for the very set the page named over this base (T243 r3).
      if (lost.length > 0 && !(accept && current.lossAsked === lossKey(lost))) {
        if (current.lossAsked !== lossKey(lost)) commit({ ...current, lossAsked: lossKey(lost) });
        return;
      }
      const mine = ++epoch.current;
      commit({ ...current, saving: true });
      try {
        const { result, stale } = await persist(
          saveInput(current.base, descriptor.descriptor, current.text),
          mine
        );
        if (stale) return;
        commit({ kind: "none" });
        setFocus("text");
        if (result.contentChanged) latest.current.onTextSaved?.();
        latest.current.announce("sourcePage.inPlaceEdit.textSavedAnnounce");
      } catch (error) {
        refuse(error, mine);
      }
    },
    [commit, persist, refuse]
  );

  /**
   * "Ajustar transcrição" (F7): the source's text replaced by `value` and saved as one text edit,
   * the editor's own save (its refusals, its losses, its versions). True once saved; a save that
   * asks or is refused leaves the editor open on the new text, saying why.
   */
  const saveTextAs = useCallback(
    async (value: string): Promise<boolean> => {
      if (
        latest.current.running ||
        sessionRef.current.kind !== "none" ||
        ownText(latest.current.detail) === null
      )
        return false;
      epoch.current += 1;
      commit({ ...textSession(latest.current.detail), text: value });
      await saveText();
      return sessionRef.current.kind === "none";
    },
    [commit, saveText]
  );

  const saveRename = useCallback(
    async (accept = false) => {
      const current = sessionRef.current;
      if (current.kind !== "rename" || current.saving || latest.current.running) return;
      const title = current.draft.trim();
      if (!title) return;
      if (title === current.base.title && !current.refusal) {
        close("rename");
        return;
      }
      const descriptor = descriptorFor(current.base, { ...baseValues(current.base), title }, [
        "title"
      ]);
      if (!descriptor.ok) {
        commit({ ...current, refusal: { problem: descriptor.problem } });
        return;
      }
      const lost = sessionLosses(current);
      // Once named, only "Salvar mesmo assim" saves (S3): ↵ and ⌘↵ leave the list where it is. An
      // accept counts only for the very set the page named over this base (T243 r3).
      if (lost.length > 0 && !(accept && current.lossAsked === lossKey(lost))) {
        if (current.lossAsked !== lossKey(lost)) commit({ ...current, lossAsked: lossKey(lost) });
        return;
      }
      const mine = ++epoch.current;
      commit({ ...current, saving: true });
      try {
        const { stale } = await persist(saveInput(current.base, descriptor.descriptor), mine);
        if (stale) return;
        commit({ kind: "none" });
        setFocus("rename");
        latest.current.announce("sourcePage.rename.saved");
      } catch (error) {
        if (mine !== epoch.current) return;
        const refusal = refusalOf(error);
        if (refusal !== "conflict") {
          refuse(error, mine);
          return;
        }
        // A rename's recovery is its one field: the newer version becomes the base, the typed title
        // stays, and the other side's title is said when it changed too. Enter saves again: the
        // accepted ask went with the old base, so the next save names the newer one's losses
        // first (none: it saves), and only their accept sends it (T243 r3).
        const fresh = await apiOf()
          .knowledge.getSourceDetail(current.base.id)
          .catch(() => null);
        if (mine !== epoch.current) return;
        if (fresh) latest.current.onFresh(fresh);
        commit({
          kind: "rename",
          base: fresh ?? current.base,
          draft: current.draft,
          saving: false,
          refusal: fresh ? "conflict" : "errors.common.unknown",
          newer: fresh && fresh.title !== current.base.title ? fresh.title : null
        });
        // The caret goes to the title's end, so the person's own title is not one key from gone (S6).
        setFocus("renameEnd");
      }
    },
    // `apiOf` is the caller's, read once per call.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [close, commit, persist, refuse]
  );

  /**
   * "Corrigir em Detalhes" (N1): the form opens over the source, so the person can correct or clear
   * the stored values a save would drop. A rename's title goes along as typed; a text is put aside
   * and comes back in "Conteúdo" when the form closes.
   */
  const fixInDetails = useCallback(() => {
    const current = sessionRef.current;
    if ((current.kind !== "rename" && current.kind !== "text") || current.saving) return;
    epoch.current += 1;
    const detailNow = latest.current.detail;
    const opened = formSession(detailNow);
    if (current.kind === "rename" && current.draft.trim() !== detailNow.title)
      opened.typed = typeValue(baseValues(detailNow), {}, "title", current.draft);
    if (current.kind === "text") {
      const own = ownText(current.base) ?? "";
      if (current.text !== null && current.text !== own)
        opened.parked = { text: current.text, before: own, overNewer: current.overNewer };
    }
    commit(opened);
    const first = fieldOrder(detailNow).find((name) =>
      lossesFor(detailNow, []).some((loss) => loss.field === name)
    );
    setFocus(first ? `field:${first}` : "title");
  }, [commit]);

  /** "Recarregar e manter minhas mudanças": the newer version under what was typed. */
  const reload = useCallback(async () => {
    const current = sessionRef.current;
    if (current.kind !== "form" && current.kind !== "text") return;
    const mine = ++epoch.current;
    let fresh: SourceDetail | null;
    try {
      fresh = await apiOf().knowledge.getSourceDetail(current.base.id);
    } catch {
      fresh = null;
    }
    if (mine !== epoch.current) return;
    if (!fresh) {
      commit({ ...current, refusal: "errors.common.unknown" } as EditSession);
      return;
    }
    latest.current.onFresh(fresh);
    // What was typed while the read was out is kept (m4): the session as it is now, not at the click.
    const now = sessionRef.current;
    if (now.kind === "form") {
      const kept = reloadKeeping({
        before: baseValues(now.base),
        fresh: baseValues(fresh),
        typed: now.typed
      });
      commit({
        ...now,
        base: fresh,
        typed: kept.typed,
        ringed: kept.ringed,
        refusal: null,
        reloaded: true
      });
      const firstRinged = fieldOrder(fresh).find((name) => kept.ringed.includes(name));
      setFocus(
        firstRinged ? (firstRinged === "title" ? "title" : `field:${firstRinged}`) : "title"
      );
    } else if (now.kind === "text") {
      const next = reloadText({
        before: ownText(now.base) ?? "",
        fresh: ownText(fresh) ?? "",
        mine: now.text ?? ownText(now.base) ?? ""
      });
      commit({
        ...now,
        base: fresh,
        text: next.text,
        overNewer: next.overNewer,
        refusal: null
      });
      setFocus("editor");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commit]);

  /** "Descartar minhas mudanças": the edit closes and the page reads the newer version. */
  const discard = useCallback(async () => {
    const current = sessionRef.current;
    if (current.kind === "none") return;
    close(current.kind === "form" ? "edit" : current.kind === "text" ? "text" : "rename");
    const fresh = await apiOf()
      .knowledge.getSourceDetail(current.base.id)
      .catch(() => null);
    if (fresh && fresh.id === latest.current.detail.id) latest.current.onFresh(fresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [close]);

  /** "Copiar meu texto": the typed text to the clipboard, nothing else changes. */
  const copyText = useCallback(async () => {
    const current = sessionRef.current;
    if (current.kind !== "text") return;
    const write =
      latest.current.clipboard ?? ((value: string) => navigator.clipboard.writeText(value));
    try {
      await write(current.text ?? ownText(current.base) ?? "");
      commit((now) => (now.kind === "text" ? { ...now, copied: true } : now));
      latest.current.announce("sourcePage.inPlaceEdit.copied");
    } catch {
      commit((now) => (now.kind === "text" ? { ...now, copied: "failed" } : now));
    }
  }, [commit]);

  /** "Buscar no catálogo": asked only by this button; never while typing. */
  const lookup = useCallback(async () => {
    const current = sessionRef.current;
    if (current.kind !== "form") return;
    const fieldBase = baseValues(current.base);
    const shown = shownValues(fieldBase, current.typed);
    const query = lookupQuery(current.base, shown);
    if (!query) return;
    const mine = epoch.current;
    const api = apiOf();
    const settings = await api.settings.getApp().catch(() => null);
    if (mine !== epoch.current) return;
    if (!settings?.metadataEnrichmentEnabled) {
      commit((now) => (now.kind === "form" ? { ...now, lookup: { status: "off" } } : now));
      return;
    }
    const label =
      query.kind === "title" ? query.value : `${query.kind.toUpperCase()} ${query.value}`;
    commit((now) =>
      now.kind === "form" ? { ...now, lookup: { status: "loading", query: label } } : now
    );
    let found: EnrichmentCandidate[];
    try {
      found = await api.ingestion.enrichMetadata({
        sourceType: current.base.type,
        ...(query.kind === "isbn" ? { isbn: query.value } : {}),
        ...(query.kind === "doi" ? { doi: query.value } : {}),
        ...(query.kind === "title" ? { title: query.value } : {})
      });
    } catch {
      commit((now) =>
        now.kind === "form" ? { ...now, lookup: { status: "error", query: label } } : now
      );
      return;
    }
    commit((now) => {
      if (now.kind !== "form") return now;
      const candidate = found[0];
      if (!candidate) return { ...now, lookup: { status: "none", query: label } };
      const nowShown = shownValues(baseValues(now.base), now.typed);
      const { changes, same } = catalogueChanges({
        candidate,
        fields: formFields(now.base),
        shown: nowShown,
        typed: now.typed
      });
      return {
        ...now,
        lookup: {
          status: "ready",
          query: label,
          provider: candidate.provider,
          changes,
          same,
          ticked: changes.filter((change) => !change.typed).map((change) => change.name)
        }
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commit]);

  const toggleChange = useCallback(
    (name: string) => {
      commit((now) => {
        if (now.kind !== "form" || now.lookup.status !== "ready") return now;
        const ticked = now.lookup.ticked.includes(name)
          ? now.lookup.ticked.filter((item) => item !== name)
          : [...now.lookup.ticked, name];
        return { ...now, lookup: { ...now.lookup, ticked } };
      });
    },
    [commit]
  );

  /** "Aplicar {count} campos": only fills the form; nothing is saved until "Salvar alterações". */
  const applyChanges = useCallback(() => {
    commit((now) => {
      if (now.kind !== "form" || now.lookup.status !== "ready") return now;
      const fieldBase = baseValues(now.base);
      let typed = now.typed;
      for (const change of now.lookup.changes)
        if (now.lookup.ticked.includes(change.name))
          typed = typeValue(fieldBase, typed, change.name, change.to);
      return { ...now, typed, lookup: { status: "closed" }, applied: now.lookup.ticked.length };
    });
    setFocus("title");
  }, [commit]);

  const closeLookup = useCallback(() => {
    commit((now) => (now.kind === "form" ? { ...now, lookup: { status: "closed" } } : now));
  }, [commit]);

  /**
   * The leave guard said "Descartar e sair": what was typed goes, nothing is saved. A save already
   * sent cannot be called back (m10): it runs to its end and says it was saved.
   */
  const drop = useCallback(() => {
    const current = sessionRef.current;
    if (current.kind !== "none" && current.saving) return;
    epoch.current += 1;
    commit({ kind: "none" });
  }, [commit]);

  return {
    session,
    form,
    text,
    rename,
    values,
    changed,
    problem,
    losses,
    lossAsked,
    fixInDetails,
    shownText,
    textChanged,
    dirty,
    saved,
    focus,
    clearFocus: useCallback(() => setFocus(null), []),
    openForm,
    openText,
    openRename,
    escape,
    close,
    drop,
    typeField,
    typeText,
    typeTitle,
    saveForm,
    saveText,
    saveTextAs,
    saveRename,
    reload,
    discard,
    copyText,
    lookup,
    toggleChange,
    applyChanges,
    closeLookup
  };
}

export type SourceEdit = ReturnType<typeof useSourceEdit>;

function formSession(detail: SourceDetail): FormSession {
  return {
    kind: "form",
    base: detail,
    typed: {},
    saving: false,
    refusal: null,
    ringed: [],
    reloaded: false,
    lookup: { status: "closed" },
    applied: 0
  };
}

/**
 * The text put aside by "Corrigir em Detalhes", back over the version the form left (N1, Q2): as
 * "Recarregar e manter" brings it, so a text another window saved meanwhile is said ("Ao salvar,
 * o seu texto substitui a versão mais nova") and never replaced unseen.
 */
function parkedText(detail: SourceDetail, parked: ParkedText): TextSession {
  const next = reloadText({
    before: parked.before,
    fresh: ownText(detail) ?? "",
    mine: parked.text
  });
  return {
    ...textSession(detail),
    text: next.text,
    overNewer: next.text !== null && (parked.overNewer || next.overNewer)
  };
}

/**
 * The stored values this edit's save would drop or change (N1), in the form's terms: none of a
 * field the person typed, but a creator's loss while that creator is kept (Q1). Said before the
 * save, which then needs "Salvar mesmo assim".
 */
function sessionLosses(session: EditSession): StoredLoss[] {
  if (session.kind === "none") return [];
  if (session.kind === "form") {
    const fieldBase = baseValues(session.base);
    return lossesFor(
      session.base,
      changedNames(fieldBase, session.typed, fieldOrder(session.base)),
      shownValues(fieldBase, session.typed)
    );
  }
  return lossesFor(session.base, session.kind === "rename" ? ["title"] : []);
}

function textSession(detail: SourceDetail): TextSession {
  return {
    kind: "text",
    base: detail,
    text: null,
    saving: false,
    refusal: null,
    overNewer: false,
    copied: false
  };
}

/** A refusal that names a field (M4). */
export function isProblem(
  refusal: Refusal | null | undefined
): refusal is { problem: SaveProblem } {
  return typeof refusal === "object" && refusal !== null;
}

/** Another edit than `kind` is open (M1): its buttons are unavailable, a key does nothing. */
function otherOpen(session: EditSession, kind: EditSession["kind"]): boolean {
  return session.kind !== "none" && session.kind !== kind;
}

function dirtyOf(session: EditSession): boolean {
  if (session.kind === "form")
    return (
      Boolean(session.parked) ||
      changedNames(baseValues(session.base), session.typed, fieldOrder(session.base)).length > 0
    );
  if (session.kind === "text")
    return session.text !== null && session.text !== (ownText(session.base) ?? "");
  if (session.kind === "rename") return session.draft !== session.base.title;
  return false;
}
