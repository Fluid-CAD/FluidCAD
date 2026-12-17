/**
 * The project a FluidCAD process serves, from its environment:
 * `FLUIDCAD_PROJECT_PATH`, else `FLUIDCAD_WORKSPACE_PATH`, the variable's
 * name through 0.1.0, which an editor extension or a launcher of that age
 * still sets alone. '' when neither is set.
 */
export function projectPathFromEnv(env: Record<string, string | undefined>): string {
  return env.FLUIDCAD_PROJECT_PATH || env.FLUIDCAD_WORKSPACE_PATH || '';
}
