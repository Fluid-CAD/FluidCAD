import { describe, it, expect } from 'vitest';
import { applyFeatureEdit, type ApplyFeatureEditSpec } from '../src/apply-feature-edit/index.ts';
import { setupOC, render } from '../../lib/tests/setup.js';
import { runFluid, FLUID_FILE } from '../../lib/tests/helpers/run-fluid.js';
import { getCurrentScene, getSceneManager } from '../../lib/scene-manager.js';
import { buildSketchRegions } from '../../lib/rendering/sketch-regions.js';
import type { SketchRegionPreview } from '../../lib/rendering/sketch-regions.js';
import type { RegionEdgeRef } from '../../lib/features/2d/regions/region-wire.js';
import { DEFAULT_MESH_CONFIG } from '../../lib/oc/mesh.js';
import { Sketch } from '../../lib/features/2d/sketch.js';
import { Extrude } from '../../lib/features/extrude.js';

// The region picker end to end, the way a click in the viewport travels:
// the kernel lists the regions of a sketch with the boundary a pick of each
// writes (lib `buildSketchRegions`), the server turns one pick into a
// `region()` row and a `.region('r1')` chain (`applyFeatureEdit`), and the
// new source is rendered. Whatever region was picked, the extrude must
// build exactly that one — also where several regions read the same and
// only a corner (`crossing()`) or one edge of a statement (`s.edge(i)`)
// tells them apart.

/** The sketch statement's line in the snippets below. */
const SKETCH_LINE = 3;

/** Imports are blanked, not removed: the statements keep their lines. */
const runnable = (code: string) => code.split('\n').map(row => (/^import\b/.test(row) ? '' : row)).join('\n');

type Outcome = {
  /** The region as the picker listed it. */
  region: SketchRegionPreview;
  /** The `region('r1', …)` row the apply wrote. */
  row: string;
  /** The applied extrude's error, or null. */
  error: string | null;
  /** The regions the applied extrude built, by index, and the names its payload shows them under. */
  selected: number[];
  names: (string | null)[];
};

/**
 * Pick every region of the sketch whose body is `body`, one at a time:
 * list, apply an extrude of that pick, render the new source.
 */
async function pickEveryRegion(body: string[]): Promise<Outcome[]> {
  const code = [
    `import { sketch, line, spline, circle, ellipse, copy, text, mirror, extrude } from 'fluidcad/core';`,
    ``,
    `const s = sketch('xy', () => {`,
    ...body.map(row => `  ${row}`),
    `});`,
  ].join('\n');

  getSceneManager().startScene();
  const { s } = runFluid<{ s: Sketch }>(`${runnable(code)}\nreturn { s };`);
  const scene = render();
  // The kernel reports lines of the evaluated function, a constant past the text's.
  const reported = s.getSourceLocation()!.line;
  const offset = reported - SKETCH_LINE;
  const listing = buildSketchRegions(scene, { profile: { filePath: FLUID_FILE, line: reported }, picks: [] }, DEFAULT_MESH_CONFIG);
  if (!listing.ok) {
    throw new Error(listing.reason);
  }
  const inText = <T extends RegionEdgeRef>(ref: T): T => ({ ...ref, line: ref.line - offset });

  const outcomes: Outcome[] = [];
  for (const region of listing.regions) {
    const pick = {
      items: region.items.map(inText),
      ...(region.crossing ? { crossing: { a: inText(region.crossing.a), b: inText(region.crossing.b), n: region.crossing.n } } : {}),
    };
    const spec: ApplyFeatureEditSpec = {
      feature: 'extrude',
      filePath: FLUID_FILE,
      producers: [{ line: SKETCH_LINE, column: 10, featureType: 'sketch', nameHint: 's', bind: true }],
      parts: [],
      imports: [],
      extrude: {
        op: 'add', distance: 20, distance2: null, symmetric: false, draft: null, endOffset: null,
        drill: true, thin: null, profile: 'bound', regionPicks: [pick], regionSketch: { line: SKETCH_LINE, column: 10 },
      },
    };
    const applied = await applyFeatureEdit(code, spec);
    expect(applied.error, `${region.key} [${region.index}]`).toBeUndefined();
    expect(applied.newCode).toContain(`extrude(20, s).region('r1')`);
    const row = applied.newCode.split('\n').find(text => /^\s*region\(/.test(text))!.trim();

    getSceneManager().startScene();
    runFluid(runnable(applied.newCode));
    render();
    const extrude = getCurrentScene().getAllSceneObjects().find((object): object is Extrude => object instanceof Extrude)!;
    const regions = (extrude.serialize() as { regions: { index: number; name: string | null; selected: boolean }[] }).regions;
    outcomes.push({
      region,
      row,
      error: extrude.getError(),
      selected: regions.filter(r => r.selected).map(r => r.index),
      names: regions.map(r => r.name),
    });
  }
  return outcomes;
}

/** Every pick built its own region and nothing else, and only that region shows the new name. */
function expectEveryPickResolved(outcomes: Outcome[]): void {
  for (const { region, row, error, selected, names } of outcomes) {
    const what = `${region.key} [${region.index}] — ${row}`;
    expect(error, what).toBeNull();
    expect(selected, what).toEqual([region.index]);
    expect(names, what).toEqual(outcomes.map(other => (other.region.index === region.index ? 'r1' : null)));
    // No entity is written twice.
    const args = row.slice(row.indexOf(',') + 1, row.lastIndexOf(')')).split(/,\s*(?![^()]*\))/).map(arg => arg.trim());
    expect(new Set(args).size, what).toBe(args.length);
  }
}

const rowsOf = (outcomes: Outcome[]) => outcomes.map(outcome => outcome.row);

describe('region picks, from the listing to the rendered statement', () => {
  setupOC();

  it('resolves every cell a wavy spline cuts off a line', async () => {
    const outcomes = await pickEveryRegion([
      `line([-100,0],[100,0]);`,
      `spline([-90,-20],[-60,20],[-30,-20],[0,20],[30,-20],[60,20],[90,-20]);`,
    ]);
    expect(outcomes.map(o => o.region.key)).toEqual([
      'line#1 far(spline#1)', 'line#1 far(spline#1)', 'line#1 far(spline#1)',
      'far(line#1) spline#1', 'far(line#1) spline#1',
    ]);
    expectEveryPickResolved(outcomes);
    expect(rowsOf(outcomes)).toEqual([
      `region('r1', l1, far(sp1), crossing(l1, sp1, 1));`,
      `region('r1', l1, far(sp1), crossing(l1, sp1, 5));`,
      `region('r1', l1, far(sp1), crossing(l1, sp1, 3));`,
      `region('r1', far(l1), sp1, crossing(l1, sp1, 4));`,
      `region('r1', far(l1), sp1, crossing(l1, sp1, 2));`,
    ]);
  });

  it('resolves every cell of an ellipse across a circle, counting along the ellipse', async () => {
    const outcomes = await pickEveryRegion([
      `circle([0,0],100);`,
      `ellipse([0,0],80,30);`,
    ]);
    expect(outcomes).toHaveLength(5);
    expectEveryPickResolved(outcomes);
    expect(rowsOf(outcomes)).toEqual([
      // The middle is the only cell inside both: no corner needed.
      `region('r1', c1, el1);`,
      `region('r1', c1, far(el1), crossing(el1, c1, 1));`,
      `region('r1', c1, far(el1), crossing(el1, c1, 3));`,
      `region('r1', far(c1), el1, crossing(el1, c1, 1));`,
      `region('r1', far(c1), el1, crossing(el1, c1, 2));`,
    ]);
  });

  it('resolves every instance of a circular copy by one edge of the copy', async () => {
    const outcomes = await pickEveryRegion([
      `const c = circle([30,0],10);`,
      `copy('circular',[0,0],{count:4,offset:90},c);`,
    ]);
    expectEveryPickResolved(outcomes);
    expect(rowsOf(outcomes)).toEqual([
      `region('r1', c);`,
      `region('r1', cp1.edge(0));`,
      `region('r1', cp1.edge(1));`,
      `region('r1', cp1.edge(2));`,
    ]);
  });

  it('resolves every outline of a text by one of its edges', async () => {
    const outcomes = await pickEveryRegion([
      `text("oo", {size: 20});`,
    ]);
    // Two rings and the counters inside them.
    expect(outcomes).toHaveLength(4);
    expectEveryPickResolved(outcomes);
    for (const row of rowsOf(outcomes)) {
      expect(row).toMatch(/^region\('r1', (t1\.edge\(\d+\)|far\(t1\.edge\(\d+\)\))\);$/);
    }
  });

  it('resolves every cell of three overlapping circles without a corner', async () => {
    const outcomes = await pickEveryRegion([
      `circle([0,0],292.37);`,
      `circle([-170,110],245.84);`,
      `circle([-30.57,-41.43],238.08);`,
    ]);
    expect(outcomes).toHaveLength(7);
    expectEveryPickResolved(outcomes);
    for (const row of rowsOf(outcomes)) {
      expect(row).not.toContain('crossing');
    }
  });

  it('resolves every figure a mirror drew', async () => {
    const outcomes = await pickEveryRegion([
      `const c = circle([30,0],10);`,
      `const c2 = circle([60,0],10);`,
      `mirror('y', c, c2);`,
    ]);
    expectEveryPickResolved(outcomes);
    expect(rowsOf(outcomes)).toEqual([
      `region('r1', c);`,
      `region('r1', c2);`,
      `region('r1', far(m1.edge(0)));`,
      `region('r1', far(m1.edge(1)));`,
    ]);
  });
});
