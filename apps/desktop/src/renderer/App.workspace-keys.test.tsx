import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { Shell } from "./workspace/Shell";
import type { ContextHost } from "./workspace/use-context-panel";
import { appSettingsSchema, defaultAppSettings } from "../shared/ipc";

// ⌥1-⌥6 travel Shell (the document listener) → App's workspace handler → the context host. The
// two ends are tested on their own (`Shell.test.tsx`, `ContextPanel.test.tsx`); this file proves the
// middle: App gives the shell its handler, and a `contextTab` result reaches `contextHost.command`.
vi.mock("./workspace/Shell", async (importOriginal) => {
  const original = await importOriginal<typeof import("./workspace/Shell")>();
  return { ...original, Shell: vi.fn(original.Shell) };
});

const commands = vi.hoisted(() => [] as unknown[]);
vi.mock("./workspace/use-context-panel", async (importOriginal) => {
  const original = await importOriginal<typeof import("./workspace/use-context-panel")>();
  return {
    ...original,
    useContextPanel: (options: Parameters<typeof original.useContextPanel>[0]): ContextHost => {
      const host = original.useContextPanel(options);
      return {
        ...host,
        // Recorded, not run: a server render has no mounted state to change.
        command: (result) => {
          commands.push(result);
          return true;
        }
      };
    }
  };
});

describe("App and the shell's keys", () => {
  it("gives the shell its workspace handler, which sends ⌥5's tab to the context host", () => {
    renderToString(
      <App
        firstRun={false}
        initialDatabaseStatus={{
          state: "ready",
          messageKey: "database.status.ready",
          updatedAt: new Date(0).toISOString()
        }}
        initialAppSettings={appSettingsSchema.parse({
          ...defaultAppSettings,
          language: "en",
          updatedAt: new Date(0).toISOString()
        })}
        initialSystemInfo={null}
      />
    );
    const props = vi.mocked(Shell).mock.calls.at(-1)?.[0];
    expect(props?.onWorkspaceKey).toBeTypeOf("function");
    props?.onWorkspaceKey?.({ type: "contextTab", tab: "graph" });
    expect(commands).toEqual([{ type: "contextTab", tab: "graph" }]);
  });
});
