// What the tests of the section kinds and of auxiliary, cropped and broken
// views share: a fixture project rendered pass after pass, and the readers
// of a render's rows, views and sheet entities.

import { expect } from "vitest";
import { fileURLToPath } from "node:url";
import { BrowserEngineHost } from "../../browser/index.js";
import type { BrowserRenderResult } from "../../browser/index.js";
import { Hatches } from "../../io/drawing/index.js";
import type { Sheet, SheetCurve, SheetEntity, SheetHatch, SheetText, SheetView, Vec2 } from "../../io/drawing/index.js";
import type { DrawingRender, DrawingRow } from "../../rendering/drawing-scene.js";
import { ScriptProject } from "../helpers/script-project.js";

export const FIXTURES = fileURLToPath(new URL("../fixtures/drawing", import.meta.url));

const HEADER = [
  "import { drawing, sheet, view, projectedView, sectionView, detailView, auxiliaryView, dimension, diameter, radius, angle, centerline, centerMark, note } from 'fluidcad/drawing';",
  "import { edge, face } from 'fluidcad/filters';",
  "import { block } from './block.part.js';",
  "import { flange } from './flange.part.js';",
  "import { shaft } from './shaft.part.js';",
];

/** The fixture project and a host that renders one of its drawing files, pass after pass. */
export class ViewSession {
  readonly project = ScriptProject.fromDirectory(FIXTURES);
  private readonly host = new BrowserEngineHost();
  private ready = false;

  constructor(readonly entry = "scratch.drawing.js") {}

  async pass(): Promise<BrowserRenderResult> {
    if (!this.ready) {
      await this.host.init();
      this.host.setProject(this.project.sources(), this.project.path(this.entry));
      this.host.setModuleEvaluator(this.project.evaluator(this.entry));
      this.ready = true;
    }
    return this.host.render();
  }

  async render(): Promise<DrawingRender> {
    const outcome = await this.pass();
    expect(outcome.compileError).toBeNull();
    expect(outcome.sceneKind).toBe("drawing");
    return outcome.drawing!;
  }

  /** Write the drawing file as `body` inside the imports of every fixture part and a `drawing()` call. */
  write(body: string): this {
    this.project.write(this.entry, [...HEADER, "export const scratch = drawing('Scratch', () => {", body, "});"].join("\n"));
    return this;
  }
}

export const sessionOf = (body: string) => new ViewSession().write(body);
export const rendered = (body: string) => sessionOf(body).render();

export const rowNamed = (drawing: DrawingRender, name: string): DrawingRow => {
  const row = drawing.rows.find((candidate) => candidate.name === name);
  expect(row, name).toBeDefined();
  return row!;
};
export const viewOf = (drawing: DrawingRender, name: string): SheetView => {
  const row = rowNamed(drawing, name);
  expect(row.status, row.message).toBe("ok");
  return drawing.drawing.sheets[row.sheet].views[row.view!];
};
export const entitiesOf = (drawing: DrawingRender, name: string, sheet = 0): SheetEntity[] => {
  const { id } = rowNamed(drawing, name);
  return (drawing.drawing.sheets[sheet].entities ?? []).filter((entity) => entity.source === id);
};
export const hatchesOf = (drawing: DrawingRender, name: string) => entitiesOf(drawing, name).filter((entity): entity is SheetHatch => entity.kind === "hatch");
export const curvesOf = (drawing: DrawingRender, name: string, layer: string) =>
  entitiesOf(drawing, name).filter((entity): entity is SheetCurve => entity.kind === "curve" && entity.layer === layer);
export const textsOf = (drawing: DrawingRender, name: string) => entitiesOf(drawing, name).filter((entity): entity is SheetText => entity.kind === "text").map((entity) => entity.text);
export const regionArea = (view: SheetView) => (view.drawing.regions ?? []).reduce((sum, region) => sum + Hatches.area(region, 1e-6), 0);
export const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
export const errorsOf = (drawing: DrawingRender) => drawing.rows.filter((row) => row.status === "error").map((row) => `${row.name}: ${row.message}`);

/** Row ids are minted per render: a page is compared under the views' places instead, each view's own entities with it. */
export const pageOf = (drawing: DrawingRender): Sheet => {
  const [first] = drawing.drawing.sheets;
  const place = new Map(first.views.map((view, index) => [view.id, `view-${index + 1}`]));
  const rows = new Map(drawing.rows.map((row) => [row.id, row.name]));
  return {
    ...first,
    views: first.views.map((view) => ({ ...view, id: place.get(view.id)! })),
    entities: first.entities!.map((entity) => {
      const source = place.get(entity.source ?? "") ?? rows.get(entity.source ?? "");
      return source === undefined ? entity : { ...entity, source };
    }),
  };
};
