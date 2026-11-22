import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import { extensionErrorCodes, type ExtensionErrorCode } from "./errors.js";
import type { CaptureOutcome, ExtensionRequest } from "./messages.js";
import { createPopupController } from "./popup-controller.js";
import {
  initialState,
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

const answered: PopupEvent = { type: "health", link: "answered", connected: true };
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
  port?: number
): Extract<PopupEvent, { type: "failed" }> => ({
  type: "failed",
  error: { code, retryable: false, ...(port === undefined ? {} : { port }) }
});

function run(events: PopupEvent[]): PopupState {
  return events.reduce(reduce, initialState);
}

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
    expect(
      run([...ready, { type: "started", task: "page" }, { type: "captured", outcome: outcome() }])
        .phase
    ).toBe("done");
    expect(
      run([
        ...ready,
        { type: "started", task: "page" },
        { type: "captured", outcome: outcome({ duplicate: true }) }
      ]).phase
    ).toBe("duplicate");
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

  it("pairing makes it ready and reachable; disconnecting makes it unpaired again", () => {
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

  it("learns the link from what failed: refused or another port, never from other errors", () => {
    const base: PopupEvent[] = [{ type: "loaded", pairing: paired }, answered];
    expect(run([...base, error("desktop_closed")]).connection.link).toBe("refused");
    expect(run([...base, error("other_port", 47835)]).connection).toMatchObject({
      link: "other_port",
      otherPort: 47835
    });
    for (const code of ["no_text", "timeout", "connect_timeout", "failed", "too_large"] as const)
      expect(run([...base, error(code)]).connection.link, code).toBe("answered");
  });

  it("leaves Connected as soon as a 401 says the pairing no longer works, and returns with a success", () => {
    const base: PopupEvent[] = [{ type: "loaded", pairing: paired }, answered];
    expect(run(base).connection.connected).toBe(true);
    expect(run([...base, error("token_rejected")]).connection.connected).toBe(false);
    expect(run([...base, error("not_paired")]).connection.connected).toBe(false);
    expect(run([...base, error("no_text")]).connection.connected).toBe(true);
    const revived = run([
      { type: "loaded", pairing: paired },
      { type: "health", link: "answered", connected: false },
      { type: "started", task: "page" },
      { type: "captured", outcome: outcome() }
    ]);
    expect(revived.connection).toMatchObject({ link: "answered", connected: true });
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
});

describe("what the popup says (pt-BR)", () => {
  const ready = run([{ type: "loaded", pairing: paired }, answered]);

  it("shows the pairing form only when unpaired, or when the pairing is dead", () => {
    const view = viewOf(run([{ type: "loaded", pairing: unpaired }]), pt);
    expect(view).toMatchObject({ showPairing: true, showCapture: false, showDisconnect: false });
    expect(viewOf(ready, pt)).toMatchObject({
      showPairing: false,
      showCapture: true,
      showDisconnect: true
    });
    expect(viewOf(reduce(ready, error("token_rejected")), pt).showPairing).toBe(true);
    expect(viewOf(reduce(ready, error("no_text")), pt).showPairing).toBe(false);
  });

  it("says Conectado only after a handshake, never from a health answer alone", () => {
    expect(viewOf(ready, pt).connection).toEqual({ text: "Conectado · porta 47831", tone: "ok" });
    const heardOnly = run([
      { type: "loaded", pairing: paired },
      { type: "health", link: "answered", connected: false }
    ]);
    expect(viewOf(heardOnly, pt).connection).toEqual({
      text: "Memora responde na porta 47831",
      tone: "muted"
    });
    expect(viewOf(heardOnly, en).connection?.text).toBe("Memora answers on port 47831");
    // A pairing the desktop revoked leaves Conectado at the 401.
    expect(viewOf(reduce(ready, error("token_rejected")), pt).connection?.text).toBe(
      "Memora responde na porta 47831"
    );
  });

  it("says each link state in its own words, and claims nothing it does not know", () => {
    const state = (link: "refused" | "answered" | "unknown" | "other_port", otherPort?: number) =>
      viewOf(
        run([
          { type: "loaded", pairing: paired },
          { type: "health", link, otherPort, connected: true }
        ]),
        pt
      ).connection;
    expect(state("refused")).toEqual({ text: "O Memora não está aberto", tone: "warn" });
    expect(state("unknown")).toEqual({ text: "Sem resposta do Memora", tone: "muted" });
    expect(state("other_port", 47835)).toEqual({
      text: "Memora em outra porta (47835)",
      tone: "warn"
    });
    expect(
      viewOf(reduce(initialState, { type: "loaded", pairing: paired }), pt).connection
    ).toEqual({ text: "Verificando…", tone: "muted" });
    // The chip never says "not open" for anything but a refused connection.
    for (const link of ["answered", "unknown", "other_port"] as const)
      expect(state(link, 47835)?.text).not.toMatch(/não está aberto/);
  });

  it("disables every button and says so while working, and says it is slow", () => {
    const working = reduce(ready, { type: "started", task: "page" });
    expect(viewOf(working, pt)).toMatchObject({ busy: true, status: "Capturando…" });
    expect(viewOf(reduce(working, { type: "slow" }), pt).status).toMatch(
      /demorando mais que o normal/
    );
    expect(viewOf(reduce(ready, { type: "started", task: "pair" }), pt).status).toBe("Conectando…");
  });

  it("says where it went, with a link, and the notices in words", () => {
    const done = viewOf(
      reduce(reduce(ready, { type: "started", task: "page" }), {
        type: "captured",
        outcome: outcome({ notices: ["stored_only", "no_transcript"], textOnly: true })
      }),
      pt
    );
    expect(done.status).toBe("Guardada na Biblioteca");
    expect(done.link).toEqual({ href: `memora://source/${sourceId}`, label: "Abrir no Memora" });
    expect(done.notices).toEqual([
      "Guardada sem indexação: o Memora não tem um modelo de busca local pronto.",
      "O vídeo foi guardado sem a transcrição.",
      "A página era muito grande; só o texto foi guardado."
    ]);
    expect(done.alert).toBeNull();
  });

  it("says a duplicate was already in the Library, with the same link", () => {
    const view = viewOf(
      reduce(reduce(ready, { type: "started", task: "page" }), {
        type: "captured",
        outcome: outcome({ duplicate: true, notices: ["metadata_unavailable"] })
      }),
      pt
    );
    expect(view.status).toBe("Já estava na Biblioteca");
    expect(view.link?.href).toBe(`memora://source/${sourceId}`);
    expect(view.notices[0]).toMatch(/detalhes do vídeo/);
  });

  it("gives every error its own message, and 'not open' only to desktop_closed", () => {
    const messages = new Map<string, ExtensionErrorCode[]>();
    for (const locale of [pt, en]) {
      messages.clear();
      for (const code of extensionErrorCodes) {
        const alert = viewOf(reduce(ready, error(code, 47834)), locale).alert!;
        expect(alert, code).toBeTruthy();
        messages.set(alert, [...(messages.get(alert) ?? []), code]);
      }
      // One true message per case: no two codes share a message.
      for (const [, codes] of messages) expect(codes).toHaveLength(1);
    }
    for (const code of extensionErrorCodes) {
      const text = viewOf(reduce(ready, error(code, 47834)), pt).alert!;
      expect(/Ele está aberto\?/.test(text), code).toBe(code === "desktop_closed");
    }
    expect(viewOf(reduce(ready, error("other_port", 47834)), pt).alert).toMatch(
      /outra porta \(47834\).*novo código de conexão.*Ajustes › Integrações › Apps pareados/
    );
    expect(viewOf(reduce(ready, error("wrong_client")), pt).alert).toMatch(/plugin do Obsidian/);
  });

  it("keeps the messages true (N6): half a minute, no capture saved on a handshake timeout, no 'page' for a selection", () => {
    const say = (code: ExtensionErrorCode) => viewOf(reduce(ready, error(code)), pt).alert!;
    expect(say("rate_limited")).toMatch(/meio minuto/);
    expect(say("connect_timeout")).not.toMatch(/guardada/);
    expect(say("timeout")).toMatch(/pode ter sido guardada/);
    expect(say("too_large")).not.toMatch(/página/);
    expect(say("no_active_tab")).toMatch(/aba/);
    expect(say("page_unreadable")).not.toMatch(/navegador|loja/);
    expect(say("cannot_capture_page")).toMatch(/loja de extensões/);
    expect(say("endpoint_refused")).toMatch(/Endereço inválido/);
    expect(say("selection_unreadable")).toMatch(/Não consegui ler a seleção nesta página/);
    expect(say("no_selection")).not.toMatch(/Nada está selecionado/);
  });

  it("uses the same states in English", () => {
    expect(viewOf(ready, en).connection?.text).toBe("Connected · port 47831");
    expect(viewOf(reduce(ready, error("no_selection")), en).alert).toMatch(
      /found no selected text/
    );
  });
});

describe("the controller", () => {
  function setup(answers: Record<string, unknown>, tabId: number | null = 7) {
    const sent: ExtensionRequest[] = [];
    const states: PopupState[] = [];
    const timers: Array<{ run: () => void; ms: number; cleared: boolean }> = [];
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
      setTimer: (run, ms) => {
        const timer = { run, ms, cleared: false };
        timers.push(timer);
        return timer;
      },
      clearTimer: (handle) => {
        (handle as { cleared: boolean }).cleared = true;
      }
    });
    return { controller, sent, states, timers };
  }
  const pairedAnswers = {
    "get-state": { ok: true, state: paired },
    "check-health": { ok: true, link: "answered", connected: true }
  };

  it("loads the pairing and the reachability", async () => {
    const { controller } = setup(pairedAnswers);
    await controller.init();
    expect(controller.state).toMatchObject({
      phase: "ready",
      connection: { link: "answered", connected: true }
    });
  });

  it("captures the active tab, shows the result and passes the tab id", async () => {
    const { controller, sent, timers } = setup({
      ...pairedAnswers,
      capture: { ok: true, outcome: outcome() }
    });
    await controller.init();
    await controller.capture("selection");
    expect(sent.at(-1)).toEqual({ type: "capture", mode: "selection", tabId: 7 });
    expect(controller.state.phase).toBe("done");
    expect(timers).toHaveLength(1);
    expect(timers[0]).toMatchObject({ ms: 8_000, cleared: true });
  });

  it("goes to 'taking longer than usual' when the timer fires, not a silent spinner", async () => {
    let finish: (value: unknown) => void = () => undefined;
    const { controller, timers, states } = setup({
      ...pairedAnswers,
      capture: () => new Promise((resolve) => (finish = resolve))
    });
    await controller.init();
    const pending = controller.capture("page");
    await vi.waitFor(() => expect(timers).toHaveLength(1));
    timers[0]!.run();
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

  it("says the page cannot be captured when there is no active tab", async () => {
    const { controller, sent } = setup(pairedAnswers, null);
    await controller.init();
    await controller.capture("page");
    expect(controller.state).toMatchObject({
      phase: "failed",
      error: { code: "no_active_tab" }
    });
    expect(sent.some((request) => request.type === "capture")).toBe(false);
  });

  it("pairs with a code, collapses to Conectado, and disconnects", async () => {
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
    await controller.disconnect();
    expect(controller.state).toMatchObject({ phase: "unpaired", connection: { paired: false } });
  });

  it("shows why pairing failed and stays unpaired", async () => {
    const { controller } = setup({
      "get-state": { ok: true, state: unpaired },
      "pair-code": { ok: false, error: { code: "wrong_client", retryable: false } }
    });
    await controller.init();
    await controller.pairWithCode("x");
    expect(controller.state).toMatchObject({
      phase: "failed",
      error: { code: "wrong_client" },
      connection: { paired: false }
    });
    expect(viewOf(controller.state, pt)).toMatchObject({ showPairing: true });
  });

  it("refuses an address before anything is sent", () => {
    const { controller, sent } = setup({});
    controller.refuse("endpoint_refused");
    expect(controller.state).toMatchObject({
      phase: "failed",
      error: { code: "endpoint_refused" }
    });
    expect(sent).toHaveLength(0);
  });
});
