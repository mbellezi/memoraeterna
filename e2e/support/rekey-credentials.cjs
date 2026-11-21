/* eslint-disable @typescript-eslint/no-require-imports -- Electron loads this file as CommonJS */
"use strict";
// The journeys' database re-key (REKEY). A profile made by the DEV app (`electron apps/desktop`, app
// name `@app/desktop`) holds `database/credentials.json` encrypted by Electron `safeStorage` under the
// Keychain item "@app/desktop Safe Storage"; the journeys' app, launched as a FILE, is named
// "Electron" and reads "Electron Safe Storage", so it cannot decrypt it and the database reads
// "failed". This one-shot runs under the same binary, launched as a file the same way, so its
// `safeStorage` key is the journeys' own. It reads the password of `<clone>/database/dev-connection.json`
// (written by the DEV app at its last start), encrypts it and writes `<clone>/database/credentials.json`
// in the product's exact shape (`getOrCreateCredentials` of `database-service.ts`: version 1, database,
// user, base64 `encryptedPassword`, `createdAt`; file mode 0600), then exits.
//
//   electron rekey-credentials.cjs <clone folder>
//
// It never prints, logs or returns the password: every message is a fixed sentence, and a parse
// failure is reported without the text of the file (a SyntaxError can quote it).
// The pure part is exported for the unit tests, which inject a fake `safeStorage`.
const {
  chmodSync,
  existsSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync
} = require("node:fs");
const { homedir } = require("node:os");
const { basename, dirname, isAbsolute, join, relative, resolve } = require("node:path");

// The repository this file lives in (`<repo>/e2e/support`).
const repositoryRoot = resolve(__dirname, "..", "..");

const descriptorName = "dev-connection.json";
const credentialsName = "credentials.json";

/**
 * The real path of `path`, or of its nearest existing ancestor with the missing tail appended. It
 * uses the native `realpath(3)`, which gives a folder its on-disk case, so on a case-insensitive
 * volume (APFS) `/Repo/.cache/PROFILES` and `/repo/.cache/profiles` are the same folder here.
 */
function realpathOfNearestAncestor(path) {
  const missing = [];
  let current = resolve(path);
  for (;;) {
    try {
      return join(realpathSync.native(current), ...missing.reverse());
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      const parent = dirname(current);
      if (parent === current) throw error;
      missing.push(basename(current));
      current = parent;
    }
  }
}

function isInside(parent, child) {
  const path = relative(parent, child);
  return path === "" || (!path.startsWith("..") && !isAbsolute(path));
}

/**
 * The main checkout of `repoRoot`: itself, or, when it is a linked worktree (its `.git` is a file,
 * `gitdir: <main>/.git/worktrees/<name>`), the folder that holds the common directory. Read from
 * the files, no process is spawned; anything unexpected gives `repoRoot`.
 */
function mainCheckoutOf(repoRoot) {
  try {
    const marker = join(repoRoot, ".git");
    if (!statSync(marker).isFile()) return repoRoot;
    const line = /^gitdir:\s*(.+?)\s*$/mu.exec(readFileSync(marker, "utf8"));
    if (!line) return repoRoot;
    const linkedDir = resolve(repoRoot, line[1]);
    let commonDir = dirname(dirname(linkedDir));
    try {
      commonDir = resolve(linkedDir, readFileSync(join(linkedDir, "commondir"), "utf8").trim());
    } catch {
      // No `commondir` file: `<main>/.git/worktrees/<name>` names its common directory.
    }
    return dirname(commonDir);
  } catch {
    return repoRoot;
  }
}

/**
 * Refuses a folder whose real path is inside `<repo>/.cache/profiles` or, from a linked worktree, the
 * main checkout's (the measurement profiles), or inside the owner's `~/Library/Application Support`
 * (the default userData): this tool rewrites a `credentials.json`, so it only ever runs on a scratch
 * clone. `repoRoot` and `home` are for tests.
 */
function assertNotProtectedFolder(cloneDir, repoRoot = repositoryRoot, home = homedir()) {
  const real = realpathOfNearestAncestor(cloneDir);
  const roots = [
    join(repoRoot, ".cache", "profiles"),
    join(mainCheckoutOf(repoRoot), ".cache", "profiles"),
    join(home, "Library", "Application Support")
  ];
  for (const root of roots)
    if (isInside(realpathOfNearestAncestor(root), real))
      throw new Error(
        "the clone folder is inside a protected root (.cache/profiles or Application Support)"
      );
}

/**
 * Re-keys the clone's database credential with `safeStorage` (`isEncryptionAvailable`, `encryptString`
 * returning a Buffer, `decryptString`). Returns `{ rekeyed: false, message }` when the clone holds no
 * `dev-connection.json` (nothing is written), `{ rekeyed: true, message }` after the write, and throws
 * with a password-free message otherwise.
 */
function rekeyDatabaseDirectory(cloneDir, safeStorage, now = new Date(), protectedRoots = {}) {
  assertNotProtectedFolder(cloneDir, protectedRoots.repoRoot, protectedRoots.home);
  const databaseDir = join(cloneDir, "database");
  const descriptorPath = join(databaseDir, descriptorName);
  if (!existsSync(descriptorPath))
    return {
      rekeyed: false,
      message: `no ${descriptorName} in ${databaseDir}: the credential was not re-keyed`
    };
  let descriptor;
  try {
    descriptor = JSON.parse(readFileSync(descriptorPath, "utf8"));
  } catch {
    throw new Error(`${descriptorName} is not valid JSON`);
  }
  if (
    typeof descriptor !== "object" ||
    descriptor === null ||
    typeof descriptor.database !== "string" ||
    descriptor.database === "" ||
    typeof descriptor.user !== "string" ||
    descriptor.user === "" ||
    typeof descriptor.password !== "string" ||
    descriptor.password === ""
  )
    throw new Error(`${descriptorName} lacks a database, a user or a password`);
  if (!safeStorage.isEncryptionAvailable())
    throw new Error("Electron safeStorage is not available for local database credentials");
  const encrypted = safeStorage.encryptString(descriptor.password);
  if (safeStorage.decryptString(encrypted) !== descriptor.password)
    throw new Error("safeStorage did not give the database credential back");
  const stored = {
    version: 1,
    database: descriptor.database,
    user: descriptor.user,
    encryptedPassword: encrypted.toString("base64"),
    createdAt: now.toISOString()
  };
  const credentialsPath = join(databaseDir, credentialsName);
  writeFileSync(credentialsPath, `${JSON.stringify(stored, null, 2)}\n`, { mode: 0o600 });
  chmodSync(credentialsPath, 0o600);
  return { rekeyed: true, message: `${credentialsName} re-keyed for ${descriptor.user}` };
}

module.exports = { assertNotProtectedFolder, mainCheckoutOf, rekeyDatabaseDirectory };

// Runs only as the main file of an Electron process. (`require.main === module` is false there, so it
// cannot be the test: under Node, as in the unit tests, `process.versions.electron` is not set.)
if (process.versions.electron) {
  const { mkdtempSync, rmSync } = require("node:fs");
  const { tmpdir } = require("node:os");
  const { app, safeStorage } = require("electron");
  const cloneDir = process.argv[process.argv.length - 1];
  // A throwaway userData, so the one-shot never creates `~/Library/Application Support/Electron`; the
  // Keychain item is named by the app, not by this folder.
  const temporary = mkdtempSync(join(tmpdir(), "memora-rekey-"));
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
        const result = rekeyDatabaseDirectory(cloneDir, safeStorage);
        process.stdout.write(`${result.message}\n`);
        finish(0);
      } catch (error) {
        process.stderr.write(
          `rekey-credentials: ${error instanceof Error ? error.message : "failed"}\n`
        );
        finish(1);
      }
    },
    () => finish(1)
  );
}
