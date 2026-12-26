import { describe, it, expect } from "vitest";
import { projectPathFromEnv } from "../../common/project-env.js";

// The project a server process serves comes from FLUIDCAD_PROJECT_PATH; an
// editor extension or launcher of 0.1.0 or earlier sets FLUIDCAD_WORKSPACE_PATH,
// the variable's name then, and the project is read from it.
const reading = (env: Record<string, string>) => (name: string): string | undefined => env[name];

describe("projectPathFromEnv", () => {
  it("reads FLUIDCAD_PROJECT_PATH", () => {
    expect(projectPathFromEnv(reading({ FLUIDCAD_PROJECT_PATH: "/cad/bracket" }))).toBe("/cad/bracket");
  });

  it("reads FLUIDCAD_WORKSPACE_PATH, the name through 0.1.0, when the new one is unset or empty", () => {
    expect(projectPathFromEnv(reading({ FLUIDCAD_WORKSPACE_PATH: "/cad/lantern" }))).toBe("/cad/lantern");
    expect(projectPathFromEnv(reading({ FLUIDCAD_PROJECT_PATH: "", FLUIDCAD_WORKSPACE_PATH: "/cad/lantern" }))).toBe("/cad/lantern");
  });

  it("takes the new name over the old, and is empty without either", () => {
    expect(projectPathFromEnv(reading({ FLUIDCAD_PROJECT_PATH: "/cad/bracket", FLUIDCAD_WORKSPACE_PATH: "/cad/lantern" }))).toBe("/cad/bracket");
    expect(projectPathFromEnv(reading({}))).toBe("");
  });
});
