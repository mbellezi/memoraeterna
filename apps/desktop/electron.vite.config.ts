import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";

const rootDir = dirname(fileURLToPath(import.meta.url));
const srcDir = resolve(rootDir, "src");
const dbPackage = resolve(rootDir, "../../packages/db/src/index.ts");
const i18nPackage = resolve(rootDir, "../../packages/i18n/src/index.ts");
const aiPackage = resolve(rootDir, "../../packages/ai/src/index.ts");
const conversionPackage = resolve(rootDir, "../../packages/conversion/src/index.ts");
const domainPackage = resolve(rootDir, "../../packages/domain/src/index.ts");
// The topic-tree engine is main-process only: it has no preload or renderer alias.
const domainTopicTreePackage = resolve(rootDir, "../../packages/domain/src/topic-tree/index.ts");
const integrationContractsPackage = resolve(
  rootDir,
  "../../packages/integration-contracts/src/index.ts"
);

export default defineConfig({
  main: {
    json: { stringify: true },
    plugins: [
      externalizeDepsPlugin({
        exclude: [
          "@app/ai",
          "@app/conversion",
          "@app/db",
          "@app/domain",
          "@app/integration-contracts"
        ]
      })
    ],
    build: {
      rollupOptions: {
        input: {
          index: resolve(rootDir, "src/main/index.ts"),
          "workers/worker-host": resolve(rootDir, "src/main/workers/worker-host.ts")
        },
        external: [
          /^defuddle($|\/)/,
          /^drizzle-orm($|\/)/,
          /^fflate($|\/)/,
          /^linkedom($|\/)/,
          /^node-llama-cpp($|\/)/,
          /^@node-llama-cpp($|\/)/,
          /^pg($|\/)/,
          "pg-native"
        ],
        output: {
          entryFileNames: "[name].js",
          chunkFileNames: "chunks/[name]-[hash].js"
        }
      }
    },
    resolve: {
      alias: {
        "@app/db": dbPackage,
        "@app/ai": aiPackage,
        "@app/conversion": conversionPackage,
        // Must precede "@app/domain", which would otherwise also match the subpath.
        "@app/domain/topic-tree": domainTopicTreePackage,
        "@app/domain": domainPackage,
        "@app/integration-contracts": integrationContractsPackage,
        "@desktop": srcDir
      }
    }
  },
  preload: {
    json: { stringify: false },
    plugins: [
      externalizeDepsPlugin({
        exclude: ["@app/domain", "@app/i18n", "@app/integration-contracts", "zod"]
      })
    ],
    build: {
      rollupOptions: {
        output: {
          entryFileNames: "[name].cjs",
          format: "cjs"
        }
      }
    },
    resolve: {
      alias: {
        "@app/i18n": i18nPackage,
        "@app/domain": domainPackage,
        "@app/integration-contracts": integrationContractsPackage,
        "@desktop": srcDir
      }
    }
  },
  renderer: {
    json: { stringify: false },
    plugins: [react(), tailwindcss()],
    build: {
      // A font stays a file: the CSP allows fonts from 'self' only, never a `data:` URL (KaTeX ships
      // a font under Vite's 4 KiB inline limit).
      assetsInlineLimit: (file: string) => (/\.(woff2?|ttf|otf)$/iu.test(file) ? false : undefined)
    },
    resolve: {
      alias: {
        "@app/i18n": i18nPackage,
        "@app/domain": domainPackage,
        "@app/integration-contracts": integrationContractsPackage,
        "@desktop": srcDir
      }
    }
  }
});
