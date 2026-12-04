import { describe, it, expect } from 'vitest';
import { applyFeatureEdit, type ApplyFeatureEditSpec } from '../src/apply-feature-edit/index.ts';
import { RegionDeclarations } from '../src/apply-feature-edit/region-declarations.ts';
import { SketchEntityDelete } from '../src/sketch-entity-delete.ts';
import { RemoveFeature } from '../src/remove-feature.ts';

// Region declarations: a dialog's picks become `region('r1', …)` rows of the
// profile sketch and `.region('r1')` on the feature. The kernel never reads
// variable names — the server writes them, through the same binding rail
// the constraint toolbar uses. A pick whose boundary reads like another
// region's carries a corner, written last as `crossing(a, b, n)`; an edge of
// a statement that has no accessor of its own is written `s.edge(i)`.

const FILE = '/ws/model.fluid.js';

const SKETCH = [
  `import { sketch, circle, line, extrude } from 'fluidcad/core';`,
  ``,
  `const s = sketch('xy', () => {`,
  `  const a = circle([-20, 0], 80);`,
  `  circle([20, 0], 80);`,
  `  const l1 = line([0, -50], [0, 50]);`,
  `});`,
].join('\n');

function createSpec(regionPicks: ApplyFeatureEditSpec['extrude'] extends infer T ? (T extends { regionPicks?: infer P } ? P : never) : never): ApplyFeatureEditSpec {
  return {
    feature: 'extrude',
    filePath: FILE,
    producers: [{ line: 3, column: 10, featureType: 'sketch', nameHint: 's', bind: true }],
    parts: [],
    imports: [],
    extrude: {
      op: 'add', distance: 20, distance2: null, symmetric: false, draft: null, endOffset: null,
      drill: true, thin: null, profile: 'bound', regionPicks, regionSketch: { line: 3, column: 10 },
    },
  };
}

describe('RegionDeclarations — create', () => {
  it('declares a picked boundary in the sketch and names it on the statement', async () => {
    const result = await applyFeatureEdit(SKETCH, createSpec([
      { items: [{ line: 4, callee: 'circle', far: false }, { line: 5, callee: 'circle', far: false }] },
    ]));
    expect(result.error).toBeUndefined();
    const lines = result.newCode.split('\n');
    // The unbound circle was hoisted so the declaration can name it.
    expect(lines).toContain(`  const c1 = circle([20, 0], 80);`);
    expect(lines).toContain(`  region('r1', a, c1);`);
    expect(result.newCode).toContain(`extrude(20, s).region('r1')`);
    expect(lines[0]).toContain('region');
    expect(lines[0]).not.toContain('far');
    // The declaration is the last row of the body.
    expect(lines.indexOf(`  region('r1', a, c1);`)).toBe(lines.indexOf('});') - 1);
  });

  it('writes far() for the far side and imports it', async () => {
    const result = await applyFeatureEdit(SKETCH, createSpec([
      { items: [{ line: 4, callee: 'circle', far: false }, { line: 5, callee: 'circle', far: true }] },
      { items: [{ line: 4, callee: 'circle', far: true }, { line: 5, callee: 'circle', far: false }] },
    ]));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`  region('r1', a, far(c1));`);
    expect(result.newCode).toContain(`  region('r2', far(a), c1);`);
    expect(result.newCode).toContain(`extrude(20, s).region('r1', 'r2')`);
    expect(result.newCode.split('\n')[0]).toMatch(/import \{.*\bfar\b.*\} from 'fluidcad\/core'/);
  });

  it('reuses a declaration that already lists the boundary, and allocates past the highest r<n>', async () => {
    const code = SKETCH.replace(`  const l1 = line([0, -50], [0, 50]);\n`, `  const l1 = line([0, -50], [0, 50]);\n  region('r3', l1, a);\n  region('lens', a, c1);\n`)
      .replace(`  circle([20, 0], 80);`, `  const c1 = circle([20, 0], 80);`);
    const result = await applyFeatureEdit(code, createSpec([
      { items: [{ line: 5, callee: 'circle', far: false }, { line: 4, callee: 'circle', far: false }] },
      { items: [{ line: 5, callee: 'circle', far: false }] },
    ]));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`extrude(20, s).region('lens', 'r4')`);
    expect(result.newCode).toContain(`  region('r4', c1);`);
    expect((result.newCode.match(/^  region\('lens'/gm) ?? []).length).toBe(1);
  });

  it('declares a second region the same entities bound when its loop runs the other way', async () => {
    const code = [
      `import { sketch, circle, extrude, region, far } from 'fluidcad/core';`,
      ``,
      `const s = sketch('xy', () => {`,
      `  const c1 = circle([0, 0], 292);`,
      `  const c2 = circle([-170, 110], 246);`,
      `  const c3 = circle([-30, -41], 238);`,
      `  region('r1', c1, far(c2), far(c3));`,
      `});`,
    ].join('\n');
    const c1 = { line: 4, callee: 'circle', far: false };
    const c2 = { line: 5, callee: 'circle', far: true };
    const c3 = { line: 6, callee: 'circle', far: true };
    const result = await applyFeatureEdit(code, createSpec([
      // The declared sliver, its loop started from another entity.
      { items: [c2, c3, c1] },
      // Its twin: the same entities and sides, met in the other order.
      { items: [c1, c3, c2] },
    ]));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`extrude(20, s).region('r1', 'r2')`);
    expect(result.newCode).toContain(`  region('r2', c1, far(c3), far(c2));`);
  });

  it('names a rect edge by its accessor and a projected edge by ref()', async () => {
    const code = [
      `import { sketch, project, extrude } from 'fluidcad/core';`,
      `import { rect } from 'fluidcad/shapes';`,
      ``,
      `const s = sketch('xy', () => {`,
      `  const r = rect([0, 0], 40, 20);`,
      `  const p = project(e.edges());`,
      `});`,
    ].join('\n');
    const result = await applyFeatureEdit(code, {
      ...createSpec([{ items: [
        { line: 5, callee: 'rect', edge: 'top', far: false },
        { line: 5, callee: 'rect', edge: 'corner2', far: true },
        { line: 6, callee: 'project', edge: 'e3', far: false },
      ] }]),
      producers: [{ line: 4, column: 10, featureType: 'sketch', nameHint: 's', bind: true }],
      extrude: { ...createSpec([]).extrude!, regionPicks: [{ items: [
        { line: 5, callee: 'rect', edge: 'top', far: false },
        { line: 5, callee: 'rect', edge: 'corner2', far: true },
        { line: 6, callee: 'project', edge: 'e3', far: false },
      ] }], regionSketch: { line: 4, column: 10 } },
    });
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`  region('r1', r.top(), far(r.corner(2)), p.ref(2));`);
  });

  it('names an edge of a copy, a text or a mirror by its build index, once per edge', async () => {
    const code = [
      `import { sketch, circle, copy, text, mirror, offset, extrude } from 'fluidcad/core';`,
      ``,
      `const s = sketch('xy', () => {`,
      `  const c = circle([30, 0], 10);`,
      `  copy('circular', [0, 0], { count: 4, offset: 90 }, c);`,
      `  text('oo', { size: 20 });`,
      `  const m = mirror('y', c);`,
      `  const o = offset(5, c);`,
      `});`,
    ].join('\n');
    const result = await applyFeatureEdit(code, createSpec([
      // The kernel's `e<n>` counts from 1; `edge(i)` from 0.
      { items: [{ line: 5, callee: 'copy', edge: 'e2', far: false }] },
      { items: [{ line: 6, callee: 'text', edge: 'e1', far: true }] },
      { items: [{ line: 7, callee: 'mirror', edge: 'e1', far: true }, { line: 8, callee: 'offset', edge: 'e3', far: false }] },
    ]));
    expect(result.error).toBeUndefined();
    const lines = result.newCode.split('\n');
    expect(lines).toContain(`  const cp1 = copy('circular', [0, 0], { count: 4, offset: 90 }, c);`);
    expect(lines).toContain(`  const t1 = text('oo', { size: 20 });`);
    expect(lines).toContain(`  region('r1', cp1.edge(1));`);
    expect(lines).toContain(`  region('r2', far(t1.edge(0)));`);
    expect(lines).toContain(`  region('r3', far(m.edge(0)), o.edge(2));`);
  });

  it('never writes an entity twice', async () => {
    // A boundary that lists a statement's edges one by one, where the
    // statement has no name for them: the bare statement, once per side.
    const code = [
      `import { sketch, circle, mirror, extrude } from 'fluidcad/core';`,
      ``,
      `const s = sketch('xy', () => {`,
      `  const c = circle([30, 0], 10);`,
      `  const m = mirror('y', c);`,
      `});`,
    ].join('\n');
    const result = await applyFeatureEdit(code, createSpec([{ items: [
      { line: 5, callee: 'mirror', edge: 'perimeter', far: true },
      { line: 5, callee: 'mirror', edge: 'body', far: true },
      { line: 5, callee: 'mirror', edge: 'body', far: false },
      { line: 4, callee: 'circle', far: false },
      { line: 4, callee: 'circle', far: false },
    ] }]));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`  region('r1', far(m), m, c);`);
  });

  it('binds a looped statement through a collector array', async () => {
    const code = [
      `import { sketch, circle, extrude } from 'fluidcad/core';`,
      ``,
      `const s = sketch('xy', () => {`,
      `  for (let i = 0; i < 3; i++) {`,
      `    circle([i * 30, 0], 10);`,
      `  }`,
      `});`,
    ].join('\n');
    const result = await applyFeatureEdit(code, createSpec([{ items: [{ line: 5, occurrence: 1, callee: 'circle', far: false }] }]));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`  const circles = [];`);
    expect(result.newCode).toContain(`    circles.push(circle([i * 30, 0], 10));`);
    expect(result.newCode).toContain(`  region('r1', circles[1]);`);
    expect(result.newCode).toContain(`extrude(20, s).region('r1')`);
  });

  it('refuses when the source moved under the picks', async () => {
    const result = await applyFeatureEdit(SKETCH, createSpec([{ items: [{ line: 6, callee: 'circle', far: false }] }]));
    expect(result.error).toContain('line 6 is a line() statement now');
    expect(result.newCode).toBe(SKETCH);
  });

  it('plans the names a preview shows without editing', async () => {
    const names = await RegionDeclarations.planNames(SKETCH, 3, [
      { items: [{ line: 4, callee: 'circle', far: false }] },
      { name: 'kept' },
    ]);
    expect(names).toEqual(['r1', 'kept']);
    expect(await RegionDeclarations.planNames(SKETCH, 3, [])).toEqual([]);
  });
});

describe('RegionDeclarations — crossing', () => {
  // A spline weaving across a line: the bumps over the line all read
  // `l1, far(sp1)`, and only their corner differs.
  const WAVY = [
    `import { sketch, line, spline, extrude } from 'fluidcad/core';`,
    ``,
    `const s = sketch('xy', () => {`,
    `  const l1 = line([-100, 0], [100, 0]);`,
    `  spline([-90, -20], [-60, 20], [-30, -20], [0, 20], [30, -20], [60, 20], [90, -20]);`,
    `});`,
  ].join('\n');
  const l1 = { line: 4, callee: 'line' };
  const sp1 = { line: 5, callee: 'spline' };
  const bump = (n: number) => ({
    items: [{ ...l1, far: false }, { ...sp1, far: true }],
    crossing: { a: l1, b: sp1, n },
  });
  const declaredWavy = (...rows: string[]) => WAVY
    .replace(`import { sketch, line, spline, extrude }`, `import { sketch, line, spline, extrude, region, far, crossing }`)
    .replace(`  spline(`, `  const sp1 = spline(`)
    .replace(`\n});`, `\n${rows.map(row => `  ${row}\n`).join('')}});`);

  it('writes the corner last, through the binding rail, and imports crossing', async () => {
    const result = await applyFeatureEdit(WAVY, createSpec([bump(5)]));
    expect(result.error).toBeUndefined();
    const lines = result.newCode.split('\n');
    expect(lines).toContain(`  const sp1 = spline([-90, -20], [-60, 20], [-30, -20], [0, 20], [30, -20], [60, 20], [90, -20]);`);
    expect(lines).toContain(`  region('r1', l1, far(sp1), crossing(l1, sp1, 5));`);
    expect(result.newCode).toContain(`extrude(20, s).region('r1')`);
    expect(lines[0]).toMatch(/import \{.*\bcrossing\b.*\} from 'fluidcad\/core'/);
    expect(lines[0]).toMatch(/\bfar\b/);
  });

  it('imports crossing only when a corner is written', async () => {
    const result = await applyFeatureEdit(WAVY, createSpec([{ items: [{ ...l1, far: false }, { ...sp1, far: true }] }]));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`  region('r1', l1, far(sp1));`);
    expect(result.newCode.split('\n')[0]).not.toContain('crossing');
  });

  it('gives look-alike regions distinct names, and one name to a region picked twice', async () => {
    const result = await applyFeatureEdit(WAVY, createSpec([bump(1), bump(5), bump(1)]));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`  region('r1', l1, far(sp1), crossing(l1, sp1, 1));`);
    expect(result.newCode).toContain(`  region('r2', l1, far(sp1), crossing(l1, sp1, 5));`);
    expect(result.newCode).toContain(`extrude(20, s).region('r1', 'r2')`);
    expect((result.newCode.match(/^  region\(/gm) ?? []).length).toBe(2);
  });

  it('reuses the declaration of the same corner, not the one of a look-alike or the one without a corner', async () => {
    const code = declaredWavy(
      `region('loose', l1, far(sp1));`,
      `region('first', l1, far(sp1), crossing(l1, sp1, 1));`,
      // The same loop from its other entity, the corner spaced differently.
      `region('last', far(sp1), l1, crossing( l1, sp1, 5 ));`,
    );
    const result = await applyFeatureEdit(code, createSpec([bump(5), bump(3), bump(1)]));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`extrude(20, s).region('last', 'r1', 'first')`);
    expect(result.newCode).toContain(`  region('r1', l1, far(sp1), crossing(l1, sp1, 3));`);
    expect((result.newCode.match(/^  region\(/gm) ?? []).length).toBe(4);
  });

  it('does not reuse a cornered declaration for a pick without a corner', async () => {
    const code = declaredWavy(`region('first', l1, far(sp1), crossing(l1, sp1, 1));`);
    const result = await applyFeatureEdit(code, createSpec([{ items: [{ ...l1, far: false }, { ...sp1, far: true }] }]));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`  region('r1', l1, far(sp1));`);
    expect(result.newCode).toContain(`extrude(20, s).region('r1')`);
  });

  it('trusts the name the kernel gave the pick, whichever corner its declaration names', async () => {
    // The declaration names the bump by its other corner; the kernel
    // resolved it to this region and handed its name over with the pick.
    const code = declaredWavy(`region('last', l1, far(sp1), crossing(l1, sp1, 6));`);
    const result = await applyFeatureEdit(code, createSpec([{ name: 'last', ...bump(5) }]));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`extrude(20, s).region('last')`);
    expect((result.newCode.match(/^  region\(/gm) ?? []).length).toBe(1);
  });

  it('names the corner by an edge accessor where the entity is one edge of a statement', async () => {
    const code = [
      `import { sketch, spline, extrude } from 'fluidcad/core';`,
      `import { rect } from 'fluidcad/shapes';`,
      ``,
      `const s = sketch('xy', () => {`,
      `  const r = rect([-100, -50], 200, 50);`,
      `  const sp1 = spline([-90, -20], [-60, 20], [-30, -20], [0, 20], [30, -20], [60, 20], [90, -20]);`,
      `  const cp = copy('linear', 'x', { count: 2, offset: 300 }, sp1);`,
      `});`,
    ].join('\n');
    const spec = createSpec([{
      items: [{ line: 5, callee: 'rect', far: false }, { line: 6, callee: 'spline', far: false }],
      crossing: { a: { line: 5, callee: 'rect', edge: 'top' }, b: { line: 7, callee: 'copy', edge: 'e1' }, n: 2 },
    }]);
    const result = await applyFeatureEdit(code, {
      ...spec,
      producers: [{ line: 4, column: 10, featureType: 'sketch', nameHint: 's', bind: true }],
      extrude: { ...spec.extrude!, regionSketch: { line: 4, column: 10 } },
    });
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`  region('r1', r, sp1, crossing(r.top(), cp.edge(0), 2));`);
  });

  it('refuses a corner whose statement moved under the pick', async () => {
    const result = await applyFeatureEdit(WAVY, createSpec([{
      items: [{ ...l1, far: false }],
      crossing: { a: l1, b: { line: 5, callee: 'circle' }, n: 1 },
    }]));
    expect(result.error).toContain('line 5 is a spline() statement now');
    expect(result.newCode).toBe(WAVY);
  });

  describe('editing a statement', () => {
    const edited = `${declaredWavy(
      `region('first', l1, far(sp1), crossing(l1, sp1, 1));`,
      `region('last', l1, far(sp1), crossing(l1, sp1, 5));`,
      `region('kept', l1, far(sp1), crossing(l1, sp1, 3));`,
    )}\nextrude(20, s).region('first', 'last')\nextrude(5, s).region('kept')`;

    function editSpec(regionPicks: NonNullable<NonNullable<ApplyFeatureEditSpec['edit']>['extrude']>['regionPicks']): ApplyFeatureEditSpec {
      return {
        feature: 'extrude', filePath: FILE, producers: [], parts: [], imports: [],
        edit: {
          line: 10, column: 0,
          extrude: {
            op: 'add', distance: 20, distance2: null, symmetric: false, draft: null, endOffset: null,
            drill: true, thin: null, regionPicks, regionSketch: { line: 3, column: 10 },
          },
        },
      };
    }

    it('swaps one look-alike for another and drops the declaration the statement alone named', async () => {
      // The middle bump is picked instead of the first: another statement
      // already declares it, and `first` has no reader left.
      const result = await applyFeatureEdit(edited, editSpec([{ name: 'last' }, bump(3)]));
      expect(result.error).toBeUndefined();
      expect(result.newCode).toContain(`extrude(20, s).region('last', 'kept')\n`);
      expect(result.newCode).not.toContain(`region('first'`);
      expect(result.newCode).toContain(`  region('last', l1, far(sp1), crossing(l1, sp1, 5));`);
      expect(result.newCode).toContain(`  region('kept', l1, far(sp1), crossing(l1, sp1, 3));`);
      expect(result.newCode).toContain(`extrude(5, s).region('kept')`);
    });

    it('declares a newly picked look-alike beside the kept names', async () => {
      const result = await applyFeatureEdit(edited, editSpec([{ name: 'first' }, { name: 'last' }, {
        items: [{ ...l1, far: true }, { ...sp1, far: false }],
        crossing: { a: l1, b: sp1, n: 2 },
      }]));
      expect(result.error).toBeUndefined();
      expect(result.newCode).toContain(`  region('r1', far(l1), sp1, crossing(l1, sp1, 2));`);
      expect(result.newCode).toContain(`extrude(20, s).region('first', 'last', 'r1')\n`);
    });
  });
});

describe('RegionDeclarations — edit', () => {
  const declared = [
    `import { sketch, circle, extrude, region, far } from 'fluidcad/core';`,
    ``,
    `const s = sketch('xy', () => {`,
    `  const a = circle([-20, 0], 80);`,
    `  const b = circle([20, 0], 80);`,
    `  region('lens', a, b);`,
    `  region('left', a, far(b));`,
    `  region('right', far(a), b);`,
    `});`,
    `extrude(20, s).region('lens', 'left')`,
    `extrude(5, s).region('right')`,
  ].join('\n');

  function editSpec(regionPicks: NonNullable<ApplyFeatureEditSpec['edit']>['extrude'] extends infer T ? (T extends { regionPicks?: infer P } ? P : never) : never, withSketch = true): ApplyFeatureEditSpec {
    return {
      feature: 'extrude',
      filePath: FILE,
      producers: [],
      parts: [],
      imports: [],
      edit: {
        line: 10, column: 0,
        extrude: {
          op: 'add', distance: 20, distance2: null, symmetric: false, draft: null, endOffset: null,
          drill: true, thin: null, regionPicks, ...(withSketch ? { regionSketch: { line: 3, column: 10 } } : {}),
        },
      },
    };
  }

  it('keeps a name-only pick list that matches the chain without touching the sketch', async () => {
    const result = await applyFeatureEdit(declared, editSpec([{ name: 'lens' }, { name: 'left' }]));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(declared);
  });

  it('drops the declarations the statement alone referenced when a pick goes', async () => {
    const result = await applyFeatureEdit(declared, editSpec([{ name: 'lens' }]));
    expect(result.error).toBeUndefined();
    expect(result.newCode).not.toContain(`region('left'`);
    expect(result.newCode).toContain(`  region('lens', a, b);`);
    expect(result.newCode).toContain(`extrude(20, s).region('lens')\n`);
    expect(result.newCode).toContain(`extrude(5, s).region('right')`);
  });

  it('keeps a declaration another statement still names', async () => {
    const result = await applyFeatureEdit(declared, editSpec([{ name: 'right' }]));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`  region('right', far(a), b);`);
    expect(result.newCode).not.toContain(`region('lens'`);
    expect(result.newCode).not.toContain(`region('left'`);
    expect(result.newCode).toContain(`extrude(20, s).region('right')\n`);
  });

  it('drops the chain and every declaration only it named on an empty list', async () => {
    const result = await applyFeatureEdit(declared, editSpec([]));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`extrude(20, s)\n`);
    expect(result.newCode).not.toContain(`region('lens'`);
    expect(result.newCode).toContain(`region('right'`);
  });

  it('adds a newly picked boundary next to the kept names', async () => {
    const result = await applyFeatureEdit(declared, editSpec([
      { name: 'lens' },
      { items: [{ line: 4, callee: 'circle', far: false }] },
    ]));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`  region('r1', a);`);
    expect(result.newCode).toContain(`extrude(20, s).region('lens', 'r1')`);
    expect(result.newCode).not.toContain(`region('left'`);
  });

  it('rewrites a name-only chain without the sketch when the profile is unknown', async () => {
    const result = await applyFeatureEdit(declared, editSpec([{ name: 'left' }], false));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`extrude(20, s).region('left')\n`);
    // Without the sketch the orphan cannot be pruned; nothing else changes.
    expect(result.newCode).toContain(`region('lens'`);
  });

  it('refuses a boundary pick without its sketch', async () => {
    const result = await applyFeatureEdit(declared, editSpec([{ items: [{ line: 4, callee: 'circle', far: false }] }], false));
    expect(result.error).toContain('need their profile sketch');
  });
});

describe('region declarations under other edits', () => {
  const code = [
    `import { sketch, circle, line, extrude, region, far } from 'fluidcad/core';`,
    ``,
    `const s = sketch('xy', () => {`,
    `  const a = circle([-20, 0], 80);`,
    `  const b = circle([20, 0], 80);`,
    `  const l1 = line([0, -50], [0, 50]);`,
    `  region('lens', a, b);`,
    `  region('half', a, far(l1));`,
    `  region('sliver', l1);`,
    `});`,
    `extrude(20, s).region('lens', 'half')`,
  ].join('\n');

  it('drops a deleted entity from its declarations and removes the ones left empty', async () => {
    const result = await SketchEntityDelete.apply(code, { sketchLine: 3, lines: [6] });
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`  region('lens', a, b);`);
    expect(result.newCode).toContain(`  region('half', a);`);
    expect(result.newCode).not.toContain(`region('sliver'`);
    expect(result.newCode).not.toContain(`line([0, -50]`);
    expect(result.removed).toEqual([{ line: 9, kind: 'region' }]);
  });

  describe('with a crossing', () => {
    const cornered = [
      `import { sketch, circle, line, spline, extrude, region, far, crossing } from 'fluidcad/core';`,
      ``,
      `const s = sketch('xy', () => {`,
      `  const l1 = line([-100, 0], [100, 0]);`,
      `  const sp1 = spline([-90, -20], [-60, 20], [-30, -20], [0, 20], [30, -20], [60, 20], [90, -20]);`,
      `  const c = circle([0, 0], 300);`,
      `  region('bump', l1, far(sp1), crossing(l1, sp1, 5));`,
      `  region('rest', c, far(l1), crossing(l1, sp1, 2));`,
      `  region('disc', c, crossing(l1, sp1, 1));`,
      `  region('edge', sp1, crossing(sp1, c, 1));`,
      `});`,
      `extrude(20, s).region('bump', 'rest')`,
    ].join('\n');

    it('drops the corner with an entity it counts, and keeps what is left of the loop', async () => {
      const result = await SketchEntityDelete.apply(cornered, { sketchLine: 3, lines: [5] });
      expect(result.error).toBeUndefined();
      expect(result.newCode).not.toContain('sp1');
      // No dangling reference: the corner went with the spline.
      expect(result.newCode).toContain(`  region('bump', l1);`);
      expect(result.newCode).toContain(`  region('rest', c, far(l1));`);
      expect(result.newCode).toContain(`  region('disc', c);`);
      // Its only entity gone, the row goes too.
      expect(result.newCode).not.toContain(`region('edge'`);
      expect(result.removed).toEqual([{ line: 10, kind: 'region' }]);
    });

    it('keeps a corner whose entities both stand, and removes a row left with a corner alone', async () => {
      const result = await SketchEntityDelete.apply(cornered, { sketchLine: 3, lines: [6] });
      expect(result.error).toBeUndefined();
      expect(result.newCode).toContain(`  region('bump', l1, far(sp1), crossing(l1, sp1, 5));`);
      expect(result.newCode).toContain(`  region('rest', far(l1), crossing(l1, sp1, 2));`);
      // A corner bounds nothing on its own: `disc` had the circle alone.
      expect(result.newCode).not.toContain(`region('disc'`);
      expect(result.newCode).toContain(`  region('edge', sp1);`);
      expect(result.removed).toEqual([{ line: 9, kind: 'region' }]);
    });

    it('prunes a cornered declaration like any other', async () => {
      const captured = await RemoveFeature.capture(cornered, 12);
      expect('error' in captured).toBe(false);
      const result = await RemoveFeature.apply(cornered, captured as { statement: { line: number; expectedText: string } });
      expect(result.error).toBeUndefined();
      expect(result.newCode).not.toContain(`region('bump'`);
      expect(result.newCode).not.toContain(`region('rest'`);
      expect(result.newCode).toContain(`  region('disc', c, crossing(l1, sp1, 1));`);

      const pruned = await RegionDeclarations.pruneUnreferenced(cornered, ['bump', 'edge']);
      expect(pruned).toContain(`region('bump'`);
      expect(pruned).not.toContain(`region('edge'`);
    });
  });

  it('removes the declarations a removed feature alone named', async () => {
    const captured = await RemoveFeature.capture(code, 11);
    expect('error' in captured).toBe(false);
    const result = await RemoveFeature.apply(code, captured as { statement: { line: number; expectedText: string } });
    expect(result.error).toBeUndefined();
    expect(result.newCode).not.toContain(`extrude(20, s)`);
    expect(result.newCode).not.toContain(`region('lens'`);
    expect(result.newCode).not.toContain(`region('half'`);
    // A hand-written declaration no statement named is not the removal's to take.
    expect(result.newCode).toContain(`  region('sliver', l1);`);
  });

  it('prunes only unreferenced names', async () => {
    const pruned = await RegionDeclarations.pruneUnreferenced(code, ['lens', 'sliver']);
    expect(pruned).toContain(`region('lens'`);
    expect(pruned).not.toContain(`region('sliver'`);
  });
});
