// The DOM globals must exist before anything else loads: keep this import first.
import { createTestDom, type TestDom } from "../../../test-dom";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useFrameRefit, type FrameRefitApi } from "./frame-refit";

/** The camera across a full window (FULLW V7): saved on opening, given back on closing. */
let dom: TestDom;
beforeEach(() => {
  dom = createTestDom();
});
afterEach(async () => {
  await dom.dispose();
});

function Probe({
  open,
  model,
  api
}: {
  open: boolean;
  model: object;
  api: React.RefObject<FrameRefitApi<string> | null>;
}) {
  useFrameRefit(open, model, api);
  return null;
}

function canvas() {
  const calls: string[] = [];
  const api = createRef<FrameRefitApi<string> | null>() as {
    current: FrameRefitApi<string> | null;
  };
  api.current = {
    save: () => {
      calls.push("save");
      return "the person's camera";
    },
    restore: (saved) => void calls.push(`restore:${saved}`),
    refit: () => void calls.push("refit")
  };
  return { calls, api };
}

describe("the camera across the full window", () => {
  it("does nothing on mount, saves and fits on opening, gives the camera back on closing", async () => {
    const model = {};
    const { calls, api } = canvas();
    await dom.render(<Probe open={false} model={model} api={api} />);
    expect(calls).toEqual([]);
    await dom.render(<Probe open model={model} api={api} />);
    expect(calls).toEqual(["save", "refit"]);
    await dom.render(<Probe open={false} model={model} api={api} />);
    expect(calls).toEqual(["save", "refit", "restore:the person's camera"]);
  });

  it("fits again, and gives nothing back, when the model changed while the layer was open", async () => {
    const { calls, api } = canvas();
    await dom.render(<Probe open={false} model={{}} api={api} />);
    await dom.render(<Probe open model={{}} api={api} />);
    await dom.render(<Probe open model={{ another: true }} api={api} />);
    await dom.render(<Probe open={false} model={{ another: true }} api={api} />);
    expect(calls).toEqual(["save", "refit", "refit"]);
  });
});
