// The DOM globals must exist before React loads: keep this import first.
import { createTestDom, type TestDom } from "../workspace/test-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useWorkspace, type Workspace } from "../workspace/use-workspace";

import { currentSettingsTarget, resetSettingsTargetForTests } from "./settings-target";

describe("the workspace's dispatch", () => {
  let dom: TestDom;
  let workspace: Workspace | null = null;
  const Probe = () => {
    workspace = useWorkspace({ commands: false });
    return null;
  };
  beforeEach(async () => {
    resetSettingsTargetForTests();
    dom = createTestDom();
    await dom.render(<Probe />);
  });
  afterEach(() => dom.dispose());

  it("tells Settings what a Settings address asks, and moves the place to Settings", async () => {
    await dom.act(() =>
      workspace!.dispatch({
        type: "open",
        address: "memora://settings/privacy",
        from: -1,
        mode: "push"
      })
    );
    expect(workspace!.workspace.destination).toBe("settings");
    expect(currentSettingsTarget()).toMatchObject({ section: "privacy" });
  });
});
