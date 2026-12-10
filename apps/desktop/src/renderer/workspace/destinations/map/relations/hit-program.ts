import type { EdgeProgramType, EdgeRectangleProgram } from "sigma/rendering";

interface ShaderDefinition {
  FRAGMENT_SHADER_SOURCE: string;
}

const entry = "void main(void) {";

/**
 * A relation's hit area answers the pointer and draws nothing (T233 round 5): its fragment shader
 * discards every pixel of the visible pass and keeps the picking pass, where Sigma draws each item
 * in its id colour to know what is under the pointer. Painted in the canvas colour, as it was, the
 * 10 px band showed wherever the ground is not the canvas: across a topic's tinted hull every line
 * between two of its notes read as a heavy dark stroke. The visible pass writes `gl_FragColor`
 * before it discards: a fragment shader with no colour output on that path makes ANGLE log
 * `GL_INVALID_OPERATION … missing fragment shader outputs` on every draw. A shader that does not
 * have one `main` is refused, never half-patched.
 */
export function pickOnlyShaderDefinition<D extends ShaderDefinition>(definition: D): D {
  const fragment = definition.FRAGMENT_SHADER_SOURCE;
  if (fragment.split(entry).length !== 2)
    throw new Error("Unsupported Sigma edge shader: cannot make it pick-only");
  return {
    ...definition,
    FRAGMENT_SHADER_SOURCE: fragment.replace(
      entry,
      `${entry}
#ifndef PICKING_MODE
  gl_FragColor = vec4(0.0);
  discard;
#endif
`
    )
  };
}

/** The edge program of the hit areas: `Base`'s geometry, drawn only for picking. */
export function pickOnlyEdgeProgram(Base: typeof EdgeRectangleProgram): EdgeProgramType {
  return class extends Base {
    override getDefinition() {
      return pickOnlyShaderDefinition(super.getDefinition());
    }
  };
}
