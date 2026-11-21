import { copyFile, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { defineConfig } from "vite";

import { buildManifest } from "./src/build-manifest.ts";

const root = import.meta.dirname;

export default defineConfig({
  plugins: [
    {
      name: "write-manifest-and-license",
      async closeBundle() {
        // `dist/` holds only what this build writes: the manifest carries package.json's version.
        const template = JSON.parse(await readFile(resolve(root, "manifest.json"), "utf8"));
        const pkg = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
        await writeFile(
          resolve(root, "dist/manifest.json"),
          `${JSON.stringify(buildManifest(template, pkg.version), null, 2)}\n`
        );
        await copyFile(resolve(root, "../../LICENSE"), resolve(root, "dist/LICENSE"));
      }
    }
  ],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      // The popup and the service worker; the page extractor is injected on demand from the worker.
      input: {
        popup: resolve(root, "popup.html"),
        background: resolve(root, "src/background.ts")
      },
      output: {
        entryFileNames: "assets/[name].js",
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]"
      }
    }
  }
});
