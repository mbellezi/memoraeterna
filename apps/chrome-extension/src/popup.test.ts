import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import { reprobeIntervalMs, reprobeMaxMs } from "./config.js";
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
const paired = { paired: true, endpoint: "http://127.0.0.1:47831", clientId: "c", port: 47831 };
const unpaired = { paired: false, endpoint: null, clientId: null, port: null };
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

/** A paired popup whose saved pairing was confirmed in this opening. */
const connected = run([{ type: "loaded", pairing: paired }, answered(), { type: "confirmed" }]);
/** A paired popup that heard `/health` but has not confirmed the pairing. */
const responding = run([{ type: "loaded", pairing: paired }, answered()]);

describe("the state machine", () => {
  it("starts loading, then rests as unpaired or ready", () => {
    expect(initialState.phase).toBe("loading");
    expect(run([{ type: "loaded", pairing: unpaired }]).phase).toBe("unpaired");
    expect(run([{ type: "loaded", pairing: paired }]).phase).toBe("ready");
  });

  it("works, then is done, or already in the Library, or failed", () => {
    const ready: PopupEvent[] = [{ type: "loaded", pairing: paired }];
    expect(run([...ready, { type: "started", task: "page" }])).toMatchObject({
      phase: "working",
      task: "page",
      slow: false
    });
    const captured = (duplicate: boolean): PopupEvent[] => [
      ...ready,
      { type: "started", task: "page" },
      { type: "captured", outcome: outcome({ duplicate }) }
    ];
    expect(run(captured(false)).phase).toBe("done");
    expect(run(captured(true)).phase).toBe("duplicate");
    expect(run([...ready, { type: "started", task: "page" }, error("no_text")]).phase).toBe(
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

  it("pairing makes it ready and connected; disconnecting makes it unpaired again", () => {
    const state = run([
      { type: "loaded", pairing: unpaired },
      { type: "started", task: "pair" },
      { type: "paired", pairing: paired }
    ]);
    expect(state).toMatchObject({
      phase: "ready",
      connection: { paired: true, port: 47831, link: "answered", connected: true }
    });
    expect(run([{ type: "loaded", pairing: paired }, { type: "disconnected" }])).toMatchObject({
      phase: "unpaired",
      connection: { paired: false, endpoint: null, clientId: null }
    });
  });

  it("is connected only by a confirmation, a pairing or a capture, never by a health answer", () => {
    expect(responding.connection).toMatchObject({ link: "answered", connected: false });
    expect(connected.connection.connected).toBe(true);
    const revived = run([
      { type: "loaded", pairing: paired },
      answered(),
      { type: "started", task: "page" },
      { type: "captured", outcome: outcome() }
    ]);
    expect(revived.connection).toMatchObject({ link: "answered", connected: true });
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

  it("leaves Connected as soon as a 401 says the pairing no longer works", () => {
    expect(connected.connection.connected).toBe(true);
    for (const code of ["token_rejected", "not_paired", "incompatible"] as const)
      expect(reduce(connected, error(code)).connection.connected, code).toBe(false);
    expect(reduce(connected, error("no_text")).connection.connected).toBe(true);
  });

  it("ends a 'closed' failure when Memora answers again, but not incompatible versions", () => {
    const closed = reduce(connected, error("desktop_closed"));
    expect(closed.phase).toBe("failed");
    expect(reduce(closed, answered()).phase).toBe("ready");
    const incompatible = reduce(connected, error("incompatible"));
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
    const asked = reduce(connected, { type: "disconnectAsked" });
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
      reduce(reduce(connected, { type: "started", task: "page" }), { type: "disconnectAsked" })
        .confirming
    ).toBe(false);
  });
});

/** Every state the machine can be in, over every link, session and failure. */
function everyState(): PopupState[] {
  const states: PopupState[] = [initialState];
  const links: LinkState[] = ["answered", "refused", "unknown", "other_port"];
  for (const pairing of [unpaired, paired])
    for (const link of links)
      for (const confirmed of [false, true]) {
        const base = run([
          { type: "loaded", pairing },
          { type: "health", link, otherPort: link === "other_port" ? 47835 : undefined },
          ...(confirmed ? [{ type: "confirmed" } as const] : [])
        ]);
        states.push(
          base,
          reduce(base, { type: "started", task: "page" }),
          reduce(base, { type: "started", task: "selection" }),
          reduce(base, { type: "started", task: "pair" }),
          reduce(base, { type: "started", task: "disconnect" }),
          reduce(reduce(base, { type: "started", task: "page" }), { type: "slow" }),
          reduce(reduce(base, { type: "started", task: "page" }), {
            type: "captured",
            outcome: outcome({ notices: ["stored_only"], textOnly: true })
          }),
          reduce(reduce(base, { type: "started", task: "page" }), {
            type: "captured",
            outcome: outcome({ duplicate: true })
          }),
          reduce(base, { type: "disconnectAsked" }),
          reduce(base, { type: "checkStarted" })
        );
        for (const code of extensionErrorCodes)
          states.push(reduce(base, error(code, 47835)), reduce(base, error(code, 47835, true)));
      }
  return states;
}

describe("the three layouts", () => {
  it("maps every state to exactly one layout, and never mixes the form with the capture buttons", () => {
    const states = everyState();
    expect(states.length).toBeGreaterThan(400);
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
        expect(view.showNote).toBe(false);
        expect(view.showRetry).toBe(false);
        expect(view.layout).toBe("pairing");
      }
      // Blocked: a message, a retry, no form, no footer, buttons disabled or hidden.
      if (view.layout === "blocked") {
        expect(view.errorBox?.where).toBe("top");
        expect(view.showRetry).toBe(true);
        expect(view.showPairing).toBe(false);
        expect(view.showFooter).toBe(false);
        expect(view.showNote).toBe(false);
        if (view.showActions) expect(view.actionsDisabled).toBe(true);
      }
      // Connected: the buttons are enabled, or replaced by the progress line.
      if (view.layout === "connected") {
        expect(view.showPairing).toBe(false);
        expect(view.showRetry).toBe(false);
        expect(view.actionsDisabled).toBe(false);
        expect(view.showActions !== (view.progress !== null)).toBe(true);
        expect(view.showFooter).toBe(view.progress === null);
      }
      // The status never says "Conectado" without a confirmed session or in another layout's error.
      if (view.statusLine?.glyph === "check") {
        expect(state.connection.connected).toBe(true);
        expect(view.layout).toBe("connected");
      }
      // Only one place for a message.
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
      "wrong_client",
      "rate_limited"
    ] as const) {
      const state = reduce(connected, error(code, 47835));
      const view = viewOf(state, pt);
      if (code === "rate_limited") {
        // A throttle on a saved pairing is shown where the person is: the everyday layout.
        expect(view.layout, code).toBe("connected");
        continue;
      }
      expect(view.layout, code).toBe("pairing");
      expect(view.errorBox?.where, code).toBe("top");
      expect(view.intro).toBe(true);
    }
    const first = viewOf(run([{ type: "loaded", pairing: unpaired }]), pt);
    expect(first).toMatchObject({
      layout: "pairing",
      intro: true,
      errorBox: null,
      statusLine: null
    });
    expect(first.intro).toBe(true);
    // A rate limit while pairing stays in the form.
    expect(
      viewOf(run([{ type: "loaded", pairing: unpaired }, error("rate_limited")]), pt)
    ).toMatchObject({
      layout: "pairing",
      errorBox: { where: "top" }
    });
  });

  it("pairing: another port keeps its warning line; the connection is not claimed", () => {
    const state = run([
      { type: "loaded", pairing: paired },
      { type: "health", link: "other_port", otherPort: 47835 }
    ]);
    expect(viewOf(state, pt).statusLine).toEqual({
      text: "Memora em outra porta (47835)",
      tone: "warn",
      glyph: "warning"
    });
    expect(viewOf(state, pt).layout).toBe("pairing");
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
    // The same code pasted in the main field is an error at the top, never about the advanced form.
    expect(viewOf(reduce(base, error("endpoint_refused")), pt).errorBox?.where).toBe("top");
    expect(viewOf(reduce(base, error("invalid_code")), pt).errorBox?.where).toBe("top");
    expect(viewOf(reduce(base, error("wrong_client")), pt).errorBox?.where).toBe("top");
  });

  it("blocked: not open and no answer say what to do, the buttons are disabled, never hidden", () => {
    const closed = viewOf(run([{ type: "loaded", pairing: paired }, answered("refused")]), pt);
    expect(closed).toMatchObject({
      layout: "blocked",
      showRetry: true,
      showActions: true,
      actionsDisabled: true,
      showFooter: false,
      showPairing: false
    });
    expect(closed.errorBox).toEqual({
      text: "O Memora não está aberto. Abra o Memora neste Mac e tente de novo.",
      where: "top"
    });
    expect(closed.statusLine).toEqual({
      text: "O Memora não está aberto",
      tone: "warn",
      glyph: "warning"
    });
    const silent = viewOf(run([{ type: "loaded", pairing: paired }, answered("unknown")]), pt);
    expect(silent.errorBox?.text).toBe(
      "O Memora não respondeu. Veja se ele está aberto e tente de novo."
    );
    expect(silent.actionsDisabled).toBe(true);
    // After a failed capture the same layout speaks with the failure's own words.
    const failed = viewOf(reduce(connected, error("desktop_closed")), pt);
    expect(failed.layout).toBe("blocked");
    expect(failed.errorBox?.text).toBe(
      "Não foi possível falar com o Memora neste Mac. Ele está aberto?"
    );
  });

  it("blocked: incompatible versions hide the buttons and never say Conectado", () => {
    const view = viewOf(reduce(connected, error("incompatible")), pt);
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
    expect(view.statusLine?.text).not.toMatch(/Conectado/);
    expect(view.errorBox?.text).toMatch(/versões incompatíveis/);
  });

  it("connected: the buttons, one note, the footer; a result below; never the form", () => {
    const view = viewOf(connected, pt);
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
    expect(view.statusLine).toEqual({
      text: "Conectado · porta 47831",
      tone: "ok",
      glyph: "check"
    });
  });

  it("working: one progress line replaces the buttons and the footer; the slow box comes under it", () => {
    const working = reduce(connected, { type: "started", task: "page" });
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
    // Pairing shows its own progress in the form, not in the capture area.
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

  it("results: one success box with the link, one info box with every notice", () => {
    const stored = reduce(reduce(connected, { type: "started", task: "page" }), {
      type: "captured",
      outcome: outcome({ notices: ["no_transcript", "metadata_unavailable"], textOnly: true })
    });
    const view = viewOf(stored, pt);
    expect(view.success).toEqual({
      text: "Guardado na Biblioteca",
      link: { href: `memora://source/${sourceId}`, label: "Abrir no Memora" }
    });
    expect(view.notices).toEqual([
      "O vídeo foi guardado sem a transcrição.",
      "Não foi possível ler os detalhes do vídeo; ele foi guardado com o que a página mostrava.",
      "A página era muito grande; só o texto foi guardado."
    ]);
    expect(view.showActions && view.showFooter).toBe(true);
    const duplicate = viewOf(
      reduce(reduce(connected, { type: "started", task: "page" }), {
        type: "captured",
        outcome: outcome({ duplicate: true })
      }),
      pt
    );
    expect(duplicate.success?.text).toBe("Já estava na Biblioteca");
    expect(duplicate.success?.link?.href).toBe(`memora://source/${sourceId}`);
    expect(duplicate.notices).toEqual([]);
  });

  it("the question about disconnecting is part of the footer", () => {
    const asked = viewOf(reduce(connected, { type: "disconnectAsked" }), pt);
    expect(asked).toMatchObject({ layout: "connected", confirming: true, showFooter: true });
    expect(viewOf(connected, pt).confirming).toBe(false);
  });

  it("probes only the layouts Memora's answer can end", () => {
    expect(isProbing(reduce(connected, error("desktop_closed")))).toBe(true);
    expect(isProbing(run([{ type: "loaded", pairing: paired }, answered("refused")]))).toBe(true);
    expect(isProbing(run([{ type: "loaded", pairing: paired }, answered("unknown")]))).toBe(true);
    expect(isProbing(reduce(connected, error("incompatible")))).toBe(false);
    expect(isProbing(connected)).toBe(false);
    expect(isProbing(run([{ type: "loaded", pairing: paired }, answered("other_port")]))).toBe(
      false
    );
    expect(isProbing(run([{ type: "loaded", pairing: unpaired }]))).toBe(false);
  });
});

describe("what the popup says (pt-BR and en)", () => {
  it("says Conectado only after a confirmed session, never from a health answer alone", () => {
    expect(viewOf(connected, pt).statusLine).toEqual({
      text: "Conectado · porta 47831",
      tone: "ok",
      glyph: "check"
    });
    expect(viewOf(responding, pt).statusLine).toEqual({
      text: "Memora responde na porta 47831",
      tone: "muted",
      glyph: "dot"
    });
    expect(viewOf(responding, en).statusLine?.text).toBe("Memora answers on port 47831");
    expect(viewOf(reduce(connected, error("token_rejected")), pt).statusLine).toBeNull();
    expect(viewOf(reduce(initialState, { type: "loaded", pairing: paired }), pt).layout).toBe(
      "connected"
    );
    expect(
      viewOf(reduce(initialState, { type: "loaded", pairing: paired }), pt).statusLine
    ).toEqual({
      text: "Verificando…",
      tone: "muted",
      glyph: "dot"
    });
  });

  it("gives every error its own message, and 'is it open' only to desktop_closed", () => {
    for (const locale of [pt, en]) {
      const messages = new Map<string, ExtensionErrorCode[]>();
      for (const code of extensionErrorCodes) {
        const view = viewOf(reduce(connected, error(code, 47834)), locale);
        expect(view.errorBox?.text, code).toBeTruthy();
        const text = view.errorBox!.text;
        messages.set(text, [...(messages.get(text) ?? []), code]);
      }
      // One true message per case: no two codes share a message.
      for (const [, codes] of messages) expect(codes).toHaveLength(1);
    }
    for (const code of extensionErrorCodes) {
      const text = viewOf(reduce(connected, error(code, 47834)), pt).errorBox!.text;
      expect(/Ele está aberto\?/.test(text), code).toBe(code === "desktop_closed");
    }
    expect(viewOf(reduce(connected, error("other_port", 47834)), pt).errorBox?.text).toMatch(
      /outra porta \(47834\).*novo código de conexão.*Ajustes › Integrações › Apps pareados/
    );
    expect(viewOf(reduce(connected, error("wrong_client")), pt).errorBox?.text).toMatch(
      /plugin do Obsidian/
    );
  });

  it("keeps the messages true and without a first person (P9)", () => {
    const say = (code: ExtensionErrorCode) =>
      viewOf(reduce(connected, error(code)), pt).errorBox!.text;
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

  it("explains Desconectar with the desktop's own word for removing a paired app", () => {
    const desktop = (locale: string) =>
      JSON.parse(
        readFileSync(
          new URL(`../../../packages/i18n/src/locales/${locale}.json`, import.meta.url),
          "utf8"
        )
      ) as { settingsIntegrations: { gateway: { revoke: string } } };
    const pairs: Array<[string, string]> = [
      ["pt_BR", "pt-BR"],
      ["en", "en"],
      ["es", "es"],
      ["fr", "fr"],
      ["it", "it"]
    ];
    for (const [folder, locale] of pairs)
      expect(catalog(folder).disconnectNote!.message, folder).toContain(
        desktop(locale).settingsIntegrations.gateway.revoke
      );
  });

  it("says the first-run sentence and the short note in each language", () => {
    expect(catalog("pt_BR").firstRun!.message).toBe(
      "O código liga esta extensão ao Memora neste Mac."
    );
    expect(catalog("pt_BR").sendNoteShort!.message).toBe(
      "Só o texto da página vai para o Memora, neste Mac."
    );
    expect(catalog("pt_BR").learnMore!.message).toBe("Saiba mais");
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
    /** Fires the next pending timer after `ms` of clock. */
    const tick = async (ms: number) => {
      clock += ms;
      const next = timers.find((timer) => !timer.cleared && timer.ms !== 8_000);
      if (!next) throw new Error("no re-probe is scheduled");
      next.cleared = true;
      next.run();
      await vi.waitFor(() => expect(controller.state).toBeDefined());
      await Promise.resolve();
      await new Promise((resolve) => setImmediate(resolve));
    };
    const types = () => sent.map((request) => request.type);
    return { controller, sent, states, timers, tick, types, clock: () => clock };
  }
  const pairedAnswers = {
    "get-state": { ok: true, state: paired },
    "check-health": { ok: true, link: "answered" },
    "confirm-session": { ok: true }
  };

  it("opens: the saved pairing, the token-less health, then ONE confirmation; then Conectado", async () => {
    const { controller, types } = setup(pairedAnswers);
    await controller.init();
    expect(types()).toEqual(["get-state", "check-health", "confirm-session"]);
    expect(controller.state).toMatchObject({
      phase: "ready",
      connection: { link: "answered", connected: true }
    });
  });

  it("before the confirmation answers, the status is the neutral 'Memora responde na porta N'", async () => {
    let finish: (value: unknown) => void = () => undefined;
    const { controller, states } = setup({
      ...pairedAnswers,
      "confirm-session": () => new Promise((resolve) => (finish = resolve))
    });
    const opening = controller.init();
    await vi.waitFor(() => expect(controller.state.connection.link).toBe("answered"));
    expect(viewOf(controller.state, pt).statusLine?.text).toBe("Memora responde na porta 47831");
    finish({ ok: true });
    await opening;
    expect(viewOf(controller.state, pt).statusLine?.text).toBe("Conectado · porta 47831");
    expect(states.some((state) => state.connection.connected)).toBe(true);
  });

  it("a revoked pairing: the confirmation is refused once, never retried, and the pairing layout opens", async () => {
    const { controller, types, timers } = setup({
      ...pairedAnswers,
      "confirm-session": { ok: false, error: { code: "token_rejected", retryable: false } }
    });
    await controller.init();
    expect(types().filter((type) => type === "confirm-session")).toHaveLength(1);
    expect(controller.state).toMatchObject({
      phase: "failed",
      error: { code: "token_rejected" },
      connection: { connected: false }
    });
    expect(viewOf(controller.state, pt)).toMatchObject({
      layout: "pairing",
      errorBox: { where: "top" }
    });
    expect(timers).toHaveLength(0);
  });

  it("an answer that is not a refusal (a timeout, the throttle) makes no claim and is not retried", async () => {
    for (const code of ["connect_timeout", "rate_limited", "failed", "desktop_closed"] as const) {
      const { controller, types } = setup({
        ...pairedAnswers,
        "confirm-session": { ok: false, error: { code, retryable: true } }
      });
      await controller.init();
      expect(
        types().filter((type) => type === "confirm-session"),
        code
      ).toHaveLength(1);
      expect(controller.state).toMatchObject({
        phase: "ready",
        connection: { link: "answered", connected: false }
      });
      expect(viewOf(controller.state, pt).statusLine?.text).toBe("Memora responde na porta 47831");
    }
  });

  it("incompatible versions at the confirmation open the blocked layout without probing", async () => {
    const { controller, timers } = setup({
      ...pairedAnswers,
      "confirm-session": { ok: false, error: { code: "incompatible", retryable: false } }
    });
    await controller.init();
    expect(viewOf(controller.state, pt)).toMatchObject({ layout: "blocked", showActions: false });
    expect(timers).toHaveLength(0);
  });

  it("nothing is confirmed when Memora does not answer, or when nothing is paired", async () => {
    const closed = setup({ ...pairedAnswers, "check-health": { ok: true, link: "refused" } });
    await closed.controller.init();
    expect(closed.types()).toEqual(["get-state", "check-health"]);
    const none = setup({ "get-state": { ok: true, state: unpaired } });
    await none.controller.init();
    expect(none.types()).toEqual(["get-state"]);
  });

  it("re-probes the token-less health every 3 s, at most 2 minutes, then stops", async () => {
    const { controller, tick, types, sent, timers } = setup({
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
    // Bounded: after the budget nothing is scheduled any more.
    expect(timers.some((timer) => !timer.cleared)).toBe(false);
    // Every probe was the token-less health: nothing authenticated was sent.
    expect(types().filter((type) => type === "confirm-session")).toHaveLength(0);
    expect(sent.filter((request) => request.type === "check-health")).toHaveLength(1 + probes);
  });

  it("moves to the everyday layout when Memora answers, and confirms the pairing once", async () => {
    let answer: unknown = { ok: true, link: "refused" };
    const { controller, tick, types } = setup({
      ...pairedAnswers,
      "check-health": () => answer
    });
    await controller.init();
    expect(layoutOf(controller.state)).toBe("blocked");
    await tick(reprobeIntervalMs);
    expect(layoutOf(controller.state)).toBe("blocked");
    answer = { ok: true, link: "answered" };
    await tick(reprobeIntervalMs);
    expect(layoutOf(controller.state)).toBe("connected");
    expect(controller.state.connection).toMatchObject({ link: "answered", connected: true });
    expect(types().filter((type) => type === "confirm-session")).toHaveLength(1);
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
    controller.dispose();
    expect(timers.filter((timer) => !timer.cleared)).toHaveLength(0);
  });

  it("'Tentar de novo' checks again at once, confirms when Memora answers, and gets a new budget", async () => {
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
    expect(types().filter((type) => type === "confirm-session")).toHaveLength(1);
    expect(states.some((state) => state.checking)).toBe(true);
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
    // Blocked: a capture is refused before anything is sent.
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

  it("pairs with a code (no second confirmation), collapses to Conectado, and disconnects", async () => {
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
      connection: { paired: true, link: "answered", connected: true }
    });
    expect(sent.some((request) => request.type === "confirm-session")).toBe(false);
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
