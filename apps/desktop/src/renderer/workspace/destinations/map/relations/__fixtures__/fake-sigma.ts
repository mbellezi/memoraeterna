/**
 * A stand-in for Sigma in the test DOM (no WebGL): the surface of the renderer the branch canvas uses,
 * with a linear camera (a viewport pixel is `ratio` graph units, the camera's place at the middle),
 * events the test emits as Sigma would, and the graph it was given, so a test reads where each note
 * is drawn. It renders nothing: `refresh` only runs the `afterRender` listeners.
 */

type Handler = (payload: never) => void;

class Emitter {
  private readonly handlers = new Map<string, Handler[]>();

  on(type: string, handler: Handler): this {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), handler]);
    return this;
  }

  emit(type: string, payload: unknown = {}): void {
    for (const handler of this.handlers.get(type) ?? [])
      (handler as (value: unknown) => void)(payload);
  }
}

interface CameraState {
  x: number;
  y: number;
  ratio: number;
  angle: number;
}

class FakeCamera extends Emitter {
  private state: CameraState = { x: 0, y: 0, ratio: 1, angle: 0 };

  get ratio(): number {
    return this.state.ratio;
  }

  getState(): CameraState {
    return { ...this.state };
  }

  setState(next: Partial<CameraState>): void {
    this.state = { ...this.state, ...next };
    this.emit("updated", this.getState());
  }

  animatedZoom(): Promise<void> {
    this.setState({ ratio: this.state.ratio / 1.5 });
    return Promise.resolve();
  }

  animatedUnzoom(): Promise<void> {
    this.setState({ ratio: this.state.ratio * 1.5 });
    return Promise.resolve();
  }
}

const layer = () => ({
  getContext: () => null,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  remove: () => undefined
});

interface Point {
  x: number;
  y: number;
}

interface GraphLike {
  hasNode(key: string): boolean;
  getNodeAttributes(key: string): { x: number; y: number; size?: number; color?: string };
}

/** A pointer event as Sigma hands it to its listeners. */
export function sigmaMouse(at: Point, original: Record<string, unknown> = {}) {
  const event = {
    x: at.x,
    y: at.y,
    original: { button: 0, altKey: false, preventDefault: () => undefined, ...original },
    sigmaDefaultPrevented: false,
    preventSigmaDefault() {
      event.sigmaDefaultPrevented = true;
    }
  };
  return event;
}

export class FakeSigma extends Emitter {
  static instances: FakeSigma[] = [];
  static size = { width: 800, height: 600 };

  readonly camera = new FakeCamera();
  readonly captor = new Emitter();
  readonly canvases = {
    labels: layer(),
    edges: layer(),
    nodes: layer(),
    hoverNodes: layer(),
    mouse: layer()
  };
  killed = false;

  constructor(
    readonly graph: GraphLike,
    readonly container: unknown,
    readonly settings: unknown
  ) {
    super();
    FakeSigma.instances.push(this);
  }

  static get last(): FakeSigma {
    const last = FakeSigma.instances.at(-1);
    if (!last) throw new Error("No Sigma was built");
    return last;
  }

  getCanvases() {
    return this.canvases;
  }
  getCamera() {
    return this.camera;
  }
  getMouseCaptor() {
    return this.captor;
  }
  getDimensions() {
    return { ...FakeSigma.size };
  }
  setCustomBBox() {
    return this;
  }
  refresh() {
    this.emit("afterRender");
    return this;
  }
  scheduleRefresh() {
    return this;
  }
  resize() {
    return this;
  }
  kill() {
    this.killed = true;
  }
  scaleSize(size: number) {
    return size;
  }
  getNodeDisplayData(key: string) {
    if (!this.graph.hasNode(key)) return undefined;
    const attributes = this.graph.getNodeAttributes(key);
    return { x: attributes.x, y: attributes.y, size: attributes.size ?? 4, hidden: false };
  }
  getEdgeDisplayData() {
    return undefined;
  }
  graphToViewport(point: Point, options: { cameraState?: CameraState } = {}): Point {
    const state = options.cameraState ?? this.camera.getState();
    const { width, height } = FakeSigma.size;
    return {
      x: width / 2 + (point.x - state.x) / state.ratio,
      y: height / 2 + (point.y - state.y) / state.ratio
    };
  }
  viewportToGraph(point: Point, options: { cameraState?: CameraState } = {}): Point {
    const state = options.cameraState ?? this.camera.getState();
    const { width, height } = FakeSigma.size;
    return {
      x: state.x + (point.x - width / 2) * state.ratio,
      y: state.y + (point.y - height / 2) * state.ratio
    };
  }
  framedGraphToViewport(point: Point, options: { cameraState?: CameraState } = {}): Point {
    return this.graphToViewport(point, options);
  }
  viewportToFramedGraph(point: Point, options: { cameraState?: CameraState } = {}): Point {
    return this.viewportToGraph(point, options);
  }
  getViewportZoomedState(_at: Point, ratio: number): CameraState {
    return { ...this.camera.getState(), ratio };
  }

  /** Where a note is drawn on the screen. */
  noteAt(key: string): Point {
    return this.graphToViewport(this.graph.getNodeAttributes(key));
  }
}

/** The programs the canvas registers: plain classes, since nothing is drawn. */
export const fakePrograms = {
  GraphNodeProgram: class {},
  GraphEdgeProgram: class {
    getDefinition() {
      return { FRAGMENT_SHADER_SOURCE: "void main(void) {}" };
    }
  },
  GraphDashedEdgeProgram: class {}
};
