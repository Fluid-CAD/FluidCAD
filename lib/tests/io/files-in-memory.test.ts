// The engine's file work with no disk under it, as in a browser that holds
// the project in memory: an import's three files, the load() that reads
// them, its rebuild when they change, and the project's unit.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setupOC, render } from "../setup.js";
import { installPlatform } from "../../platform/index.js";
import { MemoryFiles } from "../../platform/memory-files.js";
import { nodePlatform } from "../../platform/node.js";
import { getSceneManager } from "../../scene-manager.js";
import { FileExport } from "../../io/file-export.js";
import { FileImport, setAssetProvider } from "../../io/file-import.js";
import { EntryFile } from "../../rendering/entry-file.js";
import { createProjectUnitLookup } from "../../project-unit.js";
import load from "../../core/load.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import { testRect } from "../helpers/profiles.js";
import { exportable, sceneSolids, volumeOf } from "./helpers.js";

function boxStep(size: number): Uint8Array {
  getSceneManager().startScene();
  sketch("xy", () => {
    testRect(size, size, { at: [0, 0] });
  });
  extrude(size);
  render();
  return new TextEncoder().encode(FileExport.exportShapes(exportable(sceneSolids()), { format: "step" }).data as string);
}

describe("a project's files in memory", () => {
  setupOC();

  let files: MemoryFiles;
  let project: string;

  beforeEach(() => {
    files = new MemoryFiles();
    project = getSceneManager().rootPath;
    installPlatform({ ...nodePlatform, files });
    // Test files share one module registry, so an earlier one's provider may
    // still stand in front of the files.
    setAssetProvider(null);
  });

  afterEach(() => {
    installPlatform(nodePlatform);
  });

  it("holds an imported STEP file's cache, which the store behind it is handed", () => {
    FileImport.importFile(project, "box.step", boxStep(10));

    expect(files.takeChanges().filter((change) => change.kind === "write").map((change) => change.path)).toEqual([
      `${project}/imports/box.brep`, `${project}/imports/box.colors.json`, `${project}/imports/box.import.json`,
    ]);

    getSceneManager().startScene();
    load("box");
    render();
    expect(volumeOf(sceneSolids()[0].getShape())).toBeCloseTo(1_000, 3);
  });

  it("tells a load() that its asset was imported again", () => {
    FileImport.importFile(project, "box.step", boxStep(10));
    const first = FileImport.assetStamp("box.step");
    expect(FileImport.assetStamp("box.step")).toBe(first);

    FileImport.importFile(project, "box.step", boxStep(12));
    expect(FileImport.assetStamp("box.step")).not.toBe(first);
    expect(FileImport.assetStamp("missing.step")).toBe("-|-|-");
  });

  it("answers the project's unit and its entry file", () => {
    files.load("/project/fluidcad.json", `{ "unit": "in" }`);
    files.load("/project/parts/plate.part.js", "");

    expect(createProjectUnitLookup("/project")("/project/parts/plate.part.js")).toBe("in");
    const entry = new EntryFile("/project/parts/../parts/plate.part.js");
    expect(entry.matches("virtual:live-render:/project/parts/plate.part.js")).toBe(true);
    expect(entry.matches("/project/parts/other.part.js")).toBe(false);
  });
});
