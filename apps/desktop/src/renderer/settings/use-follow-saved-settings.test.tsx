// The DOM globals must exist before anything else loads: this import stays first.
import { createTestDom, type TestDom } from "../workspace/test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppSettings } from "../../shared/ipc";
import {
  readsAppStore,
  useFollowSavedSettings,
  type SavedSettingsFollowing
} from "./use-follow-saved-settings";

let dom: TestDom;
let handler: (event: unknown) => void = () => undefined;
let subscribed = 0;
const app = (updatedAt: string) => ({ updatedAt }) as AppSettings;

function Probe(options: SavedSettingsFollowing) {
  useFollowSavedSettings(options);
  return null;
}

const options = (over: Partial<SavedSettingsFollowing> = {}): SavedSettingsFollowing => ({
  enabled: true,
  appBusy: () => false,
  currentApp: () => app("t1"),
  onApp: vi.fn(),
  ...over
});

beforeEach(() => {
  dom = createTestDom();
  subscribed = 0;
  (dom.window as unknown as { app: unknown }).app = {
    onAppEvent: (_type: string, next: (event: unknown) => void) => {
      subscribed += 1;
      handler = next;
      return () => undefined;
    },
    settings: {
      getApp: () => Promise.resolve(app("t2"))
    }
  };
});
afterEach(async () => {
  await dom.dispose();
});

const emit = async (stores: string[]) => {
  await dom.act(() => void handler({ type: "settings.changed", stores }));
  await dom.act(() => Promise.resolve());
};

describe("which stores a settings.changed asks the app to read", () => {
  it("reads the app store, and nothing else", () => {
    expect(readsAppStore({ type: "settings.changed", stores: ["app"] })).toBe(true);
    expect(readsAppStore({ type: "settings.changed", stores: ["ai", "app"] })).toBe(true);
    expect(readsAppStore({ type: "settings.changed", stores: ["ai", "storage"] })).toBe(false);
    expect(readsAppStore({ type: "settings.changed", stores: ["knowledge.controls"] })).toBe(false);
  });
});

describe("the app following what main saved", () => {
  it("hands the app the settings main saved, one read per event that names the app store", async () => {
    const given = options();
    await dom.render(<Probe {...given} />);
    await emit(["app"]);
    expect(given.onApp).toHaveBeenCalledWith(app("t2"));
    await emit(["storage"]);
    expect(given.onApp).toHaveBeenCalledTimes(1);
  });

  it("does not apply the echo of its own save, nor read over a change it has not saved yet", async () => {
    const echo = options({ currentApp: () => app("t2") });
    await dom.render(<Probe {...echo} />);
    await emit(["app"]);
    expect(echo.onApp).not.toHaveBeenCalled();

    const busy = options({ appBusy: () => true });
    await dom.render(<Probe {...busy} />);
    await emit(["app", "storage"]);
    expect(busy.onApp).not.toHaveBeenCalled();
  });

  it("listens to nothing before the settings are loaded", async () => {
    await dom.render(<Probe {...options({ enabled: false })} />);
    expect(subscribed).toBe(0);
  });
});
