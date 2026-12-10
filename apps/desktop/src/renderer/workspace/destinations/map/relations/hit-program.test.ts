import { describe, expect, it } from "vitest";

import { pickOnlyShaderDefinition } from "./hit-program";

// Sigma's rectangle edge fragment shader, as 3.0.3 ships it (the program the hit areas extend).
const fragment = `
precision mediump float;

varying vec4 v_color;
varying vec2 v_normal;
varying float v_thickness;
varying float v_feather;

const vec4 transparent = vec4(0.0, 0.0, 0.0, 0.0);

void main(void) {
  #ifdef PICKING_MODE
  gl_FragColor = v_color;
  #else
  float dist = length(v_normal) * v_thickness;
  float t = smoothstep(v_thickness - v_feather, v_thickness, dist);
  gl_FragColor = mix(v_color, transparent, t);
  #endif
}
`;

describe("a relation's hit area is picked, never painted (T233 round 5)", () => {
  it("discards every pixel of the visible pass and keeps the picking pass whole", () => {
    const out = pickOnlyShaderDefinition({ FRAGMENT_SHADER_SOURCE: fragment, other: 1 });
    expect(out.other).toBe(1);
    const body = out.FRAGMENT_SHADER_SOURCE.split("void main(void) {")[1]!;
    // The discard comes first, outside the picking pass only, after a colour is written (ANGLE
    // refuses a draw whose fragment shader has no output on a path: GL_INVALID_OPERATION).
    expect(
      body
        .trimStart()
        .startsWith("#ifndef PICKING_MODE\n  gl_FragColor = vec4(0.0);\n  discard;\n#endif")
    ).toBe(true);
    // The picking pass (Sigma prepends `#define PICKING_MODE`) still writes the id colour.
    expect(body).toContain("#ifdef PICKING_MODE\n  gl_FragColor = v_color;");
  });

  it("refuses a shader it cannot patch instead of half-patching it", () => {
    expect(() => pickOnlyShaderDefinition({ FRAGMENT_SHADER_SOURCE: "void f() {}" })).toThrow();
  });
});
