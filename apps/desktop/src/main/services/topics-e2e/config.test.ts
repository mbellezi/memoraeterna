import { describe, expect, it } from "vitest";

import { defaultCodexModel } from "./codex-writer.js";
import {
  RecordedRouteSchema,
  RouteSpecSchema,
  UsageError,
  defaultCassetteName,
  defaultEmbeddingCatalogId,
  parseE2eArgs,
  recordedRoute,
  routeFromFile,
  usage
} from "./config.js";
import type { E2eConfig } from "./config.js";

const root = "/repo";
const parse = (...args: string[]): E2eConfig => {
  const config = parseE2eArgs(args, { repositoryRoot: root });
  if (config === "help") throw new Error("unexpected help");
  return config;
};

describe("the options of the zero-config end-to-end test", () => {
  it("replays by default, against the cassette in .cache, with the E6 time budget", () => {
    const config = parse();
    expect(config).toMatchObject({
      mode: "replay",
      synthetic: false,
      sourceKey: "plos-one-murre-dros-2015",
      route: null,
      locale: "pt-BR",
      laneTimeoutMs: 15 * 60_000,
      cassetteDir: null,
      keep: false
    });
    expect(config.manifestPath).toBe("/repo/scripts/golden/manifest.json");
  });

  it("answers --help and rejects unknown options", () => {
    expect(parseE2eArgs(["--help"], { repositoryRoot: root })).toBe("help");
    expect(() => parse("--nope")).toThrow(UsageError);
    expect(() => parse("--mode", "sideways")).toThrow(/record, replay or both/);
  });

  it("makes the synthetic self-test record and replay in one go, and refuses a route for it", () => {
    expect(parse("--synthetic").mode).toBe("both");
    expect(parse("--synthetic", "--mode", "replay").mode).toBe("replay");
    expect(() => parse("--mode", "both")).toThrow(/needs --synthetic/);
    expect(() => parse("--synthetic", "--writer-model", "x")).toThrow(/own route/);
  });

  it("lets a replay take no route and no token cap", () => {
    expect(() => parse("--profile", "scratch")).toThrow(/Replay configures its own route/);
    expect(() => parse("--writer-model", "x")).toThrow(/drop --writer-model/);
    expect(() => parse("--max-tokens", "1000")).toThrow(/only applies to a recording/);
  });

  it("takes a raisable cap file only where --max-tokens applies, and only beside it (D54, TCAP2)", () => {
    const codex = [
      "--mode",
      "record",
      "--codex-credential-file",
      "/home/me/codex.json",
      "--embedding-gguf",
      "/m/e.gguf",
      "--max-tokens",
      "900000"
    ];
    expect(parse(...codex).maxTokensFile).toBeNull();
    expect(parse().maxTokensFile).toBeNull();
    // Resolved against the workspace root, or kept when absolute.
    expect(parse(...codex, "--max-tokens-file", ".cache/f6/orec/te-cap").maxTokensFile).toBe(
      "/repo/.cache/f6/orec/te-cap"
    );
    expect(parse(...codex, "--max-tokens-file", "/tmp/te-cap")).toMatchObject({
      maxTokens: 900_000,
      maxTokensFile: "/tmp/te-cap"
    });
    // A replay refuses it as it refuses --max-tokens; the file never stands for the cap.
    expect(() => parse("--max-tokens-file", "/tmp/te-cap")).toThrow(
      /needs --max-tokens: the file raises the cap in force/
    );
    expect(() => parse("--max-tokens", "5", "--max-tokens-file", "/tmp/te-cap")).toThrow(
      /--max-tokens only applies to a recording/
    );
    expect(() => parse(...codex.slice(0, -2), "--max-tokens-file", "/tmp/te-cap")).toThrow(
      /needs --max-tokens/
    );
    expect(() => parse(...codex, "--max-tokens-file", "")).toThrow(/needs a path/);
    // The self-test takes --max-tokens on its record pass, so it takes the file beside it too.
    expect(
      parse("--synthetic", "--max-tokens", "5", "--max-tokens-file", "/tmp/te-cap").maxTokensFile
    ).toBe("/tmp/te-cap");
    expect(usage).toContain("--max-tokens-file <file>");
  });

  it("lets a replay say where the installed models are, for its live local misses (D41), and nothing else", () => {
    expect(parse().replayModelPaths).toEqual({ writer: null, embedding: null });
    expect(
      parse("--writer-path", "/m/mlx-writer", "--embedding-gguf", "/m/embed.gguf").replayModelPaths
    ).toEqual({ writer: "/m/mlx-writer", embedding: "/m/embed.gguf" });
    expect(parse("--embedding-gguf", "/m/embed.gguf").replayModelPaths).toEqual({
      writer: null,
      embedding: "/m/embed.gguf"
    });
    // Paths do not make a replay a route: the other route flags stay refused, the synthetic run refuses all.
    expect(() => parse("--writer-path", "/m/w", "--embedding-catalog", "x")).toThrow(
      /drop --embedding-catalog/
    );
    expect(() => parse("--synthetic", "--writer-path", "/m/w")).toThrow(/own route/);
    // A recording takes them as its route, not as replay paths.
    expect(
      parse(
        "--mode",
        "record",
        "--writer-local",
        "mlx-x",
        "--writer-path",
        "/m/w",
        "--embedding-gguf",
        "/m/e.gguf"
      ).replayModelPaths
    ).toEqual({ writer: null, embedding: null });
  });

  it("keeps cassettes inside .cache, except the throwaway synthetic one", () => {
    expect(() => parse("--cassette-dir", "/elsewhere/e2e")).toThrow(/inside \/repo\/\.cache/);
    expect(() => parse("--cassette-dir", "/repo/.cache")).toThrow(/inside/);
    expect(() => parse("--cassette-dir", "/repo/.cache/../escape")).toThrow(/inside/);
    expect(parse("--cassette-dir", "/repo/.cache/topics/cassettes/x").cassetteDir).toBe(
      "/repo/.cache/topics/cassettes/x"
    );
    expect(parse("--synthetic", "--cassette-dir", "/tmp/c").cassetteDir).toBe("/tmp/c");
  });

  it("needs a route, the embedding model and a token cap to record a remote writer", () => {
    expect(() => parse("--mode", "record")).toThrow(/needs a route/);
    const remote = [
      "--mode",
      "record",
      "--writer-provider",
      "openai-compatible",
      "--writer-model",
      "m1"
    ];
    expect(() => parse(...remote, "--embedding-gguf", "/m/e.gguf")).toThrow(/--max-tokens/);
    expect(() => parse(...remote, "--max-tokens", "1000")).toThrow(/--embedding-gguf/);
    const config = parse(...remote, "--max-tokens", "1000", "--embedding-gguf", "/m/e.gguf");
    expect(config.maxTokens).toBe(1000);
    expect(config.route?.spec).toMatchObject({
      writer: { kind: "remote", provider: "openai-compatible", modelId: "m1" },
      embedding: { catalogId: defaultEmbeddingCatalogId, path: "/m/e.gguf" }
    });
    // The key comes from an environment variable (or a file), never from a flag.
    expect(config.route?.spec?.writer).toMatchObject({ apiKeyEnv: "MEMORA_E2E_API_KEY" });
    expect(() => parse(...remote, "--api-key", "secret")).toThrow(UsageError);
  });

  it("records on the Hybrid route: the Codex writer from a credential file, with a token cap (F5)", () => {
    const codex = [
      "--mode",
      "record",
      "--writer-provider",
      "openai-codex",
      "--codex-credential-file",
      "/home/me/codex.json",
      "--embedding-gguf",
      "/m/e.gguf"
    ];
    const config = parse(...codex, "--max-tokens", "900000");
    expect(config.maxTokens).toBe(900_000);
    expect(config.route).toEqual({
      spec: {
        writer: {
          kind: "codex",
          modelId: defaultCodexModel,
          credentialFile: "/home/me/codex.json"
        },
        embedding: { catalogId: defaultEmbeddingCatalogId, path: "/m/e.gguf" }
      },
      file: null,
      embeddingGguf: "/m/e.gguf"
    });
    expect(defaultCodexModel).toBe("gpt-5.6-luna");
    // The credential file alone names the route; the model can be another one.
    expect(
      parse(
        "--mode",
        "record",
        "--codex-credential-file",
        "/home/me/codex.json",
        "--writer-provider",
        "openai-codex",
        "--writer-model",
        "gpt-other",
        "--max-tokens",
        "5",
        "--embedding-gguf",
        "/m/e.gguf"
      ).route?.spec?.writer
    ).toMatchObject({ kind: "codex", modelId: "gpt-other" });
    // A credential file in the checkout's ignored cache is accepted, as firstrun:e2e accepts it.
    expect(
      parse(
        ...codex.slice(0, 5),
        "/repo/.cache/f5/codex.json",
        "--embedding-gguf",
        "/m/e.gguf",
        "--max-tokens",
        "5"
      ).route?.spec?.writer
    ).toMatchObject({ credentialFile: "/repo/.cache/f5/codex.json" });
  });

  it("refuses a Codex recording without its credential file, its token cap or its embedding model", () => {
    const codex = ["--mode", "record", "--writer-provider", "openai-codex"];
    const refused = (...args: string[]) => {
      try {
        parse(...args);
      } catch (error) {
        expect(error).toBeInstanceOf(UsageError);
        return (error as Error).message;
      }
      throw new Error("expected a usage error");
    };
    expect(refused(...codex, "--max-tokens", "5", "--embedding-gguf", "/m/e.gguf")).toMatch(
      /needs --codex-credential-file/
    );
    const withFile = [...codex, "--codex-credential-file", "/home/me/codex.json"];
    expect(refused(...withFile, "--embedding-gguf", "/m/e.gguf")).toMatch(/--max-tokens/);
    expect(refused(...withFile, "--max-tokens", "5")).toMatch(/--embedding-gguf/);
    // Never a credential in the working tree.
    for (const file of ["/repo/codex.json", "/repo/apps/codex.json", "/repo/.cache"])
      expect(
        refused(
          ...codex,
          "--codex-credential-file",
          file,
          "--max-tokens",
          "5",
          "--embedding-gguf",
          "/m/e.gguf"
        )
      ).toMatch(/outside the repository/);
    // The flags of the other routes do not mix with it.
    for (const [flag, value] of [
      ["--writer-key-env", "KEY"],
      ["--writer-key-file", "/k.txt"],
      ["--writer-local", "mlx-x"],
      ["--writer-path", "/m/x"]
    ] as const)
      expect(
        refused(...withFile, flag, value, "--max-tokens", "5", "--embedding-gguf", "/m/e.gguf")
      ).toMatch(/not for a Codex writer/);
    expect(
      refused(
        "--mode",
        "record",
        "--writer-provider",
        "google",
        "--writer-model",
        "g",
        "--codex-credential-file",
        "/home/me/codex.json",
        "--max-tokens",
        "5",
        "--embedding-gguf",
        "/m/e.gguf"
      )
    ).toMatch(/is for --writer-provider openai-codex/);
    // A replay and the self-test sign in with a placeholder: they take no credential file.
    expect(refused("--codex-credential-file", "/home/me/codex.json")).toMatch(
      /drop --codex-credential-file/
    );
    expect(refused("--synthetic", "--codex-credential-file", "/home/me/codex.json")).toMatch(
      /own route/
    );
  });

  it("parses the documented F5 record line as it stands, the Codex route implied by the credential file", () => {
    // The usage's block, its line continuations joined, the optional flags left out and the
    // placeholders filled in.
    const block = usage.slice(
      usage.indexOf("MEMORA_GOLDEN_PIN=off npm run topics:e2e -- --mode record --max-tokens"),
      usage.indexOf("Other record routes:")
    );
    const line = block.replace(/\\\n\s*/g, " ").replace(/\[[^\]]*\]/g, "");
    const fill: Record<string, string> = {
      "<cap>": "1000000",
      "<file outside the repository>": "/home/me/codex.json",
      "<installed Qwen3-Embedding-0.6B-Q8_0.gguf>": "/m/e.gguf"
    };
    const tokens = (line.split(" -- ")[1] ?? "").match(/<[^>]+>|\S+/g) ?? [];
    expect(tokens.filter((token) => token.startsWith("<") && !(token in fill))).toEqual([]);
    const config = parse(...tokens.map((token) => fill[token] ?? token));
    expect(config).toMatchObject({
      mode: "record",
      maxTokens: 1_000_000,
      laneTimeoutMs: 45 * 60_000,
      route: {
        spec: {
          writer: {
            kind: "codex",
            modelId: defaultCodexModel,
            credentialFile: "/home/me/codex.json"
          },
          embedding: { path: "/m/e.gguf" }
        }
      }
    });
    // The same line with the provider stated is the same route.
    expect(
      parse(...tokens.map((token) => fill[token] ?? token), "--writer-provider", "openai-codex")
        .route
    ).toEqual(config.route);
  });

  it("replays F6's Hybrid cassette by default and says how to record it", () => {
    expect(defaultCassetteName).toBe("e2e-plos-f6");
    // F5's cassette and F4's (a local writer) stay readable.
    expect(parse("--cassette-dir", "/repo/.cache/topics/cassettes/e2e-plos-f5").cassetteDir).toBe(
      "/repo/.cache/topics/cassettes/e2e-plos-f5"
    );
    expect(parse("--cassette-dir", "/repo/.cache/topics/cassettes/e2e-plos-f4").cassetteDir).toBe(
      "/repo/.cache/topics/cassettes/e2e-plos-f4"
    );
    expect(usage).toContain("--codex-credential-file <file outside the repository>");
    expect(usage).toContain("Needs an installed local writer");
    // Every line continuation of the examples survives the template literal.
    expect(usage).not.toMatch(/[^\\\s]\n {6}--/u);
  });

  it("records with a local writer without a token cap", () => {
    const config = parse(
      "--mode",
      "record",
      "--writer-local",
      "mlx-qwen3-4b-instruct-2507-4bit",
      "--writer-path",
      "/m/qwen",
      "--embedding-gguf",
      "/m/e.gguf"
    );
    expect(config.route?.spec?.writer).toEqual({
      kind: "local",
      catalogId: "mlx-qwen3-4b-instruct-2507-4bit",
      path: "/m/qwen"
    });
    expect(() =>
      parse("--mode", "record", "--writer-local", "x", "--embedding-gguf", "/m/e.gguf")
    ).toThrow(/--writer-path/);
  });

  it("reads a scratch profile's route file from .cache/profiles and nowhere else", () => {
    const config = parse(
      "--mode",
      "record",
      "--profile",
      "e2e-scratch",
      "--max-tokens",
      "5",
      "--embedding-gguf",
      "/m/e.gguf"
    );
    expect(config.route).toEqual({
      spec: null,
      file: "/repo/.cache/profiles/e2e-scratch/e2e-route.json",
      embeddingGguf: "/m/e.gguf"
    });
    expect(() =>
      parse("--mode", "record", "--profile", "../../etc", "--embedding-gguf", "/m/e.gguf")
    ).toThrow(/folder name/);
    expect(() =>
      parse(
        "--mode",
        "record",
        "--profile",
        "a",
        "--route-file",
        "/b.json",
        "--embedding-gguf",
        "/m/e.gguf"
      )
    ).toThrow(/Give one route/);
  });
});

describe("the route of a recording", () => {
  const remote = {
    writer: { kind: "remote", provider: "google", modelId: "gemini-x" },
    embedding: { path: "/m/e.gguf" }
  };

  it("fills in the Settings defaults for a generative model and the default embedding model", () => {
    const spec = RouteSpecSchema.parse(remote);
    expect(spec.writer).toMatchObject({
      kind: "remote",
      apiKeyEnv: "MEMORA_E2E_API_KEY",
      capabilities: expect.arrayContaining(["structured-output", "atomic-note-generation"])
    });
    expect(spec.embedding.catalogId).toBe(defaultEmbeddingCatalogId);
  });

  it("rejects an inline secret in a route file", () => {
    for (const secret of ["apiKey", "token", "password"]) {
      const parsed = RouteSpecSchema.safeParse({
        ...remote,
        writer: { ...remote.writer, [secret]: "sk-live" }
      });
      expect(parsed.success).toBe(false);
    }
    expect(() =>
      routeFromFile(JSON.stringify({ writer: { kind: "remote" } }), "r.json", null)
    ).toThrow(/never the key/);
    expect(() => routeFromFile("{", "r.json", null)).toThrow(/not JSON/);
  });

  it("takes the embedding model from the flag over the file, and needs one of them", () => {
    const content = JSON.stringify({ ...remote, embedding: {} });
    expect(() => routeFromFile(content, "r.json", null)).toThrow(/--embedding-gguf/);
    expect(routeFromFile(content, "r.json", "/x/e.gguf").embedding.path).toBe("/x/e.gguf");
    expect(routeFromFile(JSON.stringify(remote), "r.json", null).embedding.path).toBe("/m/e.gguf");
  });

  it("keeps next to the cassette the route without credentials or paths", () => {
    const spec = RouteSpecSchema.parse({
      ...remote,
      writer: {
        ...remote.writer,
        apiKeyFile: "/secrets/key.txt",
        baseUrl: "https://api.example/v1"
      }
    });
    const kept = recordedRoute(spec, {
      contentLanguage: "pt-BR",
      source: "plos-one-murre-dros-2015",
      notes: 63,
      topics: 7,
      recordedAt: new Date("2026-10-16T12:00:00Z")
    });
    expect(RecordedRouteSchema.parse(kept)).toEqual(kept);
    const text = JSON.stringify(kept);
    expect(text).not.toContain("secrets");
    expect(text).not.toContain("/m/e.gguf");
    expect(text).not.toContain("MEMORA_E2E_API_KEY");
    expect(kept).toMatchObject({
      writer: { kind: "remote", provider: "google", modelId: "gemini-x" },
      embedding: { catalogId: defaultEmbeddingCatalogId },
      result: { notes: 63, topics: 7 }
    });
  });

  it("keeps a Codex writer's model next to the cassette, never its credential file", () => {
    const spec = RouteSpecSchema.parse({
      writer: {
        kind: "codex",
        modelId: defaultCodexModel,
        credentialFile: "/home/me/secret-codex.json"
      },
      embedding: { path: "/m/e.gguf" }
    });
    const kept = recordedRoute(spec, {
      contentLanguage: "pt-BR",
      source: "plos-one-murre-dros-2015",
      notes: 70,
      topics: 12,
      recordedAt: new Date("2026-11-20T12:00:00Z"),
      pin: "off"
    });
    expect(kept.writer).toEqual({ kind: "codex", modelId: defaultCodexModel });
    expect(RecordedRouteSchema.parse(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
    const text = JSON.stringify(kept);
    expect(text).not.toContain("secret-codex");
    expect(text).not.toContain("/m/e.gguf");
    // A route file holds where the credential is, never a token.
    for (const secret of ["access", "refresh", "token"])
      expect(
        RouteSpecSchema.safeParse({
          writer: { ...spec.writer, [secret]: "eyJ-not-a-real-token" }
        }).success
      ).toBe(false);
    expect(
      RecordedRouteSchema.safeParse({
        ...kept,
        writer: { ...kept.writer, credentialFile: "/home/me/secret-codex.json" }
      }).success
    ).toBe(false);
  });

  it("keeps the extraction pin of the recording, and reads a cassette from before it as pinned", () => {
    const facts = {
      contentLanguage: "pt-BR",
      source: "plos-one-murre-dros-2015",
      notes: 76,
      topics: 14,
      recordedAt: new Date("2026-10-18T12:00:00Z")
    };
    const spec = RouteSpecSchema.parse(remote);
    expect(recordedRoute(spec, facts).pin).toBe("extraction");
    const f3 = recordedRoute(spec, { ...facts, pin: "off" });
    expect(f3.pin).toBe("off");
    expect(RecordedRouteSchema.parse(JSON.parse(JSON.stringify(f3)))).toEqual(f3);
    // `e2e-plos` was recorded in F2 and has no pin in its route file.
    const f2: Record<string, unknown> = { ...recordedRoute(spec, facts) };
    delete f2.pin;
    expect(RecordedRouteSchema.parse(f2).pin).toBe("extraction");
    expect(RecordedRouteSchema.safeParse({ ...f2, pin: "other" }).success).toBe(false);
  });
});
