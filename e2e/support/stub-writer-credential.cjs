/* eslint-disable @typescript-eslint/no-require-imports -- Electron loads this file as CommonJS */
"use strict";
// The stub base's writer credential (`stub-base.ts`). A record run's base holds the real ChatGPT /
// Codex credential in `credentials/ai-secrets.json`, one entry encrypted by the journeys' app with
// Electron `safeStorage` (`signInWriter` of `global-setup.ts`). A clone of it becomes a stub base when
// that one entry holds the DEV Codex credential stub instead, encrypted the same way. This one-shot
// runs under the harness's own Electron binary, launched as a file like the journeys' app (as
// `rekey-credentials.cjs`), so its `safeStorage` key is the one that app reads; it never decrypts the
// entry it replaces, keeps its reference (the provider row names it) and writes the file in the
// product's exact shape (`CredentialService`: version 1, `secrets`, file mode 0600).
//
//   MEMORA_JOURNEYS_WRITER_STUB='<the stub as JSON>' electron stub-writer-credential.cjs <clone folder>
//
// The stub is a fixed dummy (`devCodexCredential` of `codex-sign-in.ts`), handed over by the caller so
// it has one source. Every message is a fixed sentence: it never quotes the file, whose old entry is
// the real credential.
const { chmodSync, existsSync, readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const stubKnob = "MEMORA_JOURNEYS_WRITER_STUB";

/**
 * The credential file's text with its single entry's value replaced by `encrypted` (base64). Throws,
 * without quoting the file, unless it is the product's shape (version 1, `secrets` an object of
 * strings) holding exactly one entry.
 */
function replaceSingleSecret(content, encrypted) {
  let file;
  try {
    file = JSON.parse(content);
  } catch {
    throw new Error("credentials/ai-secrets.json is not valid JSON");
  }
  if (
    typeof file !== "object" ||
    file === null ||
    file.version !== 1 ||
    typeof file.secrets !== "object" ||
    file.secrets === null ||
    Array.isArray(file.secrets)
  )
    throw new Error("credentials/ai-secrets.json is not the product's credential file");
  const references = Object.keys(file.secrets);
  if (references.length !== 1 || typeof file.secrets[references[0]] !== "string")
    throw new Error(
      `credentials/ai-secrets.json holds ${references.length} entries, not the writer's one`
    );
  if (typeof encrypted !== "string" || encrypted === "")
    throw new Error("the stub was not encrypted");
  return `${JSON.stringify({ version: 1, secrets: { [references[0]]: encrypted } }, null, 2)}\n`;
}

/**
 * Replaces the clone's writer credential with `stub` (a string) encrypted by `safeStorage`
 * (`isEncryptionAvailable`, `encryptString` returning a Buffer, `decryptString`), and checks the
 * written file gives the stub back. Throws with a credential-free message.
 */
function stubWriterDirectory(cloneDir, safeStorage, stub) {
  if (typeof stub !== "string" || stub === "") throw new Error("no stub credential was given");
  const path = join(cloneDir, "credentials", "ai-secrets.json");
  if (!existsSync(path)) throw new Error("the clone has no credentials/ai-secrets.json");
  if (!safeStorage.isEncryptionAvailable())
    throw new Error("Electron safeStorage is not available for the writer's credential");
  const encrypted = safeStorage.encryptString(stub);
  if (safeStorage.decryptString(encrypted) !== stub)
    throw new Error("safeStorage did not give the stub back");
  const next = replaceSingleSecret(readFileSync(path, "utf8"), encrypted.toString("base64"));
  writeFileSync(path, next, { mode: 0o600 });
  chmodSync(path, 0o600);
  const written = JSON.parse(readFileSync(path, "utf8")).secrets;
  const values = Object.values(written);
  if (values.length !== 1 || safeStorage.decryptString(Buffer.from(values[0], "base64")) !== stub)
    throw new Error("the written credential file does not hold the stub");
  return { stubbed: true, message: "the writer's credential is the DEV stub" };
}

module.exports = { replaceSingleSecret, stubWriterDirectory, stubKnob };

// Runs only as the main file of an Electron process (as `rekey-credentials.cjs`).
if (process.versions.electron) {
  const { mkdtempSync, rmSync } = require("node:fs");
  const { tmpdir } = require("node:os");
  const { isAbsolute } = require("node:path");
  const { app, safeStorage } = require("electron");
  const cloneDir = process.argv[process.argv.length - 1];
  const stub = process.env[stubKnob];
  // A throwaway userData, so the one-shot never creates `~/Library/Application Support/Electron`.
  const temporary = mkdtempSync(join(tmpdir(), "memora-stub-writer-"));
  app.setPath("userData", join(temporary, "profile"));
  app.disableHardwareAcceleration();
  const finish = (code) => {
    rmSync(temporary, { recursive: true, force: true });
    app.exit(code);
  };
  app.whenReady().then(
    () => {
      try {
        if (!isAbsolute(cloneDir)) throw new Error("the clone folder must be an absolute path");
        const result = stubWriterDirectory(cloneDir, safeStorage, stub);
        process.stdout.write(`${result.message}\n`);
        finish(0);
      } catch (error) {
        process.stderr.write(
          `stub-writer-credential: ${error instanceof Error ? error.message : "failed"}\n`
        );
        finish(1);
      }
    },
    () => finish(1)
  );
}
