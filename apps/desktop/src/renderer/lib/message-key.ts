import { messages, type MessageKey } from "@app/i18n";

/**
 * Whether the catalog has a message under this key (a leaf of the English messages): a string read
 * from outside the renderer (a refusal's reason, a stored key) is shown only when it names one.
 */
export function isMessageKey(value: string): value is MessageKey {
  let node: unknown = messages.en;
  for (const part of value.split(".")) {
    if (typeof node !== "object" || node === null || !Object.hasOwn(node, part)) return false;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string";
}
