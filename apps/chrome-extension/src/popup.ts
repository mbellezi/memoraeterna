import { normalizeEndpoint } from "./endpoint.js";
import { createPopupController } from "./popup-controller.js";
import { viewOf, type PopupState } from "./popup-state.js";

/** The popup's DOM binding: it paints `viewOf(state)` and forwards the person's actions. */

const t = (key: string, substitutions?: string[]): string =>
  chrome.i18n.getMessage(key, substitutions) || key;

/**
 * A desktop path ("Ajustes › Integrações › Apps pareados › Parear um app…") may break only at a "›":
 * every space inside a label is a no-break space.
 */
function pathText(path: string): string {
  return path
    .split(" › ")
    .map((label) => label.replace(/ /g, " "))
    .join(" › ");
}

document.documentElement.lang = chrome.i18n.getUILanguage();
document.title = t("extensionName");
for (const node of document.querySelectorAll<HTMLElement>("[data-i18n]"))
  node.textContent = t(node.dataset.i18n ?? "");
element<HTMLElement>("codeHint").textContent = pathText(t("codeHint"));

const nodes = {
  app: element<HTMLElement>("app"),
  connection: element<HTMLElement>("connection"),
  connectionGlyph: document.getElementById("connectionGlyph") as unknown as SVGUseElement,
  connectionText: element<HTMLElement>("connectionText"),
  slotTop: element<HTMLElement>("slotTop"),
  pairing: element<HTMLElement>("pairing"),
  intro: element<HTMLElement>("intro"),
  blocked: element<HTMLElement>("blocked"),
  capture: element<HTMLElement>("capture"),
  actions: element<HTMLElement>("actions"),
  note: element<HTMLElement>("note"),
  progress: element<HTMLElement>("progress"),
  progressText: element<HTMLElement>("progressText"),
  connecting: element<HTMLElement>("connecting"),
  connectingText: element<HTMLElement>("connectingText"),
  slotResult: element<HTMLElement>("slotResult"),
  slotAddress: element<HTMLElement>("slotAddress"),
  slotForm: element<HTMLElement>("slotForm"),
  slowBox: element<HTMLElement>("slowBox"),
  slow: element<HTMLElement>("slow"),
  successBox: element<HTMLElement>("successBox"),
  successGlyph: document.getElementById("successGlyph") as unknown as SVGUseElement,
  useOtherCode: element<HTMLButtonElement>("useOtherCode"),
  back: element<HTMLButtonElement>("back"),
  status: element<HTMLElement>("status"),
  open: element<HTMLAnchorElement>("open"),
  noticesBox: element<HTMLElement>("noticesBox"),
  notices: element<HTMLUListElement>("notices"),
  alertBox: element<HTMLElement>("alertBox"),
  alert: element<HTMLElement>("alert"),
  footer: element<HTMLElement>("footer"),
  disconnect: element<HTMLButtonElement>("disconnect"),
  confirmBox: element<HTMLElement>("confirmBox"),
  confirmDisconnect: element<HTMLButtonElement>("confirmDisconnect"),
  cancelDisconnect: element<HTMLButtonElement>("cancelDisconnect"),
  retry: element<HTMLButtonElement>("retry"),
  connect: element<HTMLButtonElement>("connect"),
  code: element<HTMLInputElement>("code"),
  toggleCode: element<HTMLButtonElement>("toggleCode"),
  gatewayBaseUrl: element<HTMLInputElement>("gatewayBaseUrl"),
  clientId: element<HTMLInputElement>("clientId"),
  pairingToken: element<HTMLInputElement>("pairingToken"),
  pairForm: element<HTMLFormElement>("pairForm"),
  manualForm: element<HTMLFormElement>("manualForm"),
  advanced: element<HTMLDetailsElement>("advanced"),
  footerActions: element<HTMLElement>("footerActions"),
  capturePage: element<HTMLButtonElement>("capturePage"),
  captureSelection: element<HTMLButtonElement>("captureSelection")
};

const controller = createPopupController({
  send: (request) => chrome.runtime.sendMessage(request),
  activeTabId: async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab?.id ?? null;
  },
  render: paint
});

nodes.pairForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void controller.pairWithCode(nodes.code.value).then(afterPairing);
});
nodes.manualForm.addEventListener("submit", (event) => {
  event.preventDefault();
  // The same rule the client applies before every request: exactly http://127.0.0.1:<port> (a typed
  // localhost is rewritten first); the token never goes anywhere else.
  const typed = nodes.gatewayBaseUrl.value.trim();
  const gatewayBaseUrl = typed ? normalizeEndpoint(typed) : "";
  if (gatewayBaseUrl === null) {
    controller.refuse("endpoint_refused", { advanced: true });
    return;
  }
  const token = nodes.pairingToken.value.trim();
  void controller
    .pairManually({
      gatewayBaseUrl,
      clientId: nodes.clientId.value.trim(),
      ...(token ? { pairingToken: token } : {})
    })
    .then(afterPairing);
});
nodes.toggleCode.addEventListener("click", () => {
  const show = nodes.code.type === "password";
  nodes.code.type = show ? "text" : "password";
  nodes.toggleCode.setAttribute("aria-pressed", String(show));
  nodes.toggleCode.textContent = t(show ? "hideCode" : "showCode");
});
nodes.capturePage.addEventListener("click", () => {
  void controller.capture("page");
});
nodes.captureSelection.addEventListener("click", () => {
  void controller.capture("selection");
});
nodes.retry.addEventListener("click", () => {
  void controller.retry();
});
// Desconectar asks first, inline: the focus goes into the question and comes back to the button.
nodes.disconnect.addEventListener("click", () => {
  controller.askDisconnect();
  nodes.cancelDisconnect.focus();
});
nodes.cancelDisconnect.addEventListener("click", cancelDisconnect);
// "Usar outro código": the pairing layout, with "Voltar"; the focus goes to where the person types.
nodes.useOtherCode.addEventListener("click", () => {
  controller.useAnotherCode();
  nodes.code.focus();
});
nodes.back.addEventListener("click", () => {
  controller.backFromCode();
  nodes.useOtherCode.focus();
});
nodes.confirmBox.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    event.preventDefault();
    cancelDisconnect();
  }
});
nodes.confirmDisconnect.addEventListener("click", () => {
  void controller.disconnect().then(() => {
    if (!nodes.pairing.hidden) nodes.code.focus();
  });
});
addEventListener("pagehide", () => controller.dispose());

// The opening is over when the saved pairing is read and, for a paired popup, the health check and
// the one confirmation are answered: the page says so (the browser proof waits for this marker).
void controller.init().then(() => {
  nodes.app.dataset.opened = "true";
});

function cancelDisconnect(): void {
  controller.cancelDisconnect();
  nodes.disconnect.focus();
}

/** Puts `box` in the slot its layout uses. */
function place(box: HTMLElement, slot: HTMLElement): void {
  if (box.parentElement !== slot) slot.append(box);
}

function tidySlots(): void {
  for (const slot of [nodes.slotTop, nodes.slotResult, nodes.slotAddress, nodes.slotForm])
    slot.hidden = [...slot.children].every((child) => (child as HTMLElement).hidden);
}

function paint(state: PopupState): void {
  const view = viewOf(state, t);
  nodes.app.dataset.layout = view.layout;

  // The line under the title.
  nodes.connection.hidden = view.statusLine === null;
  if (view.statusLine) {
    nodes.connectionText.textContent = view.statusLine.text;
    nodes.connection.dataset.tone = view.statusLine.tone;
    nodes.connectionGlyph.setAttribute("href", `#glyph-${view.statusLine.glyph}`);
  }

  // The pairing layout.
  nodes.pairing.hidden = !view.showPairing;
  nodes.intro.hidden = !view.intro;
  const connectingNow = view.progress?.where === "pairing";
  nodes.connecting.hidden = !connectingNow;
  nodes.connect.hidden = connectingNow;
  nodes.connectingText.textContent = connectingNow ? (view.progress?.text ?? "") : "";

  // The blocked layout.
  nodes.blocked.hidden = !view.showRetry;
  nodes.retry.disabled = view.retrying;

  // The everyday layout.
  nodes.capture.hidden = !view.showCapture;
  const working = view.progress?.where === "capture";
  nodes.actions.hidden = !view.showActions;
  nodes.capturePage.disabled = view.actionsDisabled;
  nodes.captureSelection.disabled = view.actionsDisabled;
  nodes.progress.hidden = !working;
  nodes.progressText.textContent = working ? (view.progress?.text ?? "") : "";
  nodes.note.hidden = !view.showNote;
  nodes.footer.hidden = !view.showFooter;
  nodes.footerActions.hidden = view.confirming;
  nodes.disconnect.hidden = false;
  nodes.useOtherCode.hidden = !view.showUseOtherCode;
  nodes.back.hidden = !view.showBack;
  nodes.confirmBox.hidden = !view.confirming;

  // The boxes: success first, then one box of notices; an error where its layout puts it.
  nodes.slowBox.hidden = view.slow === null;
  nodes.slow.textContent = view.slow ?? "";
  nodes.successBox.hidden = view.success === null;
  if (view.success) {
    // Saved is a success box; "already in the Library" is an info box (nothing new was stored).
    nodes.successBox.dataset.variant = view.success.variant;
    nodes.successGlyph.setAttribute("href", `#glyph-${view.success.variant}`);
  }
  nodes.status.textContent = view.success?.text ?? "";
  nodes.open.hidden = !view.success?.link;
  if (view.success?.link) {
    nodes.open.href = view.success.link.href;
    nodes.open.textContent = view.success.link.label;
  }
  nodes.noticesBox.hidden = view.notices.length === 0;
  nodes.notices.replaceChildren(
    ...view.notices.map((text) => {
      const item = document.createElement("li");
      item.textContent = text;
      return item;
    })
  );
  nodes.alertBox.hidden = view.errorBox === null;
  nodes.alert.textContent = view.errorBox?.text ?? "";
  const where = view.errorBox?.where;
  place(
    nodes.alertBox,
    where === "top"
      ? nodes.slotTop
      : where === "advanced-address"
        ? nodes.slotAddress
        : where === "advanced-form"
          ? nodes.slotForm
          : nodes.slotResult
  );
  if (where === "advanced-address" || where === "advanced-form") nodes.advanced.open = true;
  tidySlots();

  // The advanced form shows the saved address and client id back, never the token, but only when
  // nothing is being typed: a failed attempt keeps what the person typed.
  if (state.connection.paired && state.phase === "ready") {
    nodes.gatewayBaseUrl.value = state.connection.endpoint ?? "";
    nodes.clientId.value = state.connection.clientId ?? "";
    nodes.pairingToken.placeholder = t("codeSaved");
  } else if (!state.connection.paired) {
    nodes.pairingToken.placeholder = "";
    // Disconnecting forgets the values, so the fields forget them too.
    if (state.phase === "unpaired") {
      nodes.gatewayBaseUrl.value = "";
      nodes.clientId.value = "";
    }
  }
}

/** A secret leaves its field as soon as it is saved; the focus goes to the first action. */
function afterPairing(): void {
  if (controller.state.phase === "failed") return;
  nodes.code.value = "";
  nodes.code.type = "password";
  nodes.toggleCode.setAttribute("aria-pressed", "false");
  nodes.toggleCode.textContent = t("showCode");
  nodes.pairingToken.value = "";
  nodes.capturePage.focus();
}

function element<T extends HTMLElement>(id: string): T {
  const value = document.getElementById(id);
  if (!value) throw new Error(`missing_${id}`);
  return value as T;
}
