import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { buildManifest, isChromeVersion, manifestVersion } from "./build-manifest.js";
import { errorMessageKeys } from "./errors.js";
import { popupMessageKeys } from "./popup-state.js";

const root = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const manifest = JSON.parse(read("manifest.json")) as Record<string, unknown>;
const locales = ["en", "es", "fr", "it", "pt_BR"] as const;
type Catalog = Record<string, { message: string; placeholders?: Record<string, unknown> }>;
const catalogs = Object.fromEntries(
  locales.map((locale) => [
    locale,
    JSON.parse(read(`public/_locales/${locale}/messages.json`)) as Catalog
  ])
) as Record<(typeof locales)[number], Catalog>;

/** Every source file of the extension that is not a test. */
const sources = readdirSync(new URL("src/", root))
  .filter(
    (file) => file.endsWith(".ts") && !file.endsWith(".test.ts") && file !== "test-support.ts"
  )
  .map((file) => ({ file, text: read(`src/${file}`) }));

function usedKeys(): Set<string> {
  const keys = new Set<string>();
  for (const match of JSON.stringify(manifest).matchAll(/__MSG_(\w+)__/g)) keys.add(match[1]!);
  for (const match of read("popup.html").matchAll(/data-i18n="(\w+)"/g)) keys.add(match[1]!);
  for (const { text } of sources) {
    for (const match of text.matchAll(/\b(?:getMessage|t)\(\s*"(\w+)"/g)) keys.add(match[1]!);
  }
  for (const key of Object.values(errorMessageKeys)) keys.add(key);
  for (const key of popupMessageKeys) keys.add(key);
  // The worker's badge titles and the popup's own label for the saved code.
  keys.add("resultStored").add("resultDuplicate").add("codeSaved").add("hideCode");
  return keys;
}

describe("the manifest", () => {
  it("asks for exactly the decided permissions: no tabs, no static content script, no broad hosts", () => {
    expect([...(manifest.permissions as string[])].sort()).toEqual([
      "activeTab",
      "contextMenus",
      "scripting",
      "storage"
    ]);
    expect(manifest.host_permissions).toEqual(["http://127.0.0.1/*"]);
    expect(manifest).not.toHaveProperty("content_scripts");
    expect(manifest).not.toHaveProperty("optional_host_permissions");
    expect(manifest).not.toHaveProperty("externally_connectable");
    expect(JSON.stringify(manifest)).not.toMatch(/<all_urls>|\*:\/\/\*|https?:\/\/\*/);
  });

  it("is Manifest V3, not allowed in incognito, with a minimum Chrome version", () => {
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.incognito).toBe("not_allowed");
    expect(Number(manifest.minimum_chrome_version)).toBeGreaterThanOrEqual(116);
    expect(manifest.default_locale).toBe("en");
  });

  it("declares the icons, the toolbar icon, the shortcut and a worker that exists as a source", () => {
    const sizes = ["16", "32", "48", "128"];
    expect(Object.keys(manifest.icons as object)).toEqual(sizes);
    const action = manifest.action as {
      default_icon: Record<string, string>;
      default_popup: string;
    };
    expect(Object.keys(action.default_icon)).toEqual(sizes);
    expect(action.default_popup).toBe("popup.html");
    for (const size of sizes) {
      const png = readFileSync(new URL(`public/icons/icon-${size}.png`, root));
      expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      expect(png.readUInt32BE(16)).toBe(Number(size));
      expect(png.readUInt32BE(20)).toBe(Number(size));
    }
    expect(manifest.commands).toEqual({
      "capture-page": {
        suggested_key: { default: "Alt+Shift+M" },
        description: "__MSG_commandCapturePage__"
      }
    });
    expect(sources.map((source) => source.file)).toContain("background.ts");
  });

  it("takes its version from package.json at build time", () => {
    expect(manifest).not.toHaveProperty("version");
    expect(buildManifest(manifest, "1.2.3").version).toBe("1.2.3");
    expect(buildManifest(manifest, "0.0.0").version).toBe("0.1.0");
    expect(manifestVersion("2.0.0.1")).toBe("2.0.0.1");
    expect(() => manifestVersion("1.2.3-beta")).toThrow();
    expect(isChromeVersion("65536.0")).toBe(false);
    expect(isChromeVersion("01.2")).toBe(false);
  });

  it("keeps Chrome's length limits on the name and description", () => {
    for (const locale of locales) {
      expect(catalogs[locale].extensionName!.message.length).toBeLessThanOrEqual(75);
      expect(catalogs[locale].extensionDescription!.message.length).toBeLessThanOrEqual(132);
    }
  });
});

/** After a build, the folder Chrome loads must say the same: the built manifest and its files. */
const built = new URL("dist/", root);
// dist/ is a local, ignored build: it is checked only when a build has just been made and says so
// (`MEMORA_EXTENSION_DIST_CHECK=1 npx vitest run apps/chrome-extension`, after `npm run build`), so a
// stale folder on someone's disk never fails the repository's checks.
const distChecked =
  process.env.MEMORA_EXTENSION_DIST_CHECK === "1" && existsSync(new URL("manifest.json", built));

describe.skipIf(!distChecked)("the built folder (dist/)", () => {
  const dist = (path: string) => readFileSync(new URL(path, built));
  const builtManifest = () =>
    JSON.parse(dist("manifest.json").toString("utf8")) as Record<string, unknown>;

  it("carries the source manifest plus the injected version, and nothing broader", () => {
    const { version, ...rest } = builtManifest();
    expect(rest).toEqual(manifest);
    expect(manifestVersion(String(version))).toBe(version);
    expect([...(rest.permissions as string[])].sort()).toEqual([
      "activeTab",
      "contextMenus",
      "scripting",
      "storage"
    ]);
    expect(rest.host_permissions).toEqual(["http://127.0.0.1/*"]);
    expect(rest).not.toHaveProperty("content_scripts");
  });

  it("holds every file the manifest names", () => {
    const named = JSON.stringify(builtManifest());
    const paths = [
      ...new Set([...named.matchAll(/"((?:icons|assets)\/[^"]+|popup\.html)"/g)].map((m) => m[1]!))
    ];
    expect(paths.length).toBeGreaterThan(5);
    for (const path of paths) expect(dist(path).length, path).toBeGreaterThan(0);
    for (const size of [16, 32, 48, 128]) {
      const png = dist(`icons/icon-${size}.png`);
      expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      expect(png.readUInt32BE(16)).toBe(size);
    }
    for (const locale of locales)
      expect(dist(`_locales/${locale}/messages.json`).length).toBeGreaterThan(0);
  });

  it("builds only the Vite output: no tsc files in dist/", () => {
    const names = readdirSync(built, { recursive: true }).map(String);
    expect(names.filter((name) => /\.(d\.ts|tsbuildinfo)$|\.test\./.test(name))).toEqual([]);
    expect(names).not.toContain("content.js");
  });
});

describe("the locales", () => {
  it("define every key the manifest, the page and the code use, in all five languages", () => {
    const used = [...usedKeys()];
    expect(used.length).toBeGreaterThan(40);
    for (const locale of locales)
      for (const key of used) expect(catalogs[locale][key], `${locale}: ${key}`).toBeDefined();
  });

  it("have the same keys everywhere, and no key nothing uses", () => {
    const reference = Object.keys(catalogs.en).sort();
    for (const locale of locales)
      expect(Object.keys(catalogs[locale]).sort(), locale).toEqual(reference);
    expect(reference.filter((key) => !usedKeys().has(key))).toEqual([]);
  });

  it("have the same placeholders everywhere, each one used in the text", () => {
    for (const key of Object.keys(catalogs.en)) {
      const expected = Object.keys(catalogs.en[key]!.placeholders ?? {}).sort();
      for (const locale of locales) {
        const entry = catalogs[locale][key]!;
        expect(Object.keys(entry.placeholders ?? {}).sort(), `${locale}: ${key}`).toEqual(expected);
        const inText = [...entry.message.matchAll(/\$([A-Z_]+)\$/g)].map((match) =>
          match[1]!.toLowerCase()
        );
        expect(inText.sort(), `${locale}: ${key}`).toEqual(expected);
        expect(entry.message.trim(), `${locale}: ${key}`).toBe(entry.message);
        expect(entry.message.length, `${locale}: ${key}`).toBeGreaterThan(0);
      }
    }
  });

  it("translate rather than copy the English text, with the Italian verb the desktop uses", () => {
    const same = ["popupTitle", "clientId"];
    for (const locale of locales.filter((locale) => locale !== "en"))
      for (const [key, entry] of Object.entries(catalogs[locale])) {
        if (same.includes(key) || key === "stateConnectedPort") continue;
        expect(entry.message, `${locale}: ${key}`).not.toBe(catalogs.en[key]!.message);
      }
    expect(catalogs.it.codeHint!.message).toContain("Abbina");
  });

  it("name the path to pairing as the desktop does, and say Memora, not the desktop", () => {
    const path: Record<(typeof locales)[number], string> = {
      en: "Settings › Integrations › Paired apps",
      es: "Ajustes › Integraciones › Apps emparejadas",
      fr: "Réglages › Intégrations › Apps associées",
      it: "Impostazioni › Integrazioni › App abbinate",
      pt_BR: "Ajustes › Integrações › Apps pareados"
    };
    for (const locale of locales) {
      expect(catalogs[locale].codeHint!.message).toContain(path[locale]);
      expect(catalogs[locale].errorNotPaired!.message).toContain(path[locale]);
      expect(
        Object.values(catalogs[locale])
          .map((entry) => entry.message)
          .join(" ")
      ).not.toMatch(/desktop|gateway/i);
    }
    expect(catalogs.pt_BR.resultStored!.message).toBe("Guardado na Biblioteca");
    expect(catalogs.pt_BR.resultDuplicate!.message).toBe("Já estava na Biblioteca");
    expect(catalogs.pt_BR.codeLabel!.message).toBe("Cole o código de conexão");
    expect(catalogs.pt_BR.codeSaved!.message).toBe("código guardado");
  });
});

describe("the popup page", () => {
  const html = read("popup.html");

  it("loads only its own files, with no inline script", () => {
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/);
    expect(html).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
  });

  it("never echoes the token into a field and turns autocomplete off on every field", () => {
    for (const input of html.matchAll(/<input[\s\S]*?\/>/g)) {
      expect(input[0], input[0]).toMatch(/autocomplete="off"/);
      expect(input[0]).not.toMatch(/\bvalue=/);
    }
    for (const form of html.matchAll(/<form[^>]*>/g)) expect(form[0]).toMatch(/autocomplete="off"/);
    expect(html).toMatch(/id="code"[^>]*type="password"|type="password"[^>]*id="code"/);
    expect(html).toMatch(/id="pairingToken" type="password"/);
  });

  it("has a polite status box, an alert box, a progress line and a live chip", () => {
    expect(html).toMatch(/id="successBox"[^>]*role="status"/);
    expect(html).toMatch(/id="slowBox"[^>]*role="status"/);
    expect(html).toMatch(/id="alertBox"[^>]*role="alert"/);
    expect(html).toMatch(/id="progress"[^>]*role="status"/);
    expect(html).toMatch(/id="connection"[^>]*aria-live="polite"/);
  });

  it("links its hints to the controls and has a toggle for the code", () => {
    expect(html).toMatch(/id="code"[\s\S]*?aria-describedby="codeHint"/);
    expect(html).toContain('id="codeHint"');
    expect(html).toMatch(/id="toggleCode"[\s\S]*?aria-controls="code"[\s\S]*?aria-pressed="false"/);
    expect(html).toMatch(/id="capturePage"[\s\S]*?aria-describedby="sendNote"/);
    expect(html).toMatch(/id="confirmBox"[^>]*role="group"[^>]*aria-labelledby="disconnectNote"/);
    for (const id of ["sendNote", "youtubeNote", "disconnectNote"])
      expect(html).toContain(`id="${id}"`);
  });

  it("holds the three layouts' parts: the form, the retry, the buttons, the one note with Saiba mais, the footer", () => {
    for (const id of [
      "pairing",
      "blocked",
      "capture",
      "footer",
      "slotTop",
      "slotResult",
      "useOtherCode",
      "back",
      "retry"
    ])
      expect(html).toContain(`id="${id}"`);
    expect(html).toMatch(/<details id="learnMore"[\s\S]*?data-i18n="learnMore"/);
    expect(html).toMatch(/id="sendNote"[^>]*data-i18n="sendNoteShort"/);
    expect(html).toMatch(/h1[^>]*data-i18n="popupTitle"/);
    // Glyphs are decorative: the words carry the meaning.
    for (const svg of html.matchAll(/<svg\b[^>]*>/g))
      expect(svg[0]).toContain('aria-hidden="true"');
  });

  it("labels every input", () => {
    for (const match of html.matchAll(/<input[^>]*id="(\w+)"/g))
      expect(html).toContain(`for="${match[1]}"`);
  });
});
