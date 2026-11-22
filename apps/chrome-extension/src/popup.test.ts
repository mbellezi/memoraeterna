import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import { reprobeIntervalMs, reprobeMaxMs, workerAnswerBoundMs } from "./config.js";
import { extensionErrorCodes, type ExtensionErrorCode } from "./errors.js";
import type { LinkState } from "./integration-client.js";
import type { CaptureOutcome, ExtensionRequest } from "./messages.js";
import { createPopupController } from "./popup-controller.js";
import {
  initialState,
  isProbing,
  layoutOf,
  reduce,
  viewOf,
  type PopupEvent,
  type PopupState,
  type Translate
} from "./popup-state.js";
import { sourceId } from "./test-support.js";

type Catalog = Record<string, { message: string }>;
const catalog = (locale: string) =>
  JSON.parse(
    readFileSync(new URL(`../public/_locales/${locale}/messages.json`, import.meta.url), "utf8")
  ) as Catalog;
const translator =
  (locale: string): Translate =>
  (key, substitutions = []) => {
    const entry = catalog(locale)[key];
    if (!entry) throw new Error(`missing message ${key}`);
    return entry.message.replace("$PORT$", substitutions[0] ?? "");
  };
const pt = translator("pt_BR");
const en = translator("en");

const answered = (link: LinkState = "answered"): PopupEvent => ({ type: "health", link });
const paired = {
  paired: true,
  endpoint: "http://127.0.0.1:47831",
  clientId: "c",
  port: 47831,
  rejected: false
};
const unpaired = { paired: false, endpoint: null, clientId: null, port: null, rejected: false };
const outcome = (overrides: Partial<CaptureOutcome> = {}): CaptureOutcome => ({
  kind: "page",
  duplicate: false,
  sourceItemId: sourceId,
  notices: [],
  textOnly: false,
  ...overrides
});
const error = (
  code: ExtensionErrorCode,
  port?: number,
  advanced = false
): Extract<PopupEvent, { type: "failed" }> => ({
  type: "failed",
  error: { code, retryable: false, ...(port === undefined ? {} : { port }) },
  advanced
});

function run(events: PopupEvent[]): PopupState {
  return events.reduce(reduce, initialState);
}

/** A paired popup whose saved address answered the token-less health check. */
const ready = run([{ type: "loaded", pairing: paired }, answered()]);
/** A paired popup whose saved address does not answer. */
const closed = run([{ type: "loaded", pairing: paired }, answered("refused")]);

describe("the state machine", () => {
  it("starts loading, then rests as unpaired or ready", () => {
    expect(initialState.phase).toBe("loading");
    expect(run([{ type: "loaded", pairing: unpaired }]).phase).toBe("unpaired");
    expect(run([{ type: "loaded", pairing: paired }]).phase).toBe("ready");
  });

  it("works, then is done, or already in the Library, or failed", () => {
    const start: PopupEvent[] = [{ type: "loaded", pairing: paired }];
    expect(run([...start, { type: "started", task: "page" }])).toMatchObject({
      phase: "working",
      task: "page",
      slow: false
    });
    const captured = (duplicate: boolean): PopupEvent[] => [
      ...start,
      { type: "started", task: "page" },
      { type: "captured", outcome: outcome({ duplicate }) }
    ];
    expect(run(captured(false)).phase).toBe("done");
    expect(run(captured(true)).phase).toBe("duplicate");
    expect(run([...start, { type: "started", task: "page" }, error("no_text")]).phase).toBe(
      "failed"
    );
  });

  it("marks a long task slow, and only while it works", () => {
    const working = run([
      { type: "loaded", pairing: paired },
      { type: "started", task: "page" },
      { type: "slow" }
    ]);
    expect(working).toMatchObject({ phase: "working", slow: true });
    expect(run([{ type: "loaded", pairing: paired }, { type: "slow" }]).phase).toBe("ready");
  });

  it("does not start a second task while one runs", () => {
    const state = run([
      { type: "loaded", pairing: paired },
      { type: "started", task: "page" },
      { type: "started", task: "selection" }
    ]);
    expect(state).toMatchObject({ phase: "working", task: "page" });
  });

  it("pairing makes it ready; disconnecting makes it unpaired again", () => {
    const state = run([
      { type: "loaded", pairing: unpaired },
      { type: "started", task: "pair" },
      { type: "paired", pairing: paired }
    ]);
    expect(state).toMatchObject({
      phase: "ready",
      connection: { paired: true, port: 47831, link: "answered" }
    });
    expect(run([{ type: "loaded", pairing: paired }, { type: "disconnected" }])).toMatchObject({
      phase: "unpaired",
      connection: { paired: false, endpoint: null, clientId: null }
    });
  });

  it("learns the link from what failed: refused or another port, never from other errors", () => {
    const base: PopupEvent[] = [{ type: "loaded", pairing: paired }, answered()];
    expect(run([...base, error("desktop_closed")]).connection.link).toBe("refused");
    expect(run([...base, error("other_port", 47835)]).connection).toMatchObject({
      link: "other_port",
      otherPort: 47835
    });
    for (const code of ["no_text", "timeout", "connect_timeout", "failed", "too_large"] as const)
      expect(run([...base, error(code)]).connection.link, code).toBe("answered");
  });

  it("ends a 'closed' failure when Memora answers again, but not incompatible versions", () => {
    const failed = reduce(ready, error("desktop_closed"));
    expect(failed.phase).toBe("failed");
    expect(reduce(failed, answered()).phase).toBe("ready");
    const incompatible = reduce(ready, error("incompatible"));
    expect(reduce(incompatible, answered()).phase).toBe("failed");
  });

  it("dismissing a result returns to rest", () => {
    expect(
      run([
        { type: "loaded", pairing: paired },
        { type: "started", task: "page" },
        { type: "captured", outcome: outcome() },
        { type: "dismissed" }
      ]).phase
    ).toBe("ready");
  });

  it("asks before it disconnects, and the question ends with anything else", () => {
    const asked = reduce(ready, { type: "disconnectAsked" });
    expect(asked.confirming).toBe(true);
    expect(reduce(asked, { type: "disconnectCanceled" }).confirming).toBe(false);
    expect(reduce(asked, { type: "started", task: "page" }).confirming).toBe(false);
    expect(reduce(asked, error("no_text")).confirming).toBe(false);
    expect(reduce(asked, { type: "disconnected" }).confirming).toBe(false);
    // Nothing to ask about when nothing is paired or a task runs.
    expect(
      reduce(run([{ type: "loaded", pairing: unpaired }]), { type: "disconnectAsked" }).confirming
    ).toBe(false);
    expect(
      reduce(reduce(ready, { type: "started", task: "page" }), { type: "disconnectAsked" })
        .confirming
    ).toBe(false);
    // The "cannot work now" layout asks the same question.
    expect(reduce(closed, { type: "disconnectAsked" }).confirming).toBe(true);
  });

  it("a pairing the desktop refused opens as a failure to pair, with the pairing kept", () => {
    const state = run([{ type: "loaded", pairing: { ...paired, rejected: true } }]);
    expect(state).toMatchObject({
      phase: "failed",
      error: { code: "token_rejected" },
      connection: { paired: true, endpoint: "http://127.0.0.1:47831" }
    });
    expect(layoutOf(state)).toBe("pairing");
    // A pairing that was not refused opens in the everyday states.
    expect(run([{ type: "loaded", pairing: paired }]).phase).toBe("ready");
    // A new pairing replaces it.
    expect(
      run([
        { type: "loaded", pairing: { ...paired, rejected: true } },
        { type: "started", task: "pair" },
        { type: "paired", pairing: paired }
      ])
    ).toMatchObject({ phase: "ready" });
  });

  it("'Usar outro código' opens the pairing layout and 'Voltar' returns; both are only for a paired popup", () => {
    const other = reduce(closed, { type: "useAnotherCode" });
    expect(other.switched).toBe(true);
    expect(layoutOf(other)).toBe("pairing");
    expect(reduce(other, { type: "backFromCode" }).switched).toBe(false);
    expect(layoutOf(reduce(other, { type: "backFromCode" }))).toBe("blocked");
    // The pairing task keeps the person in the pairing layout; pairing, disconnecting and a capture end the switch.
    expect(reduce(other, { type: "started", task: "pair" }).switched).toBe(true);
    expect(
      reduce(reduce(other, { type: "started", task: "pair" }), {
        type: "paired",
        pairing: paired
      }).switched
    ).toBe(false);
    expect(reduce(other, { type: "disconnected" }).switched).toBe(false);
    // Nothing to switch when nothing is paired.
    expect(
      reduce(run([{ type: "loaded", pairing: unpaired }]), { type: "useAnotherCode" }).switched
    ).toBe(false);
  });
});

/** Every state the machine can be in, over every link, switch and failure. */
function everyState(): PopupState[] {
  const states: PopupState[] = [initialState];
  const links: LinkState[] = ["answered", "refused", "unknown", "other_port"];
  for (const pairing of [unpaired, paired, { ...paired, rejected: true }])
    for (const link of links) {
      const base = run([
        { type: "loaded", pairing },
        { type: "health", link, otherPort: link === "other_port" ? 47835 : undefined }
      ]);
      const switched = reduce(base, { type: "useAnotherCode" });
      for (const start of [base, switched])
        states.push(
          start,
          reduce(start, { type: "started", task: "page" }),
          reduce(start, { type: "started", task: "selection" }),
          reduce(start, { type: "started", task: "pair" }),
          reduce(start, { type: "started", task: "disconnect" }),
          reduce(reduce(start, { type: "started", task: "page" }), { type: "slow" }),
          reduce(reduce(start, { type: "started", task: "page" }), {
            type: "captured",
            outcome: outcome({ notices: ["stored_only"], textOnly: true })
          }),
          reduce(reduce(start, { type: "started", task: "page" }), {
            type: "captured",
            outcome: outcome({ duplicate: true })
          }),
          reduce(start, { type: "disconnectAsked" }),
          reduce(start, { type: "checkStarted" })
        );
      for (const code of extensionErrorCodes)
        states.push(reduce(base, error(code, 47835)), reduce(base, error(code, 47835, true)));
    }
  return states;
}

describe("the three layouts", () => {
  it("maps every state to exactly one layout, and never mixes the form with the capture buttons", () => {
    const states = everyState();
    expect(states.length).toBeGreaterThan(600);
    const seen = new Set<string>();
    for (const state of states) {
      const view = viewOf(state, pt);
      seen.add(view.layout);
      expect(view.layout).toBe(layoutOf(state));
      // The form never shares the popup with the capture buttons, the footer or the retry.
      if (view.showPairing) {
        expect(view.showActions).toBe(false);
        expect(view.showCapture).toBe(false);
        expect(view.showFooter).toBe(false);
        expect(view.showUseOtherCode).toBe(false);
        expect(view.showNote).toBe(false);
        expect(view.showRetry).toBe(false);
        expect(view.layout).toBe("pairing");
        // "Voltar" exists only for a form that was opened from the other layout.
        expect(view.showBack).toBe(state.switched && state.connection.paired);
      } else expect(view.showBack).toBe(false);
      // Blocked: a message, a retry, the two exits, no form, buttons disabled or hidden, no note.
      if (view.layout === "blocked") {
        expect(view.errorBox?.where).toBe("top");
        expect(view.showRetry).toBe(true);
        expect(view.showPairing).toBe(false);
        expect(view.showFooter).toBe(true);
        expect(view.showUseOtherCode).toBe(true);
        expect(view.showNote).toBe(false);
        if (view.showActions) expect(view.actionsDisabled).toBe(true);
      } else expect(view.showUseOtherCode).toBe(false);
      // Connected: the buttons are enabled, or replaced by the progress line.
      if (view.layout === "connected") {
        expect(view.showPairing).toBe(false);
        expect(view.showRetry).toBe(false);
        expect(view.actionsDisabled).toBe(false);
        expect(view.showActions !== (view.progress !== null)).toBe(true);
        expect(view.showFooter).toBe(view.progress === null);
      }
      // "Pareado" (the check) only in the everyday layout, only after Memora answered.
      if (view.statusLine?.glyph === "check") {
        expect(state.connection.link).toBe("answered");
        expect(view.layout).toBe("connected");
      }
      // The status never says "Conectado" or "responde": those labels are gone.
      if (view.statusLine) expect(view.statusLine.text).not.toMatch(/Conectado|responde/);
      expect([view.errorBox].filter(Boolean).length).toBeLessThanOrEqual(1);
    }
    expect([...seen].sort()).toEqual(["blocked", "connected", "loading", "pairing"]);
  });

  it("pairing: the error directly under the header, the form, no buttons, no footer", () => {
    for (const code of [
      "token_rejected",
      "not_paired",
      "other_port",
      "invalid_code",
      "wrong_client"
    ] as const) {
      const view = viewOf(reduce(ready, error(code, 47835)), pt);
      expect(view.layout, code).toBe("pairing");
      expect(view.errorBox?.where, code).toBe("top");
      expect(view.intro).toBe(true);
    }
    // A throttle on a saved pairing is shown where the person is: the everyday layout.
    expect(viewOf(reduce(ready, error("rate_limited")), pt).layout).toBe("connected");
    const first = viewOf(run([{ type: "loaded", pairing: unpaired }]), pt);
    expect(first).toMatchObject({
      layout: "pairing",
      intro: true,
      errorBox: null,
      statusLine: null
    });
    // A rate limit while pairing stays in the form.
    expect(
      viewOf(run([{ type: "loaded", pairing: unpaired }, error("rate_limited")]), pt)
    ).toMatchObject({ layout: "pairing", errorBox: { where: "top" } });
  });

  it("pairing: a pairing the desktop refused shows the token-rejected message at once, never 'Pareado'", () => {
    const view = viewOf(run([{ type: "loaded", pairing: { ...paired, rejected: true } }]), pt);
    expect(view).toMatchObject({ layout: "pairing", showPairing: true, statusLine: null });
    expect(view.errorBox?.text).toBe(catalog("pt_BR").errorTokenRejected!.message);
    expect(view.showActions).toBe(false);
    expect(view.showFooter).toBe(false);
  });

  it("pairing: another port keeps its warning line, and its box says what to do", () => {
    const state = run([
      { type: "loaded", pairing: paired },
      { type: "health", link: "other_port", otherPort: 47835 }
    ]);
    expect(viewOf(state, pt).statusLine).toEqual({
      text: "Memora em outra porta (47835)",
      tone: "warn",
      glyph: "warning"
    });
    expect(viewOf(state, pt).errorBox).toEqual({
      text: expect.stringMatching(/outra porta \(47835\).*novo código de conexão/),
      where: "top"
    });
  });

  it("pairing: an error about an Avançado field shows under that field; a bad code does not", () => {
    const base = run([{ type: "loaded", pairing: unpaired }]);
    expect(viewOf(reduce(base, error("endpoint_refused", undefined, true)), pt).errorBox).toEqual({
      text: expect.stringContaining("Endereço inválido"),
      where: "advanced-address"
    });
    expect(viewOf(reduce(base, error("missing_fields", undefined, true)), pt).errorBox?.where).toBe(
      "advanced-form"
    );
    expect(viewOf(reduce(base, error("endpoint_refused")), pt).errorBox?.where).toBe("top");
    expect(viewOf(reduce(base, error("invalid_code")), pt).errorBox?.where).toBe("top");
    expect(viewOf(reduce(base, error("wrong_client")), pt).errorBox?.where).toBe("top");
  });

  it("blocked: not open and no answer say what to do, the buttons are disabled, never hidden", () => {
    const view = viewOf(closed, pt);
    expect(view).toMatchObject({
      layout: "blocked",
      showRetry: true,
      showActions: true,
      actionsDisabled: true,
      showPairing: false
    });
    expect(view.errorBox).toEqual({
      text: "O Memora não está aberto. Abra o Memora neste Mac e tente de novo.",
      where: "top"
    });
    expect(view.statusLine).toEqual({
      text: "O Memora não está aberto",
      tone: "warn",
      glyph: "warning"
    });
    const silent = viewOf(run([{ type: "loaded", pairing: paired }, answered("unknown")]), pt);
    expect(silent.errorBox?.text).toBe(
      "O Memora não respondeu. Veja se ele está aberto e tente de novo."
    );
    expect(silent.actionsDisabled).toBe(true);
    const failed = viewOf(reduce(ready, error("desktop_closed")), pt);
    expect(failed.layout).toBe("blocked");
    expect(failed.errorBox?.text).toBe(
      "Não foi possível falar com o Memora neste Mac. Ele está aberto?"
    );
  });

  it("blocked: two exits, 'Usar outro código' and 'Desconectar' with its inline question", () => {
    expect(viewOf(closed, pt)).toMatchObject({
      showFooter: true,
      showUseOtherCode: true,
      confirming: false
    });
    expect(viewOf(reduce(closed, { type: "disconnectAsked" }), pt)).toMatchObject({
      layout: "blocked",
      showFooter: true,
      confirming: true
    });
    const other = viewOf(reduce(closed, { type: "useAnotherCode" }), pt);
    expect(other).toMatchObject({ layout: "pairing", intro: true, showBack: true });
    expect(other.showFooter).toBe(false);
    expect(
      viewOf(reduce(reduce(closed, { type: "useAnotherCode" }), { type: "backFromCode" }), pt)
        .layout
    ).toBe("blocked");
    // Incompatible versions have the same two exits.
    expect(viewOf(reduce(ready, error("incompatible")), pt)).toMatchObject({
      layout: "blocked",
      showUseOtherCode: true,
      showFooter: true
    });
  });

  it("blocked: incompatible versions hide the buttons and never say the pairing works", () => {
    const view = viewOf(reduce(ready, error("incompatible")), pt);
    expect(view).toMatchObject({
      layout: "blocked",
      showActions: false,
      showRetry: true,
      showPairing: false
    });
    expect(view.statusLine).toEqual({
      text: "Versões incompatíveis",
      tone: "warn",
      glyph: "warning"
    });
    expect(view.errorBox?.text).toMatch(/versões incompatíveis/);
  });

  it("connected: the buttons, one note, the footer; ONE status, 'Pareado · porta N'; never the form", () => {
    const view = viewOf(ready, pt);
    expect(view).toMatchObject({
      layout: "connected",
      showActions: true,
      actionsDisabled: false,
      showNote: true,
      showFooter: true,
      showPairing: false,
      errorBox: null,
      success: null,
      progress: null
    });
    expect(view.statusLine).toEqual({ text: "Pareado · porta 47831", tone: "ok", glyph: "check" });
    expect(viewOf(ready, en).statusLine?.text).toBe("Paired · port 47831");
    // Checking is bounded by the controller; until the answer the line says so.
    expect(
      viewOf(reduce(initialState, { type: "loaded", pairing: paired }), pt).statusLine
    ).toEqual({ text: "Verificando…", tone: "muted", glyph: "dot" });
  });

  it("working: one progress line replaces the buttons and the footer; the slow box comes under it", () => {
    const working = reduce(ready, { type: "started", task: "page" });
    expect(viewOf(working, pt)).toMatchObject({
      layout: "connected",
      showActions: false,
      showNote: false,
      showFooter: false,
      progress: { text: "Capturando…", where: "capture" },
      slow: null
    });
    const slow = viewOf(reduce(working, { type: "slow" }), pt);
    expect(slow.slow).toMatch(/demorando mais que o normal/);
    expect(slow.showActions).toBe(false);
    const pairing = viewOf(
      run([
        { type: "loaded", pairing: unpaired },
        { type: "started", task: "pair" }
      ]),
      pt
    );
    expect(pairing).toMatchObject({
      layout: "pairing",
      progress: { text: "Conectando…", where: "pairing" }
    });
  });

  it("results: a success box with the link, an info box for 'already there', one box of notices", () => {
    const stored = reduce(reduce(ready, { type: "started", task: "page" }), {
      type: "captured",
      outcome: outcome({ notices: ["no_transcript", "metadata_unavailable"], textOnly: true })
    });
    const view = viewOf(stored, pt);
    expect(view.success).toEqual({
      text: "Guardado na Biblioteca",
      variant: "success",
      link: { href: `memora://source/${sourceId}`, label: "Abrir no Memora" }
    });
    expect(view.notices).toEqual([
      "O vídeo foi guardado sem a transcrição.",
      "Não foi possível ler os detalhes do vídeo; ele foi guardado com o que a página mostrava.",
      "A página era muito grande; só o texto foi guardado."
    ]);
    const duplicate = viewOf(
      reduce(reduce(ready, { type: "started", task: "page" }), {
        type: "captured",
        outcome: outcome({ duplicate: true })
      }),
      pt
    );
    expect(duplicate.success).toEqual({
      text: "Já estava na Biblioteca",
      variant: "info",
      link: { href: `memora://source/${sourceId}`, label: "Abrir no Memora" }
    });
    expect(duplicate.notices).toEqual([]);
  });

  it("probes only the layouts Memora's answer can end", () => {
    expect(isProbing(reduce(ready, error("desktop_closed")))).toBe(true);
    expect(isProbing(closed)).toBe(true);
    expect(isProbing(run([{ type: "loaded", pairing: paired }, answered("unknown")]))).toBe(true);
    expect(isProbing(reduce(ready, error("incompatible")))).toBe(false);
    expect(isProbing(ready)).toBe(false);
    expect(isProbing(run([{ type: "loaded", pairing: paired }, answered("other_port")]))).toBe(
      false
    );
    expect(isProbing(run([{ type: "loaded", pairing: unpaired }]))).toBe(false);
    // Looking at the other code form does not probe.
    expect(isProbing(reduce(closed, { type: "useAnotherCode" }))).toBe(false);
  });
});

describe("what the popup says (pt-BR and en)", () => {
  it("says ONE thing about a saved pairing whose address answered, in the desktop's own word", () => {
    const desktop = (locale: string) =>
      JSON.parse(
        readFileSync(
          new URL(`../../../packages/i18n/src/locales/${locale}.json`, import.meta.url),
          "utf8"
        )
      ) as { settingsIntegrations: { gateway: { pairedSince: string } } };
    for (const [folder, locale] of [
      ["pt_BR", "pt-BR"],
      ["en", "en"],
      ["es", "es"],
      ["fr", "fr"],
      ["it", "it"]
    ] as const) {
      const word = desktop(locale).settingsIntegrations.gateway.pairedSince.replace(
        /\s*\{since\}/,
        ""
      );
      expect(catalog(folder).statePaired!.message, folder).toBe(word);
      expect(catalog(folder).statePairedPort!.message, folder).toMatch(new RegExp(`^${word} · `));
      // The two labels this replaces are gone from every catalog.
      for (const gone of ["stateConnected", "stateConnectedPort", "stateResponding"])
        expect(catalog(folder), `${folder}: ${gone}`).not.toHaveProperty(gone);
    }
  });

  it("gives every error its own message, and 'is it open' only to desktop_closed", () => {
    for (const locale of [pt, en]) {
      const messages = new Map<string, ExtensionErrorCode[]>();
      for (const code of extensionErrorCodes) {
        const view = viewOf(reduce(ready, error(code, 47834)), locale);
        expect(view.errorBox?.text, code).toBeTruthy();
        const text = view.errorBox!.text;
        messages.set(text, [...(messages.get(text) ?? []), code]);
      }
      for (const [, codes] of messages) expect(codes).toHaveLength(1);
    }
    for (const code of extensionErrorCodes) {
      const text = viewOf(reduce(ready, error(code, 47834)), pt).errorBox!.text;
      expect(/Ele está aberto\?/.test(text), code).toBe(code === "desktop_closed");
    }
    expect(viewOf(reduce(ready, error("other_port", 47834)), pt).errorBox?.text).toMatch(
      /outra porta \(47834\).*novo código de conexão.*Ajustes › Integrações › Apps pareados/
    );
    expect(viewOf(reduce(ready, error("wrong_client")), pt).errorBox?.text).toMatch(
      /plugin do Obsidian/
    );
  });

  it("keeps the messages true and without a first person (P9)", () => {
    const say = (code: ExtensionErrorCode) => viewOf(reduce(ready, error(code)), pt).errorBox!.text;
    expect(say("rate_limited")).toMatch(/meio minuto/);
    expect(say("connect_timeout")).not.toMatch(/guardad/);
    expect(say("timeout")).toMatch(/pode ter sido guardada/);
    expect(say("too_large")).not.toMatch(/página/);
    expect(say("no_active_tab")).toMatch(/aba/);
    expect(say("cannot_capture_page")).toMatch(/loja de extensões/);
    expect(say("endpoint_refused")).toMatch(/Endereço inválido/);
    expect(say("selection_unreadable")).toMatch(/Não foi possível ler a seleção nesta página/);
    for (const locale of ["pt_BR", "en", "es", "fr", "it"]) {
      const texts = Object.values(catalog(locale)).map((entry) => entry.message);
      for (const text of texts)
        expect(text, `${locale}: ${text}`).not.toMatch(
          /\b(?:Não consegui|Não encontrei|I could not|I found|No pude|No encontré|Je n[’']ai|Non sono riuscito|Non ho trovato)\b/
        );
    }
    expect(catalog("pt_BR").resultStored!.message).toBe("Guardado na Biblioteca");
    expect(catalog("pt_BR").errorDesktopClosed!.message).toBe(
      "Não foi possível falar com o Memora neste Mac. Ele está aberto?"
    );
  });

  it("explains Desconectar in plain words, with the desktop's own verb for revoking a paired app", () => {
    const desktop = (locale: string) =>
      JSON.parse(
        readFileSync(
          new URL(`../../../packages/i18n/src/locales/${locale}.json`, import.meta.url),
          "utf8"
        )
      ) as { settingsIntegrations: { gateway: { revoke: string } } };
    for (const [folder, locale] of [
      ["pt_BR", "pt-BR"],
      ["en", "en"],
      ["es", "es"],
      ["fr", "fr"],
      ["it", "it"]
    ] as const)
      expect(catalog(folder).disconnectNote!.message.toLowerCase(), folder).toContain(
        desktop(locale).settingsIntegrations.gateway.revoke.toLowerCase()
      );
    expect(catalog("pt_BR").disconnectNote!.message).toBe(
      "Isso só esquece o código neste navegador. Para revogar o pareamento, use Ajustes › Integrações › Apps pareados."
    );
  });

  it("says the first-run sentence, the short note and the two exits in pt-BR", () => {
    expect(catalog("pt_BR").firstRun!.message).toBe(
      "O código liga esta extensão ao Memora neste Mac."
    );
    expect(catalog("pt_BR").sendNoteShort!.message).toBe(
      "Só o texto da página vai para o Memora, neste Mac."
    );
    expect(catalog("pt_BR").learnMore!.message).toBe("Saiba mais");
    expect(catalog("pt_BR").useAnotherCode!.message).toBe("Usar outro código");
    expect(catalog("pt_BR").back!.message).toBe("Voltar");
  });
});

describe("the controller", () => {
  type Answers = Record<string, unknown | ((request: ExtensionRequest) => unknown)>;

  function setup(answers: Answers, tabId: number | null = 7) {
    const sent: ExtensionRequest[] = [];
    const states: PopupState[] = [];
    const timers: Array<{ run: () => void; ms: number; cleared: boolean }> = [];
    let clock = 0;
    const controller = createPopupController({
      send: async (request) => {
        sent.push(request);
        const answer = answers[request.type];
        return typeof answer === "function"
          ? (answer as (r: ExtensionRequest) => unknown)(request)
          : answer;
      },
      activeTabId: async () => tabId,
      render: (state) => states.push(state),
      now: () => clock,
      setTimer: (run, ms) => {
        const timer = { run, ms, cleared: false };
        timers.push(timer);
        return timer;
      },
      clearTimer: (handle) => {
        (handle as { cleared: boolean }).cleared = true;
      }
    });
    /** Fires the next pending re-probe after `ms` of clock. */
    const tick = async (ms: number) => {
      clock += ms;
      const next = timers.find((timer) => !timer.cleared && timer.ms === reprobeIntervalMs);
      if (!next) throw new Error("no re-probe is scheduled");
      next.cleared = true;
      next.run();
      await vi.waitFor(() => expect(controller.state).toBeDefined());
      await Promise.resolve();
      await new Promise((resolve) => setImmediate(resolve));
    };
    const types = () => sent.map((request) => request.type);
    return { controller, sent, states, timers, tick, types };
  }
  const pairedAnswers = {
    "get-state": { ok: true, state: paired },
    "check-health": { ok: true, link: "answered" }
  };

  it("opens with the saved pairing and the token-less health check: nothing else is ever asked", async () => {
    const { controller, types } = setup(pairedAnswers);
    await controller.init();
    expect(types()).toEqual(["get-state", "check-health"]);
    expect(controller.state).toMatchObject({ phase: "ready", connection: { link: "answered" } });
    expect(viewOf(controller.state, pt).statusLine?.text).toBe("Pareado · porta 47831");
  });

  it("no code path sends an authenticated request at opening, re-probing or retrying", async () => {
    // Only these messages ever cross at opening: the rest of the worker's messages carry a token.
    let answer: unknown = { ok: true, link: "refused" };
    const { controller, tick, sent } = setup({ ...pairedAnswers, "check-health": () => answer });
    await controller.init();
    await tick(reprobeIntervalMs);
    answer = { ok: true, link: "unknown" };
    await tick(reprobeIntervalMs);
    await controller.retry();
    answer = { ok: true, link: "answered" };
    await controller.retry();
    const allowed = new Set(["get-state", "check-health"]);
    for (const request of sent) expect(allowed.has(request.type), request.type).toBe(true);
  });

  it("a pairing the desktop refused opens in the pairing layout and asks nothing (no health, no token)", async () => {
    const { controller, types } = setup({
      "get-state": { ok: true, state: { ...paired, rejected: true } }
    });
    await controller.init();
    expect(types()).toEqual(["get-state"]);
    expect(viewOf(controller.state, pt)).toMatchObject({
      layout: "pairing",
      errorBox: { where: "top" },
      statusLine: null
    });
  });

  it("a health check that fails in any way ends as 'no answer', never as 'Verificando…'", async () => {
    for (const answer of [
      { ok: false, error: { code: "failed", retryable: true } },
      { ok: false, error: { code: "endpoint_refused", retryable: false } },
      { nonsense: true },
      () => {
        throw new Error("Could not establish connection");
      }
    ]) {
      const { controller } = setup({ ...pairedAnswers, "check-health": answer });
      await controller.init();
      expect(controller.state.connection.link).toBe("unknown");
      expect(viewOf(controller.state, pt)).toMatchObject({
        layout: "blocked",
        showRetry: true,
        statusLine: { text: "Sem resposta do Memora" }
      });
    }
  });

  it("a worker that never answers is bounded: no answer after the bound, and the retry is offered", async () => {
    const { controller, timers } = setup({
      ...pairedAnswers,
      "check-health": () => new Promise(() => undefined)
    });
    const opening = controller.init();
    // The saved pairing was read; the health check is the one waiting (its bound timer is the live one).
    await vi.waitFor(() => expect(controller.state.phase).toBe("ready"));
    expect(controller.state.connection.link).toBeNull();
    expect(viewOf(controller.state, pt).statusLine?.text).toBe("Verificando…");
    const live = timers.filter((timer) => timer.ms === workerAnswerBoundMs && !timer.cleared);
    expect(live).toHaveLength(1);
    live[0]!.run();
    await opening;
    expect(controller.state.connection.link).toBe("unknown");
    expect(layoutOf(controller.state)).toBe("blocked");
  });

  it("nothing is checked when nothing is paired", async () => {
    const none = setup({ "get-state": { ok: true, state: unpaired } });
    await none.controller.init();
    expect(none.types()).toEqual(["get-state"]);
  });

  it("re-probes the token-less health every 3 s, at most 2 minutes, then stops", async () => {
    const { controller, tick, sent, timers } = setup({
      ...pairedAnswers,
      "check-health": { ok: true, link: "refused" }
    });
    await controller.init();
    expect(layoutOf(controller.state)).toBe("blocked");
    expect(timers.at(-1)?.ms).toBe(reprobeIntervalMs);
    let probes = 0;
    for (let elapsed = 0; elapsed < reprobeMaxMs; elapsed += reprobeIntervalMs) {
      if (!timers.some((timer) => !timer.cleared)) break;
      await tick(reprobeIntervalMs);
      probes += 1;
    }
    expect(probes).toBe(reprobeMaxMs / reprobeIntervalMs);
    expect(timers.some((timer) => !timer.cleared)).toBe(false);
    expect(sent.filter((request) => request.type === "check-health")).toHaveLength(1 + probes);
  });

  it("moves to the everyday layout when Memora answers", async () => {
    let answer: unknown = { ok: true, link: "refused" };
    const { controller, tick, types } = setup({ ...pairedAnswers, "check-health": () => answer });
    await controller.init();
    expect(layoutOf(controller.state)).toBe("blocked");
    await tick(reprobeIntervalMs);
    expect(layoutOf(controller.state)).toBe("blocked");
    answer = { ok: true, link: "answered" };
    await tick(reprobeIntervalMs);
    expect(layoutOf(controller.state)).toBe("connected");
    expect(types().every((type) => type === "get-state" || type === "check-health")).toBe(true);
  });

  it("a 'closed' failure after a capture is cleared by the re-probe too", async () => {
    let answer: unknown = { ok: true, link: "answered" };
    const { controller, tick } = setup({
      ...pairedAnswers,
      "check-health": () => answer,
      capture: { ok: false, error: { code: "desktop_closed", retryable: true } }
    });
    await controller.init();
    await controller.capture("page");
    expect(layoutOf(controller.state)).toBe("blocked");
    answer = { ok: true, link: "answered" };
    await tick(reprobeIntervalMs);
    expect(layoutOf(controller.state)).toBe("connected");
    expect(controller.state.phase).toBe("ready");
  });

  it("stops re-probing when the layout changes or the popup goes away", async () => {
    const { controller, timers } = setup({
      ...pairedAnswers,
      "check-health": { ok: true, link: "refused" }
    });
    await controller.init();
    expect(timers.filter((timer) => !timer.cleared)).toHaveLength(1);
    controller.useAnotherCode();
    expect(timers.filter((timer) => !timer.cleared)).toHaveLength(0);
    controller.backFromCode();
    expect(timers.filter((timer) => !timer.cleared)).toHaveLength(1);
    controller.dispose();
    expect(timers.filter((timer) => !timer.cleared)).toHaveLength(0);
  });

  it("'Tentar de novo' checks again at once and gets a new budget", async () => {
    let answer: unknown = { ok: true, link: "refused" };
    const { controller, types, states } = setup({ ...pairedAnswers, "check-health": () => answer });
    await controller.init();
    answer = { ok: true, link: "answered" };
    const retrying = controller.retry();
    expect(controller.state.checking).toBe(true);
    expect(viewOf(controller.state, pt)).toMatchObject({ retrying: true });
    await retrying;
    expect(controller.state.checking).toBe(false);
    expect(layoutOf(controller.state)).toBe("connected");
    expect(types().filter((type) => type !== "get-state" && type !== "check-health")).toEqual([]);
    expect(states.some((state) => state.checking)).toBe(true);
  });

  it("the blocked layout's exits: another code (and back) and disconnecting with its question", async () => {
    const { controller, sent } = setup({
      ...pairedAnswers,
      "check-health": { ok: true, link: "unknown" },
      "pair-code": {
        ok: true,
        state: { ...paired, port: 47840, endpoint: "http://127.0.0.1:47840" }
      },
      disconnect: { ok: true }
    });
    await controller.init();
    expect(layoutOf(controller.state)).toBe("blocked");
    controller.useAnotherCode();
    expect(viewOf(controller.state, pt)).toMatchObject({
      layout: "pairing",
      showBack: true,
      intro: true
    });
    controller.backFromCode();
    expect(layoutOf(controller.state)).toBe("blocked");
    controller.useAnotherCode();
    await controller.pairWithCode("memora-connect-1.abc");
    expect(controller.state).toMatchObject({
      phase: "ready",
      switched: false,
      connection: { port: 47840, link: "answered" }
    });
    expect(layoutOf(controller.state)).toBe("connected");
    // Disconnecting from the blocked layout: nothing is sent until the person confirms.
    const closed = setup({
      ...pairedAnswers,
      "check-health": { ok: true, link: "refused" },
      disconnect: { ok: true }
    });
    await closed.controller.init();
    closed.controller.askDisconnect();
    expect(closed.controller.state.confirming).toBe(true);
    expect(closed.sent.some((request) => request.type === "disconnect")).toBe(false);
    await closed.controller.disconnect();
    expect(layoutOf(closed.controller.state)).toBe("pairing");
    expect(closed.controller.state.connection.paired).toBe(false);
    expect(sent.some((request) => request.type === "pair-code")).toBe(true);
  });

  it("captures the active tab only in the everyday layout and passes the tab id", async () => {
    const { controller, sent, timers } = setup({
      ...pairedAnswers,
      capture: { ok: true, outcome: outcome() }
    });
    await controller.init();
    await controller.capture("selection");
    expect(sent.at(-1)).toEqual({ type: "capture", mode: "selection", tabId: 7 });
    expect(controller.state.phase).toBe("done");
    expect(timers.find((timer) => timer.ms === 8_000)).toMatchObject({ cleared: true });
    const blocked = setup({ ...pairedAnswers, "check-health": { ok: true, link: "refused" } });
    await blocked.controller.init();
    await blocked.controller.capture("page");
    expect(blocked.sent.some((request) => request.type === "capture")).toBe(false);
  });

  it("goes to 'taking longer than usual' when the timer fires, not a silent spinner", async () => {
    let finish: (value: unknown) => void = () => undefined;
    const { controller, timers, states } = setup({
      ...pairedAnswers,
      capture: () => new Promise((resolve) => (finish = resolve))
    });
    await controller.init();
    const pending = controller.capture("page");
    await vi.waitFor(() => expect(timers.some((timer) => timer.ms === 8_000)).toBe(true));
    timers.find((timer) => timer.ms === 8_000)!.run();
    expect(states.at(-1)).toMatchObject({ phase: "working", slow: true });
    finish({ ok: true, outcome: outcome({ duplicate: true }) });
    await pending;
    expect(controller.state.phase).toBe("duplicate");
  });

  it("ignores a second click while a capture runs", async () => {
    let finish: (value: unknown) => void = () => undefined;
    const { controller, sent } = setup({
      ...pairedAnswers,
      capture: () => new Promise((resolve) => (finish = resolve))
    });
    await controller.init();
    const first = controller.capture("page");
    await controller.capture("page");
    await controller.capture("selection");
    expect(sent.filter((request) => request.type === "capture")).toHaveLength(1);
    finish({ ok: true, outcome: outcome() });
    await first;
  });

  it("shows a failure from the worker, a worker that cannot be reached and a garbled answer", async () => {
    const failed = setup({
      ...pairedAnswers,
      capture: { ok: false, error: { code: "no_text", retryable: false } }
    });
    await failed.controller.init();
    await failed.controller.capture("page");
    expect(failed.controller.state).toMatchObject({ phase: "failed", error: { code: "no_text" } });

    const unreachable = setup({
      ...pairedAnswers,
      capture: () => {
        throw new Error("Could not establish connection");
      }
    });
    await unreachable.controller.init();
    await unreachable.controller.capture("page");
    expect(unreachable.controller.state).toMatchObject({
      phase: "failed",
      error: { code: "failed" }
    });

    const garbled = setup({ ...pairedAnswers, capture: { ok: true, outcome: { kind: "nope" } } });
    await garbled.controller.init();
    await garbled.controller.capture("page");
    expect(garbled.controller.state).toMatchObject({ phase: "failed", error: { code: "failed" } });
  });

  it("says there is no tab to capture when there is no active tab", async () => {
    const { controller, sent } = setup(pairedAnswers, null);
    await controller.init();
    await controller.capture("page");
    expect(controller.state).toMatchObject({ phase: "failed", error: { code: "no_active_tab" } });
    expect(sent.some((request) => request.type === "capture")).toBe(false);
  });

  it("pairs with a code, collapses to 'Pareado', and disconnects", async () => {
    const { controller, sent } = setup({
      "get-state": { ok: true, state: unpaired },
      "pair-code": { ok: true, state: paired },
      disconnect: { ok: true }
    });
    await controller.init();
    expect(controller.state.phase).toBe("unpaired");
    await controller.pairWithCode("memora-connect-1.abc");
    expect(sent.at(-1)).toEqual({ type: "pair-code", code: "memora-connect-1.abc" });
    expect(controller.state).toMatchObject({
      phase: "ready",
      connection: { paired: true, link: "answered" }
    });
    expect(viewOf(controller.state, pt).statusLine?.text).toBe("Pareado · porta 47831");
    await controller.disconnect();
    expect(controller.state).toMatchObject({ phase: "unpaired", connection: { paired: false } });
  });

  it("asks before it disconnects: nothing is sent until the person confirms", async () => {
    const { controller, sent } = setup({ ...pairedAnswers, disconnect: { ok: true } });
    await controller.init();
    controller.askDisconnect();
    expect(controller.state.confirming).toBe(true);
    expect(sent.some((request) => request.type === "disconnect")).toBe(false);
    controller.cancelDisconnect();
    expect(controller.state.confirming).toBe(false);
    expect(controller.state.connection.paired).toBe(true);
    controller.askDisconnect();
    await controller.disconnect();
    expect(sent.at(-1)).toEqual({ type: "disconnect" });
    expect(controller.state.connection.paired).toBe(false);
    expect(controller.state.confirming).toBe(false);
  });

  it("shows why pairing failed and stays unpaired; an Avançado failure is marked as one", async () => {
    const code = setup({
      "get-state": { ok: true, state: unpaired },
      "pair-code": { ok: false, error: { code: "wrong_client", retryable: false } }
    });
    await code.controller.init();
    await code.controller.pairWithCode("x");
    expect(code.controller.state).toMatchObject({
      phase: "failed",
      error: { code: "wrong_client" },
      advanced: false,
      connection: { paired: false }
    });
    expect(viewOf(code.controller.state, pt).layout).toBe("pairing");
    const manual = setup({
      "get-state": { ok: true, state: unpaired },
      "pair-manual": { ok: false, error: { code: "endpoint_refused", retryable: false } }
    });
    await manual.controller.init();
    await manual.controller.pairManually({ gatewayBaseUrl: "x", clientId: "c" });
    expect(viewOf(manual.controller.state, pt).errorBox?.where).toBe("advanced-address");
  });

  it("refuses an address before anything is sent", () => {
    const { controller, sent } = setup({});
    controller.refuse("endpoint_refused", { advanced: true });
    expect(controller.state).toMatchObject({
      phase: "failed",
      error: { code: "endpoint_refused" },
      advanced: true
    });
    expect(sent).toHaveLength(0);
  });
});
