import { normalizeEndpoint } from "./endpoint.js";
import { createPopupController } from "./popup-controller.js";
import { viewOf, type PopupState } from "./popup-state.js";

/** The popup's DOM binding: it paints `viewOf(state)` and forwards the person's actions. */

const t = (key: string, substitutions?: string[]): string =>
  chrome.i18n.getMessage(key, substitutions) || key;

document.documentElement.lang = chrome.i18n.getUILanguage();
document.title = t("extensionName");
for (const node of document.querySelectorAll<HTMLElement>("[data-i18n]"))
  node.textContent = t(node.dataset.i18n ?? "");

const nodes = {
  connection: element<HTMLElement>("connection"),
  pairing: element<HTMLElement>("pairing"),
  capture: element<HTMLElement>("capture"),
  status: element<HTMLElement>("status"),
  alert: element<HTMLElement>("alert"),
  notices: element<HTMLUListElement>("notices"),
  open: element<HTMLAnchorElement>("open"),
  disconnectBox: element<HTMLElement>("disconnectBox"),
  code: element<HTMLInputElement>("code"),
  toggleCode: element<HTMLButtonElement>("toggleCode"),
  gatewayBaseUrl: element<HTMLInputElement>("gatewayBaseUrl"),
  clientId: element<HTMLInputElement>("clientId"),
  pairingToken: element<HTMLInputElement>("pairingToken"),
  pairForm: element<HTMLFormElement>("pairForm"),
  manualForm: element<HTMLFormElement>("manualForm"),
  capturePage: element<HTMLButtonElement>("capturePage")
};
const buttons = ["connect", "save", "capturePage", "captureSelection", "disconnect"].map((id) =>
  element<HTMLButtonElement>(id)
);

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
    controller.refuse("endpoint_refused");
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
element<HTMLButtonElement>("captureSelection").addEventListener("click", () => {
  void controller.capture("selection");
});
element<HTMLButtonElement>("disconnect").addEventListener("click", () => {
  void controller.disconnect();
});

void controller.init();

function paint(state: PopupState): void {
  const view = viewOf(state, t);
  nodes.pairing.hidden = !view.showPairing;
  nodes.capture.hidden = !view.showCapture;
  nodes.disconnectBox.hidden = !view.showDisconnect;
  nodes.connection.hidden = view.connection === null;
  if (view.connection) {
    nodes.connection.textContent = view.connection.text;
    nodes.connection.dataset.tone = view.connection.tone;
  }
  for (const button of buttons) button.disabled = view.busy;
  nodes.status.textContent = view.status ?? "";
  nodes.alert.textContent = view.alert ?? "";
  nodes.notices.replaceChildren(
    ...view.notices.map((text) => {
      const item = document.createElement("li");
      item.textContent = text;
      return item;
    })
  );
  nodes.open.hidden = view.link === null;
  if (view.link) {
    nodes.open.href = view.link.href;
    nodes.open.textContent = view.link.label;
  }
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
